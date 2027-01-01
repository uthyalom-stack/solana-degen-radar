export * from "./foundation.js";
export * from "./opportunity.js";

export type DataStatus = "available" | "unknown" | "unavailable" | "disabled" | "partial";
export type LaunchpadType = "pumpfun" | "raydium" | "meteora" | "orca" | "moonshot" | "unknown";
export type TradingMode = "simulation" | "live";
export type AlertSeverity = "info" | "warning" | "critical";

export interface SourceObservation {
  source: string;
  sourceId: string;
  observedAt: string;
  url?: string;
  text: string;
  metrics?: Record<string, number>;
  author?: string;
  platform?: string;
}

export interface NarrativeCandidate {
  id: string;
  title: string;
  keywords: string[];
  sourceCount: number;
  independentSourceCount: number;
  mentionVelocity: number;
  engagementVelocity: number;
  novelty: number;
  persistence: number;
  score?: number;
  status?: "early" | "watch" | "trending";
}

export interface TokenCandidate {
  mint: string;
  name?: string;
  symbol?: string;
  chain: "solana";
  pairAddress?: string;
  priceUsd?: number;
  liquidityUsd?: number;
  volume5mUsd?: number;
  volume1hUsd?: number;
  volume24hUsd?: number;
  marketCapUsd?: number;
  fdvUsd?: number;
  creatorAddress?: string;
  launchpad?: LaunchpadType;
  holderCount?: number;
  isMigrated?: boolean;
  migrationTarget?: string;
  lpBurnedPercent?: number;
  top10HolderPercent?: number;
  observedAt: string;
}

export type EvidenceConfidence = "confirmed" | "strong" | "weak" | "unknown";

export interface SecurityEvidence {
  liquidityUsd?: number | null;
  fdvUsd?: number | null;
  pairAgeHours?: number | null;
  volume1hUsd?: number | null;
  buys1h?: number | null;
  sells1h?: number | null;
  uniqueTraders1h?: number | null;
  mintAuthority?: boolean | null;
  freezeAuthority?: boolean | null;
  initialized?: boolean | null;
  tokenProgram?: string | null; // Tokenkeg vs Token-2022
  transferFeePercent?: number | null;
  hasTransferHook?: boolean | null;
  hasPermanentDelegate?: boolean | null;
  hasNonTransferable?: boolean | null;
  lpBurnedPercent?: number | null;
  lpLockedPercent?: number | null;
  top10HolderPercent?: number | null;
  creatorHolderPercent?: number | null;
  isSellable?: boolean | null; // Quote route availability is not execution proof
  sellabilityStatus?: "verified_sellable" | "route_available" | "confirmed_honeypot" | "honeypot" | "no_route" | "insufficient_liquidity" | "unverified";
  creatorAddress?: string | null;
  creatorConfidence?: EvidenceConfidence | null;
  creatorTokensLaunched?: number | null;
  creatorRugRatePct?: number | null;
  liquidityChangePct?: number | null;
  priceAgeMinutes?: number | null;
  washTradingEvidence?: { isWashTradingSuspected: boolean; reason?: string } | null;
}

export interface RiskFactor {
  id: string;
  label: string;
  impact: number; // signed contribution to the heuristic score
  category: "security" | "market" | "concentration" | "creator" | "behaviour" | "coverage";
  direction: "increases_risk" | "reduces_risk" | "unknown";
  evidence?: string;
}

export interface RiskAssessment {
  mint: string;
  score: number;
  status: DataStatus;
  level: "low" | "medium" | "high";
  flags: string[];
  passes: string[];
  unknowns: string[];
  factors: RiskFactor[];
  coverage: {
    knownChecks: number;
    totalChecks: number;
    pct: number;
    confidence: EvidenceConfidence;
  };
  evidence: SecurityEvidence;
  assessedAt: string;
  heuristicNotice: string;
}

export interface AlertItem {
  id: string;
  fingerprint: string;
  kind: string;
  subject_id: string;
  severity: AlertSeverity;
  payload_json: string;
  created_at: string;
  delivered_at?: string | null;
}

export interface PaperPosition {
  id: string;
  portfolio_id: string;
  session_id?: string;
  mint: string;
  symbol?: string;
  name?: string;
  status: "open" | "closed";
  quantity: number;
  entry_price_usd: number;
  entry_value_usd: number;
  fees_usd: number;
  opened_at: string;
  closed_at?: string | null;
  exit_price_usd?: number | null;
  realized_pnl_usd?: number | null;
  current_price_usd?: number | null;
  current_value_usd?: number | null;
  unrealized_pnl_usd?: number | null;
  unrealized_pnl_pct?: number | null;
  total_pnl_usd?: number | null;
  price_updated_at?: string;
  price_status?: "fresh" | "stale" | "unknown";
  is_stale_price?: boolean;
}

export interface PaperTrade {
  id: string;
  portfolio_id: string;
  position_id?: string;
  mint: string;
  symbol?: string;
  side: "buy" | "sell";
  executed_at: string;
  reference_price_usd: number;
  simulated_price_usd: number;
  quantity: number;
  notional_usd: number;
  fees_usd: number;
  slippage_bps: number;
}

export interface PaperPortfolio {
  id: string;
  name: string;
  quote_currency: string;
  starting_balance: number;
  cash_balance: number;
  total_equity_usd: number;
  equity_status?: "complete" | "partial";
  unrealized_pnl_usd: number;
  realized_pnl_usd: number;
  win_rate_pct: number;
  total_trades: number;
  winning_trades: number;
  losing_trades: number;
  created_at: string;
  positions?: PaperPosition[];
  trades?: PaperTrade[];
  session?: {
    id: string;
    name: string;
    status: "active" | "archived";
    startingBalance: number;
  };
  data_quality?: {
    stalePricePositions: number;
    unknownPricePositions: number;
    maxPriceAgeMinutes: number;
  };
}

export interface ProviderHealth {
  providerId: string;
  name: string;
  category: "market" | "social" | "rpc" | "trade" | "security";
  status: "healthy" | "degraded" | "rate_limited" | "unavailable" | "disabled" | "configured";
  latencyMs?: number;
  lastCheckedAt: string;
  details?: Record<string, unknown>;
}

// ==========================================
// 1. WALLET INTELLIGENCE & CREATOR MODELS
// ==========================================

export type WalletReputationCategory = "unknown" | "insufficient" | "established" | "suspicious";

