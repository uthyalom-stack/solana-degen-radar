import type { SecurityEvidence, LaunchpadType, ProviderHealth } from "@radar/shared";

export interface Env {
  DB: D1Database;
  APP_ENV: string;
  DASHBOARD_ORIGIN?: string;
  TELEGRAM_BOT_TOKEN?: string;
  TELEGRAM_CHAT_ID?: string;
  TELEGRAM_WEBHOOK_SECRET?: string;
  TELEGRAM_ALLOWED_CHANNELS?: string;
  DEXSCREENER_BASE_URL?: string;
  ADMIN_SECRET?: string;
  INTERNAL_WORKER_SECRET?: string;
  SOCIAL_INGEST_SECRET?: string;
  SOCIAL_RSS_FEEDS?: string;
  SOLANA_RPC_URL?: string;
  SOLANA_RPC_FALLBACK_URL?: string;
  RUGCHECK_API_URL?: string;
  HELIUS_API_KEY?: string;
  PUMPPORTAL_API_KEY?: string;
  PUMPPORTAL_STREAM: DurableObjectNamespace;
  PAPER_STARTING_BALANCE?: string;
  X_BEARER_TOKEN?: string;
  X_SEARCH_QUERIES?: string;
  X_TRACKED_ACCOUNTS?: string;
  X_SCAN_INTERVAL_MINUTES?: string;
  REDDIT_USER_AGENT?: string;
  JITO_TIP_ACCOUNTS?: string;
  BRIDGE_PROGRAM_IDS?: string;
  SOLANA_DISCOVERY_PROGRAM_IDS?: string;
  GECKOTERMINAL_API_URL?: string;
  JUPITER_QUOTE_URL?: string;
  DISCOVERY_REFRESH_LIMIT?: string;
  CREATOR_RESOLUTION_LIMIT?: string;
  CREATOR_HISTORY_PAGES?: string;
  FUNDING_TRACE_MAX_DEPTH?: string;
  FUNDING_TRACE_MAX_WALLETS?: string;
  FUNDING_TRACE_MAX_TRANSACTIONS?: string;
  FUNDING_TRACE_MAX_PAGES?: string;
  TRACE_CREATOR_FUNDING?: string;
  OPPORTUNITY_SCAN_LIMIT?: string;
  OUTCOME_LABEL_LIMIT?: string;
  PAPER_MAX_PRICE_AGE_MINUTES?: string;
  PAPER_FEE_BPS?: string;
  MAX_PAPER_POSITION_PCT?: string;
  RISK_PER_TRADE_PCT?: string;
  MIN_OPPORTUNITY_LIQUIDITY_USD?: string;
  MAX_OPPORTUNITY_OBSERVATION_AGE_MINUTES?: string;
  LIVE_TRADING_ENABLED?: string;
  MAX_LIVE_SWAP_SOL?: string;
  MAX_PRICE_IMPACT_PCT?: string;
  LIVE_SIMULATION_REQUIRED?: string;
  AI_BASE_URL?: string;
  AI_API_KEY?: string;
  AI_MODEL?: string;
  AI_DAILY_REQUEST_LIMIT?: string;
  AI?: {
    run(model: string, input: {
      messages: Array<{ role: "system" | "user" | "assistant"; content: string }>;
      temperature?: number;
      max_completion_tokens?: number;
      chat_template_kwargs?: { enable_thinking?: boolean };
    }): Promise<any>;
  };
}

export type Pair = {
  chainId?: string;
  dexId?: string;
  url?: string;
  pairAddress?: string;
  baseToken?: { address?: string; name?: string; symbol?: string };
  quoteToken?: { address?: string; name?: string; symbol?: string };
  priceUsd?: string;
  priceNative?: string;
  priceChange?: { m5?: number; h1?: number; h6?: number; h24?: number };
  liquidity?: { usd?: number; base?: number; quote?: number };
  volume?: { m5?: number; h1?: number; h6?: number; h24?: number };
  fdv?: number;
  marketCap?: number;
  pairCreatedAt?: number;
  txns?: {
    m5?: { buys?: number; sells?: number };
    h1?: { buys?: number; sells?: number };
    h24?: { buys?: number; sells?: number };
  };
  boosts?: { active?: number };
  info?: {
    imageUrl?: string;
    header?: string;
    openGraph?: string;
    websites?: Array<{ label?: string; url?: string }>;
    socials?: Array<{ type?: string; url?: string }>;
  };
};

export interface TokenRow {
  mint: string;
  name: string | null;
  symbol: string | null;
  decimals: number | null;
  first_seen_at: string;
  source: string;
  metadata_json: string | null;
  creator_address?: string | null;
  launchpad?: string | null;
  holder_count?: number | null;
  is_migrated?: number | null;
  migration_target?: string | null;
  lp_burned_percent?: number | null;
  top10_holder_percent?: number | null;
}

export interface SocialAdapter {
  id: string;
  name: string;
  platform: string;
  fetchObservations(env: Env): Promise<Array<{
    source: string;
    sourceId: string;
    text: string;
    url?: string;
    observedAt: string;
    metrics?: Record<string, unknown>;
  }>>;
  checkHealth(env: Env): Promise<ProviderHealth>;
}
