import type { Env } from "../types.ts";
import type { ProviderHealth } from "@radar/shared";
import { fetchJson } from "../lib/http.ts";

const QUOTE_MINTS = new Set([
  "So11111111111111111111111111111111111111112",
  "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
  "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB",
]);

type GeckoPool = {
  id?: string;
  attributes?: {
    address?: string;
    name?: string;
    pool_created_at?: string;
    base_token_price_usd?: string;
    fdv_usd?: string | null;
    market_cap_usd?: string | null;
    reserve_in_usd?: string | null;
    price_change_percentage?: Record<string, string | null>;
    volume_usd?: Record<string, string | null>;
    transactions?: Record<string, { buys?: number; sells?: number; buyers?: number; sellers?: number; unique_traders?: number }>;
  };
  relationships?: {
    base_token?: { data?: { id?: string } };
    quote_token?: { data?: { id?: string } };
    dex?: { data?: { id?: string } };
  };
};

export interface GeckoPoolCandidate {
  mint: string;
  symbol: string | null;
  name: string | null;
  pairAddress: string;
  dexId: string;
  priceUsd: number | null;
  liquidityUsd: number | null;
  fdvUsd: number | null;
  marketCapUsd: number | null;
  priceChange5m: number | null;
  priceChange1h: number | null;
  priceChange24h: number | null;
  volume5mUsd: number | null;
  volume1hUsd: number | null;
  volume24hUsd: number | null;
  buys5m: number | null;
  sells5m: number | null;
  buys1h: number | null;
  sells1h: number | null;
  uniqueTraders1h: number | null;
  pairCreatedAt: string | null;
  source: "geckoterminal_new_pools" | "geckoterminal_trending";
  raw: Record<string, unknown>;
}

