import type { EvidenceConfidence, RiskAssessment } from "./index.js";

export type OpportunityVerdict =
  | "avoid"
  | "insufficient_evidence"
  | "watch"
  | "paper_entry_candidate"
  | "live_entry_eligible";

export interface OpportunityScenario {
  id: "total_loss" | "severe_downside" | "sideways" | "moderate_upside" | "strong_upside";
  label: string;
  horizonHours: number;
  priceMultiple: number | null;
  priceUsd: number | null;
  returnPct: number | null;
  probabilityPct: number | null;
  probabilityBasis: "uncalibrated" | "historical_frequency";
  exitCapacityUsd: number | null;
  assumptions: string[];
}

export interface OpportunityCalibration {
  reportId: string;
  approved: boolean;
  distinctMintCount: number;
  trainMintCount: number;
  calibrationMintCount: number;
  testMintCount: number;
  coveragePct: number;
  leakageChecksPassed: boolean;
  chronologicalSplitPassed: boolean;
  sampleSize: number;
  outOfSampleSampleSize: number;
  generatedAt: string;
  /** Historical forward returns for a comparable population, in percent. */
  observedReturnsPct: number[];
  notes?: string;
}

export interface OpportunityInput {
  mint: string;
  risk: RiskAssessment;
  momentumScore?: number | null;
  priceUsd?: number | null;
  liquidityUsd?: number | null;
  fdvUsd?: number | null;
  volume1hUsd?: number | null;
  volume24hUsd?: number | null;
  priceChange1h?: number | null;
  priceChange24h?: number | null;
  buys1h?: number | null;
  sells1h?: number | null;
  uniqueTraders1h?: number | null;
  top10HolderPercent?: number | null;
  observationAgeMinutes?: number | null;
  creator?: {
    resolved: boolean;
    address?: string | null;
    confidence?: EvidenceConfidence;
    tokensLaunched?: number | null;
    rugRatePct?: number | null;
    reputationScore?: number | null;
    fundingTraceComplete?: boolean | null;
    fundingDepth?: number | null;
    observedLaunchOutcomes?: { mint: string; status: "active" | "collapsed" | "unknown" }[];
  } | null;
  social?: {
    narrativeScore?: number | null;
    independentSources?: number | null;
    mentionVelocity?: number | null;
    exactMintMatched?: boolean | null;
  } | null;
  bankrollUsd?: number | null;
  maxPositionPct?: number | null;
  riskPerTradePct?: number | null;
  maxRiskScore?: number | null;
  minLiquidityUsd?: number | null;
  maxObservationAgeMinutes?: number | null;
  liveTradingAuthorized?: boolean;
  calibration?: OpportunityCalibration | null;
}

export interface OpportunityAssessment {
  mint: string;
  generatedAt: string;
  verdict: OpportunityVerdict;
  noTrade: boolean;
  summary: string;
  blockers: string[];
  warnings: string[];
  unknowns: string[];
  scores: {
    momentum: number;
    risk: number;
    riskCoveragePct: number;
    riskConfidence: EvidenceConfidence;
    social: number | null;
    creator: number | null;
    liquidityQuality: number;
  };
  scenarios: OpportunityScenario[];
  positionSizing: {
    bankrollUsd: number | null;
    recommendedUsd: number | null;
    pctBankroll: number | null;
    maxLossUsd: number | null;
    stopLossPct: number;
    liquidityParticipationPct: number | null;
    cappedBy: "bankroll" | "risk_budget" | "liquidity" | "none" | "unknown";
  };
  entry: {
    conditions: string[];
    entryZone: { minPriceUsd: number | null; maxPriceUsd: number | null; note: string };
    maxPriceImpactPct: number | null;
  };
  exit: {
    partialTakeProfit: Array<{ fractionPct: number; trigger: string }>;
    hardInvalidation: string[];
    stopLossPct: number;
    trailingRule: string;
    liquidityDeteriorationPct: number;
    monitoringCadenceMinutes: number;
  };
  riskRewardRatio: number | null;
  supportingEvidence: string[];
  opposingEvidence: string[];
  evidenceReferences: Array<{ type: string; id: string; observedAt?: string | null }>;
  calibrationStatus: "uncalibrated" | "calibrated";
  calibrationReportId: string | null;
  limitations: string[];
}