export interface CreatorProfile {
  address: string;
  firstSeenAt: string;
  totalTokensCreated: number;
  rugCount: number;
  successfulTokens: number;
  reputationStatus: WalletReputationCategory;
  reputationScore: number; // 0-100 (100 = sterling, 0 = repeat scammer)
  evidence: {
    historyNotes?: string[];
    previousMints?: string[];
    avgLifetimeHours?: number;
    launchOutcomes?: import("./foundation.js").CreatorLaunchOutcome[];
    [key: string]: unknown;
  };
  resolution?: import("./foundation.js").CreatorResolution | null;
}

export interface WalletHolderRecord {
  address: string;
  pct: number;
  amount: number;
  isPoolOrVault: boolean;
  isCreator: boolean;
}

export type RelationshipCategory = "Confirmed" | "Strong inference" | "Weak indicator" | "Unknown";

export interface WalletRelationship {
  walletA: string;
  walletB: string;
  relationshipType: "shared_funder" | "shared_funding" | "frequent_transfers" | "coordinated_buy" | "coordinated_exit";
  confidenceScore: number; // 0-100
  category: RelationshipCategory;
  evidence: {
    sharedFundingSource?: string;
    commonTxsCount?: number;
    confirmedSharedFunding?: boolean;
    signatures?: string[];
    description: string;
    amounts?: number[];
  };
}

export interface SmartMoneyProfile {
  address: string;
  totalEntries: number;
  winRatePct: number;
  realizedPnlUsd: number;
  unrealizedPnlUsd: number;
  avgHoldingHours: number;
  profitFactor: number;
  maxDrawdownPct: number;
  tokensParticipated: string[];
  lastObservedAt: string;
}

export type PnlCardType = "trade" | "portfolio";
export type PnlTradeType = "PAPER" | "LIVE";

export interface PnlCardRecord {
  id: string;
  cardType: PnlCardType;
  tradeType: PnlTradeType;
  mint?: string;
  symbol?: string;
  name?: string;
  buyPriceUsd?: number;
  sellPriceUsd?: number;
  investedUsd?: number;
  quantity?: number;
  realizedPnlUsd?: number;
  unrealizedPnlUsd?: number;
  roiPct: number;
  durationSeconds?: number;
  txSignature?: string;
  portfolioSummary?: {
    totalEquityUsd: number;
    startingBalanceUsd: number;
    cashBalanceUsd: number;
    realizedPnlUsd: number;
    unrealizedPnlUsd: number;
    winRatePct: number;
    totalTrades: number;
    winningTrades: number;
    losingTrades: number;
    period: "daily" | "weekly" | "monthly" | "all_time";
  };
  isPublic: boolean;
  createdAt: string;
}

export function calculateTradePnlMetrics(params: {
  buyPrice: number;
  sellOrCurrentPrice: number;
  quantity: number;
  investedUsd: number;
  feesUsd?: number;
  isClosed?: boolean;
}): {
  realizedPnlUsd: number;
  unrealizedPnlUsd: number;
  roiPct: number;
  currentValueUsd: number;
} {
  const fees = params.feesUsd ?? 0;
  const grossValue = params.quantity * params.sellOrCurrentPrice;
  const netValue = grossValue - fees;
  const pnl = netValue - params.investedUsd;
  const roiPct = params.investedUsd > 0 ? (pnl / params.investedUsd) * 100 : 0;

  return {
    realizedPnlUsd: params.isClosed ? Number(pnl.toFixed(4)) : 0,
    unrealizedPnlUsd: !params.isClosed ? Number(pnl.toFixed(4)) : 0,
    roiPct: Number(roiPct.toFixed(2)),
    currentValueUsd: Number(grossValue.toFixed(4)),
  };
}

// ==========================================
// 2. BREAKOUT SIGNALS
// ==========================================

export type BreakoutSignalType =
  | "early_attention"
  | "momentum_surge"
  | "confirmed_breakout"
  | "overextended"
  | "distribution_warning";

export interface BreakoutSignal {
  id: string;
  mint: string;
  signalType: BreakoutSignalType;
  confidence: number;
  momentumScore: number;
  volumeAccelerationPct?: number;
  liquidityGrowthPct?: number;
  evidence: Record<string, unknown>;
  detectedAt: string;
}

// ==========================================
// 3. BACKTESTING STRATEGY & RESULTS
// ==========================================

export interface BacktestConfig {
  name: string;
  minMomentum: number;
  maxRiskScore: number;
  takeProfitPct: number; // e.g. 50%
  stopLossPct: number; // e.g. -20%
  maxHoldingHours: number; // e.g. 24h
  tradeSizeUsd: number; // e.g. $100
  initialCapitalUsd: number; // e.g. $1,000
  slippageBps: number; // e.g. 50 bps
  feeBps: number; // e.g. 10 bps (0.1%)
}

export interface BacktestTradeResult {
  id: string;
  mint: string;
  symbol: string;
  entryTime: string;
  exitTime: string;
  entryPrice: number;
  exitPrice: number;
  pnlUsd: number;
  pnlPct: number;
  holdingHours: number;
  exitReason: "take_profit" | "stop_loss" | "time_expired" | "signal_exit" | "dataset_end";
  signalType: string;
}

export interface BacktestResult {
  id: string;
  name: string;
  config: BacktestConfig;
  totalTrades: number;
  winningTrades: number;
  losingTrades: number;
  winRatePct: number;
  initialCapitalUsd: number;
  endingCapitalUsd: number;
  totalReturnPct: number;
  maxDrawdownPct: number;
  profitFactor: number;
  trades: BacktestTradeResult[];
  summary: {
    avgProfitPct: number;
    avgLossPct: number;
    bestTradePct: number;
    worstTradePct: number;
    avgHoldingHours: number;
    datasetSnapshotCount?: number;
    availableDatasetSnapshotCount?: number;
    datasetTruncated?: number;
    snapshotsMissingRequiredSignals?: number;
    executionEvidenceComplete?: number;
    datasetSourceIsOhlcv?: number;
    datasetSourceIsMixed?: number;
    momentumUsesDerivedCandleProxy?: number;
  };
}

// ==========================================
// 4. LIVE SWAP & PHANTOM TRANSACTIONS
// ==========================================