const numberOrNull = (value: unknown): number | null => {
  if (value === null || value === undefined || value === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
};

export type GeckoOhlcvCandle = {
  timestamp: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volumeUsd: number;
};

export class GeckoTerminalClient {
  private baseUrl: string;

  constructor(env: Env) {
    this.baseUrl = (env.GECKOTERMINAL_API_URL || "https://api.geckoterminal.com/api/v2").replace(/\/$/, "");
  }

  private async get<T>(path: string): Promise<{ data: T | null; status: number; errorText: string | null }> {
    const { data, response, errorText } = await fetchJson<T>(
      `${this.baseUrl}${path}`,
      { headers: { Accept: "application/json", "User-Agent": "SolanaDegenRadar/1.0" } },
      { provider: "geckoterminal", timeoutMs: 12_000, retries: 2 },
    );
    return { data, status: response.status, errorText };
  }

  private toCandidate(pool: GeckoPool, source: GeckoPoolCandidate["source"]): GeckoPoolCandidate | null {
    const attributes = pool.attributes || {};
    const baseId = pool.relationships?.base_token?.data?.id || "";
    const quoteId = pool.relationships?.quote_token?.data?.id || "";
    const mint = baseId.startsWith("solana_") ? baseId.slice("solana_".length) : "";
    const quoteMint = quoteId.startsWith("solana_") ? quoteId.slice("solana_".length) : "";
    if (!mint || !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(mint)) return null;
    if (QUOTE_MINTS.has(mint)) return null;
    if (!quoteMint) return null;

    const namePart = String(attributes.name || "").split("/")[0]?.trim();
    const tx = attributes.transactions || {};
    const vol = attributes.volume_usd || {};
    const priceChange = attributes.price_change_percentage || {};

    return {
      mint,
      symbol: namePart && namePart.length <= 32 ? namePart : null,
      name: null,
      pairAddress: attributes.address || pool.id || "",
      dexId: pool.relationships?.dex?.data?.id || "unknown",
      priceUsd: numberOrNull(attributes.base_token_price_usd),
      liquidityUsd: numberOrNull(attributes.reserve_in_usd),
      fdvUsd: numberOrNull(attributes.fdv_usd),
      marketCapUsd: numberOrNull(attributes.market_cap_usd),
      priceChange5m: numberOrNull(priceChange.m5),
      priceChange1h: numberOrNull(priceChange.h1),
      priceChange24h: numberOrNull(priceChange.h24),
      volume5mUsd: numberOrNull(vol.m5),
      volume1hUsd: numberOrNull(vol.h1),
      volume24hUsd: numberOrNull(vol.h24),
      buys5m: tx.m5?.buys ?? null,
      sells5m: tx.m5?.sells ?? null,
      buys1h: tx.h1?.buys ?? null,
      sells1h: tx.h1?.sells ?? null,
      uniqueTraders1h: tx.h1?.unique_traders ?? null,
      pairCreatedAt: attributes.pool_created_at || null,
      source,
      raw: { id: pool.id, attributes, relationships: pool.relationships },
    };
  }

  async getNewPools(page = 1): Promise<GeckoPoolCandidate[]> {
    const { data, status, errorText } = await this.get<{ data?: GeckoPool[] }>(
      `/networks/solana/new_pools?page=${Math.max(1, page)}`,
    );
    if (status !== 200 || !data?.data) {
      throw new Error(`GeckoTerminal new pools HTTP ${status}: ${errorText || "no payload"}`);
    }
    return data.data
      .map(pool => this.toCandidate(pool, "geckoterminal_new_pools"))
      .filter((pool): pool is GeckoPoolCandidate => Boolean(pool));
  }

  async getTrendingPools(duration: "5m" | "1h" | "6h" | "24h" = "1h", page = 1): Promise<GeckoPoolCandidate[]> {
    const { data, status, errorText } = await this.get<{ data?: GeckoPool[] }>(
      `/networks/solana/trending_pools?duration=${duration}&page=${Math.max(1, page)}`,
    );
    if (status !== 200 || !data?.data) {
      throw new Error(`GeckoTerminal trending pools HTTP ${status}: ${errorText || "no payload"}`);
    }
    return data.data
      .map(pool => this.toCandidate(pool, "geckoterminal_trending"))
      .filter((pool): pool is GeckoPoolCandidate => Boolean(pool));
  }

  async getPoolOhlcv(
    poolAddress: string,
    options: { timeframe?: "minute" | "hour" | "day"; aggregate?: 1 | 5 | 15 | 4 | 12; limit?: number; beforeTimestamp?: number; tokenMint?: string } = {},
  ): Promise<GeckoOhlcvCandle[]> {
    if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(poolAddress)) throw new Error("Invalid Solana pool address");
    const timeframe = options.timeframe ?? "hour";
    const allowedAggregates = timeframe === "minute" ? [1, 5, 15] : timeframe === "hour" ? [1, 4, 12] : [1];
    const aggregate = options.aggregate ?? 1;
    if (!allowedAggregates.includes(aggregate)) throw new Error("Unsupported GeckoTerminal OHLCV aggregation");
    const limit = Math.max(1, Math.min(1000, Math.floor(options.limit ?? 250)));
    const params = new URLSearchParams({
      aggregate: String(aggregate),
      limit: String(limit),
      currency: "usd",
    });
    if (options.beforeTimestamp != null && Number.isFinite(options.beforeTimestamp)) params.set("before_timestamp", String(Math.floor(options.beforeTimestamp)));
    if (options.tokenMint && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(options.tokenMint)) params.set("token", options.tokenMint);
    const { data, status, errorText } = await this.get<{
      data?: { attributes?: { ohlcv_list?: unknown[][] } };
    }>(`/networks/solana/pools/${encodeURIComponent(poolAddress)}/ohlcv/${timeframe}?${params.toString()}`);
    if (status !== 200 || !Array.isArray(data?.data?.attributes?.ohlcv_list)) {
      throw new Error(`GeckoTerminal OHLCV HTTP ${status}: ${errorText || "no candle payload"}`);
    }
    return data.data.attributes.ohlcv_list.flatMap(row => {
      if (!Array.isArray(row) || row.length < 6) return [];
      const [timestamp, open, high, low, close, volumeUsd] = row.map(Number);
      if (![timestamp, open, high, low, close, volumeUsd].every(Number.isFinite) || timestamp <= 0 || low < 0 || high < low || open < 0 || close < 0 || volumeUsd < 0) return [];
      return [{ timestamp, open, high, low, close, volumeUsd }];
    });
  }

  async checkHealth(): Promise<ProviderHealth> {
    const start = Date.now();
    try {
      const { data, status } = await this.get<{ data?: unknown }>("/networks/solana/new_pools?page=1");
      return {
        providerId: "geckoterminal",
        name: "GeckoTerminal New & Trending Pools",
        category: "market",
        status: status === 200 && data?.data ? "healthy" : status === 429 ? "degraded" : "unavailable",
        latencyMs: Date.now() - start,
        lastCheckedAt: new Date().toISOString(),
        details: { baseUrl: this.baseUrl, httpStatus: status },
      };
    } catch (error) {
      return {
        providerId: "geckoterminal",
        name: "GeckoTerminal New & Trending Pools",
        category: "market",
        status: "unavailable",
        latencyMs: Date.now() - start,
        lastCheckedAt: new Date().toISOString(),
        details: { error: String(error) },
      };
    }
  }
}
