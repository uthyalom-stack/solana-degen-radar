import type { Env, Pair } from "../types.ts";
import type { ProviderHealth } from "@radar/shared";
import { fetchWithRetry } from "../lib/http.ts";

const SOL_MINT = "So11111111111111111111111111111111111111112";
let cachedSolUsd: { price: number; expiresAt: number } | null = null;

export class DexScreenerClient {
  private baseUrl: string;
  private rateLimitedUntil = 0;
  private readonly errors: string[] = [];

  getErrors(): string[] {
    return Array.from(new Set(this.errors));
  }

  constructor(env: Env) {
    this.baseUrl = (env.DEXSCREENER_BASE_URL || "https://api.dexscreener.com").replace(/\/$/, "");
  }

  private async get<T>(path: string): Promise<T> {
    if (Date.now() < this.rateLimitedUntil) {
      const message = "DEX Screener rate-limit circuit open; using cached and alternate market sources";
      this.errors.push(message);
      throw new Error(message);
    }
    try {
      const res = await fetchWithRetry(`${this.baseUrl}${path}`, {
        headers: { Accept: "application/json", "User-Agent": "SolanaDegenRadar/1.0" },
      }, { provider: "dexscreener", timeoutMs: 8_000, retries: 0 });
      if (res.status === 429 || res.status === 403) {
        this.rateLimitedUntil = Date.now() + 60_000;
        const message = `DEX Screener HTTP ${res.status} for ${path}; provider circuit opened for 60 seconds`;
        this.errors.push(message);
        throw new Error(message);
      }
      if (!res.ok) {
        const message = `DEX Screener HTTP ${res.status} for ${path}`;
        this.errors.push(message);
        throw new Error(message);
      }
      return (await res.json()) as T;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (!this.errors.includes(message)) this.errors.push(message);
      throw error;
    }
  }

  async getLatestProfiles(): Promise<string[]> {
    try {
      const data = await this.get<Array<{ chainId?: string; tokenAddress?: string }>>("/token-profiles/latest/v1");
      return (data || [])
        .filter(item => item.chainId === "solana" && item.tokenAddress)
        .map(item => item.tokenAddress!);
    } catch {
      return [];
    }
  }

  async getBoostedTokens(): Promise<string[]> {
    try {
      const [latest, top] = await Promise.all([
        this.get<Array<{ chainId?: string; tokenAddress?: string }>>("/token-boosts/latest/v1").catch(() => []),
        this.get<Array<{ chainId?: string; tokenAddress?: string }>>("/token-boosts/top/v1").catch(() => []),
      ]);

      const mints = [...(latest || []), ...(top || [])]
        .filter(item => item.chainId === "solana" && item.tokenAddress)
        .map(item => item.tokenAddress!);

      return Array.from(new Set(mints));
    } catch {
      return [];
    }
  }

  /** Resolve SOL/USD from the deepest stable-quoted SOL market. Cached per isolate to avoid provider fan-out. */
  async getSolPriceUsd(): Promise<number | null> {
    if (cachedSolUsd && cachedSolUsd.expiresAt > Date.now()) return cachedSolUsd.price;
    const pairs = await this.getPairsForMints([SOL_MINT]);
    const stableQuotes = new Set(["USDC", "USDT", "USDS", "USD1"]);
    const candidates = pairs.map(pair => {
      const baseAddress = pair.baseToken?.address;
      const quoteAddress = pair.quoteToken?.address;
      const baseSymbol = String(pair.baseToken?.symbol || "").toUpperCase();
      const quoteSymbol = String(pair.quoteToken?.symbol || "").toUpperCase();
      let price: number | null = null;
      if (baseAddress === SOL_MINT && stableQuotes.has(quoteSymbol)) {
        price = Number(pair.priceUsd);
      } else if (quoteAddress === SOL_MINT && stableQuotes.has(baseSymbol)) {
        const stablePerSol = Number(pair.priceNative);
        if (Number.isFinite(stablePerSol) && stablePerSol > 0) price = 1 / stablePerSol;
      }
      return { price, liquidity: Number(pair.liquidity?.usd) || 0 };
    }).filter(candidate => candidate.price != null && Number.isFinite(candidate.price) && candidate.price > 0)
      .sort((a, b) => b.liquidity - a.liquidity);
    let price = Number(candidates[0]?.price);
    if (!Number.isFinite(price) || price <= 0) {
      // PumpPortal launch market caps are SOL-denominated. Keep their USD
      // conversion available when DEX Screener is rate-limited or has no SOL pair.
      try {
        const response = await fetchWithRetry(
          "https://api.coinbase.com/v2/prices/SOL-USD/spot",
          { headers: { Accept: "application/json", "User-Agent": "SolanaDegenRadar/1.0" } },
          { provider: "sol-price-fallback", timeoutMs: 8_000, retries: 0 },
        );
        if (response.ok) {
          const data = await response.json() as { data?: { amount?: string } };
          const fallbackPrice = Number(data?.data?.amount);
          if (Number.isFinite(fallbackPrice) && fallbackPrice > 0) price = fallbackPrice;
        }
      } catch {
        // The USD conversion remains explicitly unavailable if both sources fail.
      }
    }
    if (!Number.isFinite(price) || price <= 0) return null;
    cachedSolUsd = { price, expiresAt: Date.now() + 60_000 };
    return price;
  }

  async getPairsForMints(mints: string[]): Promise<Pair[]> {
    if (!mints.length) return [];
    try {
      const chunks: string[][] = [];
      for (let i = 0; i < mints.length; i += 30) {
        chunks.push(mints.slice(i, i + 30));
      }

      const results = await Promise.all(
        chunks.map(chunk =>
          this.get<Pair[]>(`/tokens/v1/solana/${chunk.join(",")}`).catch(() => [])
        )
      );

      return results.flat().filter(p => p.chainId === "solana" && p.baseToken?.address);
    } catch {
      return [];
    }
  }

  async checkHealth(): Promise<ProviderHealth> {
    const startTime = Date.now();
    try {
      await this.get<unknown>("/token-profiles/latest/v1");
      const latencyMs = Date.now() - startTime;

      return {
        providerId: "dexscreener",
        name: "DEX Screener API",
        category: "market",
        status: "healthy",
        latencyMs,
        lastCheckedAt: new Date().toISOString(),
        details: { baseUrl: this.baseUrl },
      };
    } catch (e) {
      return {
        providerId: "dexscreener",
        name: "DEX Screener API",
        category: "market",
        status: "degraded",
        latencyMs: Date.now() - startTime,
        lastCheckedAt: new Date().toISOString(),
        details: { error: String(e) },
      };
    }
  }
}
