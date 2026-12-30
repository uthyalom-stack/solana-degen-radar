import type { Env } from "../types.ts";
import { assessTokenRisk, assessTradeOpportunity, type OpportunityAssessment, type RiskAssessment } from "@radar/shared";
import { WalletIntelligenceEngine } from "./wallet-intel.ts";
import { getFundingEdgesForWallet } from "./creator-resolver.ts";
import { EvidenceLedger } from "./evidence-ledger.ts";

const now = () => new Date().toISOString();
const uid = () => crypto.randomUUID();

function parseJson<T>(value: unknown, fallback: T): T {
  if (typeof value !== "string" || !value) return fallback;
  try { return JSON.parse(value) as T; } catch { return fallback; }
}

async function hashJson(value: unknown): Promise<string> {
  const bytes = new TextEncoder().encode(JSON.stringify(value));
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest)).map(item => item.toString(16).padStart(2, "0")).join("");
}

export class OpportunityService {
  static async buildAssessment(
    db: D1Database,
    env: Env,
    mint: string,
    options: { bankrollUsd?: number | null } = {},
  ): Promise<OpportunityAssessment | null> {
    const token = await db.prepare("SELECT * FROM tokens WHERE mint=?").bind(mint).first<any>();
    if (!token) return null;

    const snapshots = await db.prepare(
      "SELECT * FROM token_snapshots WHERE mint=? ORDER BY observed_at DESC LIMIT 2",
    ).bind(mint).all<any>();
    const latest = snapshots.results?.[0] || null;
    const previous = snapshots.results?.[1] || null;
    const raw = latest ? parseJson<Record<string, any>>(latest.raw_json, {}) : {};
    const riskRow = await db.prepare(
      "SELECT * FROM risk_assessments WHERE mint=? ORDER BY assessed_at DESC LIMIT 1",
    ).bind(mint).first<any>();

    const observationAgeMinutes = latest?.observed_at
      ? Math.max(0, (Date.now() - Date.parse(latest.observed_at)) / 60_000)
      : null;
    const liquidity = latest?.liquidity_usd == null ? null : Number(latest.liquidity_usd);
    const previousLiquidity = previous?.liquidity_usd == null ? null : Number(previous.liquidity_usd);
    const liquidityChangePct = liquidity != null && previousLiquidity != null && previousLiquidity > 0
      ? ((liquidity - previousLiquidity) / previousLiquidity) * 100
      : null;

    const evidencePayload = {
      liquidityUsd: liquidity,
      fdvUsd: latest?.fdv_usd == null ? null : Number(latest.fdv_usd),
      pairAgeHours: raw?.pairCreatedAt ? (Date.now() - Number(raw.pairCreatedAt)) / 3_600_000 : null,
      volume1hUsd: latest?.volume_1h_usd == null ? null : Number(latest.volume_1h_usd),
      buys1h: raw?.txns?.h1?.buys ?? null,
      sells1h: raw?.txns?.h1?.sells ?? null,
      priceAgeMinutes: observationAgeMinutes,
      top10HolderPercent: token.top10_holder_percent == null ? null : Number(token.top10_holder_percent),
      lpBurnedPercent: token.lp_burned_percent == null ? null : Number(token.lp_burned_percent),
      creatorAddress: token.creator_address || null,
      liquidityChangePct,
    };

    let risk: RiskAssessment;
    if (riskRow) {
      const savedEvidence = parseJson<Record<string, any>>(riskRow.evidence_json, {});
      risk = assessTokenRisk(
        mint,
        { ...savedEvidence, ...evidencePayload, creatorAddress: token.creator_address || savedEvidence.creatorAddress || null },
        riskRow.assessed_at,
      );
    } else {
      risk = assessTokenRisk(mint, evidencePayload, latest?.observed_at || now());
    }

    const holder = await db.prepare(
      "SELECT top_holders_json FROM holder_snapshots WHERE mint=? ORDER BY observed_at DESC LIMIT 1",
    ).bind(mint).first<any>();
    let creatorHolderPercent: number | null = null;
    if (token.creator_address && holder?.top_holders_json) {
      const holders = parseJson<Array<{ address: string; pct: number }>>(holder.top_holders_json, []);
      const creatorRow = holders.find(item => item.address === token.creator_address);
      creatorHolderPercent = creatorRow?.pct ?? null;
    }
    if (creatorHolderPercent != null) {
      risk = assessTokenRisk(
        mint,
        { ...risk.evidence, creatorHolderPercent },
        risk.assessedAt,
      );
    }

    const creator = token.creator_address
      ? await WalletIntelligenceEngine.getCreatorProfile(db, token.creator_address)
      : null;
    const fundingEdges = token.creator_address
      ? await getFundingEdgesForWallet(db, token.creator_address, 10)
      : [];

    const socialRows = await db.prepare(
      `SELECT n.narrative_score,n.title,
        (SELECT COUNT(*) FROM narrative_signals ns WHERE ns.narrative_id=n.id AND julianday(ns.captured_at)>=julianday('now','-24 hours')) AS mentions_24h,
        (SELECT COUNT(DISTINCT ns.source) FROM narrative_signals ns WHERE ns.narrative_id=n.id AND julianday(ns.captured_at)>=julianday('now','-24 hours')) AS sources_24h
       FROM token_narratives tn JOIN narratives n ON n.id=tn.narrative_id WHERE tn.mint=?`,
    ).bind(mint).all<any>();
    const xMentions = await db.prepare(
      `SELECT COUNT(*) AS mentions, COUNT(DISTINCT author_id) AS authors
       FROM x_mint_mentions WHERE mint=? AND julianday(observed_at)>=julianday('now','-24 hours')`,
    ).bind(mint).first<any>();
    const narrativeMentions = (socialRows.results || []).reduce((sum, row) => sum + Number(row.mentions_24h || 0), 0);
    const narrativeSources = (socialRows.results || []).reduce((sum, row) => sum + Number(row.sources_24h || 0), 0);
    const narrativeScore = socialRows.results?.length
      ? Math.max(...socialRows.results.map(row => Number(row.narrative_score) || 0))
      : null;
    const xAuthors = Number(xMentions?.authors || 0);
    const exactMintSocial = await db.prepare(
      `SELECT COUNT(*) AS observations,
        COUNT(DISTINCT CASE
          WHEN instr(provider,':')>0 THEN substr(provider,1,instr(provider,':')-1)
          ELSE provider END) AS providers
       FROM evidence_events
       WHERE entity_type='token' AND entity_id=? AND evidence_family='social'
         AND evidence_type='exact_mint_social_observation'
         AND julianday(observed_at)>=julianday('now','-24 hours')`,
    ).bind(mint).first<any>();
    const exactMintProviders = Number(exactMintSocial?.providers || 0);

    const bankroll = options.bankrollUsd != null
      ? Number(options.bankrollUsd)
      : Number(env.PAPER_STARTING_BALANCE) || 100;

    const assessment = assessTradeOpportunity({
      mint,
      risk,
      momentumScore: latest?.momentum_score == null ? null : Number(latest.momentum_score),
      priceUsd: latest?.price_usd == null ? null : Number(latest.price_usd),
      liquidityUsd: liquidity,
      fdvUsd: latest?.fdv_usd == null ? null : Number(latest.fdv_usd),
      volume1hUsd: latest?.volume_1h_usd == null ? null : Number(latest.volume_1h_usd),
      priceChange1h: raw?.priceChange?.h1 ?? null,
      priceChange24h: raw?.priceChange?.h24 ?? null,
      buys1h: raw?.txns?.h1?.buys ?? null,
      sells1h: raw?.txns?.h1?.sells ?? null,
      uniqueTraders1h: null,
      top10HolderPercent: risk.evidence.top10HolderPercent,
      observationAgeMinutes,
      creator: token.creator_address
        ? {
            resolved: Boolean(creator),
            address: token.creator_address,
            confidence: token.creator_confidence || "strong",
            tokensLaunched: creator?.totalTokensCreated ?? 0,
            rugRatePct: creator && creator.totalTokensCreated > 0
              ? (creator.rugCount / creator.totalTokensCreated) * 100
              : null,
            reputationScore: creator?.reputationScore ?? null,
            fundingTraceComplete: fundingEdges.length > 0 ? null : false,
            fundingDepth: fundingEdges.length,
            observedLaunchOutcomes: (creator?.evidence.launchOutcomes || []).map(outcome => ({
              mint: outcome.mint,
              status: outcome.status === "collapsed" || outcome.status === "abandoned" || outcome.status === "suspicious" ? "collapsed" : outcome.status === "unknown" ? "unknown" : "active",
            })),
          }
        : null,
      social: {
        narrativeScore,
        // Only provider-diverse exact-mint observations count as independent
        // sources. X authors and narrative associations remain separate signals.
        independentSources: exactMintProviders,
        mentionVelocity: narrativeMentions,
        exactMintMatched: exactMintProviders > 0,
      },
      bankrollUsd: bankroll,
      maxPositionPct: Number(env.MAX_PAPER_POSITION_PCT) || 10,
      riskPerTradePct: Number(env.RISK_PER_TRADE_PCT) || 1.5,
      minLiquidityUsd: Number(env.MIN_OPPORTUNITY_LIQUIDITY_USD) || 1_000,
      maxObservationAgeMinutes: Number(env.MAX_OPPORTUNITY_OBSERVATION_AGE_MINUTES) || 60,
      liveTradingAuthorized: env.LIVE_TRADING_ENABLED === "true",
      calibration: null,
    });

    const evidence = {
      token: {
        mint,
        name: token.name,
        symbol: token.symbol,
        creatorAddress: token.creator_address,
        creatorConfidence: token.creator_confidence,
        launchpad: token.launchpad,
      },
      latestSnapshot: latest,
      previousLiquidity,
      risk: {
        score: risk.score,
        status: risk.status,
        coverage: risk.coverage,
        flags: risk.flags,
        unknowns: risk.unknowns,
        factors: risk.factors,
        evidence: risk.evidence,
        assessedAt: risk.assessedAt,
      },
      creator: creator
        ? {
            address: creator.address,
            reputationScore: creator.reputationScore,
            reputationStatus: creator.reputationStatus,
            totalTokensCreated: creator.totalTokensCreated,
            rugCount: creator.rugCount,
            launchOutcomes: creator.evidence.launchOutcomes,
            fundingEdges,
          }
        : null,
      social: {
        narratives: socialRows.results || [],
        narrativeAssociationSourceCount: narrativeSources,
        narrativeAssociationMentionCount: narrativeMentions,
        xAuthors,
        xMentions: Number(xMentions?.mentions || 0),
        exactMintProviderCount: exactMintProviders,
        exactMintObservationCount: Number(exactMintSocial?.observations || 0),
        independentSourceRule: "Distinct provider/platform identifiers among exact-mint matched observations only; X authors and narrative associations are reported separately.",
      },
      calibration: "none_supplied",
    };
    const evidenceHash = await hashJson(evidence);

    const assessmentId = uid();
    await db.prepare(
      `INSERT INTO opportunity_assessments
        (id,mint,generated_at,verdict,no_trade,risk_score,momentum_score,calibration_status,engine_version,assessment_json,evidence_json,evidence_hash)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
    ).bind(
      assessmentId,
      mint,
      assessment.generatedAt,
      assessment.verdict,
      assessment.noTrade ? 1 : 0,
      assessment.scores.risk,
      assessment.scores.momentum,
      assessment.calibrationStatus,
      "opportunity-v1",
      JSON.stringify(assessment),
      JSON.stringify(evidence),
      evidenceHash,
    ).run();

    // Persist the exact normalized inputs consumed by this assessment. This is
    // an internal assessment-input record, not a claim that all upstream raw
    // provider observations have already been backfilled into the ledger.
    const evidenceEvent = await EvidenceLedger.record(db, {
      entityType: "token",
      entityId: mint,
      evidenceFamily: "opportunity_assessment_inputs",
      evidenceType: "normalized_feature_input",
      provider: "radar_assessment_engine",
      sourceRecordId: assessmentId,
      sourceEventAt: null,
      observedAt: assessment.generatedAt,
      payload: { ...evidencePayload, marketSnapshotObservedAt: latest?.observed_at || null },
      schemaVersion: "1",
      parserVersion: "opportunity-v1",
      qualityStatus: latest ? "partial" : "unavailable",
      confidenceClass: latest ? "moderate" : "unknown",
      confidenceReason: latest
        ? "Normalized assessment inputs derived from the latest available token snapshot and current database evidence; upstream source coverage remains partial."
        : "No token market snapshot was available when this assessment was generated.",
      idempotencyKey: `assessment:${assessmentId}:normalized-inputs`,
    });
    const featureValues = {
      ...evidencePayload,
      marketSnapshotObservedAt: latest?.observed_at || null,
      riskScore: risk.score,
      momentumScore: latest?.momentum_score == null ? null : Number(latest.momentum_score),
      verdict: assessment.verdict,
      noTrade: assessment.noTrade,
    };
    const missingness = Object.fromEntries(
      Object.entries(featureValues)
        .filter(([, value]) => value == null)
        .map(([key]) => [key, "not_available_at_assessment_time"]),
    );
    await EvidenceLedger.snapshotFeatures(db, {
      entityType: "token",
      entityId: mint,
      assessmentAt: assessment.generatedAt,
      // This feature vector is assembled at assessment time from the records
      // available to the engine. The internal normalized-input evidence event
      // is observed at that same time; individual upstream observation times
      // remain explicit in the feature payload and must be ledgered separately.
      sourceCutoffAt: assessment.generatedAt,
      featureSetVersion: "opportunity-v1",
      featureValues,
      missingness,
      coverage: {
        risk: risk.coverage,
        marketSnapshotAvailable: Boolean(latest),
        creatorResolutionAvailable: Boolean(token.creator_address),
        exactMintSocialProvidersObserved: exactMintProviders,
        exactMintSocialObservationsObserved: Number(exactMintSocial?.observations || 0),
        xAuthorsObservedSeparately: xAuthors,
        narrativeAssociationsObservedSeparately: socialRows.results?.length || 0,
        upstreamEvidenceLedgerCoverage: "partial",
      },
      evidenceIds: [evidenceEvent.id],
    });
    await EvidenceLedger.linkAssessmentEvidence(db, assessmentId, [evidenceEvent.id]);

    return assessment;
  }

  static async getLatest(db: D1Database, mint: string): Promise<OpportunityAssessment | null> {
    const row = await db.prepare(
      "SELECT assessment_json FROM opportunity_assessments WHERE mint=? ORDER BY generated_at DESC LIMIT 1",
    ).bind(mint).first<any>();
    if (!row) return null;
    return parseJson<OpportunityAssessment | null>(row.assessment_json, null);
  }

  static async runOpportunityScan(db: D1Database, env: Env, limit = 20): Promise<{ examined: number; stored: number; errors: string[] }> {
    const rows = await db.prepare(
      `WITH latest_snapshots AS (
         SELECT s.*,
                COALESCE(s.market_cap_usd,(SELECT x.market_cap_usd FROM token_snapshots x
                  WHERE x.mint=s.mint AND x.market_cap_usd IS NOT NULL
                    AND julianday(x.observed_at)>=julianday('now','-30 minutes')
                  ORDER BY x.observed_at DESC LIMIT 1)) AS effective_market_cap_usd
         FROM token_snapshots s
         WHERE s.id=(SELECT id FROM token_snapshots latest WHERE latest.mint=s.mint ORDER BY latest.observed_at DESC LIMIT 1)
       ), candidates AS (
         SELECT t.mint,ls.effective_market_cap_usd AS market_cap_usd,COALESCE(ls.momentum_score,0) AS momentum_score,
                COALESCE(ls.volume_1h_usd,0) AS volume_1h_usd,ls.observed_at,
                COALESCE((SELECT COUNT(DISTINCT xm.author_id) FROM x_mint_mentions xm
                  WHERE xm.mint=t.mint AND julianday(xm.observed_at)>=julianday('now','-24 hours')),0) AS x_authors_24h,
                COALESCE((SELECT COUNT(DISTINCT ns.source) FROM token_narratives tn
                  JOIN narrative_signals ns ON ns.narrative_id=tn.narrative_id
                  WHERE tn.mint=t.mint AND julianday(ns.captured_at)>=julianday('now','-24 hours')),0) AS narrative_sources_24h,
                CASE
                  WHEN ls.effective_market_cap_usd BETWEEN 3000 AND 20000 THEN 0
                  WHEN ls.effective_market_cap_usd IS NOT NULL AND ls.effective_market_cap_usd < 3000 THEN 1
                  WHEN ls.effective_market_cap_usd BETWEEN 20000 AND 100000 THEN 2
                  WHEN ls.effective_market_cap_usd > 100000 THEN 3
                  ELSE 4
                END AS cap_band
         FROM tokens t JOIN latest_snapshots ls ON ls.mint=t.mint
         WHERE ls.price_usd>0
       ), ranked AS (
         SELECT *,ROW_NUMBER() OVER(PARTITION BY cap_band
           ORDER BY x_authors_24h DESC,narrative_sources_24h DESC,momentum_score DESC,volume_1h_usd DESC,observed_at DESC) AS band_rank
         FROM candidates
       )
       SELECT mint FROM ranked
       ORDER BY CASE
         WHEN cap_band=0 AND band_rank<=12 THEN 0
         WHEN cap_band=1 AND band_rank<=3 THEN 1
         WHEN cap_band=2 AND band_rank<=3 THEN 2
         WHEN cap_band=3 AND band_rank<=2 THEN 3
         ELSE 4
       END,band_rank,cap_band
       LIMIT ?`,
    ).bind(Math.max(1, Math.min(20, limit))).all<any>();

    let stored = 0;
    const errors: string[] = [];
    for (const row of rows.results || []) {
      try {
        const assessment = await this.buildAssessment(db, env, row.mint);
        if (assessment) stored++;
      } catch (error) {
        errors.push(`${row.mint}: ${String(error)}`);
      }
    }
    return { examined: rows.results?.length || 0, stored, errors };
  }
}