export interface LiveTransactionRecord {
  signature: string;
  walletAddress: string;
  inputMint: string;
  outputMint: string;
  inputAmount: number;
  outputAmount: number;
  slippageBps: number;
  priceImpactPct?: number;
  status: "submitted" | "confirming" | "confirmed" | "failed" | "expired";
  errorMessage?: string;
  submittedAt: string;
  confirmedAt?: string;
  routePlan?: unknown;
  lastValidBlockHeight?: number;
  priorityFeeLamports?: number;
  networkFeeLamports?: number;
  confirmedSlot?: number;
}

// ==========================================
// 5. DETERMINISTIC SCORING & HEURISTICS
// ==========================================

export function clamp(value: number, min = 0, max = 100): number {
  return Math.min(max, Math.max(min, value));
}

export function shortenAddress(address: string, chars = 4): string {
  if (!address || address.length <= chars * 2 + 2) return address || "";
  return `${address.slice(0, chars)}...${address.slice(-chars)}`;
}

export function formatUsd(val?: number | null): string {
  if (val == null || !Number.isFinite(val)) return "—";
  if (val >= 1_000_000_000) return `$${(val / 1_000_000_000).toFixed(2)}B`;
  if (val >= 1_000_000) return `$${(val / 1_000_000).toFixed(2)}M`;
  if (val >= 10_000) return `$${val.toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
  if (val >= 1) return `$${val.toFixed(2)}`;
  if (val >= 0.0001) return `$${val.toFixed(4)}`;
  return `$${val.toFixed(8)}`;
}

export function formatCompact(val?: number | null): string {
  if (val == null || !Number.isFinite(val)) return "—";
  if (val >= 1_000_000_000) return `${(val / 1_000_000_000).toFixed(2)}B`;
  if (val >= 1_000_000) return `${(val / 1_000_000).toFixed(2)}M`;
  if (val >= 1_000) return `${(val / 1_000).toFixed(1)}k`;
  return val.toLocaleString("en-US", { maximumFractionDigits: 2 });
}

/** Deterministic heuristic scoring for narratives (0–100) */
export function scoreNarrative(input: {
  mentionGrowth: number;
  sourceCoverage: number;
  engagementAcceleration: number;
  novelty: number;
  crossPlatformSpread: number;
  persistence: number;
}): number {
  const normalized = {
    mentionGrowth: clamp(input.mentionGrowth),
    sourceCoverage: clamp(input.sourceCoverage),
    engagementAcceleration: clamp(input.engagementAcceleration),
    novelty: clamp(input.novelty),
    crossPlatformSpread: clamp(input.crossPlatformSpread),
    persistence: clamp(input.persistence),
  };
  return Math.round(
    normalized.mentionGrowth * 0.30 +
    normalized.sourceCoverage * 0.20 +
    normalized.engagementAcceleration * 0.15 +
    normalized.novelty * 0.10 +
    normalized.crossPlatformSpread * 0.15 +
    normalized.persistence * 0.10
  );
}

/** Momentum score (0–100) based on 1h price change, turnover, and buy/sell flow */
export function scoreMomentum(input: {
  priceChange1h?: number | null;
  volume1h?: number | null;
  liquidity?: number | null;
  buys1h?: number | null;
  sells1h?: number | null;
}): number {
  const change = input.priceChange1h ?? 0;
  const vol = input.volume1h ?? 0;
  const liq = input.liquidity ?? 0;
  const buys = input.buys1h ?? 0;
  const sells = input.sells1h ?? 0;

  const turnover = liq > 0 ? clamp((vol / liq) * 25) : 0;
  const totalTx = buys + sells;
  const buyRatio = totalTx > 0 ? clamp((buys / totalTx) * 100) : 50;

  return Math.round(
    clamp(35 + clamp(change, -50, 100) * 0.35 + turnover * 0.25 + (buyRatio - 50) * 0.20)
  );
}

/** Evidence-based risk assessment (0–100, where higher indicates higher risk) */
function assessTokenRiskBase(
  mint: string,
  evidence: SecurityEvidence,
  assessedAt: string = new Date().toISOString()
): Omit<RiskAssessment, "factors" | "coverage" | "heuristicNotice"> {
  const flags: string[] = [];
  const passes: string[] = [];
  const unknowns: string[] = [];

  let score = 50;

  // 1. Liquidity evaluation
  const liq = evidence.liquidityUsd;
  if (liq == null) {
    unknowns.push("Liquidity unavailable");
  } else if (liq < 5_000) {
    score += 26;
    flags.push("Very low liquidity (<$5k)");
  } else if (liq < 20_000) {
    score += 14;
    flags.push("Low liquidity (<$20k)");
  } else if (liq >= 100_000) {
    score -= 12;
    passes.push("Deep liquidity (>$100k)");
  } else {
    passes.push("Moderate liquidity ($20k-$100k)");
  }

  // 2. FDV-to-Liquidity evaluation
  const fdv = evidence.fdvUsd;
  if (fdv == null) {
    unknowns.push("FDV/Market cap unavailable");
  } else if (liq != null && liq > 0) {
    const ratio = fdv / liq;
    if (ratio > 100) {
      score += 18;
      flags.push(`Extreme FDV-to-liquidity ratio (${ratio.toFixed(0)}x)`);
    } else if (ratio > 30) {
      score += 10;
      flags.push(`High FDV-to-liquidity ratio (${ratio.toFixed(1)}x)`);
    } else {
      passes.push(`Healthy FDV/Liq ratio (${ratio.toFixed(1)}x)`);
    }
  }

  // 3. Pair age evaluation
  const age = evidence.pairAgeHours;
  if (age == null) {
    unknowns.push("Pair age unavailable");
  } else if (age < 1) {
    score += 14;
    flags.push("Pair younger than 1 hour (extreme volatility window)");
  } else if (age < 24) {
    score += 6;
    flags.push("Pair younger than 24 hours");
  } else {
    passes.push("Established pair (>24h)");
  }

  // 4. Volume turnover & wash trading
  const vol = evidence.volume1hUsd;
  if (vol == null) {
    unknowns.push("1h volume unavailable");
  } else if (liq != null && liq > 0 && vol > liq * 10) {
    score += 8;
    flags.push("Unusually high volume turnover vs liquidity");
  }

  if (evidence.washTradingEvidence?.isWashTradingSuspected) {
    score += 15;
    flags.push(`Wash trading suspected: ${evidence.washTradingEvidence.reason || "High volume with abnormally low unique wallets"}`);
  }

  // 5. Sell pressure
  const buys = evidence.buys1h;
  const sells = evidence.sells1h;
  if (buys != null && sells != null && buys + sells >= 10) {
    const sellRatio = sells / (buys + sells);
    if (sellRatio > 0.75) {
      score += 12;
      flags.push(`Heavy sell-side pressure (${Math.round(sellRatio * 100)}% sells in 1h)`);
    } else if (sellRatio < 0.35) {
      passes.push(`Strong buy demand (${Math.round((1 - sellRatio) * 100)}% buys in 1h)`);
    }
  }

  // 6. Mint & Freeze Authorities & Token Program Extensions
  if (evidence.mintAuthority === null || evidence.mintAuthority === undefined) {
    unknowns.push("Mint authority not verified");
  } else if (evidence.mintAuthority) {
    score += 18;
    flags.push("Mint authority enabled (deployer can mint more tokens)");
  } else {
    score -= 8;
    passes.push("Mint authority renounced / disabled");
  }

  if (evidence.freezeAuthority === null || evidence.freezeAuthority === undefined) {
    unknowns.push("Freeze authority not verified");
  } else if (evidence.freezeAuthority) {
    score += 18;
    flags.push("Freeze authority enabled (deployer can freeze holder wallets)");
  } else {
    score -= 8;
    passes.push("Freeze authority renounced / disabled");
  }

  if (evidence.initialized === false) {
    score += 30;
    flags.push("Token mint account not initialized");
  }

  // Token-2022 Transfer Fees and Hooks
  if (evidence.transferFeePercent != null && evidence.transferFeePercent > 0) {
    score += Math.min(30, Math.round(evidence.transferFeePercent * 3));
    flags.push(`Transfer fee detected: ${evidence.transferFeePercent}% fee on transfers`);
  }
  if (evidence.hasTransferHook) {
    score += 25;
    flags.push("Token-2022 transfer hook extension detected (can restrict transfers or freeze tokens)");
  }
  if (evidence.hasPermanentDelegate) {
    score += 15;
    flags.push("Token-2022 permanent delegate extension detected");
  }
  if (evidence.hasNonTransferable) {
    score += 30;
    flags.push("Token-2022 non-transferable extension detected");
  }

  // Honeypot & sell-route evidence. A quote route is availability, not execution proof.
  if (evidence.sellabilityStatus === "confirmed_honeypot" || evidence.sellabilityStatus === "honeypot") {
    score = 99; // Only set when a restriction was positively observed.
    flags.push("CRITICAL HONEYPOT: a sell restriction was positively observed");
  } else if (evidence.sellabilityStatus === "verified_sellable") {
    score -= 5;
    passes.push("Sell route available in an execution check (not a guarantee of future fills)");
  } else if (evidence.sellabilityStatus === "route_available" || evidence.isSellable === true) {
    score -= 3;
    passes.push("Sell route quote available (not execution proof)");
  } else if (evidence.sellabilityStatus === "insufficient_liquidity") {
    score += 15;
    flags.push("Sell test warning: insufficient market liquidity for a sell route");
  } else if (evidence.sellabilityStatus === "no_route") {
    score += 12;
    flags.push("Sell test warning: no available DEX route to SOL");
  } else {
    unknowns.push("Sellability not tested; quote route is not execution proof");
  }

  // 7. Top 10 Holder Concentration (excluding known pools/burns)
  const top10 = evidence.top10HolderPercent;
  if (top10 != null) {
    if (top10 > 60) {
      score += 20;
      flags.push(`High whale concentration: top 10 hold ${top10.toFixed(1)}%`);
    } else if (top10 > 35) {
      score += 10;
      flags.push(`Moderate concentration: top 10 hold ${top10.toFixed(1)}%`);
    } else {
      passes.push(`Well-distributed: top 10 hold only ${top10.toFixed(1)}%`);
    }
  } else {
    unknowns.push("Holder concentration unavailable");
  }

  if (evidence.creatorHolderPercent != null) {
    const creatorPct = evidence.creatorHolderPercent;
    if (creatorPct >= 20) {
      score += 22;
      flags.push(`Creator holds ${creatorPct.toFixed(1)}% of supply`);
    } else if (creatorPct >= 10) {
      score += 12;
      flags.push(`Creator holds ${creatorPct.toFixed(1)}% of supply`);
    }
  }

  // 8. LP Burn / Lock
  const lpBurn = evidence.lpBurnedPercent;
  const lpLock = evidence.lpLockedPercent;
  if (lpBurn != null) {
    if (lpBurn >= 99) {
      score -= 10;
      passes.push("LP tokens verified burned (>99%)");
    } else if (lpBurn < 50) {
      score += 12;
      flags.push(`Low LP burn: only ${lpBurn.toFixed(1)}% verified burned`);
    }
  } else if (lpLock != null) {
    if (lpLock >= 95) {
      score -= 8;
      passes.push("LP tokens reported locked (>=95%)");
    } else if (lpLock < 50) {
      score += 12;
      flags.push(`Low LP lock: only ${lpLock.toFixed(1)}% reported locked`);
    }
  } else {
    unknowns.push("LP burn/lock not verified");
  }

  // 9. Liquidity deterioration
  if (evidence.liquidityChangePct != null) {
    if (evidence.liquidityChangePct <= -50) {
      score += 20;
      flags.push(`Liquidity removed: ${evidence.liquidityChangePct.toFixed(1)}% over the observation window`);
    } else if (evidence.liquidityChangePct <= -20) {
      score += 10;
      flags.push(`Liquidity declining: ${evidence.liquidityChangePct.toFixed(1)}% over the observation window`);
    }
  }

  // 10. Creator history & past rug rate
  if (evidence.creatorRugRatePct != null && evidence.creatorRugRatePct > 50) {
    score += 25;
    flags.push(`Creator history warning: ${evidence.creatorRugRatePct}% of past tokens collapsed`);
  } else if (evidence.creatorTokensLaunched != null && evidence.creatorTokensLaunched > 10) {
    score += 10;
    flags.push(`Serial deployer: creator has launched ${evidence.creatorTokensLaunched} tokens`);
  }

  // Penalty for uncertainty
  if (unknowns.length > 0) {
    score += Math.min(18, unknowns.length * 3);
  }

  const finalScore = Math.round(clamp(score));
  const level: "low" | "medium" | "high" =
    finalScore >= 70 ? "high" : finalScore >= 40 ? "medium" : "low";
  const status: DataStatus = unknowns.length > 0 ? "partial" : "available";

  return {
    mint,
    score: finalScore,
    status,
    level,
    flags,
    passes,
    unknowns,
    evidence,
    assessedAt,
  };
}

const RISK_FACTOR_RULES: Array<{
  pattern: RegExp;
  impact: number;
  category: RiskFactor["category"];
  direction: RiskFactor["direction"];
}> = [
  { pattern: /Very low liquidity/i, impact: 26, category: "market", direction: "increases_risk" },
  { pattern: /Low liquidity/i, impact: 14, category: "market", direction: "increases_risk" },
  { pattern: /Deep liquidity/i, impact: -12, category: "market", direction: "reduces_risk" },
  { pattern: /Extreme FDV-to-liquidity/i, impact: 18, category: "market", direction: "increases_risk" },
  { pattern: /High FDV-to-liquidity/i, impact: 10, category: "market", direction: "increases_risk" },
  { pattern: /Healthy FDV\/Liq/i, impact: 0, category: "market", direction: "reduces_risk" },
  { pattern: /younger than 1 hour/i, impact: 14, category: "market", direction: "increases_risk" },
  { pattern: /younger than 24 hours/i, impact: 6, category: "market", direction: "increases_risk" },
  { pattern: /Established pair/i, impact: 0, category: "market", direction: "reduces_risk" },
  { pattern: /high volume turnover/i, impact: 8, category: "behaviour", direction: "increases_risk" },
  { pattern: /Wash trading suspected/i, impact: 15, category: "behaviour", direction: "increases_risk" },
  { pattern: /Heavy sell-side pressure/i, impact: 12, category: "behaviour", direction: "increases_risk" },
  { pattern: /Strong buy demand/i, impact: 0, category: "behaviour", direction: "reduces_risk" },
  { pattern: /Mint authority enabled/i, impact: 18, category: "security", direction: "increases_risk" },
  { pattern: /Mint authority renounced/i, impact: -8, category: "security", direction: "reduces_risk" },
  { pattern: /Freeze authority enabled/i, impact: 18, category: "security", direction: "increases_risk" },
  { pattern: /Freeze authority renounced/i, impact: -8, category: "security", direction: "reduces_risk" },
  { pattern: /not initialized/i, impact: 30, category: "security", direction: "increases_risk" },
  { pattern: /Transfer fee detected/i, impact: 9, category: "security", direction: "increases_risk" },
  { pattern: /transfer hook/i, impact: 25, category: "security", direction: "increases_risk" },
  { pattern: /permanent delegate/i, impact: 15, category: "security", direction: "increases_risk" },
  { pattern: /non-transferable/i, impact: 30, category: "security", direction: "increases_risk" },
  { pattern: /CRITICAL HONEYPOT/i, impact: 49, category: "security", direction: "increases_risk" },
  { pattern: /Sell route available in an execution check/i, impact: -5, category: "security", direction: "reduces_risk" },
  { pattern: /Sell route quote available/i, impact: -3, category: "security", direction: "reduces_risk" },
  { pattern: /insufficient market liquidity/i, impact: 15, category: "security", direction: "increases_risk" },
  { pattern: /no available DEX route/i, impact: 12, category: "security", direction: "increases_risk" },
  { pattern: /High whale concentration/i, impact: 20, category: "concentration", direction: "increases_risk" },
  { pattern: /Moderate concentration/i, impact: 10, category: "concentration", direction: "increases_risk" },
  { pattern: /Well-distributed/i, impact: 0, category: "concentration", direction: "reduces_risk" },
  { pattern: /Creator holds/i, impact: 12, category: "concentration", direction: "increases_risk" },
  { pattern: /LP tokens verified burned/i, impact: -10, category: "market", direction: "reduces_risk" },
  { pattern: /Low LP burn/i, impact: 12, category: "market", direction: "increases_risk" },
  { pattern: /Liquidity removed/i, impact: 20, category: "market", direction: "increases_risk" },
  { pattern: /Liquidity declining/i, impact: 10, category: "market", direction: "increases_risk" },
  { pattern: /Creator history warning/i, impact: 25, category: "creator", direction: "increases_risk" },
  { pattern: /Serial deployer/i, impact: 10, category: "creator", direction: "increases_risk" },
  { pattern: /stale/i, impact: 10, category: "coverage", direction: "increases_risk" },
];

function factorFromText(text: string, kind: "flag" | "pass" | "unknown"): RiskFactor {
  const rule = RISK_FACTOR_RULES.find(item => item.pattern.test(text));
  if (rule) {
    return {
      id: text.slice(0, 48).toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, ""),
      label: text,
      impact: rule.impact,
      category: rule.category,
      direction: rule.direction,
    };
  }
  return {
    id: text.slice(0, 48).toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, ""),
    label: text,
    impact: 0,
    category: kind === "unknown" ? "coverage" : "behaviour",
    direction: kind === "unknown" ? "unknown" : kind === "pass" ? "reduces_risk" : "increases_risk",
  };
}

/**
 * Explainable heuristic risk assessment. `factors` retains every contributing
 * finding so a score never hides the checks behind it.
 */
export function assessTokenRisk(
  mint: string,
  evidence: SecurityEvidence,
  assessedAt: string = new Date().toISOString()
): RiskAssessment {
  const base = assessTokenRiskBase(mint, evidence, assessedAt);
  const factors: RiskFactor[] = [
    ...base.flags.map(text => factorFromText(text, "flag")),
    ...base.passes.map(text => factorFromText(text, "pass")),
    ...base.unknowns.map(text => factorFromText(text, "unknown")),
  ];

  const checks: Array<boolean> = [
    evidence.liquidityUsd != null,
    evidence.fdvUsd != null,
    evidence.pairAgeHours != null,
    evidence.volume1hUsd != null,
    evidence.buys1h != null && evidence.sells1h != null,
    evidence.mintAuthority != null,
    evidence.freezeAuthority != null,
    evidence.top10HolderPercent != null,
    evidence.lpBurnedPercent != null || evidence.lpLockedPercent != null,
    evidence.creatorAddress != null,
    evidence.sellabilityStatus != null && evidence.sellabilityStatus !== "unverified",
    evidence.priceAgeMinutes != null,
  ];
  const knownChecks = checks.filter(Boolean).length;
  const totalChecks = checks.length;
  const pct = Math.round((knownChecks / totalChecks) * 100);
  const confidence: EvidenceConfidence = pct >= 80 && base.unknowns.length === 0
    ? "confirmed"
    : pct >= 60
      ? "strong"
      : pct >= 30
        ? "weak"
        : "unknown";

  return {
    ...base,
    factors,
    coverage: { knownChecks, totalChecks, pct, confidence },
    heuristicNotice: "Risk score is a deterministic heuristic, not a calibrated probability or a safety guarantee. Missing checks remain unknown.",
  };
}

/** Check if mention velocity or volume spike warrants an alert */
export function detectAttentionSpike(
  currentMentions: number,
  previousAverage: number,
  thresholdMultiplier = 3.0
): boolean {
  if (currentMentions < 5) return false;
  if (previousAverage <= 0) return currentMentions >= 8;
  return currentMentions >= previousAverage * thresholdMultiplier;
}

/** Detect breakout conditions across volume, price, momentum and social attention */
export function detectBreakoutSignals(input: {
  mint: string;
  momentumScore: number;
  priceChange1h?: number | null;
  volume1h?: number | null;
  liquidityUsd?: number | null;
  previousVolume1h?: number | null;
  socialMentions1h?: number;
}): BreakoutSignal[] {
  const signals: BreakoutSignal[] = [];
  const nowStr = new Date().toISOString();
  const momentum = input.momentumScore;
  const pChange = input.priceChange1h ?? 0;
  const vol = input.volume1h ?? 0;
  const prevVol = input.previousVolume1h ?? null;
  // Without a real prior observation there is no acceleration baseline. Never
  // manufacture one from current volume.
  const volAcc = prevVol != null && prevVol > 0 ? ((vol - prevVol) / prevVol) * 100 : null;

  // 1. Confirmed Breakout: Momentum >= 75, price +25%+, measured volume expansion
  if (momentum >= 75 && pChange >= 25 && volAcc != null && volAcc >= 50 && (input.liquidityUsd ?? 0) >= 15000) {
    signals.push({
      id: `breakout-${input.mint}-${Date.now()}`,
      mint: input.mint,
      signalType: "confirmed_breakout",
      confidence: 85,
      momentumScore: momentum,
      volumeAccelerationPct: Number(volAcc.toFixed(1)),
      evidence: { priceChange1h: pChange, volume1h: vol, volumeAccelerationPct: volAcc },
      detectedAt: nowStr,
    });
  }

  // 2. Early Attention: sudden surge in social mentions before price takes off
  if ((input.socialMentions1h ?? 0) >= 8 && pChange < 15 && momentum >= 50) {
    signals.push({
      id: `early-${input.mint}-${Date.now()}`,
      mint: input.mint,
      signalType: "early_attention",
      confidence: 70,
      momentumScore: momentum,
      evidence: { mentions1h: input.socialMentions1h, priceChange1h: pChange },
      detectedAt: nowStr,
    });
  }

  // 3. Overextended: price change >150% in 1h
  if (pChange > 150) {
    signals.push({
      id: `overextended-${input.mint}-${Date.now()}`,
      mint: input.mint,
      signalType: "overextended",
      confidence: 80,
      momentumScore: momentum,
      evidence: { priceChange1h: pChange, warning: "Extreme short-term runup" },
      detectedAt: nowStr,
    });
  }

  // 4. Momentum Surge: volume acceleration > 100% against a real baseline
  if (volAcc != null && volAcc > 100 && vol > 20000 && momentum >= 60) {
    signals.push({
      id: `surge-${input.mint}-${Date.now()}`,
      mint: input.mint,
      signalType: "momentum_surge",
      confidence: 75,
      momentumScore: momentum,
      volumeAccelerationPct: Number(volAcc.toFixed(1)),
      evidence: { volumeAccelerationPct: volAcc, currentVol1h: vol },
      detectedAt: nowStr,
    });
  }

  return signals;
}

// ==========================================
// 6. TRADE VIABILITY & SURVIVAL PREDICTION
// ==========================================

export interface TradeViabilityAssessment {
  mint: string;
  viabilityScore: number; // 0-100 (combination of momentum opportunity, liquidity safety, and low risk)
  recommendation: "Strong candidate" | "Moderate opportunity" | "High risk / Caution" | "Disqualified";
  reasons: string[];
  disqualified: boolean;
}

export function evaluateTradeViability(
  momentumScore: number,
  riskAssessment: RiskAssessment
): TradeViabilityAssessment {
  const reasons: string[] = [];
  let disqualified = false;

  // Severe risk disqualifications
  if (riskAssessment.score >= 80) {
    disqualified = true;
    reasons.push("Critical risk score (>=80)");
  }
  if (riskAssessment.evidence.sellabilityStatus === "confirmed_honeypot" || riskAssessment.evidence.sellabilityStatus === "honeypot") {
    disqualified = true;
    reasons.push("Confirmed honeypot / sell restriction");
  }
  if (riskAssessment.evidence.hasTransferHook) {
    disqualified = true;
    reasons.push("Dangerous Token-2022 transfer hook detected");
  }

  if (disqualified) {
    return {
      mint: riskAssessment.mint,
      viabilityScore: 0,
      recommendation: "Disqualified",
      reasons,
      disqualified: true,
    };
  }

  // Viability calculation: high momentum rewards, high risk penalizes
  const riskPenalty = riskAssessment.score * 0.5;
  const viability = Math.round(clamp(momentumScore * 0.7 + (100 - riskAssessment.score) * 0.3 - (riskPenalty > 30 ? 15 : 0)));

  let recommendation: "Strong candidate" | "Moderate opportunity" | "High risk / Caution" | "Disqualified" = "Moderate opportunity";
  if (viability >= 70 && riskAssessment.score < 45) {
    recommendation = "Strong candidate";
    reasons.push("High momentum combined with low contract and liquidity risk");
  } else if (riskAssessment.score >= 60) {
    recommendation = "High risk / Caution";
    reasons.push("Elevated risk factors dampen trade viability despite potential momentum");
  } else {
    recommendation = "Moderate opportunity";
    reasons.push("Balanced profile; monitor volume continuation");
  }

  return {
    mint: riskAssessment.mint,
    viabilityScore: viability,
    recommendation,
    reasons,
    disqualified: false,
  };
}

export interface SurvivalPrediction {
  mint: string;
  estimatedAt: string;
  horizonProbabilities: {
    "5m": number;  // 0-100%
    "15m": number; // 0-100%
    "1h": number;  // 0-100%
    "6h": number;  // 0-100%
    "24h": number; // 0-100%
  };
  primaryFactors: string[];
  calibrationStatus: "uncalibrated_heuristic";
  probabilityValid: false;
  limitationsNotice: string;
}

export function estimateTokenSurvival(
  mint: string,
  evidence: SecurityEvidence,
  momentumScore: number,
  riskScore: number
): SurvivalPrediction {
  const factors: string[] = [];

  // Baseline survival decays over time for meme coins:
  let p5m = 95;
  let p15m = 85;
  let p1h = 65;
  let p6h = 40;
  let p24h = 20;

  // Severe risk factors drop survival precipitously
  if (evidence.sellabilityStatus === "confirmed_honeypot" || evidence.sellabilityStatus === "honeypot" || evidence.hasTransferHook) {
    p5m = 10;
    p15m = 5;
    p1h = 1;
    p6h = 0;
    p24h = 0;
    factors.push("Severe honeypot or transfer hook drastically limits survival");
  } else {
    // Liquidity stability
    const liq = evidence.liquidityUsd ?? 0;
    if (liq >= 50000) {
      p1h += 15;
      p6h += 20;
      p24h += 25;
      factors.push("Substantial liquidity pool supports longevity");
    } else if (liq < 5000) {
      p1h -= 25;
      p6h -= 25;
      p24h -= 15;
      factors.push("Very shallow liquidity (<$5k) threatens immediate collapse");
    }

    // LP burned
    if ((evidence.lpBurnedPercent ?? 0) >= 99) {
      p6h += 10;
      p24h += 15;
      factors.push("LP tokens burned removes rug pull liquidity removal risk");
    } else if ((evidence.lpBurnedPercent ?? 0) < 50) {
      p1h -= 10;
      p6h -= 15;
      factors.push("Unburned/unlocked LP increases rug vulnerability");
    }

    // Top holder concentration
    if ((evidence.top10HolderPercent ?? 0) > 70) {
      p1h -= 15;
      p6h -= 20;
      p24h -= 15;
      factors.push("Extreme whale concentration poses sudden dump risk");
    }

    // High momentum support
    if (momentumScore >= 70 && riskScore < 50) {
      p15m += 5;
      p1h += 10;
      factors.push("Strong organic momentum cushions short-term pullback");
    }
  }

  return {
    mint,
    estimatedAt: new Date().toISOString(),
    horizonProbabilities: {
      "5m": Math.round(clamp(p5m, 0, 99)),
      "15m": Math.round(clamp(p15m, 0, 98)),
      "1h": Math.round(clamp(p1h, 0, 95)),
      "6h": Math.round(clamp(p6h, 0, 90)),
      "24h": Math.round(clamp(p24h, 0, 85)),
    },
    primaryFactors: factors,
    calibrationStatus: "uncalibrated_heuristic",
    probabilityValid: false,
    limitationsNotice: "These are hand-authored heuristic scores, not calibrated probabilities. Do not present them as survival probabilities without an out-of-sample calibration report.",
  };
}

/** Execute a deterministic globally chronological portfolio replay.
 * Missing momentum/risk inputs are unknown, not neutral scores.
 * This snapshot-only simulator does not establish executable pool-level fills.
 */
export function runBacktestSimulation(
  snapshots: Array<{
    mint: string;
    symbol?: string;
    observedAt: string;
    priceUsd: number;
    momentumScore?: number;
    riskScore?: number;
  }>,
  config: BacktestConfig
): BacktestResult {
  if (!Number.isFinite(config.initialCapitalUsd) || config.initialCapitalUsd <= 0) {
    throw new RangeError("Initial capital must be a positive finite amount.");
  }
  if (!Number.isFinite(config.tradeSizeUsd) || config.tradeSizeUsd <= 0 || config.tradeSizeUsd > config.initialCapitalUsd) {
    throw new RangeError("Trade size must be positive and no greater than initial capital.");
  }
  if (!Number.isFinite(config.slippageBps) || config.slippageBps < 0 || config.slippageBps >= 10000) {
    throw new RangeError("Slippage must be between 0 and 10,000 basis points.");
  }
  if (!Number.isFinite(config.feeBps) || config.feeBps < 0 || config.feeBps >= 10000) {
    throw new RangeError("Fees must be between 0 and 10,000 basis points.");
  }
  if (!Number.isFinite(config.maxHoldingHours) || config.maxHoldingHours <= 0) {
    throw new RangeError("Maximum holding time must be positive.");
  }

  type Snapshot = {
    mint: string;
    symbol: string;
    observedAt: string;
    timestamp: number;
    priceUsd: number;
    momentumScore?: number;
    riskScore?: number;
  };
  type Position = {
    mint: string;
    symbol: string;
    entryTime: string;
    entryTimestamp: number;
    entryPrice: number;
    allocatedCapital: number;
    quantity: number;
  };

  const ordered: Snapshot[] = snapshots
    .filter(s => Boolean(s.mint) && Number.isFinite(s.priceUsd) && s.priceUsd > 0 && Number.isFinite(Date.parse(s.observedAt)))
    .map(s => ({
      mint: s.mint,
      symbol: s.symbol || s.mint.slice(0, 6).toUpperCase(),
      observedAt: s.observedAt,
      timestamp: Date.parse(s.observedAt),
      priceUsd: s.priceUsd,
      momentumScore: Number.isFinite(s.momentumScore) ? s.momentumScore : undefined,
      riskScore: Number.isFinite(s.riskScore) ? s.riskScore : undefined,
    }))
    .sort((a, b) => a.timestamp - b.timestamp || a.mint.localeCompare(b.mint));

  const runId = "bt-" + Date.now();
  let cash = config.initialCapitalUsd;
  let peakEquity = config.initialCapitalUsd;
  let maxDrawdown = 0;
  const trades: BacktestTradeResult[] = [];
  const positions = new Map<string, Position>();
  const latestPrices = new Map<string, number>();
  const lastSnapshotByMint = new Map<string, Snapshot>();
  const feeRate = config.feeBps / 10000;
  const slippageRate = config.slippageBps / 10000;

  const updateDrawdown = () => {
    const equity = cash + Array.from(positions.values()).reduce(
      (sum, position) => sum + position.quantity * (latestPrices.get(position.mint) || position.entryPrice),
      0,
    );
    if (equity > peakEquity) peakEquity = equity;
    if (peakEquity > 0) maxDrawdown = Math.max(maxDrawdown, ((peakEquity - equity) / peakEquity) * 100);
  };

  const closePosition = (
    position: Position,
    snapshot: Snapshot,
    exitReason: BacktestTradeResult["exitReason"],
  ) => {
    const fillPrice = snapshot.priceUsd * (1 - slippageRate);
    const netProceeds = position.quantity * fillPrice * (1 - feeRate);
    const pnlUsd = netProceeds - position.allocatedCapital;
    const pnlPct = position.allocatedCapital > 0 ? (pnlUsd / position.allocatedCapital) * 100 : 0;
    cash += netProceeds;
    positions.delete(position.mint);
    trades.push({
      id: "trade-" + position.mint + "-" + trades.length,
      mint: position.mint,
      symbol: position.symbol,
      entryTime: position.entryTime,
      exitTime: snapshot.observedAt,
      entryPrice: position.entryPrice,
      exitPrice: fillPrice,
      pnlUsd: Number(pnlUsd.toFixed(2)),
      pnlPct: Number(pnlPct.toFixed(2)),
      holdingHours: Number(Math.max(0, (snapshot.timestamp - position.entryTimestamp) / 3600000).toFixed(2)),
      exitReason,
      signalType: "momentum_breakout",
    });
  };

  for (const snapshot of ordered) {
    latestPrices.set(snapshot.mint, snapshot.priceUsd);
    lastSnapshotByMint.set(snapshot.mint, snapshot);
    const position = positions.get(snapshot.mint);

    if (position) {
      const holdingHours = (snapshot.timestamp - position.entryTimestamp) / 3600000;
      const returnPct = ((snapshot.priceUsd - position.entryPrice) / position.entryPrice) * 100;
      let exitReason: BacktestTradeResult["exitReason"] | null = null;
      if (returnPct >= config.takeProfitPct) exitReason = "take_profit";
      else if (returnPct <= config.stopLossPct) exitReason = "stop_loss";
      else if (holdingHours >= config.maxHoldingHours) exitReason = "time_expired";
      if (exitReason) closePosition(position, snapshot, exitReason);
    } else {
      const momentumKnown = snapshot.momentumScore != null && Number.isFinite(snapshot.momentumScore);
      const riskKnown = snapshot.riskScore != null && Number.isFinite(snapshot.riskScore);
      if (
        momentumKnown && riskKnown &&
        snapshot.momentumScore! >= config.minMomentum &&
        snapshot.riskScore! <= config.maxRiskScore &&
        cash >= config.tradeSizeUsd
      ) {
        const entryPrice = snapshot.priceUsd * (1 + slippageRate);
        const quantity = (config.tradeSizeUsd * (1 - feeRate)) / entryPrice;
        cash -= config.tradeSizeUsd;
        positions.set(snapshot.mint, {
          mint: snapshot.mint,
          symbol: snapshot.symbol,
          entryTime: snapshot.observedAt,
          entryTimestamp: snapshot.timestamp,
          entryPrice,
          allocatedCapital: config.tradeSizeUsd,
          quantity,
        });
      }
    }
    updateDrawdown();
  }

  // Close each remaining position at its own last observed price, never at an invented future price.
  for (const position of Array.from(positions.values())) {
    const lastSnapshot = lastSnapshotByMint.get(position.mint);
    if (lastSnapshot) {
      closePosition(position, lastSnapshot, "dataset_end");
      updateDrawdown();
    }
  }

  const winningTrades = trades.filter(trade => trade.pnlUsd > 0);
  const losingTrades = trades.filter(trade => trade.pnlUsd < 0);
  const grossProfit = winningTrades.reduce((sum, trade) => sum + trade.pnlUsd, 0);
  const grossLoss = Math.abs(losingTrades.reduce((sum, trade) => sum + trade.pnlUsd, 0));
  const profitFactor = grossLoss > 0 ? Number((grossProfit / grossLoss).toFixed(2)) : grossProfit > 0 ? 99 : 1;
  const totalReturnPct = Number((((cash - config.initialCapitalUsd) / config.initialCapitalUsd) * 100).toFixed(2));

  return {
    id: runId,
    name: config.name,
    config,
    totalTrades: trades.length,
    winningTrades: winningTrades.length,
    losingTrades: losingTrades.length,
    winRatePct: trades.length > 0 ? Number(((winningTrades.length / trades.length) * 100).toFixed(1)) : 0,
    initialCapitalUsd: config.initialCapitalUsd,
    endingCapitalUsd: Number(cash.toFixed(2)),
    totalReturnPct,
    maxDrawdownPct: Number(maxDrawdown.toFixed(1)),
    profitFactor,
    trades,
    summary: {
      avgProfitPct: winningTrades.length > 0 ? Number((winningTrades.reduce((sum, trade) => sum + trade.pnlPct, 0) / winningTrades.length).toFixed(1)) : 0,
      avgLossPct: losingTrades.length > 0 ? Number((losingTrades.reduce((sum, trade) => sum + trade.pnlPct, 0) / losingTrades.length).toFixed(1)) : 0,
      bestTradePct: trades.length > 0 ? Math.max(...trades.map(trade => trade.pnlPct)) : 0,
      worstTradePct: trades.length > 0 ? Math.min(...trades.map(trade => trade.pnlPct)) : 0,
      avgHoldingHours: trades.length > 0 ? Number((trades.reduce((sum, trade) => sum + trade.holdingHours, 0) / trades.length).toFixed(1)) : 0,
    },
  };
}

/** Extract Solana mint addresses and ticker symbols from untrusted social text */
export function extractSocialEntities(text: string): {
  mints: string[];
  tickers: string[];
} {
  if (!text || typeof text !== "string") return { mints: [], tickers: [] };

  const mintMatches = text.match(/[1-9A-HJ-NP-Za-km-z]{32,44}/g) || [];
  const validMints = mintMatches.filter(m => m.length >= 32 && m.length <= 44 && !m.includes("/") && !m.includes("."));

  const tickerMatches = text.match(/\$([A-Za-z0-9_]{2,12})\b/g) || [];
  const tickers = tickerMatches.map(t => t.slice(1).toUpperCase());

  return {
    mints: Array.from(new Set(validMints)),
    tickers: Array.from(new Set(tickers)),
  };
}

export function alertFingerprint(kind: string, mintOrNarrativeId: string, window: string): string {
  return `${kind}:${mintOrNarrativeId.trim().toLowerCase()}:${window}`;
}
