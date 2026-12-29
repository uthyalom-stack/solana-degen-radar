import type { Env } from "../types.ts";
import type { ProviderHealth } from "@radar/shared";

export interface RugCheckHolder {
  address: string;
  owner?: string;
  amount?: string;
  pct?: number;
  insider?: boolean;
}

export interface RugCheckMarket {
  pubkey?: string;
  marketType?: string;
  mintLP?: string;
  lp?: {
    lpMint?: string;
    lpLockedPct?: number;
    lpLockedUSD?: number;
    lpUnlocked?: number;
  };
}

export interface RugCheckReport {
  mint: string;
  tokenProgram?: string;
  creator?: string | null;
  creatorBalance?: number | null;
  token?: { mintAuthority?: string | null; freezeAuthority?: string | null; supply?: number; decimals?: number; isInitialized?: boolean };
  token_extensions?: {
    nonTransferable?: boolean;
    transferFeeConfig?: { transferFeeBasisPoints?: number } | null;
    permanentDelegate?: unknown;
    transferHook?: unknown;
  };
  tokenMeta?: { name?: string; symbol?: string; uri?: string };
  topHolders?: RugCheckHolder[];
  markets?: RugCheckMarket[];
  totalHolders?: number | null;
  totalMarketLiquidity?: number | null;
  price?: number | null;
  risks?: Array<{ name?: string; description?: string; score?: number; level?: string }>;
  score?: number;
  score_normalised?: number;
  rugged?: boolean;
  creatorTokens?: Array<{ mint?: string; rugged?: boolean; score?: number; marketCap?: number; createdAt?: string }>;
  detectedAt?: string;
}

/**
 * RugCheck is a public, read-only risk API. It supplies indexed token facts and
 * a third-party risk opinion; it is not an authority on beneficial ownership.
 */
export class RugCheckClient {
  private readonly base: string;

  constructor(env: Env) {
    this.base = (env.RUGCHECK_API_URL || "https://api.rugcheck.xyz").replace(/\/$/, "");
  }

  async checkHealth(): Promise<ProviderHealth> {
    const started = Date.now();
    const report = await this.getReport("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
    return {
      providerId: "rugcheck",
      name: "RugCheck Token Risk API",
      category: "security",
      status: report ? "healthy" : "unavailable",
      latencyMs: Date.now() - started,
      lastCheckedAt: new Date().toISOString(),
      details: { endpoint: this.base, scope: "Indexed token facts and third-party risk opinion; not an ownership proof." },
    };
  }

  async getReport(mint: string): Promise<RugCheckReport | null> {
    try {
      const response = await fetch(`${this.base}/v1/tokens/${encodeURIComponent(mint)}/report`, {
        headers: { Accept: "application/json", "User-Agent": "SolanaDegenRadar/1.0" },
        signal: AbortSignal.timeout(8_000),
      });
      if (!response.ok) return null;
      const report = await response.json() as RugCheckReport;
      return report?.mint === mint ? report : null;
    } catch {
      return null;
    }
  }
}