const clamp = (value: number, min = 0, max = 100) => Math.min(max, Math.max(min, value));
const round2 = (value: number) => Number(value.toFixed(2));

/**
 * Produce an evidence-based trade plan proposal with flexible scenarios.
 * Probabilities stay null unless a defensible calibration sample is supplied.
 */
export function assessTradeOpportunity(input: OpportunityInput): OpportunityAssessment {
  const blockers: string[] = [];
  const warnings: string[] = [];
  const unknowns: string[] = [];
  const supportingEvidence: string[] = [];
  const opposingEvidence: string[] = [];
  const evidenceReferences: OpportunityAssessment["evidenceReferences"] = [];

  const risk = input.risk;
  const price = Number(input.priceUsd);
  const liquidity = Number(input.liquidityUsd);
  const momentum = clamp(input.momentumScore ?? 0);
  const observationAge = input.observationAgeMinutes == null ? null : Number(input.observationAgeMinutes);
  const maxObservationAge = input.maxObservationAgeMinutes ?? 60;
  const minLiquidity = input.minLiquidityUsd ?? 10_000;
  const maxRiskScore = input.maxRiskScore ?? 70;

  evidenceReferences.push({ type: "risk_assessment", id: risk.mint, observedAt: risk.assessedAt });
  if (input.creator?.address) evidenceReferences.push({ type: "creator", id: input.creator.address });

  if (!Number.isFinite(price) || price <= 0) {
    blockers.push("No current executable price observation");
    unknowns.push("Price unavailable");
  }
  if (!Number.isFinite(liquidity) || liquidity <= 0) {
    blockers.push("Liquidity is unknown or non-positive");
    unknowns.push("Liquidity unavailable");
  } else if (liquidity < minLiquidity) {
    blockers.push(`Liquidity $${liquidity.toFixed(0)} is below the $${minLiquidity.toFixed(0)} minimum`);
  }
  if (observationAge == null) {
    warnings.push("Market observation age unknown; confirm freshness before acting");
  } else if (observationAge > maxObservationAge) {
    blockers.push(`Market observation is stale (${Math.round(observationAge)} minutes old)`);
  }

  if (risk.evidence.sellabilityStatus === "confirmed_honeypot" || risk.evidence.sellabilityStatus === "honeypot") {
    blockers.push("A sell restriction was positively observed");
    opposingEvidence.push("Sell restriction evidence");
  } else if (risk.evidence.hasNonTransferable) {
    blockers.push("Token-2022 non-transferable extension detected");
    opposingEvidence.push("Non-transferable token extension");
  } else if (risk.evidence.hasTransferHook) {
    blockers.push("Token-2022 transfer hook detected; transfer behaviour is not fully understood");
    opposingEvidence.push("Transfer hook extension");
  }

  if (risk.score >= 80) {
    blockers.push(`Risk score ${risk.score}/100 is in the severe band`);
  } else if (risk.score > maxRiskScore) {
    warnings.push(`Risk score ${risk.score}/100 exceeds the preferred maximum of ${maxRiskScore}`);
  }
  if (risk.coverage.confidence === "unknown") {
    blockers.push("Too few security checks are verified to form an opportunity assessment");
  } else if (risk.coverage.confidence === "weak") {
    warnings.push(`Only ${risk.coverage.pct}% of risk checks are available`);
  }

  if (!input.creator?.resolved) {
    warnings.push("Creator/deployer is not resolved with on-chain evidence");
    unknowns.push("Creator identity and history");
  } else {
    supportingEvidence.push(`Creator resolved from ${input.creator.address || "an on-chain source"} with ${input.creator.confidence || "unknown"} confidence`);
    if (input.creator.fundingTraceComplete === false) {
      warnings.push("Creator funding trace did not reach the wallet's first funding event");
      unknowns.push("Complete upstream funding history");
    }
    if ((input.creator.rugRatePct ?? 0) > 50) {
      opposingEvidence.push(`Creator collapse rate is ${input.creator.rugRatePct}% across observed launches`);
    }
  }

  const routeStatus = risk.evidence.sellabilityStatus;
  if (routeStatus === "verified_sellable" || routeStatus === "route_available") {
    supportingEvidence.push("A sell quote route to SOL was observed (not execution proof)");
  } else if (routeStatus === "no_route" || routeStatus === "insufficient_liquidity") {
    warnings.push("No working sell quote route was observed");
    opposingEvidence.push("Sell route unavailable in the latest check");
  } else {
    warnings.push("Sellability was not tested; a quote route is not execution proof");
    unknowns.push("Sellability");
  }

  const creatorQuality = input.creator?.resolved
    ? clamp(input.creator.reputationScore ?? (input.creator.rugRatePct != null ? 100 - input.creator.rugRatePct : 45))
    : null;
  const socialScore = input.social ? clamp(input.social.narrativeScore ?? 0) : null;
  const independentSources = Number(input.social?.independentSources ?? 0);
  if (input.social) {
    if (independentSources >= 2) supportingEvidence.push(`${independentSources} independent social sources observed`);
    else if (independentSources === 1) warnings.push("Only one independent social source is represented");
    if (input.social.exactMintMatched === false) warnings.push("Social discussion is not matched to this exact mint");
  } else {
    warnings.push("No social/narrative evidence is attached");
    unknowns.push("Social attention and source diversity");
  }

  const liquidityQuality = Number.isFinite(liquidity) && liquidity > 0
    ? clamp((Math.log10(1 + liquidity / 1_000) / 3) * 100)
    : 0;
  const volatility = Math.max(
    10,
    Math.abs(Number(input.priceChange1h ?? 0)),
    Math.abs(Number(input.priceChange24h ?? 0)) / 4
  );
  const riskQuality = clamp(100 - risk.score);
  const creatorComponent = creatorQuality ?? 35;
  const socialComponent = socialScore ?? 0;
  const strongExcess = 0.55
    + (momentum / 100) * 1.25
    + (riskQuality / 100) * 0.85
    + (socialComponent / 100) * 0.65
    + (creatorComponent / 100) * 0.45
    + (liquidityQuality / 100) * 0.55;
  const severeFloor = Math.max(
    0,
    1 - (0.30 + (risk.score / 100) * 0.40 + (1 - liquidityQuality / 100) * 0.25 + (1 - creatorComponent / 100) * 0.15)
  );
  const sidewaysDrift = Math.min(0.15, volatility / 400);
  const stopLossPct = -round2(Math.min(60, Math.max(15, volatility * 0.75 + risk.score * 0.18)));

  const strongReturnPct = round2(strongExcess * 100);
  const moderateReturnPct = round2(strongReturnPct * 0.32);
  const liquidityExitCapacity = Number.isFinite(liquidity) && liquidity > 0 ? round2(liquidity * 0.02) : null;

  const calibration = input.calibration;
  const calibrated = Boolean(
    calibration
    && calibration.approved === true
    && Boolean(calibration.reportId)
    && calibration.distinctMintCount >= 100
    && calibration.trainMintCount >= 50
    && calibration.calibrationMintCount >= 20
    && calibration.testMintCount >= 30
    && calibration.coveragePct >= 70
    && calibration.leakageChecksPassed === true
    && calibration.chronologicalSplitPassed === true
    && calibration.sampleSize >= calibration.distinctMintCount
    && calibration.outOfSampleSampleSize >= calibration.testMintCount
    && calibration.observedReturnsPct.length >= calibration.testMintCount
  );
  const returns = calibrated && calibration ? calibration.observedReturnsPct : [];
  const probabilityFor = (predicate: (value: number) => boolean) => {
    if (!calibrated) return null;
    const matches = returns.filter(predicate).length;
    return round2((matches / returns.length) * 100);
  };

  const scenarios: OpportunityScenario[] = [
    {
      id: "total_loss",
      label: "Severe adverse / total-loss tail",
      horizonHours: 24,
      priceMultiple: 0,
      priceUsd: 0,
      returnPct: -100,
      probabilityPct: probabilityFor(value => value <= -95),
      probabilityBasis: calibrated ? "historical_frequency" : "uncalibrated",
      exitCapacityUsd: 0,
      assumptions: ["Assumes liquidity disappears or transfers are blocked; not a prediction."],
    },
    {
      id: "severe_downside",
      label: "Severe downside",
      horizonHours: 6,
      priceMultiple: round2(severeFloor),
      priceUsd: Number.isFinite(price) ? Number((price * severeFloor).toPrecision(10)) : null,
      returnPct: round2((severeFloor - 1) * 100),
      probabilityPct: probabilityFor(value => value <= (severeFloor - 1) * 100),
      probabilityBasis: calibrated ? "historical_frequency" : "uncalibrated",
      exitCapacityUsd: liquidityExitCapacity,
      assumptions: ["Liquidity exits are limited to a small share of current pool depth."],
    },
    {
      id: "sideways",
      label: "Sideways / noise",
      horizonHours: 6,
      priceMultiple: round2(1 + sidewaysDrift),
      priceUsd: Number.isFinite(price) ? Number((price * (1 + sidewaysDrift)).toPrecision(10)) : null,
      returnPct: round2(sidewaysDrift * 100),
      probabilityPct: probabilityFor(value => value > (severeFloor - 1) * 100 && value < moderateReturnPct),
      probabilityBasis: calibrated ? "historical_frequency" : "uncalibrated",
      exitCapacityUsd: liquidityExitCapacity,
      assumptions: ["Price remains within a wide noise band; fees and slippage can still cause a loss."],
    },
    {
      id: "moderate_upside",
      label: "Moderate upside",
      horizonHours: 6,
      priceMultiple: round2(1 + moderateReturnPct / 100),
      priceUsd: Number.isFinite(price) ? Number((price * (1 + moderateReturnPct / 100)).toPrecision(10)) : null,
      returnPct: moderateReturnPct,
      probabilityPct: probabilityFor(value => value >= moderateReturnPct),
      probabilityBasis: calibrated ? "historical_frequency" : "uncalibrated",
      exitCapacityUsd: liquidityExitCapacity,
      assumptions: ["Partial exits are required to reduce dependence on one exit price."],
    },
    {
      id: "strong_upside",
      label: "Strong upside tail",
      horizonHours: 24,
      priceMultiple: round2(1 + strongReturnPct / 100),
      priceUsd: Number.isFinite(price) ? Number((price * (1 + strongReturnPct / 100)).toPrecision(10)) : null,
      returnPct: strongReturnPct,
      probabilityPct: probabilityFor(value => value >= strongReturnPct),
      probabilityBasis: calibrated ? "historical_frequency" : "uncalibrated",
      exitCapacityUsd: liquidityExitCapacity,
      assumptions: ["Tail outcomes are not targets. Liquidity may not support full-size exits."],
    },
  ];

  const bankroll = input.bankrollUsd != null && Number.isFinite(Number(input.bankrollUsd)) ? Math.max(0, Number(input.bankrollUsd)) : null;
  const maxPositionPct = Math.max(0.1, Math.min(100, input.maxPositionPct ?? 10));
  const riskPerTradePct = Math.max(0.1, Math.min(10, input.riskPerTradePct ?? 1.5));
  const stopDistance = Math.abs(stopLossPct) / 100;
  let recommendedUsd: number | null = null;
  let cappedBy: "bankroll" | "risk_budget" | "liquidity" | "none" | "unknown" = "unknown";
  let maxLossUsd: number | null = null;
  let liquidityParticipationPct: number | null = null;
  if (bankroll != null && bankroll > 0) {
    const byBankroll = bankroll * (maxPositionPct / 100);
    const byRisk = stopDistance > 0 ? (bankroll * (riskPerTradePct / 100)) / stopDistance : byBankroll;
    const byLiquidity = Number.isFinite(liquidity) && liquidity > 0 ? liquidity * 0.01 : 0;
    const candidates = [
      { value: byBankroll, label: "bankroll" as const },
      { value: byRisk, label: "risk_budget" as const },
      { value: byLiquidity > 0 ? byLiquidity : byBankroll, label: "liquidity" as const },
    ].filter(item => Number.isFinite(item.value) && item.value > 0);
    const chosen = candidates.sort((a, b) => a.value - b.value)[0];
    recommendedUsd = chosen ? round2(chosen.value) : null;
    cappedBy = chosen?.label ?? "none";
    if (recommendedUsd != null) {
      maxLossUsd = round2(recommendedUsd * stopDistance);
      liquidityParticipationPct = Number.isFinite(liquidity) && liquidity > 0
        ? round2((recommendedUsd / liquidity) * 100)
        : null;
    }
  } else {
    unknowns.push("Bankroll is not supplied; position size cannot be calculated");
  }

  const riskRewardRatio = Math.abs(stopLossPct) > 0
    ? round2(moderateReturnPct / Math.abs(stopLossPct))
    : null;

  const riskConfidence = risk.coverage.confidence;
  const hardAvoid = blockers.length > 0;
  const creatorResolved = Boolean(input.creator?.resolved);
  const routeUsable = routeStatus === "route_available" || routeStatus === "verified_sellable";
  const observationFresh = observationAge != null && observationAge <= 30;

  let verdict: OpportunityVerdict;
  if (hardAvoid) {
    verdict = "avoid";
  } else if (riskConfidence === "unknown" || (!creatorResolved && risk.coverage.pct < 50)) {
    verdict = "insufficient_evidence";
  } else if (
    input.liveTradingAuthorized
    && risk.score < 40
    && momentum >= 75
    && Number.isFinite(liquidity)
    && liquidity >= 50_000
    && independentSources >= 2
    && routeStatus === "verified_sellable"
    && (riskConfidence === "confirmed" || riskConfidence === "strong")
    && creatorResolved
    && observationFresh
  ) {
    verdict = "live_entry_eligible";
  } else if (
    risk.score < 55
    && momentum >= 60
    && Number.isFinite(liquidity)
    && liquidity >= 20_000
    && creatorResolved
    && routeUsable
    && observationFresh
  ) {
    verdict = "paper_entry_candidate";
  } else if (risk.score < 70 && Number.isFinite(liquidity) && liquidity >= minLiquidity) {
    verdict = "watch";
  } else {
    verdict = "insufficient_evidence";
  }

  if (verdict === "paper_entry_candidate" || verdict === "live_entry_eligible") {
    supportingEvidence.push(`Momentum ${momentum}/100 with risk ${risk.score}/100 passes the paper research gate`);
  } else if (verdict === "watch") {
    warnings.push("Candidate does not currently satisfy every paper-entry gate");
  }
  if (verdict === "avoid") {
    opposingEvidence.push(...blockers);
  }

  const noTrade = verdict === "avoid" || verdict === "insufficient_evidence";
  if (noTrade) {
    recommendedUsd = 0;
    maxLossUsd = 0;
    liquidityParticipationPct = 0;
    cappedBy = "none";
  }

  const summary = noTrade
    ? `No trade. ${blockers[0] || "The evidence is not sufficient to support a risk-managed entry."}`
    : verdict === "watch"
      ? "Watch only. Evidence is incomplete or the risk/reward is not yet favourable."
      : verdict === "paper_entry_candidate"
        ? "Paper-entry candidate under the stated conditions. This is a research signal, not a promise of profit."
        : "Live-entry eligible under explicit authorisation and all stated gates. Human approval is still required.";

  return {
    mint: input.mint,
    generatedAt: new Date().toISOString(),
    verdict,
    noTrade,
    summary,
    blockers,
    warnings,
    unknowns,
    scores: {
      momentum,
      risk: risk.score,
      riskCoveragePct: risk.coverage.pct,
      riskConfidence,
      social: socialScore,
      creator: creatorQuality,
      liquidityQuality: round2(liquidityQuality),
    },
    scenarios,
    positionSizing: {
      bankrollUsd: bankroll,
      recommendedUsd,
      pctBankroll: bankroll && recommendedUsd != null && bankroll > 0 ? round2((recommendedUsd / bankroll) * 100) : null,
      maxLossUsd,
      stopLossPct,
      liquidityParticipationPct,
      cappedBy,
    },
    entry: {
      conditions: [
        `Risk score at or below ${maxRiskScore} with verified security coverage of at least 60%`,
        `Liquidity at or above $${minLiquidity.toFixed(0)} and current buy pressure confirmed`,
        "A sell quote route to SOL remains available",
        "Creator/funding evidence reviewed and no new distribution event observed",
        `Market observation younger than ${maxObservationAge} minutes`,
      ],
      entryZone: Number.isFinite(price) && price > 0
        ? {
            minPriceUsd: Number((price * 0.98).toPrecision(10)),
            maxPriceUsd: Number((price * 1.01).toPrecision(10)),
            note: "Condition-based zone around the latest observation, not a fabricated exact entry price.",
          }
        : { minPriceUsd: null, maxPriceUsd: null, note: "No current price observation." },
      maxPriceImpactPct: Number.isFinite(liquidity) && liquidity > 0 && recommendedUsd != null
        ? round2((recommendedUsd / liquidity) * 100)
        : null,
    },
    exit: {
      partialTakeProfit: [
        { fractionPct: 25, trigger: "At the moderate-upside scenario or first liquidity expansion, whichever the evidence supports first" },
        { fractionPct: 25, trigger: "If momentum persists and liquidity does not deteriorate by more than 20%" },
        { fractionPct: 50, trigger: "Trail the remainder while the thesis and liquidity remain valid" },
      ],
      hardInvalidation: [
        "Risk score rises by 15 points or a new authority/transfer restriction appears",
        "Liquidity falls by 40% or more from the entry observation",
        "Creator or a top-10 wallet shows a large distribution event",
        "Sell quote route disappears or price impact exceeds the configured cap",
        "Price observation becomes stale beyond the monitoring threshold",
      ],
      stopLossPct,
      trailingRule: `Trail no tighter than ${Math.max(10, Math.round(volatility / 2))}% while liquidity is stable; tighten if volume or buy pressure fades.`,
      liquidityDeteriorationPct: 40,
      monitoringCadenceMinutes: 15,
    },
    riskRewardRatio,
    supportingEvidence,
    opposingEvidence,
    evidenceReferences,
    calibrationStatus: calibrated ? "calibrated" : "uncalibrated",
    calibrationReportId: calibrated && calibration ? calibration.reportId : null,
    limitations: [
      "Scenarios are illustrative conditional outcomes, not forecasts or guaranteed multipliers.",
      calibrated
        ? "Probabilities are historical frequencies from the supplied calibration sample, not token-specific predictions."
        : "No defensible calibration sample was supplied, so probabilities are deliberately omitted.",
      "The final decision must respect deterministic risk gates, liquidity limits and human approval.",
      "Paper results are not live trading results.",
    ],
  };
}
