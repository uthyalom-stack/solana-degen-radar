"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { VersionedTransaction } from "@solana/web3.js";
import SpotifyPlayer from "../components/spotify-player";
import PerformanceWorkspace from "../components/performance-workspace";
import StreaksWorkspace from "../components/streaks-workspace";
import PnlWorkspace from "../components/pnl-workspace";
import XDiscoveryWorkspace from "../components/x-discovery-workspace";
import { WalletOperationGuard } from "../lib/wallet-operation-guard";
import { getInjectedSolanaWallets, getSolanaAddress, removeWalletListener } from "../lib/solana-wallet-provider";
import { decimalToBaseUnits } from "../lib/token-amount";

function safeJsonStringArray(value: unknown): string[] {
  if (Array.isArray(value)) return value.filter((item): item is string => typeof item === "string");
  if (typeof value !== "string" || !value.trim()) return [];
  try {
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string") : [];
  } catch {
    return [];
  }
}

type Token = {
  mint: string;
  name?: string;
  symbol?: string;
  launchpad?: string;
  creator_address?: string;
  holder_count?: number;
  is_migrated?: number;
  migration_target?: string;
  lp_burned_percent?: number;
  price_usd?: number;
  price_sol?: number;
  liquidity_usd?: number;
  volume_1h_usd?: number;
  volume_5m_usd?: number;
  market_cap_usd?: number;
  market_cap_sol?: number;
  market_cap_source?: string;
  market_cap_observed_at?: string;
  pair_created_at?: string | number;
  fdv_usd?: number;
  momentum_score?: number;
  risk_score?: number;
  risk_status?: string;
  flags_json?: string;
  unknowns_json?: string;
  evidence_json?: string;
  matched_narratives?: string;
  top10_holder_percent?: number;
  observed_at?: string;
  first_seen_at?: string;
  source?: string;
  raw_json?: string;
};

type Alert = {
  id: string;
  kind: string;
  subject_id: string;
  severity: "info" | "warning" | "critical";
  payload_json: string;
  created_at: string;
  delivered_at?: string | null;
};

type Narrative = {
  id: string;
  title: string;
  narrative_score: number;
  status: string;
  mentions_24h: number;
  sources_24h: number;
  last_seen_at: string;
};

type SocialEvent = {
  id: string;
  source: string;
  source_id: string;
  observed_at: string;
  url?: string;
  text_content: string;
  metrics_json?: string;
};

type Position = {
  id: string;
  mint: string;
  symbol?: string;
  name?: string;
  status: "open" | "closed";
  quantity: number;
  entry_value_usd: number;
  entry_price_usd: number;
  current_price_usd?: number;
  price_status?: "fresh" | "stale" | "unknown";
  current_value_usd?: number | null;
  unrealized_pnl_usd?: number | null;
  unrealized_pnl_pct?: number | null;
  total_pnl_usd?: number | null;
  realized_pnl_usd?: number;
};

type Portfolio = {
  id: string;
  name: string;
  cash_balance: number;
  starting_balance: number;
  total_equity_usd: number;
  equity_status?: "complete" | "partial";
  unrealized_pnl_usd: number;
  data_quality?: { stalePricePositions: number; unknownPricePositions: number; maxPriceAgeMinutes: number };
  realized_pnl_usd: number;
  win_rate_pct: number;
  total_trades: number;
  winning_trades: number;
  losing_trades: number;
  positions: Position[];
  trades: Array<{
    id: string;
    side: string;
    mint: string;
    symbol?: string;
    executed_at: string;
    simulated_price_usd: number;
    notional_usd: number;
    fees_usd: number;
  }>;
};

type OpportunityRecord = {
  id: string;
  mint: string;
  name?: string | null;
  symbol?: string | null;
  firstSeenAt?: string | null;
  marketCapUsd?: number | null;
  marketCapSol?: number | null;
  priceUsd?: number | null;
  liquidityUsd?: number | null;
  narrativeScore?: number | null;
  independentSources?: number | null;
  generatedAt: string;
  verdict: string;
  noTrade: boolean;
  riskScore?: number | null;
  momentumScore?: number | null;
  calibrationStatus?: string | null;
  assessment?: {
    scenarios?: Array<{ id: string; label: string; priceMultiple: number; note: string }>;
    positionSizing?: { recommendedUsd: number; maxLossUsd: number };
    blockers?: string[];
    warnings?: string[];
    limitations?: string[];
    dataQuality?: { observationAgeMinutes?: number | null; confidence?: string };
  } | null;
};

type ProviderHealth = {
  providerId: string;
  name: string;
  category: string;
  status: string;
  latencyMs?: number;
  details?: Record<string, unknown>;
};

type SplTokenBalance = {
  mint: string;
  rawAmount: string;
  decimals: number;
  tokenAccounts: number;
};

function addRawTokenAmounts(left: string, right: string): string {
  if (!/^\d+$/.test(left) || !/^\d+$/.test(right)) return "0";
  let carry = 0;
  let result = "";
  let i = left.length - 1;
  let j = right.length - 1;
  while (i >= 0 || j >= 0 || carry > 0) {
    const sum = (i >= 0 ? Number(left[i--]) : 0) + (j >= 0 ? Number(right[j--]) : 0) + carry;
    result = String(sum % 10) + result;
    carry = Math.floor(sum / 10);
  }
  return result.replace(/^0+(?=\d)/, "");
}

function compareRawTokenAmounts(left: string, right: string): number {
  const a = left.replace(/^0+(?=\d)/, "");
  const b = right.replace(/^0+(?=\d)/, "");
  if (a.length !== b.length) return a.length > b.length ? 1 : -1;
  return a === b ? 0 : a > b ? 1 : -1;
}

function formatRawTokenAmount(rawAmount: string, decimals: number): string {
  if (!/^\d+$/.test(rawAmount) || !Number.isInteger(decimals) || decimals < 0 || decimals > 30) return "Unavailable";
  if (decimals === 0) return rawAmount;
  const padded = rawAmount.padStart(decimals + 1, "0");
  const whole = padded.slice(0, -decimals);
  const fraction = padded.slice(-decimals).replace(/0+$/, "");
  return fraction ? whole + "." + fraction : whole;
}

type BreakoutSignal = {
  id: string;
  mint: string;
  symbol?: string;
  name?: string;
  signal_type: string;
  confidence: number;
  momentum_score: number;
  volume_acceleration_pct?: number;
  liquidity_growth_pct?: number;
  evidence: Record<string, unknown>;
  detected_at: string;
  price_usd?: number;
};

type BacktestRun = {
  id: string;
  name: string;
  total_trades: number;
  winning_trades: number;
  losing_trades: number;
  win_rate_pct: number;
  initial_capital_usd: number;
  ending_capital_usd: number;
  total_return_pct: number;
  max_drawdown_pct: number;
  profit_factor: number;
  summary: Record<string, number>;
};

type Overview = {
  mode: string;
  supportsLiveTrading: boolean;
  walletSupported: string;
  counts: {
    tokens: number;
    narratives: number;
    alertsToday: number;
    openPositions: number;
  };
  portfolio: {
    cash_balance: number;
    starting_balance: number;
    total_equity_usd: number;
  };
  tokens: Token[];
  recentRuns: Array<{ id: number; job_name: string; status: string; started_at: string; finished_at?: string }>;
  providers: Record<string, string>;
};

const API = process.env.NEXT_PUBLIC_RADAR_API_URL?.replace(/\/$/, "") || "";

