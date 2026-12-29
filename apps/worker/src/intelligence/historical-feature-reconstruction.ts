import { EvidenceLedger } from "./evidence-ledger.ts";

const FEATURE_SET_VERSION = "historical-token-v1";
const DEFAULT_LIMIT = 25;
const MAX_LIMIT = 250;
const MAX_EVIDENCE_PER_SNAPSHOT = 500;

type ReconstructionOptions = { limit?: number };
type EvidenceRow = {
  id: string;
  evidence_family: string;
  evidence_type: string;
  provider: string;
  source_record_id: string | null;
  source_event_at: string | null;
  observed_at: string;
  payload_json: string;
};

function parseJson<T>(value: unknown, fallback: T): T {
  if (typeof value !== "string" || !value) return fallback;
  try { return JSON.parse(value) as T; } catch { return fallback; }
}

function finite(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function latest(rows: EvidenceRow[], type: string): { row: EvidenceRow; payload: Record<string, any> } | null {
  const row = rows.find(item => item.evidence_type === type);
  return row ? { row, payload: parseJson<Record<string, any>>(row.payload_json, {}) } : null;
}

function unique(values: string[]): string[] {
  return [...new Set(values.filter(Boolean))].sort();
}

/**
 * Rebuilds one immutable feature vector per token/observation time. Every input
 * is selected using both system-observed time and source-event time; late-arriving
 * evidence cannot leak backwards into an earlier decision point.
 */
export class HistoricalFeatureReconstructionService {
  static readonly featureSetVersion = FEATURE_SET_VERSION;

  static async reconstruct(db: D1Database, options: ReconstructionOptions = {}) {
    const limit = Math.max(1, Math.min(MAX_LIMIT, Math.floor(options.limit || DEFAULT_LIMIT)));
    const pending = await db.prepare(
      `SELECT s.*,
         (SELECT COUNT(*) FROM token_snapshots p WHERE p.mint=s.mint AND p.observed_at=s.observed_at) AS pair_count_at_observation
       FROM token_snapshots s
       WHERE s.id = (
         SELECT p.id FROM token_snapshots p
         WHERE p.mint=s.mint AND p.observed_at=s.observed_at
         ORDER BY COALESCE(p.liquidity_usd,0) DESC, COALESCE(p.pair_address,''), p.id
         LIMIT 1
       )
       AND NOT EXISTS (
         SELECT 1 FROM point_in_time_feature_snapshots f
         WHERE f.entity_type='token' AND f.entity_id=s.mint
           AND f.assessment_at=s.observed_at AND f.feature_set_version=?
       )
       ORDER BY s.observed_at ASC, s.mint ASC
       LIMIT ?`,
    ).bind(FEATURE_SET_VERSION, limit).all<any>();

    let snapshotsProcessed = 0;
    let featuresInserted = 0;
    let marketEvidenceInserted = 0;
    let evidenceReferences = 0;
    const errors: Array<{ mint: string; observedAt: string; error: string }> = [];

    for (const snapshot of pending.results || []) {
      try {
        const raw = parseJson<Record<string, any>>(snapshot.raw_json, {});
        const token = await db.prepare("SELECT source,launchpad FROM tokens WHERE mint=?")
          .bind(snapshot.mint).first<any>();
        const marketPayload = {
          pairAddress: snapshot.pair_address || null,
          pairCountAtObservation: Number(snapshot.pair_count_at_observation || 1),
          priceUsd: finite(snapshot.price_usd),
          liquidityUsd: finite(snapshot.liquidity_usd),
          volume5mUsd: finite(snapshot.volume_5m_usd),
          volume1hUsd: finite(snapshot.volume_1h_usd),
          marketCapUsd: finite(snapshot.market_cap_usd),
          fdvUsd: finite(snapshot.fdv_usd),
          momentumScore: finite(snapshot.momentum_score),
          txns5m: parseJson<Record<string, unknown>>(snapshot.txns_5m_json, {}),
          priceChange: raw.priceChange || {},
          txns: raw.txns || {},
          pairCreatedAt: finite(raw.pairCreatedAt),
          dexId: raw.dexId || null,
          chainId: raw.chainId || null,
          tokenDiscoverySource: token?.source || null,
          launchpad: token?.launchpad || null,
          legacyRawPayload: raw,
        };
        const marketEvidence = await EvidenceLedger.record(db, {
          entityType: "token",
          entityId: snapshot.mint,
          evidenceFamily: "market",
          evidenceType: "market_snapshot",
          provider: "market_snapshot_pipeline",
          sourceRecordId: `${snapshot.pair_address || "unknown-pair"}:${snapshot.observed_at}`,
          sourceEventAt: null,
          observedAt: snapshot.observed_at,
          payload: marketPayload,
          schemaVersion: "1",
          parserVersion: "legacy-market-snapshot-v1",
          qualityStatus: "observed",
          confidenceClass: "moderate",
          confidenceReason: "A timestamped market snapshot already persisted by the discovery pipeline. Original upstream aggregator attribution is not retained consistently in legacy snapshots.",
          idempotencyKey: `market-snapshot:${snapshot.mint}:${snapshot.pair_address || "unknown"}:${snapshot.observed_at}`,
        });
        if (marketEvidence.inserted) marketEvidenceInserted++;

        const evidenceResult = await db.prepare(
          `SELECT id,evidence_family,evidence_type,provider,source_record_id,source_event_at,observed_at,payload_json
           FROM evidence_events
           WHERE entity_type='token' AND entity_id=?
             AND observed_at<=?
             AND (source_event_at IS NULL OR source_event_at<=?)
           ORDER BY observed_at DESC,id DESC LIMIT ?`,
        ).bind(snapshot.mint, snapshot.observed_at, snapshot.observed_at, MAX_EVIDENCE_PER_SNAPSHOT)
          .all<EvidenceRow>();
        const rows = evidenceResult.results || [];
        const market = latest(rows, "market_snapshot");
        const security = latest(rows, "token_security_holder_snapshot");
        const sellability = latest(rows, "sellability_probe");
        const mintInit = latest(rows, "mint_initialization_observation");
        const creatorResolution = latest(rows, "creator_attribution_resolution");
        const socialRows = rows.filter(row =>
          row.evidence_family === "social" &&
          row.evidence_type === "exact_mint_social_observation" &&
          Date.parse(row.observed_at) >= Date.parse(snapshot.observed_at) - 24 * 60 * 60 * 1000
        );
        const providers24h = unique(socialRows.map(row => row.provider.split(":")[0]));
        const launchRows = rows.filter(row =>
          row.evidence_family === "launchpad" &&
          Date.parse(row.observed_at) >= Date.parse(snapshot.observed_at) - 24 * 60 * 60 * 1000
        );
        const programRows = rows.filter(row => row.evidence_type === "program_interaction");
        const jitoRows = rows.filter(row => row.evidence_type === "jito_tip_transfer_indicator");
        const bridgeRows = rows.filter(row => row.evidence_type === "bridge_program_interaction");

        const marketData = market?.payload || marketPayload;
        const securityData = security?.payload || {};
        const mintSecurity = securityData.mintSecurity || {};
        const routeData = sellability?.payload || {};
        const mintInitData = mintInit?.payload || {};
        const creatorData = creatorResolution?.payload || {};
        const creatorAddress = typeof creatorData.creatorAddress === "string" ? creatorData.creatorAddress : null;
        const fundingSourceResult = creatorAddress
          ? await db.prepare(
              `SELECT id,provider,source_record_id,source_event_at,observed_at,payload_json
               FROM evidence_events
               WHERE entity_type='wallet' AND entity_id=? AND evidence_family='funding'
                 AND observed_at<=? AND (source_event_at IS NULL OR source_event_at<=?)
               ORDER BY observed_at DESC,id DESC LIMIT 100`,
            ).bind(creatorAddress,snapshot.observed_at,snapshot.observed_at).all<any>()
          : { results: [] as any[] };
        const fundingSourceRows = fundingSourceResult.results || [];
        for (const sourceRow of fundingSourceRows) {
          const sourcePayload = parseJson<Record<string, any>>(sourceRow.payload_json, {});
          await EvidenceLedger.record(db, {
            entityType: "token",
            entityId: snapshot.mint,
            evidenceFamily: "creator_funding",
            evidenceType: "creator_wallet_funding_link",
            provider: sourceRow.provider || "solana_rpc",
            sourceRecordId: sourceRow.source_record_id || sourceRow.id,
            sourceEventAt: sourceRow.source_event_at,
            observedAt: sourceRow.observed_at,
            payload: {
              creatorAddress,
              walletEvidenceId: sourceRow.id,
              fromWallet: sourcePayload.fromWallet ?? null,
              toWallet: sourcePayload.toWallet ?? creatorAddress,
              signature: sourcePayload.signature ?? sourceRow.source_record_id ?? null,
              solAmount: finite(sourcePayload.solAmount),
              lamports: finite(sourcePayload.lamports),
              sourceConfidence: sourcePayload.confidence ?? null,
              historyComplete: sourcePayload.evidence?.historyComplete ?? null,
              ownershipCaveat: "This funding edge is linked to the mint's fee-payer attribution; it does not establish common beneficial ownership or project control.",
            },
            schemaVersion: "1",
            parserVersion: "creator-funding-link-v1",
            qualityStatus: "observed",
            confidenceClass: creatorData.confidence === "confirmed" ? "confirmed" : creatorData.confidence === "strong" ? "strong" : "weak",
            confidenceReason: "A time-valid creator attribution links this mint to a fee-payer address, and a separate on-chain transfer evidence event records funding to that address. This does not prove beneficial ownership.",
            idempotencyKey: `creator-funding-link:${snapshot.mint}:${sourceRow.id}`,
          });
        }
        const fundingResult = creatorAddress
          ? await db.prepare(
              `SELECT id,provider,source_record_id,source_event_at,observed_at,payload_json
               FROM evidence_events
               WHERE entity_type='token' AND entity_id=? AND evidence_family='creator_funding'
                 AND observed_at<=? AND (source_event_at IS NULL OR source_event_at<=?)
               ORDER BY observed_at DESC,id DESC LIMIT 100`,
            ).bind(snapshot.mint,snapshot.observed_at,snapshot.observed_at).all<any>()
          : { results: [] as any[] };
        const fundingRows = fundingResult.results || [];
        const fundingPayloads = fundingRows.map(row => parseJson<Record<string, any>>(row.payload_json, {}));
        const social = {
          exactMintMentions24h: socialRows.length,
          distinctProviders24h: providers24h.length,
          providers24h,
          sourceIdentityRule: "Provider/platform identity only; authors and narrative mentions are not counted as independent providers.",
        };
        const featureValues = {
          schemaVersion: FEATURE_SET_VERSION,
          market: {
            pairAddress: marketData.pairAddress ?? null,
            pairCountAtObservation: finite(marketData.pairCountAtObservation),
            priceUsd: finite(marketData.priceUsd),
            liquidityUsd: finite(marketData.liquidityUsd),
            volume5mUsd: finite(marketData.volume5mUsd),
            volume1hUsd: finite(marketData.volume1hUsd),
            marketCapUsd: finite(marketData.marketCapUsd),
            fdvUsd: finite(marketData.fdvUsd),
            momentumScore: finite(marketData.momentumScore),
            buys5m: finite(marketData.txns5m?.buys),
            sells5m: finite(marketData.txns5m?.sells),
            buys1h: finite(marketData.txns?.h1?.buys),
            sells1h: finite(marketData.txns?.h1?.sells),
            priceChange1hPct: finite(marketData.priceChange?.h1),
            priceChange24hPct: finite(marketData.priceChange?.h24),
            pairCreatedAt: marketData.pairCreatedAt ?? null,
          },
          security: {
            mintAuthority: mintSecurity.mintAuthority ?? null,
            freezeAuthority: mintSecurity.freezeAuthority ?? null,
            holderCount: finite(securityData.holderCount),
            top10HolderPercent: finite(securityData.top10HolderPercent),
            lpLockedPercent: finite(securityData.lpLockedPercent),
            creatorHolderPercent: finite(securityData.creatorHolderPercent),
          },
          execution: {
            sellabilityStatus: routeData.status ?? null,
            isSellableAtObservedSize: typeof routeData.isSellable === "boolean" ? routeData.isSellable : null,
          },
          creator: {
            mintInitializationObserved: Boolean(mintInit),
            mintInitializationSignature: mintInit?.row.source_record_id || null,
            mintInitializationSlot: finite(mintInitData.slot),
            mintAuthorityAtInitialization: mintInitData.mintAuthority ?? null,
            creatorAddress,
            creatorFeePayer: creatorData.feePayer ?? creatorAddress,
            resolutionMethod: creatorData.method ?? null,
            resolutionConfidence: creatorData.confidence ?? null,
            beneficialOwnershipEstablished: false,
            fundingEdgeCount: fundingRows.length,
            directFundingSources: unique(fundingPayloads.map(row => String(row.fromWallet || ""))),
            fundingHistoryCompleteness: fundingPayloads.length
              ? fundingPayloads.every(row => row.historyComplete === true)
              : null,
            creatorResolutionStatus: creatorResolution ? "observed" : "not_resolved_by_cutoff",
          },
          social,
          launchpad: {
            eventCount24h: launchRows.length,
            latestEventType: launchRows[0]
              ? parseJson<Record<string, any>>(launchRows[0].payload_json, {}).eventType ?? null
              : null,
          },
          onchainActivity: {
            programInteractionCount: programRows.length,
            jitoTipTransferIndicatorCount: jitoRows.length,
            bridgeProgramInteractionCount: bridgeRows.length,
          },
        };

        const missingness: Record<string, string> = {};
        const missing = (path: string, value: unknown, reason: string) => {
          if (value === null || value === undefined) missingness[path] = reason;
        };
        missing("market.priceUsd", featureValues.market.priceUsd, "No valid market price in the selected snapshot.");
        missing("market.liquidityUsd", featureValues.market.liquidityUsd, "No liquidity value in the selected snapshot.");
        missing("security.mintAuthority", featureValues.security.mintAuthority, "No point-in-time security snapshot was available.");
        missing("security.top10HolderPercent", featureValues.security.top10HolderPercent, "No point-in-time holder concentration snapshot was available.");
        missing("execution.sellabilityStatus", featureValues.execution.sellabilityStatus, "No point-in-time Jupiter sellability probe was available.");
        if (!mintInit) missingness["creator.mintInitialization"] = "No eligible mint-initialization evidence was observed by this cutoff.";
        if (!creatorResolution) missingness["creator.creatorAddress"] = "Creator attribution had not been resolved and observed by this cutoff.";
        if (creatorResolution && !fundingRows.length) missingness["creator.fundingEdges"] = "No eligible funding-edge evidence was observed for the resolved creator by this cutoff.";
        if (!socialRows.length) missingness["social.exactMintMentions24h"] = "No exact-mint social observations were captured in the preceding 24 hours; this is not proof of no discussion.";

        const selectedIds = unique([
          ...rows.filter(row => row.evidence_type === "market_snapshot").map(row => row.id),
          ...[security?.row.id, sellability?.row.id, mintInit?.row.id, creatorResolution?.row.id].filter((value): value is string => Boolean(value)),
          ...fundingRows.map(row => String(row.id)),
          ...socialRows.map(row => row.id),
          ...launchRows.map(row => row.id),
          ...programRows.map(row => row.id),
          ...jitoRows.map(row => row.id),
          ...bridgeRows.map(row => row.id),
        ]);
        const providerCount = unique([...rows.map(row => row.provider), ...fundingRows.map(row => row.provider)]).length;
        const coverage = {
          evidenceEventCount: rows.length + fundingRows.length,
          evidenceLimit: MAX_EVIDENCE_PER_SNAPSHOT,
          evidenceWindowTruncated: rows.length === MAX_EVIDENCE_PER_SNAPSHOT,
          providerCount,
          familiesObserved: unique([...rows.map(row => row.evidence_family), ...fundingRows.map(() => "creator_funding")]),
          marketSnapshotAvailable: Boolean(market),
          securitySnapshotAvailable: Boolean(security),
          sellabilityProbeAvailable: Boolean(sellability),
          mintInitializationAvailable: Boolean(mintInit),
          creatorResolutionAvailable: Boolean(creatorResolution),
          creatorFundingEvidenceCount: fundingRows.length,
          exactMintSocialObservationCount24h: socialRows.length,
          distinctExactMintSocialProviders24h: providers24h.length,
          launchpadEventCount24h: launchRows.length,
          sourceCutoffRule: "Both system observed_at and non-null source_event_at must be at or before assessment_at.",
          legacyMarketProviderCaveat: "Legacy token_snapshots did not consistently retain the original market aggregator identity; market_snapshot_pipeline is a storage-pipeline label, not a claimed upstream provider.",
        };

        const stored = await EvidenceLedger.snapshotFeatures(db, {
          entityType: "token",
          entityId: snapshot.mint,
          assessmentAt: snapshot.observed_at,
          sourceCutoffAt: snapshot.observed_at,
          featureSetVersion: FEATURE_SET_VERSION,
          featureValues,
          missingness,
          coverage,
          evidenceIds: selectedIds,
        });
        snapshotsProcessed++;
        if (stored.inserted) featuresInserted++;
        evidenceReferences += selectedIds.length;
      } catch (error) {
        errors.push({
          mint: String(snapshot.mint),
          observedAt: String(snapshot.observed_at),
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }

    return {
      featureSetVersion: FEATURE_SET_VERSION,
      candidates: pending.results?.length || 0,
      snapshotsProcessed,
      featuresInserted,
      marketEvidenceInserted,
      evidenceReferences,
      errors,
      hasMore: (pending.results?.length || 0) === limit,
    };
  }

  static async summary(db: D1Database) {
    const row = await db.prepare(
      `SELECT COUNT(*) AS featureSnapshots,
         COUNT(DISTINCT entity_id) AS distinctMints,
         MIN(assessment_at) AS earliestAssessmentAt,
         MAX(assessment_at) AS latestAssessmentAt
       FROM point_in_time_feature_snapshots
       WHERE entity_type='token' AND feature_set_version=?`,
    ).bind(FEATURE_SET_VERSION).first<any>();
    const ledger = await db.prepare(
      `SELECT COUNT(*) AS marketEvidenceEvents, COUNT(DISTINCT entity_id) AS marketEvidenceMints
       FROM evidence_events
       WHERE entity_type='token' AND evidence_family='market' AND evidence_type='market_snapshot'`,
    ).first<any>();
    return {
      featureSetVersion: FEATURE_SET_VERSION,
      featureSnapshots: Number(row?.featureSnapshots || 0),
      distinctMints: Number(row?.distinctMints || 0),
      earliestAssessmentAt: row?.earliestAssessmentAt || null,
      latestAssessmentAt: row?.latestAssessmentAt || null,
      marketEvidenceEvents: Number(ledger?.marketEvidenceEvents || 0),
      marketEvidenceMints: Number(ledger?.marketEvidenceMints || 0),
      probabilitiesEnabled: false,
      notice: "These are point-in-time research features, not calibrated probabilities or proof of executable returns. Historical coverage is limited to observations actually retained by the repository.",
    };
  }
}
