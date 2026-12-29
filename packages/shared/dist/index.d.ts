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
    tokenProgram?: string | null;
    transferFeePercent?: number | null;
    hasTransferHook?: boolean | null;
    hasPermanentDelegate?: boolean | null;
    hasNonTransferable?: boolean | null;
    lpBurnedPercent?: number | null;
    lpLockedPercent?: number | null;
    top10HolderPercent?: number | null;
    creatorHolderPercent?: number | null;
    isSellable?: boolean | null;
    sellabilityStatus?: "verified_sellable" | "route_available" | "confirmed_honeypot" | "honeypot" | "no_route" | "insufficient_liquidity" | "unverified";
    creatorAddress?: string | null;
    creatorConfidence?: EvidenceConfidence | null;
    creatorTokensLaunched?: number | null;
    creatorRugRatePct?: number | null;
    liquidityChangePct?: number | null;
    priceAgeMinutes?: number | null;
    washTradingEvidence?: {
        isWashTradingSuspected: boolean;
        reason?: string;
    } | null;
}
export interface RiskFactor {
    id: string;
    label: string;
    impact: number;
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
    unrealized_pnl_usd?: number;
    unrealized_pnl_pct?: number;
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
export type WalletReputationCategory = "unknown" | "insufficient" | "established" | "suspicious";
export interface CreatorProfile {
    address: string;
    firstSeenAt: string;
    totalTokensCreated: number;
    rugCount: number;
    successfulTokens: number;
    reputationStatus: WalletReputationCategory;
    reputationScore: number;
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
    confidenceScore: number;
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
export declare function calculateTradePnlMetrics(params: {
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
};
export type BreakoutSignalType = "early_attention" | "momentum_surge" | "confirmed_breakout" | "overextended" | "distribution_warning";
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
export interface BacktestConfig {
    name: string;
    minMomentum: number;
    maxRiskScore: number;
    takeProfitPct: number;
    stopLossPct: number;
    maxHoldingHours: number;
    tradeSizeUsd: number;
    initialCapitalUsd: number;
    slippageBps: number;
    feeBps: number;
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
    };
}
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
}
export declare function clamp(value: number, min?: number, max?: number): number;
export declare function shortenAddress(address: string, chars?: number): string;
export declare function formatUsd(val?: number | null): string;
export declare function formatCompact(val?: number | null): string;
/** Deterministic heuristic scoring for narratives (0–100) */
export declare function scoreNarrative(input: {
    mentionGrowth: number;
    sourceCoverage: number;
    engagementAcceleration: number;
    novelty: number;
    crossPlatformSpread: number;
    persistence: number;
}): number;
/** Momentum score (0–100) based on 1h price change, turnover, and buy/sell flow */
export declare function scoreMomentum(input: {
    priceChange1h?: number | null;
    volume1h?: number | null;
    liquidity?: number | null;
    buys1h?: number | null;
    sells1h?: number | null;
}): number;
/**
 * Explainable heuristic risk assessment. `factors` retains every contributing
 * finding so a score never hides the checks behind it.
 */
export declare function assessTokenRisk(mint: string, evidence: SecurityEvidence, assessedAt?: string): RiskAssessment;
/** Check if mention velocity or volume spike warrants an alert */
export declare function detectAttentionSpike(currentMentions: number, previousAverage: number, thresholdMultiplier?: number): boolean;
/** Detect breakout conditions across volume, price, momentum and social attention */
export declare function detectBreakoutSignals(input: {
    mint: string;
    momentumScore: number;
    priceChange1h?: number | null;
    volume1h?: number | null;
    liquidityUsd?: number | null;
    previousVolume1h?: number | null;
    socialMentions1h?: number;
}): BreakoutSignal[];
export interface TradeViabilityAssessment {
    mint: string;
    viabilityScore: number;
    recommendation: "Strong candidate" | "Moderate opportunity" | "High risk / Caution" | "Disqualified";
    reasons: string[];
    disqualified: boolean;
}
export declare function evaluateTradeViability(momentumScore: number, riskAssessment: RiskAssessment): TradeViabilityAssessment;
export interface SurvivalPrediction {
    mint: string;
    estimatedAt: string;
    horizonProbabilities: {
        "5m": number;
        "15m": number;
        "1h": number;
        "6h": number;
        "24h": number;
    };
    primaryFactors: string[];
    calibrationStatus: "uncalibrated_heuristic";
    probabilityValid: false;
    limitationsNotice: string;
}
export declare function estimateTokenSurvival(mint: string, evidence: SecurityEvidence, momentumScore: number, riskScore: number): SurvivalPrediction;
/** Execute a deterministic historical backtest simulation */
export declare function runBacktestSimulation(snapshots: Array<{
    mint: string;
    symbol?: string;
    observedAt: string;
    priceUsd: number;
    momentumScore?: number;
    riskScore?: number;
}>, config: BacktestConfig): BacktestResult;
/** Extract Solana mint addresses and ticker symbols from untrusted social text */
export declare function extractSocialEntities(text: string): {
    mints: string[];
    tickers: string[];
};
export declare function alertFingerprint(kind: string, mintOrNarrativeId: string, window: string): string;