const money = (n?: number | null) => {
  if (n == null || !Number.isFinite(Number(n))) return "—";
  const num = Number(n);
  if (num === 0) return "$0.00";
  const sign = num < 0 ? "-" : "";
  const abs = Math.abs(num);
  if (abs >= 1_000_000_000) return `${sign}$${(abs / 1_000_000_000).toFixed(2)}B`;
  if (abs >= 1_000_000) return `${sign}$${(abs / 1_000_000).toFixed(2)}M`;
  if (abs >= 10_000) return `${sign}$${abs.toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
  if (abs >= 1) return `${sign}$${abs.toFixed(2)}`;
  if (abs >= 0.0001) return `${sign}$${abs.toFixed(4)}`;
  return `${sign}$${abs.toFixed(8)}`;
};

const marketCapAge = (value?: string) => {
  if (!value) return "age unavailable";
  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp)) return "age unavailable";
  const minutes = Math.max(0, Math.floor((Date.now() - timestamp) / 60_000));
  const age = minutes < 1 ? "just updated" : minutes < 60 ? `${minutes}m ago` : `${Math.floor(minutes / 60)}h ago`;
  return minutes > 30 ? `STALE · ${age}` : age;
};

const usd = (n?: number | null) => {
  if (n == null || !Number.isFinite(Number(n))) return "—";
  const num = Number(n);
  const sign = num < 0 ? "-" : "";
  const abs = Math.abs(num);
  if (abs >= 1_000_000_000) return `${sign}$${(abs / 1_000_000_000).toFixed(2)}B`;
  if (abs >= 1_000_000) return `${sign}$${(abs / 1_000_000).toFixed(2)}M`;
  if (abs >= 10_000) return `${sign}$${abs.toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
  return `${sign}$${abs.toFixed(2)}`;
};

const compact = (n?: number | null) => {
  if (n == null || !Number.isFinite(Number(n))) return "—";
  const num = Number(n);
  if (num >= 1_000_000) return `${(num / 1_000_000).toFixed(2)}M`;
  if (num >= 1_000) return `${(num / 1_000).toFixed(1)}k`;
  return num.toString();
};

const parseList = (value?: string) => {
  try {
    const parsed = JSON.parse(value || "[]");
    return Array.isArray(parsed) ? parsed.filter(x => typeof x === "string") : [];
  } catch {
    return [];
  }
};

// Client-side authentication token support (configured via localStorage or environment)
function getStoredAuthSecret(): string {
  if (typeof window !== "undefined") return localStorage.getItem("radar_auth_secret") || "";
  return "";
}

function getStoredInternalSecret(): string {
  if (typeof window !== "undefined") return localStorage.getItem("radar_internal_secret") || "";
  return "";
}

async function apiRequest<T>(path: string, init?: RequestInit): Promise<T> {
  // An empty base uses the Next.js same-origin rewrite, which proxies /api to
  // RADAR_API_URL. A configured base talks to the Worker directly.
  const url = `${API}${path}`;
  const secret = getStoredAuthSecret();
  const internalSecret = getStoredInternalSecret();
  const headers: Record<string, string> = {
    "content-type": "application/json",
    ...(secret ? { "x-radar-secret": secret } : {}),
    ...(internalSecret ? { "x-radar-internal-secret": internalSecret } : {}),
    ...(init?.headers as Record<string, string> || {}),
  };

  // Attach idempotency key for non-idempotent state mutations
  if (init?.method && ["POST", "PUT", "DELETE"].includes(init.method.toUpperCase()) && !headers["x-idempotency-key"]) {
    headers["x-idempotency-key"] = `idemp-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
  }

  const response = await fetch(url, {
    ...init,
    headers,
    credentials: "include",
    cache: "no-store",
  });
  const contentType = response.headers.get("content-type") || "";
  const responseText = await response.text();
  let data: any;
  try {
    data = responseText ? JSON.parse(responseText) : null;
  } catch {
    const preview = responseText.replace(/\\s+/g, " ").slice(0, 180);
    if (contentType.includes("text/html") || /^<!doctype html|^<html/i.test(responseText.trim())) {
      throw new Error(`Radar API returned an HTML page instead of JSON (HTTP ${response.status}). Check NEXT_PUBLIC_RADAR_API_URL and the Cloudflare Worker route. Response: ${preview}`);
    }
    throw new Error(`Radar API returned invalid JSON (HTTP ${response.status}). Response: ${preview}`);
  }
  if (!response.ok) {
    const message = String(data?.error || `Request failed (${response.status})`);
    if (response.status === 401 && /radar credentials|admin authorization|internal or admin authorization/i.test(message)) {
      throw new Error("Operator access was rejected. In Settings → Operator Access, save the exact ADMIN_SECRET for paper trading, or the exact INTERNAL_WORKER_SECRET for manual scans, then use Verify Access. Cloudflare secrets and browser-saved credentials are separate.");
    }
    throw new Error(message);
  }
  return data as T;
}

export default function Home() {
  const [tradingMode, setTradingMode] = useState<"simulation" | "live">("simulation");
  const [tab, setTab] = useState<
    | "overview"
    | "discovery"
    | "launches"
    | "trending"
    | "opportunities"
    | "creators"
    | "wallets"
    | "narratives"
    | "risk"
    | "breakouts"
    | "paper"
    | "live_swap"
    | "portfolio"
    | "alerts"
    | "backtesting"
    | "providers"
    | "settings"
    | "performance"
    | "streaks"
    | "pnl"
    | "x_intel"
  >("overview");

  // State collections
  const [overview, setOverview] = useState<Overview | null>(null);
  const [streakSummary, setStreakSummary] = useState<any>(null);
  const [tokens, setTokens] = useState<Token[]>([]);
  const [alerts, setAlerts] = useState<Alert[]>([]);
  const [narratives, setNarratives] = useState<Narrative[]>([]);
  const [socialEvents, setSocialEvents] = useState<SocialEvent[]>([]);
  const [portfolio, setPortfolio] = useState<Portfolio | null>(null);
  const [providersHealth, setProvidersHealth] = useState<ProviderHealth[]>([]);
  const providerHealthRefreshAtRef = useRef(0);
  const providerHealthCacheRef = useRef<ProviderHealth[]>([]);
  const refreshInFlightRef = useRef(false);
  const [breakoutSignals, setBreakoutSignals] = useState<BreakoutSignal[]>([]);
  const [backtestRuns, setBacktestRuns] = useState<BacktestRun[]>([]);
  const [discoveryCandidates, setDiscoveryCandidates] = useState<any[]>([]);
  const [discoverySources, setDiscoverySources] = useState<any[]>([]);
  const [narrativeAssessments, setNarrativeAssessments] = useState<any[]>([]);
  const [emergingNarratives, setEmergingNarratives] = useState<any[]>([]);

  // Filtering & Search
  const [search, setSearch] = useState("");
  const [launchpadFilter, setLaunchpadFilter] = useState<string>("all");
  const [riskFilter, setRiskFilter] = useState<string>("all");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [apiConnected, setApiConnected] = useState(false);
  const [message, setMessage] = useState("");

  // Token Inspector Modal
  const [inspectedToken, setInspectedToken] = useState<Token | null>(null);
  const [tokenDetail, setTokenDetail] = useState<{
    history?: Array<{ observed_at: string; price_usd: number }>;
    risk?: {
      flags: string[];
      unknowns: string[];
      factors?: Array<{ id?: string; label?: string; impact?: number; category?: string; direction?: string }>;
      coverage?: { knownChecks?: number; totalChecks?: number; pct?: number; confidence?: string } | null;
      evidence: Record<string, unknown>;
    };
    narratives?: Array<{ title: string; match_score: number }>;
  } | null>(null);
  const [tokenHolders, setTokenHolders] = useState<any[]>([]);

  // Wallet Intelligence View State
  const [targetWallet, setTargetWallet] = useState("");
  const [walletHistoryData, setWalletHistoryData] = useState<{
    wallet?: any;
    tokensInvolved?: any[];
    relationships?: any[];
    tokenTransfers?: Array<{ mint: string; signature: string; rawDelta: string; decimals: number; uiDelta: number; direction: string; observedAt: string }>;
    nativeTransfers?: Array<{ signature: string; counterparty: string; lamports: string; direction: string; observedAt: string; lamportsExact: boolean }>;
    coverage?: { activityRows: number; holderSnapshotRows: number; creatorLaunchRows: number; tokenTransferRows: number; nativeTransferRows: number; note: string };
    pagination?: { limit: number; offset: number; returned: number; hasMore: boolean; nextOffset: number | null };
  } | null>(null);
  const [walletSearchBusy, setWalletSearchBusy] = useState(false);
  const [walletBackfillBusy, setWalletBackfillBusy] = useState(false);
  const [walletBackfillSummary, setWalletBackfillSummary] = useState<any>(null);
  const [creatorAddressQuery, setCreatorAddressQuery] = useState("");
  const [creatorDirectory, setCreatorDirectory] = useState<any[]>([]);
  const [creatorTraceBusy, setCreatorTraceBusy] = useState(false);
  const [creatorData, setCreatorData] = useState<any>(null);
  const [creatorBusy, setCreatorBusy] = useState(false);
  const [tokenCreator, setTokenCreator] = useState<any>(null);
  const [tokenOpportunity, setTokenOpportunity] = useState<any>(null);
  const [opportunities, setOpportunities] = useState<OpportunityRecord[]>([]);

  // Paper Trade Form
  const [buyMint, setBuyMint] = useState("");
  const [buyUsd, setBuyUsd] = useState("10");
  const [resetAmount, setResetAmount] = useState("100");
  const [paperSessions, setPaperSessions] = useState<any[]>([]);
  const [activeSession, setActiveSession] = useState("default");
  const activeSessionRef = useRef(activeSession);
  activeSessionRef.current = activeSession;
  const portfolioGenerationRef = useRef(0);
  const paperOrderLockRef = useRef(false);
  const paperOrderKeysRef = useRef(new Map<string, string>());
  const [newSessionName, setNewSessionName] = useState("");
  const [showResetModal, setShowResetModal] = useState(false);

  // Live Phantom & Jupiter Swap State
  const [phantomAddress, setPhantomAddress] = useState<string | null>(null);
  const [walletProviderName, setWalletProviderName] = useState<string | null>(null);
  const [solBalance, setSolBalance] = useState<number | null>(null);
  const [splBalances, setSplBalances] = useState<SplTokenBalance[]>([]);
  const [walletBalancesBusy, setWalletBalancesBusy] = useState(false);
  const [walletBalancesNotice, setWalletBalancesNotice] = useState("");
  const [liveSwapMint, setLiveSwapMint] = useState("");
  const [liveSwapAmount, setLiveSwapAmount] = useState("0.1");
  const [liveSwapDirection, setLiveSwapDirection] = useState<"buy" | "sell">("buy");
  const [liveQuote, setLiveQuote] = useState<any>(null);
  const [quoteBusy, setQuoteBusy] = useState(false);
  const [swapExecuting, setSwapExecuting] = useState(false);
  const [txSignature, setTxSignature] = useState<string | null>(null);
  const [txStatus, setTxStatus] = useState<string | null>(null);
  // Generation invalidates asynchronous wallet work after account changes/disconnects.
  const walletGuardRef = useRef<WalletOperationGuard | null>(null);
  if (!walletGuardRef.current) walletGuardRef.current = new WalletOperationGuard();
  const walletProviderRef = useRef<any>(null);
  const walletAccountHandlerRef = useRef<((publicKey: any) => void) | null>(null);

  // Backtest Strategy Form
  const [btName, setBtName] = useState("Momentum Surge Strategy");
  const [btMinMom, setBtMinMom] = useState(70);
  const [btMaxRisk, setBtMaxRisk] = useState(50);
  const [btTakeProfit, setBtTakeProfit] = useState(50);
  const [btStopLoss, setBtStopLoss] = useState(-20);
  const [btHoldingHours, setBtHoldingHours] = useState(24);
  const [btTradeSize, setBtTradeSize] = useState(100);
  const [btCapital, setBtCapital] = useState(1000);
  const [btBusy, setBtBusy] = useState(false);

  // Settings & Responsive Sidebar State
  const [customRpcUrl, setCustomRpcUrl] = useState("https://solana-rpc.publicnode.com");
  const [authSecretInput, setAuthSecretInput] = useState("");
  const [internalSecretInput, setInternalSecretInput] = useState("");
  const [operatorAccessVerified, setOperatorAccessVerified] = useState(false);
  const [internalAccessVerified, setInternalAccessVerified] = useState(false);
  const [slippageToleranceBps, setSlippageToleranceBps] = useState(50);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);
  const [spotifyClientId, setSpotifyClientId] = useState(process.env.NEXT_PUBLIC_SPOTIFY_CLIENT_ID || "");
  const [envStatusData, setEnvStatusData] = useState<any>(null);

  const refresh = useCallback(async () => {
    if (refreshInFlightRef.current) return;
    const sessionAtStart = activeSession;
    refreshInFlightRef.current = true;
    try {
      // Confirm the API itself before loading optional dashboard resources. A
      // successful fallback/empty response must never masquerade as connectivity.
      const health = await apiRequest<{ ok: boolean }>("/health");
      if (!health?.ok) throw new Error("Radar API health check returned an unhealthy response");
      setApiConnected(true);
      const shouldRefreshProviderHealth = Date.now() - providerHealthRefreshAtRef.current >= 5 * 60_000;
      const [o, t, a, n, p, f, pr, bks, bts, dc, ds, en, narrativeResearch, performanceData, opportunityData, creatorsData, sessionsData] = await Promise.all([
        apiRequest<Overview>("/api/status").catch(() => null),
        apiRequest<Token[]>("/api/tokens").catch(() => []),
        apiRequest<Alert[]>("/api/alerts").catch(() => []),
        apiRequest<Narrative[]>("/api/narratives").catch(() => []),
        apiRequest<Portfolio>(`/api/portfolio?sessionId=${encodeURIComponent(activeSession)}`).catch(() => null),
        apiRequest<SocialEvent[]>("/api/social/feed").catch(() => []),
        shouldRefreshProviderHealth
          ? apiRequest<ProviderHealth[]>("/api/providers").catch(() => null)
          : Promise.resolve(providerHealthCacheRef.current),
        apiRequest<BreakoutSignal[]>("/api/breakouts").catch(() => []),
        apiRequest<BacktestRun[]>("/api/backtest/runs").catch(() => []),
        apiRequest<any[]>("/api/discovery/candidates").catch(() => []),
        apiRequest<any[]>("/api/discovery/sources").catch(() => []),
        apiRequest<any[]>("/api/discovery/narratives").catch(() => []),
        apiRequest<any[]>("/api/discovery/narrative-assessments").catch(() => []),
        apiRequest<any>("/api/performance").catch(() => null),
        apiRequest<OpportunityRecord[]>("/api/opportunities?limit=25").catch(() => []),
        apiRequest<any[]>("/api/creators?limit=25").catch(() => []),
        apiRequest<any[]>("/api/paper/sessions").catch(() => []),
      ]);
      if (sessionAtStart !== activeSessionRef.current) return;
      if (o) setOverview(o);
      setTokens(t);
      setAlerts(a);
      setNarratives(n);
      setPortfolio(p);
      setSocialEvents(f);
      if (pr) {
        setProvidersHealth(pr);
        providerHealthCacheRef.current = pr;
        if (shouldRefreshProviderHealth) providerHealthRefreshAtRef.current = Date.now();
      }
      setBreakoutSignals(bks);
      setBacktestRuns(bts);
      setDiscoveryCandidates(dc);
      setDiscoverySources(ds);
      setEmergingNarratives(en);
      setNarrativeAssessments(narrativeResearch);
      if (performanceData) setStreakSummary(performanceData);
      setOpportunities(opportunityData);
      setCreatorDirectory(creatorsData);
      setPaperSessions(sessionsData);
      setError("");
    } catch (e) {
      setApiConnected(false);
      setError(e instanceof Error ? e.message : "Unable to reach Radar API");
    } finally {
      refreshInFlightRef.current = false;
    }
  }, [activeSession]);

  useEffect(() => {
    const generation = ++portfolioGenerationRef.current;
    setPortfolio(null);
    void apiRequest<Portfolio>(`/api/portfolio?sessionId=${encodeURIComponent(activeSession)}`)
      .then(result => {
        if (generation === portfolioGenerationRef.current && activeSessionRef.current === activeSession) {
          setPortfolio(result);
        }
      })
      .catch(cause => {
        if (generation === portfolioGenerationRef.current && activeSessionRef.current === activeSession) {
          setError(cause instanceof Error ? cause.message : "Could not load the selected paper session.");
        }
      });
    return () => {
      if (generation === portfolioGenerationRef.current) portfolioGenerationRef.current += 1;
    };
  }, [activeSession]);

  useEffect(() => {
    const savedSpotifyClientId = window.localStorage.getItem("radar_spotify_client_id");
    const configuredSpotifyClientId = process.env.NEXT_PUBLIC_SPOTIFY_CLIENT_ID || "";
    setSpotifyClientId(savedSpotifyClientId || configuredSpotifyClientId);
    const savedOperatorSecret = window.localStorage.getItem("radar_auth_secret") || "";
    const savedInternalSecret = window.localStorage.getItem("radar_internal_secret") || "";
    setAuthSecretInput(savedOperatorSecret);
    setInternalSecretInput(savedInternalSecret);
    if (savedOperatorSecret) {
      void apiRequest<{ ok: boolean }>("/api/operator/verify")
        .then(() => setOperatorAccessVerified(true))
        .catch(() => setOperatorAccessVerified(false));
    }
    if (savedInternalSecret) {
      void apiRequest<{ ok: boolean }>("/api/operator/verify-internal")
        .then(() => setInternalAccessVerified(true))
        .catch(() => setInternalAccessVerified(false));
    }
  }, []);

  useEffect(() => {
    void refresh();
    void apiRequest("/api/activity/record", { method: "POST", body: JSON.stringify({ activityType: "login" }) })
      .catch(() => {});
    // Refresh less aggressively and stop polling while the tab is hidden.
    // The live PumpPortal stream and scheduled scanner continue independently.
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") void refresh();
    }, 60_000);
    return () => clearInterval(timer);
  }, [refresh]);

  // Connect one explicitly selected injected wallet. The wallet itself controls account selection.
  async function connectWallet(walletId = "phantom") {
    const selected = getInjectedSolanaWallets().find(wallet => wallet.id === walletId);
    if (!selected) { setError("That wallet is not available in this browser session. Open Radar inside the wallet app browser and try again."); return; }
    const { provider, name } = selected;
    const generation = walletGuardRef.current!.invalidate();
    try {
      const response: any = await provider.connect();
      if (generation !== walletGuardRef.current!.generation) return;
      const address = getSolanaAddress(response?.publicKey || provider.publicKey);
      if (!address) throw new Error("The wallet did not return a valid Solana account.");
      const previousProvider = walletProviderRef.current, previousHandler = walletAccountHandlerRef.current;
      if (previousProvider && previousHandler) {
        removeWalletListener(previousProvider, "accountChanged", previousHandler);
        removeWalletListener(previousProvider, "disconnect", previousHandler);
      }
      walletProviderRef.current = provider; setWalletProviderName(name);
      const accountChanged = (publicKey: any) => {
        const nextGeneration = walletGuardRef.current!.invalidate();
        setLiveQuote(null); setTxSignature(null); setTxStatus(null);
        setSplBalances([]); setSolBalance(null); setWalletBalancesBusy(false); setWalletBalancesNotice("");
        const nextAddress = getSolanaAddress(publicKey);
        if (!nextAddress) {
          const active = walletProviderRef.current;
          if (active) {
            removeWalletListener(active, "accountChanged", accountChanged);
            removeWalletListener(active, "disconnect", accountChanged);
          }
          walletProviderRef.current = null; walletAccountHandlerRef.current = null;
          setPhantomAddress(null); setWalletProviderName(null);
          setMessage("Wallet disconnected or account access revoked."); return;
        }
        setPhantomAddress(nextAddress);
        void fetchWalletBalances(nextAddress, nextGeneration);
      };
      walletAccountHandlerRef.current = accountChanged;
      provider.on?.("accountChanged", accountChanged); provider.on?.("disconnect", accountChanged);
      setLiveQuote(null); setTxSignature(null); setTxStatus(null); setSplBalances([]); setSolBalance(null);
      setPhantomAddress(address);
      await fetchWalletBalances(address, generation);
      if (generation === walletGuardRef.current!.generation) {
        setMessage("Connected " + name + ": " + address.slice(0, 4) + "..." + address.slice(-4));
      }
    } catch (cause) {
      if (generation === walletGuardRef.current!.generation) setError(cause instanceof Error ? cause.message : "Wallet connection failed");
    }
  }
  async function connectPhantom() { await connectWallet("phantom"); }

  async function fetchWalletBalances(addr: string, generation = walletGuardRef.current!.generation) {
    const activeProvider = walletProviderRef.current;
    if (!addr || !activeProvider || getSolanaAddress(activeProvider.publicKey) !== addr) return;
    setWalletBalancesBusy(true); setWalletBalancesNotice("");
    const rpcUrl = customRpcUrl || "https://solana-rpc.publicnode.com";
    const rpc = async (method: string, params: unknown[]) => {
      const response = await fetch(rpcUrl, { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
      if (!response.ok) throw new Error("Balance RPC failed (" + response.status + ")");
      const payload: any = await response.json();
      if (payload?.error) throw new Error(payload.error.message || "Balance RPC returned an error");
      return payload?.result;
    };
    const tokenPrograms = ["TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA", "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb"];
    try {
      const [solResult, legacyResult, token2022Result] = await Promise.allSettled([
        rpc("getBalance", [addr, { commitment: "confirmed" }]),
        rpc("getTokenAccountsByOwner", [addr, { programId: tokenPrograms[0] }, { encoding: "jsonParsed", commitment: "confirmed" }]),
        rpc("getTokenAccountsByOwner", [addr, { programId: tokenPrograms[1] }, { encoding: "jsonParsed", commitment: "confirmed" }]),
      ]);
      if (generation !== walletGuardRef.current!.generation || walletProviderRef.current !== activeProvider ||
          getSolanaAddress(activeProvider.publicKey) !== addr) return;
      setSolBalance(solResult.status === "fulfilled" && solResult.value?.value != null ? Number(solResult.value.value) / 1_000_000_000 : null);
      const successful = [legacyResult, token2022Result].filter(result => result.status === "fulfilled");
      const balances = new Map<string, { raw: string; decimals: number; tokenAccounts: number }>();
      for (const result of successful) {
        if (result.status !== "fulfilled") continue;
        for (const account of result.value?.value || []) {
          const info = account?.account?.data?.parsed?.info, amount = info?.tokenAmount;
          if (!info?.mint || amount?.amount == null) continue;
          const raw = String(amount.amount), decimals = Number(amount.decimals);
          if (!/^\d+$/.test(raw) || /^0+$/.test(raw) || !Number.isInteger(decimals) || decimals < 0 || decimals > 30) continue;
          const existing = balances.get(info.mint);
          balances.set(info.mint, { raw: addRawTokenAmounts(existing?.raw || "0", raw), decimals, tokenAccounts: (existing?.tokenAccounts || 0) + 1 });
        }
      }
      setSplBalances(Array.from(balances.entries()).map(([mint, value]) => ({
        mint, rawAmount: value.raw, decimals: value.decimals, tokenAccounts: value.tokenAccounts,
      })).sort((a, b) => {
        const comparison = compareRawTokenAmounts(a.rawAmount, b.rawAmount);
        return comparison === 0 ? a.mint.localeCompare(b.mint) : comparison > 0 ? -1 : 1;
      }));
      if (successful.length === 0) setWalletBalancesNotice("SPL balances could not be read from this RPC endpoint.");
      else if (successful.length === 1) setWalletBalancesNotice("Partial SPL response: one token program could not be read.");
      else if (solResult.status === "rejected") setWalletBalancesNotice("SPL balances loaded, but the SOL balance request failed.");
    } catch (cause) {
      if (generation === walletGuardRef.current!.generation && walletProviderRef.current === activeProvider &&
          getSolanaAddress(activeProvider.publicKey) === addr) setWalletBalancesNotice(cause instanceof Error ? cause.message : "Unable to refresh wallet balances.");
    } finally {
      if (generation === walletGuardRef.current!.generation && walletProviderRef.current === activeProvider &&
          getSolanaAddress(activeProvider.publicKey) === addr) setWalletBalancesBusy(false);
    }
  }

  function disconnectPhantom() {
    walletGuardRef.current!.invalidate();
    const provider = walletProviderRef.current, handler = walletAccountHandlerRef.current;
    if (provider && handler) {
      removeWalletListener(provider, "accountChanged", handler); removeWalletListener(provider, "disconnect", handler);
    }
    walletProviderRef.current = null; walletAccountHandlerRef.current = null;
    try { void provider?.disconnect?.(); } catch {}
    setPhantomAddress(null); setWalletProviderName(null); setSolBalance(null); setSplBalances([]);
    setWalletBalancesNotice(""); setWalletBalancesBusy(false); setLiveQuote(null); setTxSignature(null); setTxStatus(null);
    setMessage("Wallet disconnected");
  }

  useEffect(() => () => {
    walletGuardRef.current!.invalidate();
    const provider = walletProviderRef.current, handler = walletAccountHandlerRef.current;
    if (provider && handler) {
      removeWalletListener(provider, "accountChanged", handler); removeWalletListener(provider, "disconnect", handler);
    }
    walletProviderRef.current = null; walletAccountHandlerRef.current = null;
  }, []);

  async function action(label: string, fn: () => Promise<unknown>) {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const result = await fn();
      setMessage(label);
      await refresh();
      return result;
    } catch (e) {
      setError(e instanceof Error ? e.message : "Action failed");
    } finally {
      setBusy(false);
    }
  }

  async function verifyOperatorAccess() {
    setBusy(true);
    setError("");
    setMessage("");
    setOperatorAccessVerified(false);
    setInternalAccessVerified(false);
    if (typeof window !== "undefined") {
      if (authSecretInput.trim()) localStorage.setItem("radar_auth_secret", authSecretInput.trim());
      else localStorage.removeItem("radar_auth_secret");
      if (internalSecretInput.trim()) localStorage.setItem("radar_internal_secret", internalSecretInput.trim());
      else localStorage.removeItem("radar_internal_secret");
    }
    try {
      const [adminResult, internalResult] = await Promise.allSettled([
        authSecretInput.trim() ? apiRequest<{ ok: boolean }>("/api/operator/verify") : Promise.reject(new Error("ADMIN_SECRET not entered")),
        internalSecretInput.trim() ? apiRequest<{ ok: boolean }>("/api/operator/verify-internal") : Promise.reject(new Error("INTERNAL_WORKER_SECRET not entered")),
      ]);
      const adminOk = adminResult.status === "fulfilled";
      const internalOk = internalResult.status === "fulfilled";
      setOperatorAccessVerified(adminOk);
      setInternalAccessVerified(internalOk);
      if (adminOk && internalOk) setMessage("Both credentials verified. Paper trading and manual scanner triggers are authorized.");
      else if (adminOk) setMessage("ADMIN_SECRET verified. Paper trading and manual scanner triggers are authorized.");
      else if (internalOk) setMessage("INTERNAL_WORKER_SECRET verified for manual scans. Add the ADMIN_SECRET to enable paper trading.");
      else throw new Error("Neither credential was accepted. Check the exact Cloudflare Worker secret values, save them here, and verify again.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Operator access verification failed");
    } finally {
      setBusy(false);
    }
  }

  async function scanMarket() {
    const r: any = await action("Market discovery scan finished", () =>
      apiRequest("/api/scan", { method: "POST", body: "{}" })
    );
    if (!r) return;
    if (r.status === "error") {
      const detail = Array.isArray(r.errors) ? r.errors.filter(Boolean).join("; ") : "";
      setError(r.message || detail || "Market scan failed without a provider response.");
      setMessage("");
      return;
    }
    if (r.status === "skipped") {
      setMessage(r.reason || "Market scan skipped because another scan is still running.");
      return;
    }
    const summary = r.message || `Market scan ${r.status || "finished"}: ${Number(r.saved) || 0} token snapshots saved.`;
    const providerErrors = Array.isArray(r.errors) ? r.errors.filter(Boolean) : [];
    setMessage(providerErrors.length ? `${summary} Issues: ${providerErrors.join("; ")}` : summary);
  }

  async function researchNarratives() {
    const result: any = await action("Public narrative research finished", () =>
      apiRequest("/api/discovery/narrative-research", { method: "POST", body: "{}" })
    );
    if (!result) return;
    const rows = await apiRequest<any[]>("/api/discovery/narrative-assessments").catch(() => []);
    setNarrativeAssessments(rows);
    setMessage("Narrative research finished: " + (result.researched || 0) + " candidate(s), " + (result.aiAssessed || 0) + " AI-assessed, " + (result.heuristicFallbacks || 0) + " evidence-only fallback(s).");
  }

  async function scanSocials() {
    const r: any = await action("Social intelligence scan finished", () =>
      apiRequest("/api/social/scan", { method: "POST", body: "{}" })
    );
    if (r?.totalObservations != null) {
      setMessage(`Social scan complete: ${r.totalObservations} events analyzed, ${r.matches || 0} narrative hits`);
    }
  }

  async function scanBreakouts() {
    const r: any = await action("Breakout signal detection scan finished", () =>
      apiRequest("/api/breakouts/scan", { method: "POST", body: "{}" })
    );
    if (Array.isArray(r)) setMessage(`Breakout scan complete: ${r.length} active breakout signals detected`);
  }

  async function runPaperOrder(path: "/api/paper/buy" | "/api/paper/sell", label: string, body: Record<string, unknown>) {
    if (paperOrderLockRef.current) return;
    paperOrderLockRef.current = true;
    const payload = JSON.stringify(body);
    const identity = `${path}:${payload}`;
    let key = paperOrderKeysRef.current.get(identity);
    if (!key) {
      key = crypto.randomUUID();
      paperOrderKeysRef.current.set(identity, key);
    }
    try {
      const result = await action(label, () =>
        apiRequest(path, {
          method: "POST",
          headers: { "x-idempotency-key": key! },
          body: payload,
        })
      );
      if (result) {
        paperOrderKeysRef.current.delete(identity);
        try {
          const refreshed = await apiRequest<Portfolio>(`/api/portfolio?sessionId=${encodeURIComponent(activeSession)}`);
          if (activeSessionRef.current === activeSession) setPortfolio(refreshed);
        } catch {
          setError("Paper order executed, but the portfolio refresh failed. Use Refresh to reload the ledger.");
        }
      }
      return result;
    } finally {
      paperOrderLockRef.current = false;
    }
  }

  async function paperBuy() {
    const amount = Number(buyUsd);
    if (!Number.isFinite(amount) || amount < 0.01) {
      setError("Enter a valid paper buy amount of at least $0.01.");
      return;
    }
    await runPaperOrder("/api/paper/buy", "Paper buy order executed", {
      mint: buyMint.trim(), usd: amount, slippageBps: slippageToleranceBps, sessionId: activeSession,
    });
  }

  async function paperSell(positionId: string, portion = 1) {
    await runPaperOrder("/api/paper/sell", portion < 1 ? `Paper partial exit (${Math.round(portion * 100)}%) executed` : "Paper sell order executed", {
      positionId, slippageBps: slippageToleranceBps, portion, sessionId: activeSession,
    });
  }

  async function createPaperSession() {
    const id = newSessionName.trim().toLowerCase().replace(/[^a-z0-9_-]+/g, "-");
    if (id.length < 8) {
      setError("Session ID must be at least 8 characters using letters, digits, hyphens or underscores.");
      return;
    }
    const created = await action("Independent paper session created", () =>
      apiRequest<any>("/api/paper/sessions", {
        method: "POST",
        body: JSON.stringify({ sessionId: id, name: newSessionName.trim(), startingBalance: Number(resetAmount) || 100 }),
      })
    );
    if (created) {
      setNewSessionName("");
      setActiveSession(id);
    }
  }

  async function resetBankroll() {
    await action(`Portfolio reset to $${resetAmount}`, () =>
      apiRequest("/api/portfolio/reset", {
        method: "POST",
        body: JSON.stringify({ startingBalance: Number(resetAmount), sessionId: activeSession }),
      })
    );
    setShowResetModal(false);
  }

  async function inspectToken(t: Token) {
    setInspectedToken(t);
    setTokenDetail(null);
    setTokenHolders([]);
    setTokenCreator(null);
    setTokenOpportunity(null);
    try {
      const [detail, holdersRes, creatorRes, opportunityRes] = await Promise.all([
        apiRequest<any>(`/api/tokens/${t.mint}`),
        apiRequest<any>(`/api/tokens/${t.mint}/holders`).catch(() => ({ topHolders: [] })),
        apiRequest<any>(`/api/tokens/${t.mint}/creator`).catch(() => null),
        apiRequest<any>(`/api/tokens/${t.mint}/opportunity`).catch(() => null),
      ]);
      setTokenDetail(detail);
      const snapshot = detail.latestSnapshot || {};
      setInspectedToken(prev => ({
        ...(prev || t),
        ...(detail.token || {}),
        price_usd: snapshot.price_usd ?? prev?.price_usd,
        price_sol: snapshot.price_sol ?? prev?.price_sol,
        liquidity_usd: snapshot.liquidity_usd ?? prev?.liquidity_usd,
        volume_1h_usd: snapshot.volume_1h_usd ?? prev?.volume_1h_usd,
        volume_5m_usd: snapshot.volume_5m_usd ?? prev?.volume_5m_usd,
        market_cap_usd: snapshot.market_cap_usd ?? prev?.market_cap_usd,
        fdv_usd: snapshot.fdv_usd ?? prev?.fdv_usd,
        momentum_score: snapshot.momentum_score ?? prev?.momentum_score,
        risk_score: detail.risk?.risk_score ?? prev?.risk_score,
        risk_status: detail.risk?.status ?? prev?.risk_status,
      }));
      setTokenHolders(holdersRes.topHolders || []);
      setTokenCreator(creatorRes);
      setTokenOpportunity(opportunityRes);
    } catch {
      setTokenDetail({
        risk: {
          flags: parseList(t.flags_json),
          unknowns: parseList(t.unknowns_json),
          evidence: {},
        },
      });
    }
  }

  async function searchWalletHistory() {
    if (!targetWallet.trim()) return;
    setWalletSearchBusy(true);
    try {
      const data = await apiRequest<any>(`/api/wallets/${targetWallet.trim()}`);
      setWalletHistoryData(data);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to fetch wallet intelligence");
    } finally {
      setWalletSearchBusy(false);
    }
  }

  async function backfillWalletHistory() {
    const address = targetWallet.trim();
    if (!address) return;
    setWalletBackfillBusy(true);
    setWalletBackfillSummary(null);
    setError("");
    try {
      const result = await apiRequest<any>(`/api/wallets/${address}/backfill`, {
        method: "POST",
        body: JSON.stringify({ maxPages: 2, pageSize: 25, maxTransactions: 50 }),
      });
      setWalletBackfillSummary(result);
      await searchWalletHistory();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Wallet history backfill failed");
    } finally {
      setWalletBackfillBusy(false);
    }
  }

  async function searchCreator(addressOverride?: string) {
    const target = (addressOverride || creatorAddressQuery).trim();
    if (!target) return;
    setCreatorAddressQuery(target);
    setCreatorBusy(true);
    setError("");
    try {
      const data = await apiRequest<any>(`/api/creators/${target}`);
      setCreatorData(data);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Creator not found in radar records");
      setCreatorData(null);
    } finally {
      setCreatorBusy(false);
    }
  }

  async function traceCreatorFunding() {
    const target = creatorAddressQuery.trim();
    if (!target) return;
    setCreatorTraceBusy(true);
    setError("");
    try {
      const data = await apiRequest<any>(`/api/creators/${target}/trace`, {
        method: "POST",
        body: JSON.stringify({ maxDepth: 1, maxWallets: 6 }),
      });
      setCreatorData((prev: any) => ({
        ...(prev || {}),
        ...data,
        fundingEdges: data.funding?.edges || [],
      }));
      setMessage(`Funding trace complete: ${data.funding?.edges?.length || 0} confirmed inbound transfer(s)`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Funding trace failed");
    } finally {
      setCreatorTraceBusy(false);
    }
  }

  // Get Jupiter Swap Quote
  async function fetchJupiterQuote(tokenMint: string, amount: string | number, direction: "buy" | "sell" = liveSwapDirection) {
    setQuoteBusy(true);
    setLiveQuote(null);
    setError("");
    try {
      const amountText = String(amount).trim();
      if (!Number.isFinite(Number(amountText)) || Number(amountText) <= 0) throw new Error("Enter a positive swap amount.");
      const tokenInfo = await apiRequest<{ decimals: number }>(`/api/tokens/${encodeURIComponent(tokenMint)}/decimals`);
      const inputMint = direction === "buy" ? "So11111111111111111111111111111111111111112" : tokenMint;
      const outputMint = direction === "buy" ? tokenMint : "So11111111111111111111111111111111111111112";
      const inputDecimals = direction === "buy" ? 9 : tokenInfo.decimals;
      const outputDecimals = direction === "buy" ? tokenInfo.decimals : 9;
      const baseUnits = decimalToBaseUnits(amountText, inputDecimals);
      const quote = await apiRequest<any>(
        `/api/swap/quote?inputMint=${encodeURIComponent(inputMint)}&outputMint=${encodeURIComponent(outputMint)}&amount=${baseUnits}&slippageBps=${slippageToleranceBps}`
      );
      setLiveQuote({
        ...quote, inputMint, outputMint, inputDecimals, outputDecimals, decimals: outputDecimals, direction,
        request: { tokenMint, amount: amountText, slippageBps: slippageToleranceBps },
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to fetch Jupiter swap quote");
      setLiveQuote(null);
    } finally {
      setQuoteBusy(false);
    }
  }

  // Execute Direct in-dashboard Swap with Phantom
  async function executeDirectSwap() {
    if (!phantomAddress || !liveQuote || !liveSwapMint) return;
    const signerAddress = phantomAddress;
    const signerOperation = walletGuardRef.current!.captureSigner(signerAddress);
    const operationGeneration = signerOperation.generation;
    const quote = liveQuote;
    const inputAmount = Number(liveSwapAmount);
    if (
      quote.request?.tokenMint !== liveSwapMint.trim() ||
      quote.request?.amount !== String(liveSwapAmount).trim() ||
      quote.request?.slippageBps !== slippageToleranceBps
    ) {
      setLiveQuote(null);
      setError("The quote no longer matches the current token, amount or slippage. Request a fresh quote before signing.");
      return;
    }
    const operationSlippageBps = slippageToleranceBps;
    const provider = walletProviderRef.current || (window as any).phantom?.solana || (window as any).solana;
    if (!provider || !provider.publicKey || provider.publicKey.toString() !== signerAddress) {
      setError("The connected Phantom account changed. Reconnect the intended wallet and request a fresh quote.");
      setLiveQuote(null);
      return;
    }

    if (!walletGuardRef.current!.beginSigning()) return;
    setSwapExecuting(true);
    setError("");
    setMessage("Building and simulating the unsigned swap transaction...");
    let broadcastSignature: string | null = null;
    try {
      const {
        swapTransaction,
        lastValidBlockHeight,
        prioritizationFeeLamports,
        computeUnitLimit,
      } = await apiRequest<{
        swapTransaction: string;
        lastValidBlockHeight: number;
        prioritizationFeeLamports: number | null;
        computeUnitLimit: number | null;
      }>(
        "/api/swap/transaction",
        {
          method: "POST",
          body: JSON.stringify({
            quoteResponse: quote,
            userPublicKey: signerAddress,
            prioritizationFeeLamports: "auto",
          }),
        }
      );

      const simulation = await apiRequest<{ ok: boolean; unitsConsumed: number | null }>(
        "/api/swap/simulate",
        { method: "POST", body: JSON.stringify({ swapTransaction }) }
      );
      if (!simulation.ok) throw new Error("Solana simulation failed; transaction was not sent to the wallet.");
      const swapTransactionBuf = Uint8Array.from(atob(swapTransaction), c => c.charCodeAt(0));
      const transaction = VersionedTransaction.deserialize(swapTransactionBuf);

      // Re-check the signer immediately before opening Phantom's signing prompt.
      if (
        !walletProviderRef.current ||
        !walletGuardRef.current!.isSignerCurrent(signerOperation, walletProviderRef.current.publicKey?.toString())
      ) {
        throw new Error("Phantom account changed before signing. The transaction was not submitted; request a fresh quote.");
      }

      setMessage(`Preflight passed · ${simulation.unitsConsumed ?? "—"} compute units · priority fee ${prioritizationFeeLamports == null ? "provider estimate unavailable" : `${prioritizationFeeLamports.toLocaleString()} lamports`} · compute limit ${computeUnitLimit ?? "provider default"}. Review and approve in ${walletProviderName || "your wallet"}.`);
      const { signature } = await provider.signAndSendTransaction(transaction);
      broadcastSignature = signature;

      if (operationGeneration === walletGuardRef.current!.generation) {
        setTxSignature(signature);
        setTxStatus("confirming");
        setMessage(`Transaction broadcast! Signature: ${signature.slice(0, 8)}... Tracking on-chain confirmation...`);
      }

      const quotedOutputAmount = Number(quote.outAmount) / (10 ** quote.outputDecimals);
      if (!Number.isFinite(quotedOutputAmount) || quotedOutputAmount <= 0) {
        throw new Error("Jupiter returned an invalid output amount; transaction was broadcast but could not be safely recorded.");
      }

      // Persist against the signer captured before the signing request, never a later account.
      await apiRequest("/api/swap/track", {
        method: "POST",
        body: JSON.stringify({
          signature,
          walletAddress: signerAddress,
          inputMint: quote.inputMint,
          outputMint: quote.outputMint,
          inputAmount,
          outputAmount: quotedOutputAmount,
          slippageBps: operationSlippageBps,
          priceImpactPct: quote.priceImpactPct,
          routePlan: quote.routePlan,
          lastValidBlockHeight,
          priorityFeeLamports: prioritizationFeeLamports,
        }),
        headers: { "x-idempotency-key": `live-swap-track-${signature}` },
      });

      let confirmationResolved = false;
      for (let i = 0; i < 20; i++) {
        await new Promise(r => setTimeout(r, 2000));
        const statusRes = await apiRequest<any>(`/api/swap/status/${signature}`);
        if (statusRes.status === "confirmed") {
          if (operationGeneration === walletGuardRef.current!.generation) {
            setTxStatus("confirmed");
            setMessage(`Swap confirmed on-chain. View on Solscan: https://solscan.io/tx/${signature}`);
            confirmationResolved = true;
            await fetchWalletBalances(signerAddress, operationGeneration);
          }
          break;
        }
        if (statusRes.status === "failed" || statusRes.status === "expired") {
          if (operationGeneration === walletGuardRef.current!.generation) {
            setTxStatus(statusRes.status);
            setError(statusRes.status === "expired"
              ? "Transaction blockhash expired before confirmation. Check the wallet and chain before retrying."
              : `Swap transaction failed on-chain: ${JSON.stringify(statusRes.err)}`);
            confirmationResolved = true;
          }
          break;
        }
      }
      if (operationGeneration === walletGuardRef.current!.generation && !confirmationResolved) {
        setTxStatus("confirming");
        setMessage(`Transaction ${signature.slice(0, 8)}… is still awaiting confirmation. Check status before retrying.`);
      }
    } catch (e) {
      if (operationGeneration === walletGuardRef.current!.generation) {
        const detail = e instanceof Error ? e.message : "Swap transaction failed";
        if (broadcastSignature) {
          setTxStatus("confirming");
          setError(`Transaction was broadcast (${broadcastSignature}) but status tracking needs a retry: ${detail}`);
        } else if (/reject|cancel/i.test(detail)) {
          setTxStatus("cancelled");
          setError("Wallet approval was cancelled. No transaction was submitted.");
        } else {
          setTxStatus("not_submitted");
          setError(detail);
        }
      }
    } finally {
      walletGuardRef.current!.endSigning();
      setSwapExecuting(false);
    }
  }

  async function refreshSwapStatus() {
    if (!txSignature) return;
    const generation = walletGuardRef.current!.generation;
    try {
      const status = await apiRequest<any>(`/api/swap/status/${txSignature}`);
      if (generation !== walletGuardRef.current!.generation) return;
      setTxStatus(status.status);
      if (status.status === "confirmed" && phantomAddress) {
        setMessage("Transaction is confirmed on Solana. Wallet balances refreshed.");
        await fetchWalletBalances(phantomAddress, generation);
      } else if (status.status === "failed") {
        setError(`On-chain transaction failure: ${JSON.stringify(status.err || {})}`);
      } else if (status.status === "expired") {
        setError("The transaction blockhash expired before confirmation. Check the wallet before attempting another swap.");
      } else {
        setMessage("Transaction is still awaiting confirmation. Do not resubmit it while its status is pending.");
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not refresh transaction status");
    }
  }

  // Run Backtest
  async function runBacktest() {
    setBtBusy(true);
    setError("");
    try {
      const result = await apiRequest<any>("/api/backtest/run", {
        method: "POST",
        body: JSON.stringify({
          name: btName,
          minMomentum: btMinMom,
          maxRiskScore: btMaxRisk,
          takeProfitPct: btTakeProfit,
          stopLossPct: btStopLoss,
          maxHoldingHours: btHoldingHours,
          tradeSizeUsd: btTradeSize,
          initialCapitalUsd: btCapital,
          slippageBps: slippageToleranceBps,
        }),
      });
      setMessage(`Snapshot replay "${result.name}" saved: ${result.totalTrades} trades, ${result.winRatePct}% win rate, ${result.totalReturnPct}% return. This is not execution-validated performance.`);
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to run backtest");
    } finally {
      setBtBusy(false);
    }
  }

  // Filtered tokens: each discovery view has its own meaningful sort order.
  const filteredTokens = tokens.filter(t => {
    if (search.trim()) {
      const q = search.toLowerCase();
      const matchName = t.name?.toLowerCase().includes(q);
      const matchSymbol = t.symbol?.toLowerCase().includes(q);
      const matchMint = t.mint.toLowerCase().includes(q);
      if (!matchName && !matchSymbol && !matchMint) return false;
    }
    if (launchpadFilter !== "all" && t.launchpad !== launchpadFilter) return false;
    if (riskFilter !== "all" && t.risk_score == null) return false;
    if (riskFilter === "low" && Number(t.risk_score) >= 40) return false;
    if (riskFilter === "medium" && (Number(t.risk_score) < 40 || Number(t.risk_score) >= 70)) return false;
    if (riskFilter === "high" && Number(t.risk_score) < 70) return false;
    return true;
  }).sort((a, b) => {
    if (tab === "launches") return new Date(b.observed_at || 0).getTime() - new Date(a.observed_at || 0).getTime();
    if (tab === "trending") return Number(b.momentum_score ?? -1) - Number(a.momentum_score ?? -1);
    return Number(b.volume_1h_usd ?? 0) - Number(a.volume_1h_usd ?? 0);
  });

  const cash = portfolio?.cash_balance ?? overview?.portfolio?.cash_balance ?? 100;
  const equity = portfolio?.total_equity_usd ?? overview?.portfolio?.total_equity_usd ?? cash;

  const latestBacktestSummary = backtestRuns[0]?.summary || {};
  const backtestSnapshotCount = Number(latestBacktestSummary.datasetSnapshotCount || 0);
  const backtestAvailableSnapshots = Number(latestBacktestSummary.availableDatasetSnapshotCount || 0);
  const backtestMissingSignals = Number(latestBacktestSummary.snapshotsMissingRequiredSignals || 0);
  const backtestWasTruncated = Number(latestBacktestSummary.datasetTruncated || 0) > 0;
  const backtestUsesOhlcv = Number(latestBacktestSummary.datasetSourceIsOhlcv || 0) > 0;
  const backtestUsesMixed = Number(latestBacktestSummary.datasetSourceIsMixed || 0) > 0;
  const backtestCoverageLabel = !backtestRuns.length
    ? "Not yet run"
    : backtestSnapshotCount > 0
      ? (backtestWasTruncated ? "Truncated dataset" : backtestSnapshotCount.toLocaleString() + " observations")
      : "Legacy coverage unreported";
  const backtestCoverageDetail = !backtestRuns.length
    ? "No historical replay has been saved"
    : backtestSnapshotCount > 0
      ? backtestAvailableSnapshots.toLocaleString() + " deduplicated observations available · " + backtestMissingSignals.toLocaleString() + " missing required signals · " + (backtestUsesMixed ? "mixed hourly OHLCV + snapshots; candle momentum proxy" : backtestUsesOhlcv ? "hourly OHLCV with derived momentum proxy" : "price-snapshot replay")
      : "Older run has no persisted dataset coverage diagnostics";

  const workspaceMeta: Record<string, { eyebrow: string; title: string; description: string; metrics: Array<{ label: string; value: string; detail: string }> }> = {
    overview: { eyebrow: "COMMAND CENTRE", title: "Market discovery", description: "A consolidated view of newly observed Solana assets, market momentum and risk signals.", metrics: [
      { label: "Tracked assets", value: String(tokens.length), detail: "Observed token mints" },
      { label: "Active narratives", value: String(narratives.length), detail: "Tracked social themes" },
      { label: "Open signals", value: String(breakoutSignals.length), detail: "Breakout detections" },
      { label: "Portfolio equity", value: usd(equity), detail: "Current selected mode" },
    ] },
    discovery: { eyebrow: "DISCOVERY / MULTI-SOURCE INTELLIGENCE", title: "Unconventional discovery", description: "Find early candidates through raw chain activity, wallet relationships, liquidity changes, social narratives, launchpad migration and trading-route evidence.", metrics: [
      { label: "Evidence-backed candidates", value: String(discoveryCandidates.length), detail: "Stored in the discovery registry" },
      { label: "Emerging narratives", value: String(emergingNarratives.length), detail: "Terms seen before token matching" },
      { label: "Reporting sources", value: String(discoverySources.length), detail: "Includes disabled and partial sources" },
    ] },
    launches: { eyebrow: "DISCOVERY / NEW PAIRS", title: "New launch monitor", description: "Review newly discovered mints, liquidity, venue and early risk evidence before considering an entry.", metrics: [
      { label: "Observed launches", value: String(tokens.filter(t => t.launchpad).length), detail: "With venue attribution" },
      { label: "High risk", value: String(tokens.filter(t => Number(t.risk_score) >= 70).length), detail: "Risk score ≥ 70" },
      { label: "Unknown risk", value: String(tokens.filter(t => t.risk_status === "partial" || t.risk_score == null).length), detail: "Incomplete evidence" },
    ] },
    trending: { eyebrow: "DISCOVERY / MOMENTUM", title: "Trending token monitor", description: "Sort the observed market by momentum and inspect whether activity is supported by liquidity and risk evidence.", metrics: [
      { label: "Tracked assets", value: String(tokens.length), detail: "Current token set" },
      { label: "Strong momentum", value: String(tokens.filter(t => Number(t.momentum_score) >= 70).length), detail: "Momentum score ≥ 70" },
      { label: "High risk", value: String(tokens.filter(t => Number(t.risk_score) >= 70).length), detail: "Keep risk in view" },
    ] },
    breakouts: { eyebrow: "INTELLIGENCE / BREAKOUTS", title: "Breakout signal desk", description: "Inspect detected acceleration signals alongside their confidence, momentum and supporting evidence.", metrics: [
      { label: "Active signals", value: String(breakoutSignals.length), detail: "Returned by Radar API" },
      { label: "High confidence", value: String(breakoutSignals.filter(s => Number(s.confidence) >= 70).length), detail: "Confidence ≥ 70" },
      { label: "Tracked assets", value: String(tokens.length), detail: "Market context" },
    ] },
    narratives: { eyebrow: "INTELLIGENCE / SOCIAL", title: "Narrative intelligence", description: "Follow social observations and narrative momentum. Source coverage depends on configured integrations.", metrics: [
      { label: "Narratives", value: String(narratives.length), detail: "Known narrative records" },
      { label: "Social observations", value: String(socialEvents.length), detail: "Events returned by API" },
      { label: "Sources represented", value: String(new Set(socialEvents.map(e => e.source)).size), detail: "Distinct source labels" },
    ] },
    opportunities: { eyebrow: "INTELLIGENCE / OPPORTUNITY", title: "Opportunity assessment desk", description: "Review evidence-based scenarios, invalidation levels and no-trade decisions. Probabilities appear only when a calibration sample is supplied.", metrics: [
      { label: "Assessments", value: String(opportunities.length), detail: "Latest stored per token" },
      { label: "No-trade calls", value: String(opportunities.filter(o => o.noTrade).length), detail: "Explicit risk blockers" },
      { label: "Calibrated", value: String(opportunities.filter(o => o.calibrationStatus === "calibrated").length), detail: "With a real sample" },
    ] },
    creators: { eyebrow: "INTELLIGENCE / CREATOR GRAPH", title: "Creator intelligence desk", description: "Inspect creator attribution confidence, observed launch outcomes, funding edges and relationship limitations.", metrics: [
      { label: "Creator loaded", value: creatorData ? "Yes" : "—", detail: "Current dossier" },
      { label: "Observed launches", value: String(creatorData?.dossier?.launches?.length || 0), detail: "Tracked outcomes" },
      { label: "Funding edges", value: String(creatorData?.fundingEdges?.length || 0), detail: "Stored on-chain transfers" },
    ] },
    wallets: { eyebrow: "INTELLIGENCE / WALLET GRAPH", title: "Wallet investigation desk", description: "Investigate public addresses and inspect historical token involvement. Shared activity is an indicator, not proof of coordination.", metrics: [
      { label: "Wallet queried", value: walletHistoryData?.wallet ? "Loaded" : "—", detail: "Current investigation" },
      { label: "Tokens involved", value: String(walletHistoryData?.tokensInvolved?.length || 0), detail: "Returned history" },
      { label: "Relationships", value: String(walletHistoryData?.relationships?.length || 0), detail: "Returned links" },
    ] },
    risk: { eyebrow: "INTELLIGENCE / SECURITY", title: "Token risk review", description: "Prioritise verified evidence, explicit unknowns and sellability limitations. A missing check is not a clean bill of health.", metrics: [
      { label: "High risk", value: String(tokens.filter(t => Number(t.risk_score) >= 70).length), detail: "Risk score ≥ 70" },
      { label: "Partial assessments", value: String(tokens.filter(t => t.risk_status === "partial").length), detail: "Evidence incomplete" },
      { label: "Tokens reviewed", value: String(tokens.length), detail: "Current token set" },
    ] },
    paper: { eyebrow: "EXECUTION / SIMULATION", title: "Paper trading terminal", description: "Practice with virtual funds and observed market prices. Simulation results are not live trading performance.", metrics: [
      { label: "Virtual equity", value: usd(equity), detail: "Current simulation value" },
      { label: "Open positions", value: String(portfolio?.positions?.filter(p => p.status === "open").length || 0), detail: "Current paper positions" },
      { label: "Recorded trades", value: String(portfolio?.total_trades || 0), detail: "Current portfolio history" },
    ] },
    live_swap: { eyebrow: "EXECUTION / PHANTOM", title: "Non-custodial swap terminal", description: "Review quotes and transaction details before signing in Phantom. Nothing is sent until you approve it in your wallet.", metrics: [
      { label: "Wallet", value: phantomAddress ? "Connected" : "Not connected", detail: "Phantom session" },
      { label: "SOL balance", value: solBalance == null ? "—" : solBalance.toFixed(4), detail: "Confirmed wallet balance" },
      { label: "Quote", value: liveQuote ? "Available" : "Not requested", detail: "Current quote state" },
    ] },
    portfolio: { eyebrow: "ANALYTICS / PERFORMANCE", title: "Portfolio analytics", description: "Review portfolio equity, realised and unrealised performance, positions and execution history.", metrics: [
      { label: "Equity", value: usd(equity), detail: "Current portfolio value" },
      { label: "Realised PnL", value: usd(portfolio?.realized_pnl_usd), detail: "Closed trade result" },
      { label: "Win rate", value: portfolio ? `${Number(portfolio.win_rate_pct).toFixed(1)}%` : "—", detail: "Recorded outcomes" },
    ] },
    alerts: { eyebrow: "INTELLIGENCE / ALERTS", title: "Security alert centre", description: "Review risk and system alerts with severity, timestamps and delivery status.", metrics: [
      { label: "Total alerts", value: String(alerts.length), detail: "Returned alert records" },
      { label: "Critical", value: String(alerts.filter(a => a.severity === "critical").length), detail: "Highest severity" },
      { label: "Warnings", value: String(alerts.filter(a => a.severity === "warning").length), detail: "Require review" },
    ] },
    backtesting: { eyebrow: "ANALYTICS / VALIDATION", title: "Strategy research lab", description: "These are chronological historical-data replays, not execution-grade backtests or forecasts. Hourly OHLCV runs use a derived past-only momentum proxy. Missing signals and incomplete liquidity/route/fill history can materially change results.", metrics: [
      { label: "Backtest runs", value: String(backtestRuns.length), detail: "Stored strategy runs" },
      { label: "Historical trades", value: String(backtestRuns.reduce((n, r) => n + Number(r.total_trades || 0), 0)), detail: "Across returned runs" },
      { label: "Data coverage", value: backtestCoverageLabel, detail: backtestCoverageDetail },
    ] },
    providers: { eyebrow: "SYSTEM / CONNECTIVITY", title: "Provider operations", description: "Check configured data providers and their reported health. Unconfigured or unknown providers are not considered healthy.", metrics: [
      { label: "Providers", value: String(providersHealth.length), detail: "Returned provider records" },
      { label: "Healthy", value: String(providersHealth.filter(p => p.status === "healthy").length), detail: "Reported healthy" },
      { label: "Degraded / down", value: String(providersHealth.filter(p => p.status !== "healthy").length), detail: "Needs attention" },
    ] },
    settings: { eyebrow: "SYSTEM / CONFIGURATION", title: "Terminal administration", description: "Review runtime configuration and integration diagnostics. Secret values must never be displayed in the browser.", metrics: [
      { label: "API endpoint", value: API ? "Direct Worker URL" : apiConnected ? "Same-origin rewrite" : "Missing", detail: API ? "NEXT_PUBLIC_RADAR_API_URL is set" : "Proxied through the web server /api rewrite" },
      { label: "Diagnostics", value: envStatusData ? "Loaded" : "Not checked", detail: "Worker environment status" },
      { label: "Spotify", value: spotifyClientId ? "Client ID set" : "Not configured", detail: "Browser playback setup" },
    ] },
  };
  const activeWorkspace = workspaceMeta[tab] || workspaceMeta.overview;
  const opportunityAssessment = tokenOpportunity?.assessment || tokenOpportunity || null;
  const tokenRiskFlags = tokenDetail?.risk?.flags || [];
  const tokenRiskUnknowns = tokenDetail?.risk?.unknowns || [];
  const tokenRiskFactors = tokenDetail?.risk?.factors || [];
  const authorityFactor = (name: string) =>
    tokenRiskFactors.find((factor: any) => new RegExp(`${name} authority`, "i").test(factor.label || ""));
  const mintAuthorityFactor = authorityFactor("mint");
  const freezeAuthorityFactor = authorityFactor("freeze");
  const mintAuthorityActive = tokenRiskFlags.some(flag => /mint authority/i.test(flag)) || mintAuthorityFactor?.direction === "increases_risk";
  const mintAuthorityRenounced = mintAuthorityFactor?.direction === "reduces_risk";
  const mintAuthorityUnknown = mintAuthorityFactor?.direction === "unknown" || (!mintAuthorityFactor && tokenRiskUnknowns.some(item => /mint authority/i.test(item)));
  const freezeAuthorityActive = tokenRiskFlags.some(flag => /freeze authority/i.test(flag)) || freezeAuthorityFactor?.direction === "increases_risk";
  const freezeAuthorityRenounced = freezeAuthorityFactor?.direction === "reduces_risk";
  const freezeAuthorityUnknown = freezeAuthorityFactor?.direction === "unknown" || (!freezeAuthorityFactor && tokenRiskUnknowns.some(item => /freeze authority/i.test(item)));
  const whaleConcentrationKnown = inspectedToken?.top10_holder_percent != null;
  const whaleConcentrationHigh = whaleConcentrationKnown && Number(inspectedToken?.top10_holder_percent) > 40;

  const navSections = [
    {
      title: "Discovery & Radar",
      items: [
        { id: "overview", label: "Overview Feed", icon: "🛰️" },
        { id: "discovery", label: "Unconventional Discovery", icon: "🧭" },
        { id: "launches", label: "New Launches", icon: "🚀" },
        { id: "trending", label: "Trending Tokens", icon: "🔥" },
      ],
    },
    {
      title: "Market Intelligence",
      items: [
        { id: "breakouts", label: "Breakout Radar", icon: "⚡", count: breakoutSignals.length },
        { id: "narratives", label: "Social & Narratives", icon: "🧠" },
        { id: "x_intel", label: "Free Social Search", icon: "𝕏" },
        { id: "opportunities", label: "Opportunity Desk", icon: "🎯" },
        { id: "wallets", label: "Wallet Investigator", icon: "👥" },
        { id: "creators", label: "Creator Intelligence", icon: "🧬" },
        { id: "risk", label: "Risk & Honeypots", icon: "🛡️" },
        { id: "alerts", label: "Security Alerts", icon: "🚨", count: alerts.length },
      ],
    },
    {
      title: "Execution Terminals",
      items: [
        { id: "paper", label: "Paper Simulation", icon: "🧪" },
        { id: "live_swap", label: "Wallet & Live Swaps", icon: "⚡" },
        { id: "portfolio", label: "Trade Analytics", icon: "💼" },
        { id: "pnl", label: "PnL Cards", icon: "🧾" },
        { id: "performance", label: "Performance & Risk", icon: "🏆" },
        { id: "streaks", label: "Streaks", icon: "🔥" },
      ],
    },
    {
      title: "Analytics & System",
      items: [
        { id: "backtesting", label: "Strategy Backtesting", icon: "📊" },
        { id: "providers", label: "Provider Health", icon: "⚙️" },
        { id: "settings", label: "Terminal Settings", icon: "🔧" },
      ],
    },
  ];

  return (
    <div className="app-layout">
      {/* Desktop / Tablet Sidebar with mobile-open support */}
      <aside className={`sidebar ${sidebarCollapsed ? "collapsed" : ""} ${mobileOpen ? "mobile-open" : ""}`}>
        <div className="sidebar-header">
          {!sidebarCollapsed && (
            <div className="brand">
              <span className="radar-dot" />
              DEGEN RADAR
              <span className="brand-sub">PRO</span>
            </div>
          )}
          <button
            className="collapse-btn"
            title={sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"}
            onClick={() => setSidebarCollapsed(!sidebarCollapsed)}
          >
            {sidebarCollapsed ? "▶" : "◀"}
          </button>
        </div>

        <nav className="sidebar-nav">
          {navSections.map((group, gIdx) => (
            <div key={gIdx}>
              {!sidebarCollapsed && <div className="nav-group-title">{group.title}</div>}
              {group.items.map(item => (
                <button
                  key={item.id}
                  className={`nav-item ${tab === item.id ? "active" : ""}`}
                  title={item.label}
                  onClick={() => { setTab(item.id as any); setMobileOpen(false); }}
                >
                  <span className="nav-icon">{item.icon}</span>
                  {!sidebarCollapsed && <span>{item.label}</span>}
                  {!sidebarCollapsed && item.count != null && (
                    <span className={`nav-badge ${item.count > 0 ? "accent" : ""}`}>{item.count}</span>
                  )}
                </button>
              ))}
            </div>
          ))}
        </nav>

        <a href="/analyst" className="nav-item" style={{ textDecoration: "none" }} title="AI Analyst">
          <span className="nav-icon">✦</span>
          {!sidebarCollapsed && <span>AI Analyst</span>}
        </a>

        {!sidebarCollapsed && (
          <div className="sidebar-footer">
            <div className="status-indicator">
              <span className="radar-dot" />
              <span>{apiConnected ? "Radar API: connected" : "Radar API: offline"}</span>
            </div>
          </div>
        )}
      </aside>

      {/* Main Content Area */}
      <div className="main-wrapper">
        <header className="top-header">
          <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
            <button
              className="button outline mobile-menu-toggle"
              aria-label="Open navigation"
              aria-expanded={mobileOpen}
              style={{ padding: "6px 10px", fontSize: 13 }}
              onClick={() => setMobileOpen(!mobileOpen)}
            >
              ☰
            </button>
            <div>
              <div style={{ fontWeight: 800, fontSize: 15, letterSpacing: "-0.01em" }}>
                {navSections.flatMap(s => s.items).find(i => i.id === tab)?.label || "Solana Terminal"}
              </div>
              <div className="muted tiny">
                Real-Time Discovery & Trading Terminal
              </div>
            </div>
          </div>

          <div className="header-actions">
            {/* Mode Switcher */}
            <div className="mode-toggle">
              <button
                className={tradingMode === "simulation" ? "active sim" : ""}
                onClick={() => setTradingMode("simulation")}
              >
                🧪 Simulation
              </button>
              <button
                className={tradingMode === "live" ? "active live" : ""}
                onClick={() => setTradingMode("live")}
              >
                ⚡ Live Mode
              </button>
            </div>

            {/* Wallet / Bankroll Indicator */}
            {tradingMode === "simulation" ? (
              <span className="pill">BANKROLL: {usd(cash)}</span>
            ) : phantomAddress ? (
              <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                <span className="pill live">{walletProviderName || "Wallet"} · {solBalance != null ? solBalance.toFixed(3) + " SOL" : "Balance pending"} · {phantomAddress.slice(0, 4)}...{phantomAddress.slice(-4)}</span>
                {getInjectedSolanaWallets().filter(wallet => wallet.name !== walletProviderName).map(wallet => (
                  <button key={wallet.id} className="button outline" style={{ padding: "4px 8px", fontSize: 11 }} onClick={() => void connectWallet(wallet.id)}>Switch to {wallet.name}</button>
                ))}
                <button className="button outline" style={{ padding: "4px 8px", fontSize: 11 }} onClick={disconnectPhantom}>Disconnect</button>
              </div>
            ) : (
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                {getInjectedSolanaWallets().map(wallet => <button key={wallet.id} className="button warning" style={{ padding: "6px 12px", fontSize: 12 }} onClick={() => void connectWallet(wallet.id)}>Connect {wallet.name}</button>)}
                {getInjectedSolanaWallets().length === 0 && <span className="muted tiny">Open Radar in your Solana wallet browser to connect.</span>}
              </div>
            )}

            <button
              className="button primary"
              style={{ padding: "6px 12px", fontSize: 12 }}
              onClick={scanMarket}
              disabled={busy || (!operatorAccessVerified && !internalAccessVerified)}
              title={!operatorAccessVerified && !internalAccessVerified ? "Verify ADMIN_SECRET or INTERNAL_WORKER_SECRET in Settings → Operator Access before scanning" : undefined}
            >
              {busy ? "Scanning…" : operatorAccessVerified || internalAccessVerified ? "Scan Market" : "Verify Access to Scan"}
            </button>
            <button
              className="button outline"
              style={{ padding: "6px 12px", fontSize: 12 }}
              onClick={scanSocials}
              disabled={busy || (!operatorAccessVerified && !internalAccessVerified)}
              title={!operatorAccessVerified && !internalAccessVerified ? "Verify operator access in Settings → Operator Access before scanning" : undefined}
            >
              Scan Socials
            </button>
          </div>
        </header>

        <main className="content-body">
          <SpotifyPlayer />
          <section className={`page-intro ${tab === "overview" ? "overview-hero" : "workspace-hero"}`}>
            <div className="page-intro-copy">
              <div className="page-eyebrow"><span className="radar-dot" /> {tab === "overview" ? "DEGEN RADAR / COMMAND CENTRE" : "MARKET INTELLIGENCE / WORKSPACE"}</div>
              <h1>{tab === "overview" ? <>See the signal.<br/><span>Move before the crowd.</span></> : navSections.flatMap(group => group.items).find(item => item.id === tab)?.label || "Solana Terminal"}</h1>
              <p>{tab === "overview" ? "A live intelligence workspace for discovering early launches, measuring momentum, tracing wallet behaviour and managing risk across Solana." : `Focused workspace for ${navSections.flatMap(group => group.items).find(item => item.id === tab)?.label?.toLowerCase() || "market intelligence"}. Review evidence, inspect signals and take action with clear risk context.`}</p>
              <div className="hero-capabilities"><span>ON-CHAIN SIGNALS</span><i/><span>WALLET INTELLIGENCE</span><i/><span>RISK-FIRST EXECUTION</span></div>
            </div>
            <div className="hero-radar-visual" aria-hidden="true"><div className="radar-ring ring-one"/><div className="radar-ring ring-two"/><div className="radar-ring ring-three"/><div className="radar-crosshair"/><div className="radar-sweep"/><span className="radar-center-dot"/><span className="radar-point point-a"/><span className="radar-point point-b"/><span className="radar-point point-c"/><div className="radar-readout"><b>{apiConnected ? "API CONNECTED" : "LOCAL / OFFLINE"}</b><small>RADAR CORE · SOLANA</small></div></div>
            <div className="page-intro-status">
              <span className="status-pulse" />
              <div><strong>{apiConnected ? "API connected" : "API connection required"}</strong><small>{apiConnected ? "Live Worker responses are loading into this terminal" : "Connect the Cloudflare Worker to load live data"}</small></div>
            </div>
          </section>
          {/* Notices */}
          {error && (
            <div className="notice error">
              <strong>Alert:</strong> {error}
            </div>
          )}
          {message && <div className="notice success">{message}</div>}

          {/* Overview command metrics */}
          {tab === "overview" && <section className="grid overview-metrics">
            <article className="panel">
              <div className="muted small">Tracked Solana Tokens</div>
              <div className="metric">{overview?.counts.tokens ?? tokens.length}</div><div className="metric-sparkline" aria-hidden="true"><i/><i/><i/><i/><i/><i/><i/><i/><i/><i/><i/><i/></div>
              <div className="muted small">Deduplicated on-chain mints</div>
            </article>

            <article className="panel">
              <div className="muted small">Active Meme Narratives</div>
              <div className="metric">{overview?.counts.narratives ?? narratives.length}</div><div className="metric-caption">Narrative velocity <b>TRACKING</b></div>
              <div className="muted small">Multi-platform viral tracking</div>
            </article>

            <article className="panel">
              <div className="muted small">Breakouts & Alerts Today</div>
              <div className="metric">{breakoutSignals.length + alerts.length}</div><div className="metric-caption">Signal feed <b>LIVE MONITOR</b></div>
              <div className="muted small">{breakoutSignals.length} breakouts · {alerts.length} risk alerts</div>
            </article>

            <article className="panel">
              <div className="muted small">
                {tradingMode === "simulation" ? "Virtual Portfolio Equity" : "Phantom Wallet SOL"}
              </div>
              <div className="metric">
                {tradingMode === "simulation"
                  ? usd(equity)
                  : solBalance != null
                  ? `${solBalance.toFixed(3)} SOL`
                  : "Not Connected"}
              </div>
              <div className="muted small">
                {tradingMode === "simulation"
                  ? `Win Rate: ${portfolio?.win_rate_pct ?? 0}% · Realized: ${usd(portfolio?.realized_pnl_usd || 0)}`
                  : "Mainnet-Beta Non-Custodial"}
              </div>
            </article>
          </section>}

          {tab === "overview" && <section className="grid overview-metrics streak-mini-row" style={{marginTop:14}}>
            <button className="panel" onClick={() => setTab("streaks")} style={{textAlign:"left",cursor:"pointer",border:"1px solid rgba(56,189,248,.42)"}}>
              <div className="muted small">🔵 LOGIN STREAK</div><div className="metric">{streakSummary?.activityStreak?.current ?? 0} days</div><div className="muted small">Longest {streakSummary?.activityStreak?.longest ?? 0} days · View all streaks →</div>
            </button>
            <button className="panel" onClick={() => setTab("streaks")} style={{textAlign:"left",cursor:"pointer",border:"1px solid rgba(34,197,94,.45)"}}>
              <div className="muted small" style={{color:"#4ade80"}}>🟢 WINNING STREAK</div><div className="metric" style={{color:"#4ade80"}}>{streakSummary?.tradeStreak?.currentType === "win" ? streakSummary?.tradeStreak?.current : 0}</div><div className="muted small">Longest {streakSummary?.tradeStreak?.longestWinning ?? 0} wins</div>
            </button>
            <button className="panel" onClick={() => setTab("streaks")} style={{textAlign:"left",cursor:"pointer",border:"1px solid rgba(248,113,113,.45)"}}>
              <div className="muted small" style={{color:"#f87171"}}>🔴 LOSING STREAK</div><div className="metric" style={{color:"#f87171"}}>{streakSummary?.tradeStreak?.currentType === "loss" ? streakSummary?.tradeStreak?.current : 0}</div><div className="muted small">Longest {streakSummary?.tradeStreak?.longestLosing ?? 0} losses</div>
            </button>
          </section>}

          {/* Main Terminal Workspace */}
          <section className={`panel section terminal-workspace tab-${tab}`}>
        <div className="workspace-topline"><div><span className="workspace-kicker">{activeWorkspace.eyebrow}</span><h2>{activeWorkspace.title}</h2><p className="workspace-description">{activeWorkspace.description}</p></div><div className="workspace-meta"><span className="workspace-live-dot"/>{apiConnected ? "API CONNECTED" : "API OFFLINE"}</div></div>
        {tab !== "overview" && <div className="workspace-metrics">{activeWorkspace.metrics.map((metric, index) => <article className="workspace-metric-card" key={metric.label}><span>{metric.label}</span><strong>{metric.value}</strong><small>{metric.detail}</small><i className={`metric-accent metric-accent-${index % 3}`}/></article>)}</div>}

        {tab === "discovery" && (
          <div className="discovery-intelligence-view">
            <div className="discovery-view-intro">
              <div><span className="workspace-kicker">MULTI-SOURCE CANDIDATE REGISTRY</span><h3>Early discovery evidence</h3><p className="muted small">A discovery score measures accumulated evidence, not expected returns or a buy recommendation.</p></div>
              <span className="discovery-result-count">{discoveryCandidates.length} CANDIDATES</span>
            </div>
            <div className="workspace-metrics">
              {discoverySources.map(source => (
                <article className="workspace-metric-card" key={source.source_type}>
                  <span>{String(source.source_type).replaceAll("_"," ")}</span>
                  <strong>{String(source.status || "unknown").toUpperCase()}</strong>
                  <small>{source.items_seen || 0} observations · {source.last_success_at ? "last successful run recorded" : "no successful run recorded"}</small>
                </article>
              ))}
            </div>
            <div className="table-wrap discovery-table-wrap">
              <table>
                <thead><tr><th>Token</th><th>Evidence score</th><th>Market rank</th><th>Sources</th><th>Market Cap</th><th>Price</th><th>Liquidity</th><th>Volume 5m / 1h</th><th>Risk</th><th>Last discovered</th></tr></thead>
                <tbody>
                  {discoveryCandidates.map(candidate => (
                    <tr key={candidate.mint}>
                      <td><strong>{candidate.symbol || "UNKNOWN"}</strong><div className="muted small">{candidate.name || candidate.mint}</div><div className="muted tiny">{candidate.mint}</div></td>
                      <td>{candidate.discovery_score ?? 0}</td>
                      <td>{candidate.market_rank_score == null ? "Not scored" : `${Number(candidate.market_rank_score).toFixed(1)}/100`}<div className="muted tiny">{candidate.market_rank_coverage == null ? "No market evidence" : `${candidate.market_rank_coverage}% coverage`}</div></td>
                      <td>{candidate.source_count ?? 0}<div className="muted tiny">{safeJsonStringArray(candidate.source_summary_json).join(" · ")}</div></td>
                      <td title={candidate.market_cap_source || "Market-cap source unavailable"}>
                        {candidate.market_cap_usd != null ? <strong>{money(candidate.market_cap_usd)}</strong> : candidate.market_cap_sol != null ? <strong>{Number(candidate.market_cap_sol).toFixed(3)} SOL</strong> : "Missing"}
                        {candidate.market_cap_usd != null && candidate.market_cap_sol != null && <div className="muted tiny">{Number(candidate.market_cap_sol).toFixed(3)} SOL</div>}
                        <div className="muted tiny">{candidate.market_cap_observed_at ? marketCapAge(candidate.market_cap_observed_at) : "freshness unavailable"}</div>
                        <div className="muted tiny">{candidate.market_cap_source || "source unavailable"}</div>
                      </td>
                      <td>{candidate.price_usd == null ? "Missing" : money(candidate.price_usd)}{candidate.price_sol != null && <div className="muted tiny">{Number(candidate.price_sol).toPrecision(5)} SOL</div>}</td>
                      <td>{candidate.liquidity_usd == null ? "Missing" : money(candidate.liquidity_usd)}</td>
                      <td>{candidate.volume_5m_usd == null ? "Missing" : money(candidate.volume_5m_usd)} / {candidate.volume_1h_usd == null ? "Missing" : money(candidate.volume_1h_usd)}</td>
                      <td>{candidate.risk_score == null ? "UNKNOWN" : String(candidate.risk_score) + "/100"}</td>
                      <td>{candidate.last_discovered_at ? new Date(candidate.last_discovered_at).toLocaleString() : "—"}</td>
                    </tr>
                  ))}
                  {!discoveryCandidates.length && <tr><td colSpan={10} className="muted">No evidence-backed candidates yet. Run a market scan and check that the Worker migration is applied.</td></tr>}
                </tbody>
              </table>
            </div>
            <div className="discovery-view-intro"><div><span className="workspace-kicker">NARRATIVE INTELLIGENCE</span><h3>Could this meme catch on?</h3><p className="muted small">Public web and social research checks cultural hooks, attention, community pickup and counter-evidence. Scores are qualitative signals, not probabilities.</p></div><button className="filter-pill" onClick={researchNarratives} disabled={busy}>Research new candidates</button></div>
            <div className="table-wrap discovery-table-wrap">
              <table>
                <thead><tr><th>Token</th><th>Viral potential</th><th>Momentum</th><th>Research thesis</th><th>Evidence</th><th>Risks / caveats</th><th>Last researched</th></tr></thead>
                <tbody>
                  {narrativeAssessments.map(item => {
                    let evidence: any[] = [];
                    let catalysts: string[] = [];
                    let risks: string[] = [];
                    try { evidence = JSON.parse(item.evidence_json || "[]"); } catch { evidence = []; }
                    try { catalysts = JSON.parse(item.catalysts_json || "[]"); } catch { catalysts = []; }
                    try { risks = JSON.parse(item.risks_json || "[]"); } catch { risks = []; }
                    return <tr key={item.mint}>
                      <td><strong>{item.symbol || "UNKNOWN"}</strong><div className="muted tiny">{item.name || item.mint}</div></td>
                      <td><strong>{item.viral_potential_score == null ? "Unknown" : String(item.viral_potential_score) + "/100"}</strong><div className="muted tiny">{String(item.status || "unavailable").replaceAll("_"," ")} · {item.confidence || "low"} confidence</div></td>
                      <td>{String(item.momentum_label || "insufficient data").replaceAll("_"," ")}</td>
                      <td>{item.thesis || "No research summary available."}<div className="muted tiny">{catalysts.slice(0,2).join(" · ")}</div></td>
                      <td>{item.mention_count || 0} matching items · {item.source_count || 0} source types<div className="muted tiny">{evidence.slice(0,3).map((source:any) => source.url ? <a key={source.url} href={source.url} target="_blank" rel="noreferrer">{source.source}</a> : source.source).reduce((prev:any, curr:any) => prev ? <>{prev} · {curr}</> : curr, null)}</div></td>
                      <td>{risks.slice(0,3).join(" · ") || "No specific caution found; coverage may be incomplete."}</td>
                      <td>{item.assessed_at ? new Date(item.assessed_at).toLocaleString() : "—"}<div className="muted tiny">{item.fresh_until && Date.parse(item.fresh_until) > Date.now() ? "Fresh" : "Refresh due"}</div></td>
                    </tr>;
                  })}
                  {!narrativeAssessments.length && <tr><td colSpan={7} className="muted">Narrative research has not run yet. A bounded web research pass runs during market discovery; use Research new candidates to trigger it manually.</td></tr>}
                </tbody>
              </table>
            </div>
            <div className="discovery-view-intro"><div><span className="workspace-kicker">NARRATIVE BEFORE TOKEN</span><h3>Emerging meme terms</h3></div><span className="discovery-result-count">{emergingNarratives.length} TERMS</span></div>
            <div className="table-wrap discovery-table-wrap">
              <table>
                <thead><tr><th>Term</th><th>Type</th><th>Mentions</th><th>Independent sources</th><th>Engagement</th><th>Last seen</th></tr></thead>
                <tbody>
                  {emergingNarratives.map(item => <tr key={item.normalized_term}><td><strong>{item.display_term}</strong></td><td>{item.term_type}</td><td>{item.mention_count}</td><td>{item.independent_source_count}</td><td>{Number(item.engagement_total || 0).toLocaleString()}</td><td>{item.last_seen_at ? new Date(item.last_seen_at).toLocaleString() : "—"}</td></tr>)}
                  {!emergingNarratives.length && <tr><td colSpan={6} className="muted">No emerging terms meet the current minimum-mention threshold.</td></tr>}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* SECTION 1: RADAR OVERVIEW FEED */}
        {(tab === "overview" || tab === "launches" || tab === "trending") && (
          <div>
            <div className="discovery-view-intro"><div><span className="workspace-kicker">{tab === "launches" ? "LATEST OBSERVATIONS" : tab === "trending" ? "MOMENTUM RANKING" : "LIVE TOKEN UNIVERSE"}</span><h3>{tab === "launches" ? "Recently observed launches" : tab === "trending" ? "Tokens ranked by momentum" : "Tracked Solana assets"}</h3></div><span className="discovery-result-count">{filteredTokens.length} MATCHING ASSETS</span></div>\n            <div className="filter-bar discovery-filter-bar">
              <input
                placeholder="Search symbol, name, or mint address…"
                value={search}
                onChange={e => setSearch(e.target.value)}
              />
              <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                <span className="muted small">Venue:</span>
                {["all", "pumpfun", "raydium", "meteora"].map(lp => (
                  <button
                    key={lp}
                    className={`filter-pill ${launchpadFilter === lp ? "active" : ""}`}
                    onClick={() => setLaunchpadFilter(lp)}
                  >
                    {lp === "all" ? "All" : lp === "pumpfun" ? "Pump.fun" : lp.charAt(0).toUpperCase() + lp.slice(1)}
                  </button>
                ))}
              </div>
              <div style={{ display: "flex", gap: 6, alignItems: "center", marginLeft: "auto" }}>
                <span className="muted small">Risk Tier:</span>
                {["all", "low", "medium", "high"].map(r => (
                  <button
                    key={r}
                    className={`filter-pill ${riskFilter === r ? "active" : ""}`}
                    onClick={() => setRiskFilter(r)}
                  >
                    {r.toUpperCase()}
                  </button>
                ))}
              </div>
            </div>

            <div className="table-wrap discovery-table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Token</th>
                    <th>Market Cap</th>
                    <th>Price</th>
                    <th>Liquidity</th>
                    <th>1h Vol / 5m</th>
                    <th>{tab === "launches" ? "Launch Momentum" : "Momentum Score"}</th>
                    <th>Risk Assessment</th>
                    <th>Whale %</th>
                    <th>First seen</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredTokens.map(t => {
                    const flags = parseList(t.flags_json);
                    const unknowns = parseList(t.unknowns_json);
                    let marketRaw: any = {};
                    try { marketRaw = JSON.parse(t.raw_json || "{}"); } catch { marketRaw = {}; }
                    const firstSeenMs = t.first_seen_at ? Date.parse(t.first_seen_at) : NaN;
                    const marketObservedMs = t.observed_at ? Date.parse(t.observed_at) : NaN;
                    const pairCreatedValue = marketRaw?.pairCreatedAt;
                    const pairCreatedMs = typeof pairCreatedValue === "number"
                      ? pairCreatedValue
                      : typeof pairCreatedValue === "string" ? Date.parse(pairCreatedValue) : NaN;
                    const ageLabel = (timestamp: number) => Number.isFinite(timestamp)
                      ? `${Math.max(0, Math.floor((Date.now() - timestamp) / 60_000))}m ago`
                      : "unknown";
                    return (
                      <tr key={t.mint}>
                        <td>
                          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                            <strong>{t.symbol || "UNKNOWN"}</strong>
                            {t.launchpad && <span className={`badge ${t.launchpad}`}>{t.launchpad}</span>}
                          </div>
                          <div className="muted small">{t.name || "Unnamed"}</div>
                          <div className="muted tiny">First seen by Radar: {Number.isFinite(firstSeenMs) ? new Date(firstSeenMs).toLocaleString() : "unknown"} ({ageLabel(firstSeenMs)})</div>
                          <div className="muted tiny">Market data: {Number.isFinite(marketObservedMs) ? ageLabel(marketObservedMs) : "not available"}{Number.isFinite(pairCreatedMs) ? ` · pool created ${new Date(pairCreatedMs).toLocaleString()}` : ""}</div>
                          {t.matched_narratives && (
                            <div className="muted tiny" style={{ color: "#6ee7b7" }}>
                              🏷️ {t.matched_narratives}
                            </div>
                          )}
                        </td>
                        <td>
                          <div>{t.market_cap_usd != null ? money(t.market_cap_usd) : t.market_cap_sol != null ? `${Number(t.market_cap_sol).toFixed(2)} SOL` : "—"}</div>
                          <div className="muted tiny">{t.market_cap_usd != null || t.market_cap_sol != null ? t.market_cap_source === "pumpportal_bonding_curve" ? "PumpPortal curve estimate" : t.market_cap_source === "dexscreener_pair" ? "DEX pair" : "Market cap estimate" : "Market cap unavailable"}</div>
                          {t.market_cap_observed_at && <div className="muted tiny">Updated {marketCapAge(t.market_cap_observed_at)}</div>}
                        </td>
                        <td>{t.price_usd != null ? money(t.price_usd) : t.price_sol != null ? `${Number(t.price_sol).toExponential(4)} SOL` : "—"}</td>
                        <td>{money(t.liquidity_usd)}</td>
                        <td>
                          <div>{money(t.volume_1h_usd)}</div>
                          <div className="muted tiny">5m: {money(t.volume_5m_usd)}</div>
                        </td>
                        <td>
                          <span
                            className={`risk ${
                              Number(t.momentum_score) >= 70
                                ? "low"
                                : Number(t.momentum_score) >= 40
                                ? "mid"
                                : "high"
                            }`}
                          >
                            {t.momentum_score == null ? "UNKNOWN" : t.momentum_score}
                          </span>
                        </td>
                        <td>
                          <span
                            className={`risk ${
                              Number(t.risk_score) >= 70
                                ? "high"
                                : Number(t.risk_score) >= 40
                                ? "mid"
                                : "low"
                            }`}
                          >
                            {t.risk_score == null ? "UNKNOWN" : `${t.risk_score}/100`} {t.risk_status === "partial" ? "· partial" : ""}
                          </span>
                          <div className="muted tiny" style={{ maxWidth: 220, overflow: "hidden", textOverflow: "ellipsis" }}>
                            {[...flags, ...unknowns].slice(0, 2).join(" · ") || (t.risk_score == null ? "Assessment unavailable" : "No recorded flags") }
                          </div>
                        </td>
                        <td>{t.top10_holder_percent != null ? `${t.top10_holder_percent.toFixed(1)}%` : "—"}</td>
                        <td>
                          <div>{t.pair_created_at && Number.isFinite(Number(t.pair_created_at)) ? new Date(Number(t.pair_created_at)).toLocaleString() : t.first_seen_at ? new Date(t.first_seen_at).toLocaleString() : "—"}</div>
                          <div className="muted tiny">{t.pair_created_at ? "DEX pair created" : t.first_seen_at ? "First detected by Radar" : "Launch time unknown"}</div>
                        </td>
                        <td>
                          <div style={{ display: "flex", gap: 8 }}>
                            <button className="button outline" style={{ padding: "4px 8px", fontSize: 11 }} onClick={() => inspectToken(t)}>
                              🔍 Inspect
                            </button>
                            <button
                              className="button primary"
                              style={{ padding: "4px 8px", fontSize: 11 }}
                              onClick={() => {
                                if (tradingMode === "simulation") {
                                  setBuyMint(t.mint);
                                  setTab("paper");
                                } else {
                                  setLiveSwapMint(t.mint);
                                  setTab("live_swap");
                                  void fetchJupiterQuote(t.mint, Number(liveSwapAmount));
                                }
                              }}
                            >
                              ⚡ Trade
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>

              {filteredTokens.length === 0 && (
                <div className="empty">
                  No matching tokens discovered. Click &quot;Scan Market&quot; to discover live Solana meme tokens.
                </div>
              )}
            </div>
          </div>
        )}

        {/* SECTION 4: WALLET INTELLIGENCE */}
        {tab === "opportunities" && (
          <div>
            <h3>Evidence-Based Opportunity Assessments</h3>
            <p className="muted small">
              Scenarios are conditional ranges, not forecasts. Probabilities remain hidden unless the model has a real calibration sample.
              A no-trade decision is a valid outcome.
            </p>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Token</th>
                    <th>Market Cap</th>
                    <th>First seen</th>
                    <th>Verdict / blockers</th>
                    <th>Risk</th>
                    <th>Momentum</th>
                    <th>Scenario range</th>
                    <th>Position</th>
                    <th>Calibration</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {opportunities.map(record => {
                    const scenarios = record.assessment?.scenarios || [];
                    const multiples = scenarios.map(item => Number(item.priceMultiple)).filter(Number.isFinite);
                    const range = multiples.length ? `${Math.min(...multiples).toFixed(2)}x – ${Math.max(...multiples).toFixed(2)}x` : "—";
                    return (
                      <tr key={record.id}>
                        <td>
                          <strong>{record.symbol || record.name || record.mint.slice(0, 8)}</strong>
                          <div className="muted tiny font-mono">{record.mint}</div>
                          <div className="muted tiny">{record.narrativeScore != null ? `Narrative ${Number(record.narrativeScore).toFixed(0)}/100` : "Narrative unscored"} · {record.independentSources ?? 0} independent sources</div>
                        </td>
                        <td>{record.marketCapUsd != null ? money(record.marketCapUsd) : record.marketCapSol != null ? `${Number(record.marketCapSol).toFixed(2)} SOL` : "—"}</td>
                        <td>{record.firstSeenAt ? new Date(record.firstSeenAt).toLocaleString() : "—"}</td>
                        <td>
                          <span className={`risk ${record.noTrade ? "high" : record.verdict === "paper_entry_candidate" ? "low" : "mid"}`}>
                            {record.verdict.replace(/_/g, " ")}
                          </span>
                          {record.noTrade && <div className="muted tiny">{record.assessment?.blockers?.slice(0, 2).join(" · ") || "No trade until blockers are resolved"}</div>}
                        </td>
                        <td>{record.riskScore ?? "—"}</td>
                        <td>{record.momentumScore ?? "—"}</td>
                        <td>{range}</td>
                        <td>{record.assessment?.positionSizing ? usd(record.assessment.positionSizing.recommendedUsd) : "—"}</td>
                        <td><span className="tag">{record.calibrationStatus || "unknown"}</span></td>
                        <td>
                          <button className="button outline" style={{ padding: "4px 8px", fontSize: 11 }} onClick={() => inspectToken({ mint: record.mint } as Token)}>
                            Inspect
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              {opportunities.length === 0 && <div className="empty">No opportunity assessments stored yet. They are generated after market scans.</div>}
            </div>
            {opportunities[0]?.assessment?.limitations?.length ? (
              <div className="callout" style={{ marginTop: 16 }}>
                <strong>Model limitations</strong>
                <ul>
                  {opportunities[0].assessment!.limitations!.map((item, index) => <li key={index}>{item}</li>)}
                </ul>
              </div>
            ) : null}
          </div>
        )}

        {tab === "creators" && (
          <div>
            <h3>Creator & Deployer Intelligence</h3>
            <p className="muted small">
              Attribution proves which fee payer initialized the mint, not who controls it. Funding links and co-holding patterns are evidence,
              not proof of common ownership.
            </p>
            <div className="trade-form">
              <label>
                Creator or Deployer Public Address
                <input
                  placeholder="Paste Solana creator address..."
                  value={creatorAddressQuery}
                  onChange={e => setCreatorAddressQuery(e.target.value)}
                />
              </label>
              <button className="button primary" disabled={creatorBusy || !creatorAddressQuery.trim()} onClick={() => searchCreator()}>
                {creatorBusy ? "Loading dossier..." : "Load Creator Dossier"}
              </button>
              <button className="button outline" disabled={creatorTraceBusy || !creatorAddressQuery.trim()} onClick={traceCreatorFunding}>
                {creatorTraceBusy ? "Tracing funding..." : "Trace Funding"}
              </button>
            </div>

            <h4>Tracked Creators</h4>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Address</th>
                    <th>Observed Launches</th>
                    <th>Reputation</th>
                    <th title="Launches with observed suspicious or collapsed outcomes; zero does not prove safe history">Flagged outcomes</th>
                    <th>Status</th>
                    <th>Updated</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {creatorDirectory.map((creator: any) => (
                    <tr key={creator.address}>
                      <td className="font-mono tiny">{creator.address}</td>
                      <td>{creator.observed_tokens ?? creator.total_tokens_created ?? 0}</td>
                      <td>{creator.reputation_score ?? 50}/100</td>
                      <td>{creator.flagged_launch_count ?? creator.rug_count ?? "—"}</td>
                      <td style={{ textTransform: "capitalize" }}>{creator.reputation_status || "unknown"}</td>
                      <td className="muted small">{creator.updated_at ? new Date(creator.updated_at).toLocaleString() : "—"}</td>
                      <td>
                        <button className="button outline" onClick={() => searchCreator(creator.address)}>
                          Load
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {creatorDirectory.length === 0 && (
                <div className="empty">No creators recorded yet. Run a market scan with a working Solana RPC to attribute mint deployers.</div>
              )}
            </div>

            {creatorData && (
              <div>
                <div className="portfolio-stats">
                  <div>
                    <span className="muted small">Confidence</span>
                    <strong style={{ textTransform: "capitalize" }}>{creatorData.dossier?.confidence || creatorData.creator_confidence || "unknown"}</strong>
                  </div>
                  <div>
                    <span className="muted small">Observed Launches</span>
                    <strong>{creatorData.dossier?.launches?.length || 0}</strong>
                  </div>
                  <div>
                    <span className="muted small">Reputation</span>
                    <strong style={{ textTransform: "capitalize" }}>{creatorData.reputationStatus || creatorData.dossier?.reputationStatus || "unknown"}</strong>
                  </div>
                  <div>
                    <span className="muted small">Funding Edges</span>
                    <strong>{creatorData.fundingEdges?.length || 0}</strong>
                  </div>
                </div>

                <h4>Observed Launch Outcomes</h4>
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Token</th>
                        <th>Status</th>
                        <th>Liquidity</th>
                        <th>Peak Liquidity</th>
                        <th>Basis</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(creatorData.dossier?.launches || []).map((launch: any, index: number) => (
                        <tr key={`${launch.mint}-${index}`}>
                          <td>
                            <strong>{launch.symbol || "UNKNOWN"}</strong>
                            <div className="muted tiny font-mono">{launch.mint}</div>
                          </td>
                          <td><span className={`risk ${launch.status === "collapsed" || launch.status === "suspicious" ? "high" : launch.status === "exceptional" ? "low" : "mid"}`}>{launch.status}</span></td>
                          <td>{launch.currentLiquidityUsd == null ? "Unknown" : money(launch.currentLiquidityUsd)}</td>
                          <td>{launch.peakLiquidityUsd == null ? "Unknown" : money(launch.peakLiquidityUsd)}</td>
                          <td className="muted tiny">{launch.statusBasis}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {(!creatorData.dossier?.launches || creatorData.dossier.launches.length === 0) && (
                    <div className="empty">No launch outcomes recorded for this creator yet.</div>
                  )}
                </div>

                <h4 style={{ marginTop: 20 }}>Stored Funding Edges</h4>
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>From</th>
                        <th>To</th>
                        <th>SOL</th>
                        <th>Confidence</th>
                        <th>Observed</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(creatorData.fundingEdges || []).map((edge: any, index: number) => (
                        <tr key={`${edge.signature || index}-${index}`}>
                          <td className="font-mono tiny">{edge.from_wallet}</td>
                          <td className="font-mono tiny">{edge.to_wallet}</td>
                          <td>{edge.sol_amount ?? "—"}</td>
                          <td><span className="tag">{edge.confidence}</span></td>
                          <td>{edge.observed_at ? new Date(edge.observed_at).toLocaleString() : "—"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {(!creatorData.fundingEdges || creatorData.fundingEdges.length === 0) && (
                    <div className="empty">No bounded funding trace stored yet. The scanner records traces for top resolved creators when enabled.</div>
                  )}
                </div>

                {creatorData.dossier?.limitations?.length ? (
                  <div className="callout" style={{ marginTop: 16 }}>
                    <strong>Evidence limits</strong>
                    <ul>
                      {creatorData.dossier.limitations.map((item: string, index: number) => <li key={index}>{item}</li>)}
                    </ul>
                  </div>
                ) : null}
              </div>
            )}
          </div>
        )}

        {tab === "wallets" && (
          <div>
            <h3>Advanced Wallet Intelligence & Cross-Token History</h3>
            <p className="muted small">
              Answer the critical question: &quot;This wallet is holding or buying this token. What other tokens has it been involved in, and what happened to those tokens?&quot;
            </p>

            <div className="trade-form">
              <label>
                Wallet or Deployer Public Address
                <input
                  placeholder="Paste Solana wallet or creator address..."
                  value={targetWallet}
                  onChange={e => setTargetWallet(e.target.value)}
                />
              </label>
              <button className="button primary" disabled={walletSearchBusy || !targetWallet.trim()} onClick={searchWalletHistory}>
                {walletSearchBusy ? "Investigating..." : "Investigate Wallet"}
              </button>
              <button className="button outline" disabled={walletBackfillBusy || walletSearchBusy || !targetWallet.trim()} onClick={backfillWalletHistory}>
                {walletBackfillBusy ? "Reconstructing…" : "Backfill On-Chain History"}
              </button>
            </div>

            {walletBackfillSummary && (
              <div className="callout" style={{ marginTop: 12 }}>
                <strong>{walletBackfillSummary.complete ? "History page completed" : "Partial history reconstruction"}</strong>
                <div className="muted small">
                  {walletBackfillSummary.signaturesScanned || 0} signatures · {walletBackfillSummary.transactionsParsed || 0} parsed transactions ·
                  {walletBackfillSummary.tokenObservationsInserted || 0} SPL balance deltas · {walletBackfillSummary.nativeObservationsInserted || 0} SOL transfers
                </div>
                {walletBackfillSummary.nextBefore && <div className="muted tiny">Continue from signature: {walletBackfillSummary.nextBefore}</div>}
                <div className="muted tiny">SPL deltas are net wallet+mint balance changes, not proof of buys, sells or common ownership.</div>
              </div>
            )}

            {walletHistoryData && (
              <div>
                <div className="portfolio-stats">
                  <div>
                    <span className="muted small">Reputation Category</span>
                    <strong style={{ textTransform: "capitalize" }}>
                      {walletHistoryData.wallet?.reputation_category || "Unknown"}
                    </strong>
                  </div>
                  <div>
                    <span className="muted small">Reputation Score</span>
                    <strong>{walletHistoryData.wallet?.reputation_score ?? "—"}{walletHistoryData.wallet?.reputation_score != null ? "/100" : ""}</strong>
                  </div>
                  <div>
                    <span className="muted small">Cross-Tokens Traded / Held</span>
                    <strong>{walletHistoryData.tokensInvolved?.length || 0} tokens</strong>
                  </div>
                </div>

                {walletHistoryData.coverage && (
                  <div className="callout" style={{ marginTop: 14, marginBottom: 14 }}>
                    <strong>Evidence coverage</strong>
                    <div className="muted small">
                      {walletHistoryData.coverage.activityRows} activity rows · {walletHistoryData.coverage.holderSnapshotRows} holder snapshots · {walletHistoryData.coverage.creatorLaunchRows} creator launches · {walletHistoryData.coverage.tokenTransferRows} SPL deltas · {walletHistoryData.coverage.nativeTransferRows} SOL transfers
                    </div>
                    <div className="muted tiny">{walletHistoryData.coverage.note}</div>
                  </div>
                )}
                {(walletHistoryData.tokenTransfers?.length || walletHistoryData.nativeTransfers?.length) ? (
                  <div className="grid-2" style={{ marginTop: 14, marginBottom: 14 }}>
                    <div className="card">
                      <h4>Recent SPL Balance Changes</h4>
                      {(walletHistoryData.tokenTransfers || []).slice(0, 10).map((transfer, index) => (
                        <div key={transfer.signature + transfer.mint + index} className="list-row">
                          <span>{transfer.direction === "inflow" ? "Inflow" : "Outflow"} · {transfer.uiDelta.toFixed(4)}</span>
                          <span className="muted tiny">{transfer.mint.slice(0, 6)}… · {new Date(transfer.observedAt).toLocaleString()}</span>
                        </div>
                      ))}
                    </div>
                    <div className="card">
                      <h4>Recent Native SOL Transfers</h4>
                      {(walletHistoryData.nativeTransfers || []).slice(0, 10).map((transfer, index) => (
                        <div key={transfer.signature + transfer.counterparty + index} className="list-row">
                          <span>{transfer.direction === "inflow" ? "Inflow" : "Outflow"} · {(Number(transfer.lamports) / 1_000_000_000).toFixed(4)} SOL</span>
                          <span className="muted tiny">{transfer.counterparty.slice(0, 6)}… · {transfer.lamportsExact ? "exact raw amount" : "RPC number precision limited"}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : null}
                <h4>Involved Tokens & Historical Outcomes</h4>
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Token</th>
                        <th>Activity Role</th>
                        <th>Observation Date</th>
                        <th>Current Liquidity</th>
                        <th>Risk Score</th>
                        <th>Outcome Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(walletHistoryData.tokensInvolved || []).map((t, idx) => (
                        <tr key={idx}>
                          <td>
                            <strong>{t.symbol}</strong>
                            <div className="muted tiny">{t.name}</div>
                            <div className="muted tiny font-mono">{t.mint}</div>
                          </td>
                          <td>
                            <span className="tag">{t.activityType}</span>
                          </td>
                          <td>{new Date(t.observedAt).toLocaleString()}</td>
                          <td>{money(t.liquidityUsd)}</td>
                          <td>
                            <span className={`risk ${Number(t.riskScore) >= 70 ? "high" : Number(t.riskScore) >= 40 ? "mid" : "low"}`}>
                              {t.riskScore ?? "—"}
                            </span>
                          </td>
                          <td title={t.outcomeBasis || undefined}>
                            {t.launchOutcome && t.launchOutcome !== "unknown" ? (
                              <span className={`risk ${["suspicious", "collapsed", "abandoned"].includes(t.launchOutcome) ? "high" : t.launchOutcome === "exceptional" ? "low" : "mid"}`}>
                                {String(t.launchOutcome).replace(/_/g, " ")}
                              </span>
                            ) : t.isRuggedOrCollapsed ? (
                              <span className="risk high">Collapsed liquidity (&lt;$2k observed)</span>
                            ) : t.liquidityUsd != null ? (
                              <span className="risk low">Active / liquid at observation</span>
                            ) : (
                              <span className="risk mid">Unknown — no post-launch market observation</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {(!walletHistoryData.tokensInvolved || walletHistoryData.tokensInvolved.length === 0) && (
                    <div className="empty">No historical token launches or holdings recorded for this address yet.</div>
                  )}
                </div>

                {walletHistoryData.relationships && walletHistoryData.relationships.length > 0 && (
                  <div style={{ marginTop: 24 }}>
                    <h4>Detected Wallet Clusters & Co-Trading Evidence</h4>
                    {(walletHistoryData.relationships || []).map((rel, i) => (
                      <div className="row" key={i}>
                        <div>
                          <strong>{rel.relationshipType.replace(/_/g, " ").toUpperCase()}</strong>
                          <div className="muted small">
                            Target: {rel.walletA === targetWallet ? rel.walletB : rel.walletA}
                          </div>
                          <div className="muted tiny">{rel.evidence?.description || "Shared coordinated wallet behavior"}</div>
                        </div>
                        <span className="risk mid">Confidence: {rel.confidenceScore}%</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* SECTION 5: NARRATIVE INTELLIGENCE */}
        {tab === "narratives" && (
          <div>
            <h3>Emerging Meme Narratives & Clusters</h3>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(280px, 1fr))", gap: 12, marginBottom: 20 }}>
              {narratives.map(n => (
                <div className="panel" key={n.id} style={{ padding: 14 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start" }}>
                    <strong>{n.title}</strong>
                    <span className={`risk ${n.narrative_score >= 70 ? "low" : n.narrative_score >= 35 ? "mid" : "high"}`}>
                      Score {n.narrative_score} · {n.status}
                    </span>
                  </div>
                  <div className="muted small" style={{ marginTop: 8 }}>
                    📈 {n.mentions_24h} mentions in 24h across {n.sources_24h} distinct sources
                  </div>
                  <div className="muted tiny" style={{ marginTop: 4 }}>
                    Last seen: {new Date(n.last_seen_at).toLocaleTimeString()}
                  </div>
                </div>
              ))}
            </div>

            <h3>Multi-Platform Social Stream & Shilling Detection</h3>
            <div>
              {socialEvents.map(s => (
                <div className="row" key={s.id} style={{ alignItems: "flex-start", padding: "10px 0" }}>
                  <div style={{ flex: 1 }}>
                    <div style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 4 }}>
                      <span className="tag">{s.source}</span>
                      <span className="muted tiny">{new Date(s.observed_at).toLocaleTimeString()}</span>
                    </div>
                    <div style={{ fontSize: 13, lineHeight: 1.4, color: "#dbeafe" }}>{s.text_content}</div>
                  </div>
                  {s.url && (
                    <a href={s.url} target="_blank" rel="noopener noreferrer" className="text-button" style={{ fontSize: 11 }}>
                      View Post ↗
                    </a>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}

        {/* SECTION 6: RISK ANALYSIS & HONEYPOT DETECTION */}
        {tab === "risk" && (
          <div>
            <h3>Advanced Rug-Pull & Honeypot Detection</h3>
            <p className="muted small">
              Deep contract verification: mint authorities, freeze authorities, whale concentration, Token-2022 transfer fee extensions, and verified LP burn status.
            </p>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Token</th>
                    <th>Risk Score</th>
                    <th>Mint Renounced</th>
                    <th>Freeze Renounced</th>
                    <th>LP Burn Status</th>
                    <th>Top 10 Whale %</th>
                    <th>Warning Flags</th>
                  </tr>
                </thead>
                <tbody>
                  {tokens.map(t => {
                    const flags = parseList(t.flags_json);
                    const unknowns = parseList(t.unknowns_json);
                    const mintEnabled = flags.some(f => /mint authority enabled/i.test(f));
                    const mintUnknown = !mintEnabled && unknowns.some(f => /mint authority/i.test(f));
                    const freezeEnabled = flags.some(f => /freeze authority enabled/i.test(f));
                    const freezeUnknown = !freezeEnabled && unknowns.some(f => /freeze authority/i.test(f));
                    const lpUnknown = unknowns.some(f => /lp burn|lp lock|lp.*verif/i.test(f));
                    const lpVerified = t.lp_burned_percent != null && t.lp_burned_percent > 95 && !lpUnknown;
                    return (
                      <tr key={t.mint}>
                        <td>
                          <strong>{t.symbol || "UNKNOWN"}</strong>
                          <div className="muted tiny font-mono">{t.mint}</div>
                        </td>
                        <td>
                          <span className={`risk ${Number(t.risk_score) >= 70 ? "high" : Number(t.risk_score) >= 40 ? "mid" : "low"}`}>
                            {t.risk_score ?? "—"}/100
                          </span>
                        </td>
                        <td title={mintUnknown ? "Mint authority could not be verified in the latest assessment" : undefined}>
                          {mintEnabled ? "❌ Enabled" : mintUnknown ? "⚠️ Not verified" : "✅ Renounced / disabled"}
                        </td>
                        <td title={freezeUnknown ? "Freeze authority could not be verified in the latest assessment" : undefined}>
                          {freezeEnabled ? "❌ Enabled" : freezeUnknown ? "⚠️ Not verified" : "✅ Renounced / disabled"}
                        </td>
                        <td title={lpUnknown ? "LP burn or lock is not verified for this token" : undefined}>
                          {lpVerified ? "🔥 Burned / locked (reported)" : "⚠️ Not verified"}
                        </td>
                        <td>{t.top10_holder_percent != null ? `${t.top10_holder_percent.toFixed(1)}%` : "—"}</td>
                        <td>
                          <div className="muted tiny" style={{ maxWidth: 300, overflow: "hidden", textOverflow: "ellipsis" }}>
                            {flags.join(" · ") || "No adverse flags in available checks; unverified checks remain"}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* SECTION 7: BREAKOUT RADAR */}
        {tab === "breakouts" && (
          <div>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14 }}>
              <div>
                <h3>Breakout & Early Attention Signals</h3>
                <p className="muted small">
                  Identifies volume acceleration surges, liquidity expansions, confirmed breakouts, and overextended distribution warnings.
                </p>
              </div>
              <button className="button primary" disabled={busy} onClick={scanBreakouts}>
                Scan Breakouts Now
              </button>
            </div>

            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Token</th>
                    <th>Signal Type</th>
                    <th>Confidence</th>
                    <th>Momentum</th>
                    <th>Vol Acceleration</th>
                    <th>Detected Time</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {breakoutSignals.map(sig => (
                    <tr key={sig.id}>
                      <td>
                        <strong>{sig.symbol || sig.mint.slice(0, 6)}</strong>
                        <div className="muted tiny font-mono">{sig.mint}</div>
                      </td>
                      <td>
                        <span
                          className={`badge ${
                            sig.signal_type === "confirmed_breakout"
                              ? "pumpfun"
                              : sig.signal_type === "overextended"
                              ? "meteora"
                              : "raydium"
                          }`}
                        >
                          {sig.signal_type.replace(/_/g, " ").toUpperCase()}
                        </span>
                      </td>
                      <td>{sig.confidence}%</td>
                      <td>
                        <span className="risk low">{sig.momentum_score}</span>
                      </td>
                      <td>{sig.volume_acceleration_pct != null ? `+${sig.volume_acceleration_pct}%` : "—"}</td>
                      <td>{new Date(sig.detected_at).toLocaleTimeString()}</td>
                      <td>
                        <button
                          className="button primary"
                          style={{ padding: "4px 10px", fontSize: 11 }}
                          onClick={() => {
                            setBuyMint(sig.mint);
                            setLiveSwapMint(sig.mint);
                            setTab(tradingMode === "simulation" ? "paper" : "live_swap");
                          }}
                        >
                          Trade ⚡
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {breakoutSignals.length === 0 && (
                <div className="empty">No active breakout signals detected. Click &quot;Scan Breakouts Now&quot;.</div>
              )}
            </div>
          </div>
        )}

        {/* SECTION 8: PAPER TRADING */}
        {tab === "paper" && (
          <div>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14 }}>
              <h3>Simulated Paper Trading Terminal</h3>
              <button className="button outline" style={{ fontSize: 11 }} onClick={() => setShowResetModal(true)}>
                ⚙️ Adjust Bankroll ($5, $20, $50, $100, Custom)
              </button>
            </div>

            <div className="trade-form" style={{ marginBottom: 14 }}>
              <label>
                Paper Session
                <select value={activeSession} onChange={e => setActiveSession(e.target.value)}>
                  {paperSessions.length === 0 && <option value="default">default</option>}
                  {paperSessions.map(session => (
                    <option key={session.id} value={session.id}>
                      {session.name || session.id} · {session.status} · {usd(session.cashBalance ?? session.cash_balance)} cash
                    </option>
                  ))}
                </select>
              </label>
              <label>
                New Session ID
                <input
                  placeholder="e.g. momentum-test-01"
                  value={newSessionName}
                  onChange={e => setNewSessionName(e.target.value)}
                />
              </label>
              <button className="button outline" disabled={busy || !newSessionName.trim()} onClick={createPaperSession}>
                Create Independent Session
              </button>
            </div>

            <div className="portfolio-stats">
              <div>
                <span className="muted small">Total Virtual Equity</span>
                <strong>{usd(portfolio?.total_equity_usd)}{portfolio?.equity_status === "partial" && <span className="muted tiny"> · partial</span>}</strong>
                {portfolio?.equity_status === "partial" && <div className="muted tiny">{portfolio.data_quality?.stalePricePositions || 0} stale · {portfolio.data_quality?.unknownPricePositions || 0} missing price(s); excluded from valuation.</div>}
              </div>
              <div>
                <span className="muted small">Available Cash</span>
                <strong>{usd(portfolio?.cash_balance)}</strong>
              </div>
              <div>
                <span className="muted small">Unrealized P&L</span>
                <strong>{portfolio?.equity_status === "partial" ? "Incomplete — stale prices" : usd(portfolio?.unrealized_pnl_usd)}</strong>
              </div>
              <div>
                <span className="muted small">Realized P&L / Win Rate</span>
                <strong style={{ color: (portfolio?.realized_pnl_usd || 0) >= 0 ? "#86efac" : "#fca5a5" }}>
                  {usd(portfolio?.realized_pnl_usd)} ({portfolio?.win_rate_pct || 0}% wins)
                </strong>
              </div>
            </div>

            <div className="trade-form">
              <label>
                Token Mint Address
                <input
                  placeholder="Paste Solana token mint address..."
                  value={buyMint}
                  onChange={e => setBuyMint(e.target.value)}
                />
              </label>
              <label>
                USD Amount to Simulate
                <input
                  type="number"
                  min="1"
                  step="1"
                  value={buyUsd}
                  onChange={e => setBuyUsd(e.target.value)}
                />
              </label>
              <button className="button primary" disabled={busy || !buyMint.trim()} onClick={paperBuy}>
                Simulate Buy (50 bps slippage)
              </button>
            </div>

            <h4>Open Simulated Positions</h4>
            {(portfolio?.positions || []).filter(p => p.status === "open").map(p => (
              <div className="row" key={p.id}>
                <div>
                  <strong>{p.symbol || p.mint.slice(0, 8)}</strong>
                  <div className="muted small">
                    {p.quantity.toFixed(6)} tokens · Remaining cost: {usd(p.entry_value_usd)} · Current: {p.price_status === "fresh" && p.current_price_usd != null ? money(p.quantity * p.current_price_usd) : p.price_status === "stale" ? "Unavailable · stale price" : "Unavailable · no price"}
                  </div>
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
                  <span style={{ fontWeight: 700, color: p.unrealized_pnl_usd == null ? "var(--muted)" : p.unrealized_pnl_usd >= 0 ? "#86efac" : "#fca5a5" }}>
                    {p.price_status === "fresh" && p.unrealized_pnl_usd != null ? `${usd(p.unrealized_pnl_usd)} (${(p.unrealized_pnl_pct || 0) > 0 ? "+" : ""}${p.unrealized_pnl_pct || 0}%)` : "— · price unavailable"}
                  </span>
                  <button className="button outline" style={{ padding: "5px 10px", fontSize: 11 }} disabled={busy} onClick={() => paperSell(p.id, 0.25)}>
                    Sell 25%
                  </button>
                  <button className="button outline" style={{ padding: "5px 10px", fontSize: 11 }} disabled={busy} onClick={() => paperSell(p.id, 0.5)}>
                    Sell 50%
                  </button>
                  <button className="button danger" style={{ padding: "5px 12px", fontSize: 11 }} disabled={busy} onClick={() => paperSell(p.id, 1)}>
                    Simulate Sell
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        {/* SECTION 9: WALLET CONNECTION / JUPITER SWAP WORKSPACE */}
        {tab === "live_swap" && (
          <div>
            <h3>Wallet connection & Jupiter swap workspace</h3>
            <p className="muted small">
              Connect a supported Solana wallet to inspect its balances. Wallet keys remain in the wallet; no seed phrase or private key is requested. Live swaps remain disabled until separately authorised.
            </p>

            {!phantomAddress ? (
              <div className="empty" style={{ background: "#0e1622", borderRadius: 12, padding: 30 }}>
                <h3>Connect a Solana wallet</h3>
                <p className="muted small" style={{ maxWidth: 460, margin: "10px auto 20px" }}>
                  Choose a wallet available in this browser session. The wallet controls the selected account; Radar never requests recovery phrases or private keys.
                </p>
                <div style={{ display: "flex", justifyContent: "center", gap: 8, flexWrap: "wrap" }}>
                  {getInjectedSolanaWallets().map(wallet => <button key={wallet.id} className="button warning" onClick={() => void connectWallet(wallet.id)}>Connect {wallet.name}</button>)}
                  {getInjectedSolanaWallets().length === 0 && <span className="muted tiny">Open this page inside Phantom, Solflare or Backpack to connect.</span>}
                </div>
              </div>
            ) : (
              <div>
                <div className="card" style={{ marginBottom: 14, padding: 14 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12 }}>
                    <strong>Wallet balances</strong>
                    <button className="button outline" style={{ padding: "5px 10px", fontSize: 11 }} disabled={walletBalancesBusy} onClick={() => phantomAddress && void fetchWalletBalances(phantomAddress)}>
                      {walletBalancesBusy ? "Refreshing…" : "Refresh"}
                    </button>
                  </div>
                  <div className="muted small" style={{ marginTop: 6 }}>
                    SOL: {solBalance == null ? "Unavailable" : solBalance.toFixed(6)} · SPL token accounts include Token and Token-2022.
                  </div>
                  {walletBalancesNotice && <div className="muted tiny" style={{ marginTop: 6 }}>{walletBalancesNotice}</div>}
                  {splBalances.length > 0 ? (
                    <div style={{ display: "grid", gap: 7, marginTop: 10 }}>
                      {splBalances.slice(0, 12).map(balance => (
                        <div key={balance.mint} style={{ display: "flex", justifyContent: "space-between", gap: 12, fontSize: 12 }}>
                          <span className="font-mono">{balance.mint.slice(0, 6)}…{balance.mint.slice(-5)}</span>
                          <span>{formatRawTokenAmount(balance.rawAmount, balance.decimals)} <span className="muted">· {balance.tokenAccounts} account{balance.tokenAccounts === 1 ? "" : "s"}</span></span>
                        </div>
                      ))}
                      {splBalances.length > 12 && <div className="muted tiny">Showing 12 of {splBalances.length} token mints.</div>}
                    </div>
                  ) : (
                    <div className="muted tiny" style={{ marginTop: 8 }}>{walletBalancesBusy ? "Loading token balances…" : "No non-zero SPL token balances returned."}</div>
                  )}
                </div>
                <div className="trade-form">
                  <label>
                    Token Mint to Swap
                    <input
                      placeholder="Paste Solana token mint address..."
                      value={liveSwapMint}
                      onChange={e => { setLiveSwapMint(e.target.value); setLiveQuote(null); }}
                    />
                  </label>
                  <div style={{display:"flex",gap:8,marginBottom:12}}>
                    <button className={liveSwapDirection === "buy" ? "button primary" : "button outline"} onClick={() => {setLiveSwapDirection("buy");setLiveQuote(null);setLiveSwapAmount("0.1");}}>Buy with SOL</button>
                    <button className={liveSwapDirection === "sell" ? "button primary" : "button outline"} onClick={() => {setLiveSwapDirection("sell");setLiveQuote(null);setLiveSwapAmount("1");}}>Sell for SOL</button>
                  </div>
                  <label>
                    {liveSwapDirection === "buy" ? `SOL to spend (Balance: ${solBalance != null ? `${solBalance.toFixed(3)} SOL` : "—"})` : "Token amount to sell"}
                    <input
                      type="number"
                      step="any"
                      min="0.000000001"
                      value={liveSwapAmount}
                      onChange={e => { setLiveSwapAmount(e.target.value); setLiveQuote(null); }}
                    />
                  </label>
                  <button
                    className="button primary"
                    disabled={quoteBusy || !liveSwapMint.trim()}
                    onClick={() => fetchJupiterQuote(liveSwapMint.trim(), liveSwapAmount, liveSwapDirection)}
                  >
                    {quoteBusy ? "Quoting…" : `Get Live ${liveSwapDirection === "buy" ? "Buy" : "Sell"} Quote`}
                  </button>
                </div>

                {liveQuote && (
                  <div className="panel" style={{ margin: "16px 0", border: "1px solid #3b82f6" }}>
                    <h4>Jupiter v6 Aggregator Route Review</h4>
                    <div style={{ display: "flex", justifyContent: "space-between", margin: "12px 0" }}>
                      <div>
                        <span className="muted small">Pay:</span>
                        <strong> {liveSwapAmount} {liveSwapDirection === "buy" ? "SOL" : "tokens"}</strong>
                      </div>
                      <div style={{ textAlign: "right" }}>
                        <span className="muted small">Receive:</span>
                        <strong style={{ color: "#86efac" }}>
                          {" "}
                          ~{compact(Number(liveQuote.outAmount) / (10 ** liveQuote.outputDecimals))} {liveSwapDirection === "buy" ? "tokens" : "SOL"}
                        </strong>
                      </div>
                    </div>
                    <div className="muted tiny">
                      Price Impact: {liveQuote.priceImpactPct || "0"}% · Slippage: {slippageToleranceBps / 100}% · Fee Payer: {phantomAddress.slice(0, 6)}...
                    </div>

                    <div style={{ marginTop: 16, display: "flex", gap: 10 }}>
                      <button
                        className="button primary"
                        style={{ flex: 1, padding: "12px 0", fontSize: 14 }}
                        disabled={swapExecuting}
                        onClick={executeDirectSwap}
                      >
                        {swapExecuting ? "Signing & Confirming on Solana..." : `⚡ Approve & Execute Swap in ${walletProviderName || "your wallet"}`}
                      </button>
                    </div>

                    {txSignature && (
                      <div style={{ marginTop: 14 }}>
                        <span className="muted small">Status: </span>
                        <span className={`risk ${txStatus === "confirmed" ? "low" : txStatus === "failed" ? "high" : "mid"}`}>
                          {txStatus?.toUpperCase()}
                        </span>
                        <div style={{ marginTop: 6 }}>
                          <a
                            href={`https://solscan.io/tx/${txSignature}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-button"
                          >
                            View Transaction on Solscan ↗
                          </a>
                          <button className="button outline" style={{marginLeft:10,padding:"5px 9px",fontSize:11}} onClick={() => void refreshSwapStatus()}>
                            Check status
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                <div className="external-links" style={{ marginTop: 20 }}>
                  <span className="muted small" style={{ alignSelf: "center", marginRight: 6 }}>External Swap Interfaces:</span>
                  {liveSwapMint && (
                    <>
                      <a className="external-link" href={`https://jup.ag/swap/SOL-${liveSwapMint}`} target="_blank" rel="noopener noreferrer">
                        Jupiter Swap ↗
                      </a>
                      <a className="external-link" href={`https://raydium.io/swap/?inputMint=sol&outputMint=${liveSwapMint}`} target="_blank" rel="noopener noreferrer">
                        Raydium ↗
                      </a>
                      <a className="external-link" href={`https://dexscreener.com/solana/${liveSwapMint}`} target="_blank" rel="noopener noreferrer">
                        DEX Screener ↗
                      </a>
                      <a className="external-link" href={`https://photon-sol.tinyastro.io/en/r/@degenradar/${liveSwapMint}`} target="_blank" rel="noopener noreferrer">
                        Photon ↗
                      </a>
                    </>
                  )}
                </div>
              </div>
            )}
          </div>
        )}

        {/* SECTION 10: PORTFOLIO */}
        {tab === "portfolio" && (
          <div>
            <h3>Consolidated Portfolio & Trade Analytics</h3>
            <div className="portfolio-stats">
              <div>
                <span className="muted small">Simulation Cash</span>
                <strong>{usd(portfolio?.cash_balance)}</strong>
              </div>
              <div>
                <span className="muted small">Total Simulation Equity</span>
                <strong>{usd(portfolio?.total_equity_usd)}</strong>
              </div>
              <div>
                <span className="muted small">Live Phantom SOL</span>
                <strong>{solBalance != null ? `${solBalance.toFixed(3)} SOL` : "Not connected"}</strong>
              </div>
            </div>

            <h4>Simulation Trade Execution Log</h4>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Side</th>
                    <th>Token</th>
                    <th>Executed Time</th>
                    <th>Fill Price</th>
                    <th>Notional</th>
                    <th>Fee</th>
                  </tr>
                </thead>
                <tbody>
                  {(portfolio?.trades || []).map(t => (
                    <tr key={t.id}>
                      <td>
                        <span className={`tag ${t.side === "buy" ? "low" : "high"}`}>{t.side.toUpperCase()}</span>
                      </td>
                      <td>
                        <strong>{t.symbol || t.mint.slice(0, 6)}</strong>
                        <div className="muted tiny font-mono">{t.mint}</div>
                      </td>
                      <td>{new Date(t.executed_at).toLocaleString()}</td>
                      <td>{money(t.simulated_price_usd)}</td>
                      <td>{usd(t.notional_usd)}</td>
                      <td>{usd(t.fees_usd)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* SECTION 11: ALERTS CENTER */}
        {tab === "alerts" && (
          <div>
            <h3>Real-Time Alerts ({alerts.length})</h3>
            {alerts.map(a => {
              let payload: any = {};
              try {
                payload = JSON.parse(a.payload_json);
              } catch {}
              return (
                <article className="alert-row" key={a.id}>
                  <div>
                    <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                      <strong>{a.kind.replace(/-/g, " ").toUpperCase()}</strong>
                      <span className={`risk ${a.severity === "critical" ? "high" : a.severity === "warning" ? "mid" : "low"}`}>
                        {a.severity}
                      </span>
                    </div>
                    <div className="muted small" style={{ marginTop: 4 }}>
                      Subject: {a.subject_id} · Triggered: {new Date(a.created_at).toLocaleString()}
                    </div>
                    {a.delivered_at && (
                      <div className="muted tiny" style={{ color: "#6ee7b7" }}>
                        ✓ Dispatched to Telegram at {new Date(a.delivered_at).toLocaleTimeString()}
                      </div>
                    )}
                    <pre style={{ marginTop: 6 }}>{JSON.stringify(payload, null, 2)}</pre>
                  </div>
                </article>
              );
            })}
          </div>
        )}

        {/* SECTION 12: BACKTESTING ENGINE */}
        {tab === "backtesting" && (
          <div>
            <h3>Deterministic Historical Backtesting Engine</h3>
            <p className="muted small">
              Evaluate trading strategies against recorded historical token snapshots without look-ahead bias.
            </p>

            <div className="panel" style={{ padding: 18, marginBottom: 20 }}>
              <h4>Strategy Parameters</h4>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(200px, 1fr))", gap: 12 }}>
                <label style={{ fontSize: 12, color: "#8b99ac" }}>
                  Strategy Name:
                  <input
                    value={btName}
                    onChange={e => setBtName(e.target.value)}
                    style={{ width: "100%", background: "#111924", border: "1px solid #283749", color: "#fff", padding: 8, borderRadius: 6, marginTop: 4 }}
                  />
                </label>
                <label style={{ fontSize: 12, color: "#8b99ac" }}>
                  Min Momentum Score:
                  <input
                    type="number"
                    value={btMinMom}
                    onChange={e => setBtMinMom(Number(e.target.value))}
                    style={{ width: "100%", background: "#111924", border: "1px solid #283749", color: "#fff", padding: 8, borderRadius: 6, marginTop: 4 }}
                  />
                </label>
                <label style={{ fontSize: 12, color: "#8b99ac" }}>
                  Max Risk Score:
                  <input
                    type="number"
                    value={btMaxRisk}
                    onChange={e => setBtMaxRisk(Number(e.target.value))}
                    style={{ width: "100%", background: "#111924", border: "1px solid #283749", color: "#fff", padding: 8, borderRadius: 6, marginTop: 4 }}
                  />
                </label>
                <label style={{ fontSize: 12, color: "#8b99ac" }}>
                  Take Profit (%):
                  <input
                    type="number"
                    value={btTakeProfit}
                    onChange={e => setBtTakeProfit(Number(e.target.value))}
                    style={{ width: "100%", background: "#111924", border: "1px solid #283749", color: "#fff", padding: 8, borderRadius: 6, marginTop: 4 }}
                  />
                </label>
                <label style={{ fontSize: 12, color: "#8b99ac" }}>
                  Stop Loss (%):
                  <input
                    type="number"
                    value={btStopLoss}
                    onChange={e => setBtStopLoss(Number(e.target.value))}
                    style={{ width: "100%", background: "#111924", border: "1px solid #283749", color: "#fff", padding: 8, borderRadius: 6, marginTop: 4 }}
                  />
                </label>
                <label style={{ fontSize: 12, color: "#8b99ac" }}>
                  Initial Capital ($):
                  <input
                    type="number"
                    value={btCapital}
                    onChange={e => setBtCapital(Number(e.target.value))}
                    style={{ width: "100%", background: "#111924", border: "1px solid #283749", color: "#fff", padding: 8, borderRadius: 6, marginTop: 4 }}
                  />
                </label>
              </div>
              <button className="button primary" style={{ marginTop: 14 }} disabled={btBusy} onClick={runBacktest}>
                {btBusy ? "Simulating Strategy..." : "Run Historical Backtest"}
              </button>
            </div>

            <h4>Recent Backtest Strategy Runs</h4>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Strategy</th>
                    <th>Total Trades</th>
                    <th>Win Rate</th>
                    <th>Total ROI</th>
                    <th>Max Drawdown</th>
                    <th>Profit Factor</th>
                  </tr>
                </thead>
                <tbody>
                  {backtestRuns.map(r => (
                    <tr key={r.id}>
                      <td>
                        <strong>{r.name}</strong>
                        <div className="muted tiny font-mono">{r.id}</div>
                      </td>
                      <td>{r.total_trades}</td>
                      <td>
                        <strong style={{ color: r.win_rate_pct >= 50 ? "#86efac" : "#fca5a5" }}>
                          {r.win_rate_pct}%
                        </strong>
                      </td>
                      <td>
                        <strong style={{ color: r.total_return_pct >= 0 ? "#86efac" : "#fca5a5" }}>
                          {r.total_return_pct > 0 ? "+" : ""}{r.total_return_pct}%
                        </strong>
                      </td>
                      <td>{r.max_drawdown_pct}%</td>
                      <td>{r.profit_factor}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {backtestRuns.length === 0 && (
                <div className="empty">No backtests executed yet. Configure parameters above and run your first backtest.</div>
              )}
            </div>
          </div>
        )}

        {/* SECTION 13: PROVIDER HEALTH */}
        {tab === "providers" && (
          <div>
            <h3>Data Providers & Adapters Status</h3>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(280px, 1fr))", gap: 12 }}>
              {providersHealth.map(p => (
                <div className="panel" key={p.providerId} style={{ padding: 14 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                    <strong>{p.name}</strong>
                    <span className={`risk ${p.status === "healthy" ? "low" : p.status === "degraded" || p.status === "rate_limited" ? "mid" : "high"}`}>
                      {p.status}
                    </span>
                  </div>
                  <div className="muted tiny" style={{ marginTop: 6 }}>Category: {p.category.toUpperCase()}</div>
                  {p.latencyMs != null && <div className="muted tiny">Latency: {p.latencyMs} ms</div>}
                  {p.details && (
                    <div className="muted tiny" style={{ marginTop: 4 }}>
                      {JSON.stringify(p.details).slice(0, 100)}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}

        {/* SECTION 14: SETTINGS & MASSAF-STYLE ENVIRONMENT CONFIGURATION */}
        {tab === "settings" && (
          <div>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14 }}>
              <h3>System Administration & Environment Configuration</h3>
              <button
                className="button outline"
                style={{ fontSize: 11 }}
                onClick={async () => {
                  try {
                    const [status, providers] = await Promise.all([
                      apiRequest<any>("/api/status"),
                      apiRequest<any[]>("/api/providers").catch(() => []),
                    ]);
                    setEnvStatusData({ status, providers });
                    setProvidersHealth(providers);
                    setMessage("Public runtime diagnostics refreshed. Secret values are never exposed.");
                  } catch {
                    setError("Unable to retrieve public runtime diagnostics from the backend");
                  }
                }}
              >
                🔄 Refresh Diagnostics
              </button>
            </div>

            <p className="muted small" style={{ marginBottom: 18 }}>
              System settings and provider connectivity modeled after the MASSAF administrative experience. Secret credentials remain strictly protected on the backend and are never exposed to browser JavaScript.
            </p>

            {/* Environment Overview Grid */}
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(320px, 1fr))", gap: 14, marginBottom: 24 }}>
              <div className="panel" style={{ padding: 16 }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <strong>Cloudflare Infrastructure</strong>
                  <span className={`risk ${overview ? "low" : "high"}`}>{overview ? "API responding" : "Not verified"}</span>
                </div>
                <div style={{ marginTop: 12, fontSize: 12 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", padding: "4px 0" }}>
                    <span className="muted">D1 Database (SQLite):</span>
                    <strong style={{ color: overview ? "#86efac" : "#fca5a5" }}>{overview ? "Available (DB)" : "Not verified"}</strong>
                  </div>
                  <div style={{ display: "flex", justifyContent: "space-between", padding: "4px 0" }}>
                    <span className="muted">Durable Objects:</span>
                    <strong>{overview?.providers?.pumpPortal === "configured" ? "Configured (PUMPPORTAL_STREAM)" : "Optional / not verified"}</strong>
                  </div>
                  <div style={{ display: "flex", justifyContent: "space-between", padding: "4px 0" }}>
                    <span className="muted">Last scheduled run:</span>
                    <strong>{overview?.recentRuns?.[0] ? `${overview.recentRuns[0].job_name} · ${overview.recentRuns[0].status}` : "No run observed"}</strong>
                  </div>
                </div>
              </div>

              <div className="panel" style={{ padding: 16 }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <strong>Solana Infrastructure</strong>
                  <span className={`risk ${providersHealth.some(p => p.providerId === "solana-rpc" && p.status === "healthy") ? "low" : "mid"}`}>
                    {providersHealth.some(p => p.providerId === "solana-rpc" && p.status === "healthy") ? "Checked healthy" : "Check pending"}
                  </span>
                </div>
                <div style={{ marginTop: 12, fontSize: 12 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", padding: "4px 0" }}>
                    <span className="muted">Network Target:</span>
                    <strong>Solana Mainnet-Beta</strong>
                  </div>
                  <div style={{ display: "flex", justifyContent: "space-between", padding: "4px 0" }}>
                    <span className="muted">RPC Provider:</span>
                    <strong>{overview?.providers?.solanaRpc || "Unknown"}</strong>
                  </div>
                  <div style={{ display: "flex", justifyContent: "space-between", padding: "4px 0" }}>
                    <span className="muted">DexScreener API:</span>
                    <strong>{providersHealth.find(p => p.providerId === "dexscreener")?.status || "Not checked"}</strong>
                  </div>
                </div>
              </div>

              <div className="panel" style={{ padding: 16 }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <strong>Security & Separation</strong>
                  <span className="risk low">Enforced</span>
                </div>
                <div style={{ marginTop: 12, fontSize: 12 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", padding: "4px 0" }}>
                    <span className="muted">Admin Authentication:</span>
                    <strong>ADMIN_SECRET (Fail-closed)</strong>
                  </div>
                  <div style={{ display: "flex", justifyContent: "space-between", padding: "4px 0" }}>
                    <span className="muted">Social Ingest Token:</span>
                    <strong>SOCIAL_INGEST_SECRET (Isolated)</strong>
                  </div>
                  <div style={{ display: "flex", justifyContent: "space-between", padding: "4px 0" }}>
                    <span className="muted">Telegram Webhook:</span>
                    <strong>TELEGRAM_WEBHOOK_SECRET</strong>
                  </div>
                </div>
              </div>

              <div className="panel" style={{ padding: 16 }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <strong>Spotify Streaming Player</strong>
                  <span className="tag neutral">OAuth / Premium</span>
                </div>
                <div style={{ marginTop: 12, fontSize: 12 }}>
                  <p className="muted tiny" style={{ margin: "0 0 8px 0" }}>
                    Connect your Spotify account to search tracks and control playback from this terminal. Requires an eligible Spotify Premium account and a registered redirect URL. Commercial playback is subject to Spotify's developer approval and terms.
                  </p>
                  <label style={{ fontSize: 11, color: "#8b99ac", display: "block" }}>
                    Spotify Developer Client ID:
                    <input
                      placeholder="Enter Client ID from developer.spotify.com"
                      value={spotifyClientId}
                      onChange={e => {
                        setSpotifyClientId(e.target.value);
                        if (typeof window !== "undefined") localStorage.setItem("radar_spotify_client_id", e.target.value);
                      }}
                      style={{ width: "100%", background: "#111924", border: "1px solid #283749", color: "#fff", padding: 6, borderRadius: 4, marginTop: 4, fontSize: 11 }}
                    />
                  </label>
                </div>
              </div>
            </div>

            <h4>Operator Access</h4>
            <div className="panel" style={{ padding: 18, marginBottom: 18 }}>
              <p className="muted small" style={{ marginTop: 0 }}>
                Cloudflare secrets must also be entered in this browser. ADMIN_SECRET enables paper trading and all admin actions. INTERNAL_WORKER_SECRET is an optional separate credential for manual scanner triggers. They are stored locally and sent only to the Radar API; neither is included in the public bundle.
              </p>
              <label style={{ fontSize: 13, color: "#8b99ac", display: "block", marginBottom: 10 }}>
                Admin access token (`ADMIN_SECRET`) — required for paper trading
                <input type="password" autoComplete="off" placeholder="Paste the exact Worker ADMIN_SECRET" value={authSecretInput} onChange={e => setAuthSecretInput(e.target.value)} style={{ width: "100%", background: "#111924", border: "1px solid #283749", color: "#fff", padding: 8, borderRadius: 6, marginTop: 4 }} />
              </label>
              <label style={{ fontSize: 13, color: "#8b99ac", display: "block", marginBottom: 10 }}>
                Internal scanner token (`INTERNAL_WORKER_SECRET`) — optional fallback for manual scans
                <input type="password" autoComplete="off" placeholder="Paste the exact Worker INTERNAL_WORKER_SECRET" value={internalSecretInput} onChange={e => setInternalSecretInput(e.target.value)} style={{ width: "100%", background: "#111924", border: "1px solid #283749", color: "#fff", padding: 8, borderRadius: 6, marginTop: 4 }} />
              </label>
              <div className="row" style={{ justifyContent: "flex-start", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                <button
                  className="button primary"
                  onClick={() => {
                    if (typeof window === "undefined") return;
                    if (authSecretInput.trim()) localStorage.setItem("radar_auth_secret", authSecretInput.trim());
                    else localStorage.removeItem("radar_auth_secret");
                    if (internalSecretInput.trim()) localStorage.setItem("radar_internal_secret", internalSecretInput.trim());
                    else localStorage.removeItem("radar_internal_secret");
                    setOperatorAccessVerified(false);
                    setInternalAccessVerified(false);
                    setMessage(authSecretInput.trim() || internalSecretInput.trim() ? "Credentials stored in this browser. Verify them before scanning or paper trading." : "Operator credentials cleared");
                  }}
                >
                  Save Token
                </button>
                <button className="button outline" disabled={busy || (!authSecretInput.trim() && !internalSecretInput.trim())} onClick={verifyOperatorAccess}>
                  Verify Access
                </button>
                <span className="muted small" role="status" aria-live="polite">
                  {operatorAccessVerified ? "✓ Admin verified" : "Admin not verified"} · {internalAccessVerified ? "✓ Internal verified" : "Internal not verified"}
                </span>
                <button
                  className="button outline"
                  onClick={() => {
                    if (typeof window !== "undefined") {
                      localStorage.removeItem("radar_auth_secret");
                      localStorage.removeItem("radar_internal_secret");
                    }
                    setAuthSecretInput("");
                    setInternalSecretInput("");
                    setOperatorAccessVerified(false);
                    setInternalAccessVerified(false);
                    setMessage("Operator credentials cleared");
                  }}
                >
                  Clear Token
                </button>
              </div>
            </div>

            <h4>Terminal Execution & RPC Parameters</h4>
            <div className="panel" style={{ padding: 18 }}>
              <label style={{ fontSize: 13, color: "#8b99ac", display: "block", marginBottom: 12 }}>
                Solana RPC Endpoint Override:
                <input
                  value={customRpcUrl}
                  onChange={e => setCustomRpcUrl(e.target.value)}
                  style={{ width: "100%", background: "#111924", border: "1px solid #283749", color: "#fff", padding: 8, borderRadius: 6, marginTop: 4 }}
                />
              </label>

              <label style={{ fontSize: 13, color: "#8b99ac", display: "block", marginBottom: 12 }}>
                Default Slippage Tolerance (Basis Points):
                <input
                  type="number"
                  value={slippageToleranceBps}
                  onChange={e => setSlippageToleranceBps(Number(e.target.value))}
                  style={{ width: "100%", background: "#111924", border: "1px solid #283749", color: "#fff", padding: 8, borderRadius: 6, marginTop: 4 }}
                />
                <span className="muted tiny">50 bps = 0.5% · 100 bps = 1.0%</span>
              </label>

              <div className="notice info" style={{ marginTop: 14 }}>
                <strong>Trading Principles:</strong> Simulation Mode is always the default. Wallet connection is non-custodial. Any future transaction must be reviewed and signed by the selected wallet; private keys never enter this app. Live trading is currently disabled.
              </div>
            </div>
          </div>
        )}
      </section>

      {/* Token Inspector Modal */}
      {inspectedToken && (
        <div className="modal-overlay" onClick={() => setInspectedToken(null)}>
          <div className="modal" onClick={e => e.stopPropagation()}>
            <div className="modal-header">
              <div>
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <h2 style={{ margin: 0 }}>
                    {inspectedToken.symbol || "UNKNOWN"} · {inspectedToken.name}
                  </h2>
                  {inspectedToken.launchpad && (
                    <span className={`badge ${inspectedToken.launchpad}`}>{inspectedToken.launchpad}</span>
                  )}
                </div>
                <div className="muted tiny font-mono" style={{ marginTop: 4 }}>
                  Mint: {inspectedToken.mint}
                </div>
              </div>
              <button className="modal-close" onClick={() => setInspectedToken(null)}>
                ×
              </button>
            </div>

            {/* Price & Metrics */}
            <div className="portfolio-stats">
              <div>
                <span className="muted small">Price USD</span>
                <strong>{money(inspectedToken.price_usd)}</strong>
              </div>
              <div>
                <span className="muted small">Liquidity</span>
                <strong>{money(inspectedToken.liquidity_usd)}</strong>
              </div>
              <div>
                <span className="muted small">1h Volume / Momentum</span>
                <strong>
                  {money(inspectedToken.volume_1h_usd)} · {inspectedToken.momentum_score ?? "—"}
                </strong>
              </div>
              <div>
                <span className="muted small">Market Cap</span>
                <strong>{inspectedToken.market_cap_usd != null ? usd(inspectedToken.market_cap_usd) : inspectedToken.market_cap_sol != null ? `${Number(inspectedToken.market_cap_sol).toFixed(2)} SOL` : "Not available"}</strong>
                <div className="muted tiny">{inspectedToken.market_cap_source === "pumpportal_bonding_curve" ? "PumpPortal curve estimate" : inspectedToken.market_cap_source === "dexscreener_pair" ? "DEX Screener pair" : "Provider source unavailable"}</div>
              </div>
              <div>
                <span className="muted small">Launch / Pair Time</span>
                <strong>{inspectedToken.pair_created_at && Number.isFinite(Number(inspectedToken.pair_created_at)) ? new Date(Number(inspectedToken.pair_created_at)).toLocaleString() : inspectedToken.first_seen_at ? new Date(inspectedToken.first_seen_at).toLocaleString() : "Unknown"}</strong>
                <div className="muted tiny">{inspectedToken.pair_created_at ? "Pair creation time" : "First detected by Radar"}</div>
              </div>
            </div>
            {(!inspectedToken.liquidity_usd || !inspectedToken.price_usd || !inspectedToken.observed_at || Date.now() - Date.parse(inspectedToken.observed_at) > 30 * 60 * 1000) && (
              <div className="callout" style={{ marginTop: 12 }}>
                <strong>Paper simulation not ready.</strong> A fresh price and verified DEX pool liquidity are required before a simulated buy or sell. PumpPortal bonding-curve market-cap estimates are not proof of executable liquidity.
              </div>
            )}

            {/* Security Audit Scorecard */}
            <h3>Evidence-Based Security Audit</h3>
            <div className="audit-grid">
              <div
                className={`audit-card ${mintAuthorityActive ? "flag" : mintAuthorityRenounced ? "pass" : "unknown"}`}
              >
                <strong>Mint Authority</strong>
                <div>
                  {mintAuthorityActive
                    ? "Active — mint authority risk detected"
                    : mintAuthorityRenounced
                      ? "Renounced / disabled — confirmed by latest risk evidence"
                      : mintAuthorityUnknown || !tokenDetail
                        ? "Not verified — evidence unavailable"
                        : "No authority evidence in the available checks"}
                </div>
              </div>

              <div
                className={`audit-card ${freezeAuthorityActive ? "flag" : freezeAuthorityRenounced ? "pass" : "unknown"}`}
              >
                <strong>Freeze Authority</strong>
                <div>
                  {freezeAuthorityActive
                    ? "Active — freeze authority risk detected"
                    : freezeAuthorityRenounced
                      ? "Renounced / disabled — confirmed by latest risk evidence"
                      : freezeAuthorityUnknown || !tokenDetail
                        ? "Not verified — evidence unavailable"
                        : "No authority evidence in the available checks"}
                </div>
              </div>

              <div className={`audit-card ${!whaleConcentrationKnown ? "unknown" : whaleConcentrationHigh ? "flag" : "pass"}`}>
                <strong>Whale Concentration</strong>
                <div>
                  Top 10 hold: {inspectedToken.top10_holder_percent != null ? `${inspectedToken.top10_holder_percent.toFixed(1)}%` : "Not verified"}
                </div>
              </div>

              <div className={`audit-card ${inspectedToken.risk_score == null ? "unknown" : Number(inspectedToken.risk_score) >= 70 ? "flag" : "pass"}`}>
                <strong>Overall Risk Heuristic</strong>
                <div>
                  Score: {inspectedToken.risk_score ?? "—"}/100 ({inspectedToken.risk_score == null ? "UNKNOWN" : Number(inspectedToken.risk_score) >= 70 ? "HIGH" : Number(inspectedToken.risk_score) >= 40 ? "MEDIUM" : "LOW"})
                </div>
              </div>
            </div>

            {(tokenCreator || tokenOpportunity) && (
              <div style={{ marginTop: 18 }}>
                <h4>Creator Evidence & Opportunity Assessment</h4>
                {tokenCreator && (
                  <div className="audit-grid">
                    <div className={`audit-card ${tokenCreator.creatorAddress ? "pass" : "unknown"}`}>
                      <strong>Creator Attribution</strong>
                      <div>
                        {tokenCreator.creatorAddress ? (
                          <>
                            <span className="font-mono tiny">{tokenCreator.creatorAddress}</span>
                            <div>Confidence: {tokenCreator.confidence || "unknown"}</div>
                          </>
                        ) : "Not proven from mint initialization evidence"}
                      </div>
                    </div>
                    <div className="audit-card unknown">
                      <strong>Observed Launches</strong>
                      <div>{tokenCreator.dossier?.launches?.length ?? 0} tracked launch outcomes</div>
                    </div>
                    <div className="audit-card unknown">
                      <strong>Funding Edges</strong>
                      <div>{tokenCreator.fundingEdges?.length ?? 0} stored direct funding observations</div>
                    </div>
                  </div>
                )}
                {opportunityAssessment && (
                  <div style={{ marginTop: 12 }}>
                    <div className="row">
                      <div>
                        <strong style={{ textTransform: "capitalize" }}>{String(opportunityAssessment.verdict || tokenOpportunity.verdict || "unknown").replace(/_/g, " ")}</strong>
                        <div className="muted small">
                          {opportunityAssessment.noTrade || tokenOpportunity.noTrade
                            ? "No-trade decision based on recorded evidence."
                            : "Conditional paper-trade candidate; not a recommendation or guarantee."}
                        </div>
                      </div>
                      <span className={`risk ${opportunityAssessment.noTrade || tokenOpportunity.noTrade ? "high" : "mid"}`}>
                        {opportunityAssessment.calibrationStatus || tokenOpportunity.calibrationStatus || "uncalibrated"}
                      </span>
                    </div>
                    {(opportunityAssessment.blockers || []).length > 0 && (
                      <div className="callout" style={{ marginTop: 10 }}>
                        <strong>Blockers</strong>
                        <ul>{opportunityAssessment.blockers.map((item: string, index: number) => <li key={index}>{item}</li>)}</ul>
                      </div>
                    )}
                    {(opportunityAssessment.warnings || []).length > 0 && (
                      <div className="callout" style={{ marginTop: 10 }}>
                        <strong>Warnings</strong>
                        <ul>{opportunityAssessment.warnings.map((item: string, index: number) => <li key={index}>{item}</li>)}</ul>
                      </div>
                    )}
                    {(opportunityAssessment.scenarios || []).length > 0 && (
                      <div className="table-wrap" style={{ marginTop: 10 }}>
                        <table>
                          <thead><tr><th>Scenario</th><th>Price multiple</th><th>Probability</th><th>Basis</th></tr></thead>
                          <tbody>
                            {opportunityAssessment.scenarios.map((scenario: any) => (
                              <tr key={scenario.id}>
                                <td>{scenario.label}</td>
                                <td>{Number(scenario.priceMultiple).toFixed(2)}x</td>
                                <td>{scenario.probabilityPct == null ? "Not calibrated" : `${scenario.probabilityPct}%`}</td>
                                <td className="muted tiny">{scenario.note}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Top Holders Breakdown */}
            {tokenHolders.length > 0 && (
              <div style={{ marginTop: 14 }}>
                <h4>Top Beneficial Holders (Excluding LP/Burn Pools)</h4>
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Address</th>
                        <th>Share %</th>
                        <th>Classification</th>
                      </tr>
                    </thead>
                    <tbody>
                      {tokenHolders.slice(0, 5).map((h, idx) => (
                        <tr key={idx}>
                          <td className="font-mono tiny">{h.address}</td>
                          <td>{h.pct}%</td>
                          <td>
                            <span className={`tag ${h.isPoolOrVault ? "mid" : "low"}`}>
                              {h.isPoolOrVault ? "LP Pool / Vault" : "Beneficial Whale"}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* External Links */}
            <div className="external-links" style={{ marginTop: 18 }}>
              <a
                className="external-link"
                href={`https://solscan.io/token/${inspectedToken.mint}`}
                target="_blank"
                rel="noopener noreferrer"
              >
                Solscan Explorer ↗
              </a>
              <a
                className="external-link"
                href={`https://dexscreener.com/solana/${inspectedToken.mint}`}
                target="_blank"
                rel="noopener noreferrer"
              >
                DEX Screener ↗
              </a>
              <a
                className="external-link"
                href={`https://jup.ag/swap/SOL-${inspectedToken.mint}`}
                target="_blank"
                rel="noopener noreferrer"
              >
                Jupiter Swap ↗
              </a>
              <button
                className="button primary"
                style={{ marginLeft: "auto", padding: "6px 14px", fontSize: 12 }}
                disabled={tradingMode === "simulation" && !(Number(inspectedToken.liquidity_usd) > 0 && Number(inspectedToken.price_usd) > 0 && inspectedToken.observed_at && Date.now() - Date.parse(inspectedToken.observed_at) <= 30 * 60 * 1000)}
                onClick={() => {
                  setBuyMint(inspectedToken.mint);
                  setLiveSwapMint(inspectedToken.mint);
                  setInspectedToken(null);
                  setTab(tradingMode === "simulation" ? "paper" : "live_swap");
                }}
              >
                {tradingMode === "simulation" && !(Number(inspectedToken.liquidity_usd) > 0 && Number(inspectedToken.price_usd) > 0 && inspectedToken.observed_at && Date.now() - Date.parse(inspectedToken.observed_at) <= 30 * 60 * 1000) ? "Awaiting fresh liquidity" : "Trade in Terminal ⚡"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Adjust Bankroll Modal */}
      {showResetModal && (
        <div className="modal-overlay" onClick={() => setShowResetModal(false)}>
          <div className="modal" style={{ maxWidth: 420 }} onClick={e => e.stopPropagation()}>
            <div className="modal-header">
              <h3 style={{ margin: 0 }}>Configure Simulation Bankroll</h3>
              <button className="modal-close" onClick={() => setShowResetModal(false)}>
                ×
              </button>
            </div>
            <p className="muted small">
              Reset virtual cash to your preferred testing bankroll. This closes existing simulated positions.
            </p>
            <div style={{ display: "flex", gap: 8, margin: "14px 0" }}>
              {["5", "20", "50", "100", "500"].map(amt => (
                <button
                  key={amt}
                  className={`button ${resetAmount === amt ? "primary" : "outline"}`}
                  style={{ flex: 1, padding: "8px 0" }}
                  onClick={() => setResetAmount(amt)}
                >
                  ${amt}
                </button>
              ))}
            </div>
            <label style={{ fontSize: 12, color: "#8b99ac" }}>
              Custom Amount (USD):
              <input
                type="number"
                min="1"
                max="100000"
                value={resetAmount}
                onChange={e => setResetAmount(e.target.value)}
                style={{
                  width: "100%",
                  marginTop: 6,
                  background: "#111924",
                  border: "1px solid #283749",
                  color: "#fff",
                  padding: 8,
                  borderRadius: 6,
                }}
              />
            </label>
            <div style={{ marginTop: 20, display: "flex", gap: 10 }}>
              <button className="button danger" style={{ flex: 1 }} onClick={resetBankroll}>
                Confirm Reset
              </button>
              <button className="button outline" onClick={() => setShowResetModal(false)}>
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

          {tab === "performance" && <PerformanceWorkspace />}
          {tab === "streaks" && <StreaksWorkspace />}
          {tab === "pnl" && <PnlWorkspace walletAddress={phantomAddress} sessionId={activeSession} />}
          {tab === "x_intel" && <XDiscoveryWorkspace />}

          {/* Operational Principles Footer */}
          <footer className="muted small" style={{ marginTop: 24, textAlign: "center" }}>
            Solana Degen Radar · Non-Custodial Meme Token Discovery Terminal
          </footer>
        </main>
      </div>

      {/* Mobile Bottom Navigation Bar */}
      <nav className="mobile-nav-bar">
        <button
          className={`mobile-nav-btn ${tab === "overview" ? "active" : ""}`}
          onClick={() => setTab("overview")}
        >
          <span>🛰️</span>
          Radar
        </button>
        <button
          className={`mobile-nav-btn ${tab === "breakouts" ? "active" : ""}`}
          onClick={() => setTab("breakouts")}
        >
          <span>⚡</span>
          Breakouts
        </button>
        <button
          className={`mobile-nav-btn ${tab === "paper" ? "active" : ""}`}
          onClick={() => setTab("paper")}
        >
          <span>🧪</span>
          Paper
        </button>
        <button
          className={`mobile-nav-btn ${tab === "live_swap" ? "active" : ""}`}
          onClick={() => setTab("live_swap")}
        >
          <span>⚡</span>
          Swap
        </button>
        <button
          className={`mobile-nav-btn ${mobileDrawerOpen ? "active" : ""}`}
          onClick={() => setMobileDrawerOpen(!mobileDrawerOpen)}
        >
          <span>☰</span>
          More
        </button>
      </nav>

      {/* Mobile More Drawer */}
      {mobileDrawerOpen && (
        <div className="mobile-drawer-overlay" onClick={() => setMobileDrawerOpen(false)}>
          <div className="mobile-drawer" onClick={e => e.stopPropagation()}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14 }}>
              <strong>Terminal Navigation</strong>
              <button className="modal-close" onClick={() => setMobileDrawerOpen(false)}>×</button>
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(2, 1fr)", gap: 8 }}>
              {navSections.flatMap(s => s.items).map(item => (
                <button
                  key={item.id}
                  className={`button ${tab === item.id ? "primary" : "outline"}`}
                  style={{ justifyContent: "flex-start", padding: "10px 12px", fontSize: 12 }}
                  onClick={() => {
                    setTab(item.id as any);
                    setMobileDrawerOpen(false);
                  }}
                >
                  <span>{item.icon}</span>
                  <span style={{ marginLeft: 6 }}>{item.label}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
