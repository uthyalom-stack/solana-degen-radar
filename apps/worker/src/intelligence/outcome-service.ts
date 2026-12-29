import type { OutcomeLabel } from "@radar/shared";
import { PerformanceService } from "./performance-service.ts";
import { EvidenceLedger } from "./evidence-ledger.ts";

const now = () => new Date().toISOString();
const uid = () => crypto.randomUUID();
const HORIZONS: Array<{ key: OutcomeLabel["horizon"]; ms: number }> = [
  { key: "1h", ms: 3_600_000 },
  { key: "6h", ms: 21_600_000 },
  { key: "24h", ms: 86_400_000 },
];

type Snapshot = {
  id: string;
  observed_at: string;
  price_usd: number | null;
  liquidity_usd: number | null;
  market_cap_usd: number | null;
};

type CohortStatus =
  | "no_market_pair_confirmed"
  | "no_route_observed"
  | "never_tradable_confirmed"
  | "abandoned_observed";

async function hashJson(value: unknown): Promise<string> {
  const encoded = JSON.stringify(value);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(encoded));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}

function addMinutes(timestamp: string, minutes: number): string {
  return new Date(Date.parse(timestamp) + minutes * 60_000).toISOString();
}

export class OutcomeService {
  /**
   * Enrol every known token before selecting work. Tokens without snapshots remain
   * visible in the cohort and are never silently excluded or labelled as scams.
   */
  static async computeOutcomeLabels(
    db: D1Database,
    options: { limitTokens?: number; entriesPerMint?: number; horizons?: OutcomeLabel["horizon"][] } = {},
  ): Promise<{
    tokens: number;
    labels: number;
    computed: number;
    insufficient: number;
    awaitingMarketObservation: number;
    cohortStatuses: Record<string, number>;
  }> {
    const limitTokens = Math.max(1, Math.min(100, options.limitTokens ?? 20));
    const entriesPerMint = Math.max(1, Math.min(20, options.entriesPerMint ?? 4));
    const horizonKeys = options.horizons ?? ["1h", "6h", "24h"];
    const horizons = HORIZONS.filter(horizon => horizonKeys.includes(horizon.key));
    if (!horizons.length) throw new Error("At least one supported outcome horizon is required");

    const stamp = now();
    await db.prepare(
      `INSERT OR IGNORE INTO outcome_cohort_tokens
       (mint,enrolled_at,first_seen_at,discovery_source,status,status_basis,updated_at)
       SELECT mint,COALESCE(first_seen_at,?),first_seen_at,source,'queued',
         'Automatically enrolled from token registry; tradability has not been established.',?
       FROM tokens`,
    ).bind(stamp, stamp).run();

    const cursor = await db.prepare(
      "SELECT last_mint FROM outcome_cohort_cursors WHERE cursor_id='forward-outcome-labels'",
    ).first<any>();
    const lastMint = cursor?.last_mint || "";
    // Point-in-time no-pair/no-route observations are not terminal: a token
    // can list or become routable later. Only explicitly confirmed never-tradable
    // or abandoned dispositions stop automatic re-evaluation.
    const eligible = `c.status NOT IN ('never_tradable_confirmed','abandoned_observed')
      AND (c.next_evaluation_at IS NULL OR c.next_evaluation_at<=?)`;
    const afterCursor = await db.prepare(
      `SELECT c.mint,c.status,c.first_seen_at,c.last_evaluated_at,c.selected_entry_snapshot_ids_json
       FROM outcome_cohort_tokens c WHERE ${eligible} AND c.mint>?
       ORDER BY c.mint LIMIT ?`,
    ).bind(stamp,lastMint,limitTokens).all<any>();
    let cohortRows = afterCursor.results || [];
    if (cohortRows.length < limitTokens) {
      const wrapped = await db.prepare(
        `SELECT c.mint,c.status,c.first_seen_at,c.last_evaluated_at,c.selected_entry_snapshot_ids_json
         FROM outcome_cohort_tokens c WHERE ${eligible} AND c.mint<=?
         ORDER BY c.mint LIMIT ?`,
      ).bind(stamp,lastMint,limitTokens-cohortRows.length).all<any>();
      cohortRows = [...cohortRows,...(wrapped.results || [])];
    }

    let labels = 0;
    let computed = 0;
    let insufficient = 0;
    let awaitingMarketObservation = 0;
    const cohortStatuses: Record<string, number> = {};

    for (const cohortRow of cohortRows) {
      const mint = String(cohortRow.mint);
      const snapshotResult = await db.prepare(
        `SELECT id,observed_at,price_usd,liquidity_usd,market_cap_usd
         FROM token_snapshots WHERE mint=? ORDER BY observed_at ASC,id ASC`,
      ).bind(mint).all<Snapshot>();
      const allSnapshots = snapshotResult.results || [];
      const validRows = allSnapshots.filter(row =>
        Number.isFinite(Date.parse(row.observed_at))
        && row.price_usd != null
        && Number.isFinite(Number(row.price_usd))
        && Number(row.price_usd) > 0
      );

      if (!allSnapshots.length) {
        const next = addMinutes(stamp, 60);
        await db.prepare(
          `UPDATE outcome_cohort_tokens SET status='awaiting_market_observation',
           status_basis='No market snapshot has been captured yet; no-pair and never-tradable states are not inferred from missing data.',
           last_evaluated_at=?,next_evaluation_at=?,evaluated_snapshot_count=0,updated_at=?
           WHERE mint=?`,
        ).bind(stamp, next, stamp, mint).run();
        awaitingMarketObservation++;
        cohortStatuses.awaiting_market_observation = (cohortStatuses.awaiting_market_observation || 0) + 1;
        continue;
      }

      if (!validRows.length) {
        const next = addMinutes(stamp, 360);
        await db.prepare(
          `UPDATE outcome_cohort_tokens SET status='insufficient_history',
           status_basis='Market snapshots exist but none contains a valid positive price; outcome return cannot be computed.',
           first_market_observation_at=COALESCE(first_market_observation_at,?),last_evaluated_at=?,
           next_evaluation_at=?,evaluated_snapshot_count=?,last_snapshot_at=?,updated_at=?
           WHERE mint=?`,
        ).bind(allSnapshots[0].observed_at, stamp, next, allSnapshots.length,
          allSnapshots[allSnapshots.length - 1].observed_at, stamp, mint).run();
        insufficient++;
        cohortStatuses.insufficient_history = (cohortStatuses.insufficient_history || 0) + 1;
        continue;
      }

      let selectedEntryIds: string[] = [];
      try {
        const parsed = JSON.parse(cohortRow.selected_entry_snapshot_ids_json || "[]");
        if (Array.isArray(parsed)) selectedEntryIds = parsed.filter((value): value is string => typeof value === "string");
      } catch { selectedEntryIds = []; }
      let candidates: Snapshot[];
      if (selectedEntryIds.length) {
        const byId = new Map(validRows.map(snapshot => [snapshot.id,snapshot]));
        candidates = selectedEntryIds.map(id => byId.get(id)).filter((row): row is Snapshot => Boolean(row));
      } else {
        // Freeze the entry sample for this mint. Later snapshots can improve the
        // label of these entries but cannot silently move the cohort's entry points.
        candidates = this.pickEntrySnapshots(validRows, entriesPerMint);
        await db.prepare(
          "UPDATE outcome_cohort_tokens SET selected_entry_snapshot_ids_json=? WHERE mint=?",
        ).bind(JSON.stringify(candidates.map(snapshot => snapshot.id)),mint).run();
      }
      let tokenHasPendingHorizon = false;
      const completedHorizons = new Set<string>();
      for (const entry of candidates) {
        const entryTime = Date.parse(entry.observed_at);
        for (const horizon of horizons) {
          const target = entryTime + horizon.ms;
          // Never accept an observation from before the target horizon.
          const exit = validRows.find(snapshot => Date.parse(snapshot.observed_at) >= target) || null;
          const elapsed = Date.parse(stamp) >= target;
          let status: OutcomeLabel["status"] = exit
            ? "computed"
            : elapsed ? "insufficient_future_data" : "unknown";

          const endTime = exit ? Date.parse(exit.observed_at) : Date.parse(stamp);
          const windowRows = validRows.filter(snapshot => {
            const at = Date.parse(snapshot.observed_at);
            return at >= entryTime && at <= endTime;
          });
          const prices = windowRows.map(snapshot => Number(snapshot.price_usd))
            .filter(value => Number.isFinite(value) && value > 0);
          const entryPrice = Number(entry.price_usd);
          const exitPrice = exit?.price_usd == null ? null : Number(exit.price_usd);
          const forwardReturn = exitPrice != null && entryPrice > 0
            ? ((exitPrice - entryPrice) / entryPrice) * 100
            : null;
          const mfe = prices.length ? ((Math.max(...prices) - entryPrice) / entryPrice) * 100 : null;
          const mae = prices.length ? ((Math.min(...prices) - entryPrice) / entryPrice) * 100 : null;
          const entryLiquidity = entry.liquidity_usd == null ? null : Number(entry.liquidity_usd);
          const exitLiquidity = exit?.liquidity_usd == null ? null : Number(exit.liquidity_usd);
          const exitRoute = exit ? await db.prepare(
            `SELECT observed_at,route_available,input_amount_raw,output_amount_raw,price_impact_pct,error_code
             FROM route_observations WHERE mint=? AND provider='jupiter' AND observed_at<=?
               AND observed_at>=?
             ORDER BY observed_at DESC LIMIT 1`,
          ).bind(
            mint,exit.observed_at,new Date(Date.parse(exit.observed_at)-15*60_000).toISOString(),
          ).first<any>() : null;
          const exitRouteStatus = !exitRoute
            ? "not_observed"
            : Number(exitRoute.route_available) === 1
              ? "route_observed_for_test_size"
              : exitRoute.error_code ? "provider_error_unknown" : "no_route_observed_for_test_size";
          const executionSweep = exitPrice != null
            ? this.simulateTwoSidedExit(entryPrice, exitPrice, entryLiquidity, exitLiquidity)
            : { scenarios: [], baseReturnPct: null, note: "No future exit price is available." };
          const liquidityAdjustedReturn = executionSweep.baseReturnPct;

          if (status === "computed" && (forwardReturn == null || entryLiquidity == null ||
              exitLiquidity == null || entryLiquidity <= 0 || exitLiquidity <= 0 ||
              exitRouteStatus === "no_route_observed_for_test_size")) {
            status = "untradeable";
          }

          const label: OutcomeLabel = {
            id: `ol:${mint}:${entry.observed_at}:${horizon.key}`,
            mint,
            entryObservedAt: entry.observed_at,
            horizon: horizon.key,
            entryPriceUsd: entryPrice,
            exitPriceUsd: exitPrice,
            forwardReturnPct: forwardReturn == null ? null : this.round(forwardReturn),
            maxFavourableExcursionPct: mfe == null ? null : this.round(mfe),
            maxAdverseExcursionPct: mae == null ? null : this.round(mae),
            exitLiquidityUsd: exitLiquidity,
            liquidityAdjustedReturnPct: liquidityAdjustedReturn == null ? null : this.round(liquidityAdjustedReturn),
            status,
            computedAt: stamp,
            evidence: {
              entrySnapshotId: entry.id,
              exitSnapshotId: exit?.id || null,
              entryLiquidityUsd: entryLiquidity,
              exitLiquidityUsd: exitLiquidity,
              horizonHours: horizon.ms / 3_600_000,
              targetAt: new Date(target).toISOString(),
              actualElapsedMs: exit ? Date.parse(exit.observed_at) - entryTime : null,
              exitObservationLagMs: exit ? Date.parse(exit.observed_at) - target : null,
              windowObservations: windowRows.length,
              exitRouteObservation: exitRoute ? {
                observedAt: exitRoute.observed_at,
                routeAvailable: Number(exitRoute.route_available) === 1,
                inputAmountRaw: exitRoute.input_amount_raw,
                outputAmountRaw: exitRoute.output_amount_raw,
                priceImpactPct: exitRoute.price_impact_pct,
                errorCode: exitRoute.error_code,
                status: exitRouteStatus,
                note: "A route observation is specific to its tested input size and time; it does not prove execution for another order size.",
              } : { status: "not_observed" },
              executionSweep,
              executionAssumptions: {
                model: "two_sided_pool_liquidity_impact_estimate",
                baseSlippageBps: 50,
                feeBpsPerSide: 10,
                sizeBasis: "0.25%, 1% and 2% of the lower observed entry/exit liquidity, capped at $250",
                routeVerified: false,
                executionVerified: false,
              },
              note: "Spot forward return is not executable PnL. Two-sided liquidity estimates are illustrative only; historical route availability, pool reserves, token transfer taxes, MEV, failed transactions and actual fills are not fully reconstructed.",
            },
          };

          const revision = await this.appendImmutableRevision(db, label, {
            entrySnapshotId: entry.id,
            exitSnapshotId: exit?.id || null,
            entryLiquidityUsd: entryLiquidity,
            sourceCutoffAt: exit?.observed_at || windowRows[windowRows.length - 1]?.observed_at || entry.observed_at,
          });
          if (revision.inserted) labels++;
          if (status === "computed") computed++;
          if (status === "insufficient_future_data" || status === "untradeable") insufficient++;
          if (status === "unknown") tokenHasPendingHorizon = true;
          else completedHorizons.add(horizon.key);
        }
      }

      const nextStatus = tokenHasPendingHorizon ? "observing" : "completed";
      const nextEvaluation = addMinutes(stamp, nextStatus === "observing" ? 60 : 1440);
      await db.prepare(
        `UPDATE outcome_cohort_tokens SET status=?,status_basis=?,first_market_observation_at=COALESCE(first_market_observation_at,?),
         last_evaluated_at=?,next_evaluation_at=?,evaluated_snapshot_count=?,last_snapshot_at=?,
         completed_horizons_json=?,updated_at=? WHERE mint=?`,
      ).bind(
        nextStatus,
        nextStatus === "observing"
          ? "Price observations exist; one or more requested forward horizons have not matured."
          : "All sampled entry/horizon windows have matured or have an explicit insufficient-data/untradeable result.",
        validRows[0].observed_at,
        stamp,
        nextEvaluation,
        allSnapshots.length,
        validRows[validRows.length - 1].observed_at,
        JSON.stringify([...completedHorizons]),
        stamp,
        mint,
      ).run();
      cohortStatuses[nextStatus] = (cohortStatuses[nextStatus] || 0) + 1;
    }

    if (cohortRows.length) {
      await db.prepare(
        `UPDATE outcome_cohort_cursors SET last_mint=?,last_advanced_at=?,
         processed_batches=processed_batches+1 WHERE cursor_id='forward-outcome-labels'`,
      ).bind(cohortRows[cohortRows.length - 1].mint, stamp).run();
    }

    return {
      tokens: cohortRows.length,
      labels,
      computed,
      insufficient,
      awaitingMarketObservation,
      cohortStatuses,
    };
  }

  /**
   * Only explicitly sourced evidence may set terminal cohort dispositions.
   * A missing snapshot or route check is never enough to call a token dead.
   */
  static async setCohortDisposition(
    db: D1Database,
    mint: string,
    status: CohortStatus,
    basis: string,
    evidence: { provider: string; sourceRecordId: string; observedAt: string; details: Record<string, unknown> },
  ): Promise<void> {
    if (!basis.trim() || !evidence.provider.trim() || !evidence.sourceRecordId.trim()) {
      throw new Error("A documented basis and source reference are required for a terminal cohort disposition");
    }
    const existing = await db.prepare("SELECT mint FROM tokens WHERE mint=?").bind(mint).first();
    if (!existing) throw new Error("Unknown token mint");
    const stamp = now();
    await EvidenceLedger.record(db, {
      entityType: "token",
      entityId: mint,
      evidenceFamily: "cohort_disposition",
      evidenceType: status,
      provider: evidence.provider,
      sourceRecordId: evidence.sourceRecordId,
      sourceEventAt: evidence.observedAt,
      observedAt: stamp,
      payload: { status, basis, ...evidence.details },
      schemaVersion: "1",
      parserVersion: "outcome-cohort-disposition-v1",
      qualityStatus: "observed",
      confidenceClass: "moderate",
      confidenceReason: basis.slice(0, 1900),
      idempotencyKey: `cohort-disposition:${mint}:${status}:${evidence.provider}:${evidence.sourceRecordId}`,
    });
    await db.prepare(
      `INSERT INTO outcome_cohort_tokens
       (mint,enrolled_at,first_seen_at,discovery_source,status,status_basis,last_evaluated_at,next_evaluation_at,updated_at)
       SELECT mint,COALESCE(first_seen_at,?),first_seen_at,source,?,?,?,NULL,? FROM tokens WHERE mint=?
       ON CONFLICT(mint) DO UPDATE SET status=excluded.status,status_basis=excluded.status_basis,
         last_evaluated_at=excluded.last_evaluated_at,next_evaluation_at=NULL,updated_at=excluded.updated_at`,
    ).bind(stamp, status, basis, stamp, stamp, mint).run();
  }

  private static async appendImmutableRevision(
    db: D1Database,
    label: OutcomeLabel,
    extra: { entrySnapshotId: string; exitSnapshotId: string | null; entryLiquidityUsd: number | null; sourceCutoffAt: string },
  ): Promise<{ inserted: boolean; revision: number }> {
    const content = {
      entrySnapshotId: extra.entrySnapshotId,
      exitSnapshotId: extra.exitSnapshotId,
      entryLiquidityUsd: extra.entryLiquidityUsd,
      exitLiquidityUsd: label.exitLiquidityUsd,
      entryPriceUsd: label.entryPriceUsd,
      exitPriceUsd: label.exitPriceUsd,
      forwardReturnPct: label.forwardReturnPct,
      mfePct: label.maxFavourableExcursionPct,
      maePct: label.maxAdverseExcursionPct,
      liquidityAdjustedReturnPct: label.liquidityAdjustedReturnPct,
      status: label.status,
      sourceCutoffAt: extra.sourceCutoffAt,
      evidence: label.evidence,
    };
    const contentHash = await hashJson(content);
    const latest = await db.prepare(
      `SELECT id,revision,content_hash FROM outcome_label_revisions
       WHERE mint=? AND entry_observed_at=? AND horizon=? ORDER BY revision DESC LIMIT 1`,
    ).bind(label.mint, label.entryObservedAt, label.horizon).first<any>();
    if (latest?.content_hash === contentHash) {
      return { inserted: false, revision: Number(latest.revision) };
    }
    const revision = Number(latest?.revision || 0) + 1;
    const id = uid();
    const result = await db.prepare(
      `INSERT OR IGNORE INTO outcome_label_revisions
       (id,mint,entry_observed_at,horizon,revision,entry_snapshot_id,exit_snapshot_id,
        entry_price_usd,exit_price_usd,forward_return_pct,mfe_pct,mae_pct,entry_liquidity_usd,
        exit_liquidity_usd,liquidity_adjusted_return_pct,status,source_cutoff_at,computed_at,
        evidence_json,content_hash,supersedes_revision_id)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    ).bind(
      id,label.mint,label.entryObservedAt,label.horizon,revision,extra.entrySnapshotId,extra.exitSnapshotId,
      label.entryPriceUsd,label.exitPriceUsd,label.forwardReturnPct,label.maxFavourableExcursionPct,
      label.maxAdverseExcursionPct,extra.entryLiquidityUsd,label.exitLiquidityUsd,label.liquidityAdjustedReturnPct,
      label.status,extra.sourceCutoffAt,label.computedAt,JSON.stringify(label.evidence),contentHash,latest?.id || null,
    ).run();
    if (!Number(result.meta?.changes || 0)) {
      const duplicate = await db.prepare(
        "SELECT revision FROM outcome_label_revisions WHERE mint=? AND entry_observed_at=? AND horizon=? AND content_hash=?",
      ).bind(label.mint,label.entryObservedAt,label.horizon,contentHash).first<any>();
      if (duplicate) return { inserted: false, revision: Number(duplicate.revision) };
      throw new Error("Outcome label revision could not be appended");
    }

    // Compatibility projection for existing API consumers. Immutable revisions
    // above are the research record; this table is deliberately not used for calibration.
    await db.prepare(
      `INSERT INTO outcome_labels
       (id,mint,entry_observed_at,horizon,entry_price_usd,exit_price_usd,forward_return_pct,
        mfe_pct,mae_pct,exit_liquidity_usd,liquidity_adjusted_return_pct,status,computed_at,evidence_json)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)
       ON CONFLICT(mint,entry_observed_at,horizon) DO UPDATE SET
        id=excluded.id,entry_price_usd=excluded.entry_price_usd,exit_price_usd=excluded.exit_price_usd,
        forward_return_pct=excluded.forward_return_pct,mfe_pct=excluded.mfe_pct,mae_pct=excluded.mae_pct,
        exit_liquidity_usd=excluded.exit_liquidity_usd,liquidity_adjusted_return_pct=excluded.liquidity_adjusted_return_pct,
        status=excluded.status,computed_at=excluded.computed_at,evidence_json=excluded.evidence_json`,
    ).bind(
      label.id,label.mint,label.entryObservedAt,label.horizon,label.entryPriceUsd,label.exitPriceUsd,
      label.forwardReturnPct,label.maxFavourableExcursionPct,label.maxAdverseExcursionPct,label.exitLiquidityUsd,
      label.liquidityAdjustedReturnPct,label.status,label.computedAt,
      JSON.stringify({ ...label.evidence, revisionId: id, revision, contentHash }),
    ).run();
    return { inserted: true, revision };
  }

  private static simulateTwoSidedExit(
    entryPrice: number,
    exitPrice: number,
    entryLiquidity: number | null,
    exitLiquidity: number | null,
  ): { scenarios: Array<Record<string, unknown>>; baseReturnPct: number | null; note: string } {
    if (!entryLiquidity || !exitLiquidity || entryLiquidity <= 0 || exitLiquidity <= 0) {
      return { scenarios: [], baseReturnPct: null, note: "Both entry and exit pool liquidity are required." };
    }
    const depth = Math.min(entryLiquidity, exitLiquidity);
    const sizes = [0.0025, 0.01, 0.02].map(fraction => Math.min(250, depth * fraction));
    const scenarios: Array<Record<string, unknown>> = [];
    for (const notionalUsd of sizes) {
      if (!Number.isFinite(notionalUsd) || notionalUsd < 1) continue;
      const buy = PerformanceService.simulateExecution({
        side: "buy", amountUsd: notionalUsd, priceUsd: entryPrice,
        liquidityUsd: entryLiquidity, slippageBps: 50, feeBps: 10,
      });
      const quantity = notionalUsd / buy.estimatedFillPriceUsd;
      const referenceExitValue = quantity * exitPrice;
      const sell = PerformanceService.simulateExecution({
        side: "sell", amountUsd: referenceExitValue, priceUsd: exitPrice,
        liquidityUsd: exitLiquidity, slippageBps: 50, feeBps: 10,
      });
      const entryFeeUsd = notionalUsd * 10 / 10_000;
      const exitFeeUsd = referenceExitValue * 10 / 10_000;
      const netExitProceeds = quantity * sell.estimatedFillPriceUsd - exitFeeUsd;
      const netPnlUsd = netExitProceeds - notionalUsd - entryFeeUsd;
      scenarios.push({
        notionalUsd: this.round(notionalUsd),
        entryFillPriceUsd: buy.estimatedFillPriceUsd,
        exitFillPriceUsd: sell.estimatedFillPriceUsd,
        entrySlippageBps: buy.estimatedSlippageBps,
        exitSlippageBps: sell.estimatedSlippageBps,
        entryFeeUsd: this.round(entryFeeUsd),
        exitFeeUsd: this.round(exitFeeUsd),
        netPnlUsd: this.round(netPnlUsd),
        netReturnPct: this.round((netPnlUsd / notionalUsd) * 100),
        entryLiquidityParticipationPct: buy.liquidityParticipationPct,
        exitLiquidityParticipationPct: sell.liquidityParticipationPct,
      });
    }
    const base = scenarios.find(item => Number(item.notionalUsd) >= 20)
      || scenarios[Math.floor(scenarios.length / 2)];
    return {
      scenarios,
      baseReturnPct: base ? Number(base.netReturnPct) : null,
      note: "Two-sided estimate uses observed aggregate liquidity, not pool reserves or verified historical route/fill data.",
    };
  }

  /**
   * Produce a research-only chronological split manifest. One row per mint is
   * used, and a feature snapshot must predate its outcome entry. This method
   * never approves calibration or emits probabilities.
   */
  static async createCalibrationResearchReport(
    db: D1Database,
    options: { horizon?: OutcomeLabel["horizon"]; featureSetVersion?: string; modelVersion?: string } = {},
  ) {
    const horizon = options.horizon || "1h";
    const featureSetVersion = options.featureSetVersion || "opportunity-v1";
    const modelVersion = options.modelVersion || "candidate-no-model";
    const latest = await db.prepare(
      `WITH latest AS (
        SELECT r.*,ROW_NUMBER() OVER (
          PARTITION BY mint,entry_observed_at,horizon ORDER BY revision DESC
        ) AS revision_rank
        FROM outcome_label_revisions r
        WHERE horizon=?
      ),
      mint_entries AS (
        SELECT mint,entry_observed_at,id,
          ROW_NUMBER() OVER (PARTITION BY mint ORDER BY entry_observed_at ASC,id ASC) AS mint_rank
        FROM latest WHERE revision_rank=1 AND status='computed'
      )
      SELECT e.mint,e.entry_observed_at,e.id AS outcome_revision_id,
        f.id AS feature_snapshot_id,f.assessment_at,f.source_cutoff_at
      FROM mint_entries e
      LEFT JOIN point_in_time_feature_snapshots f ON f.id=(
        SELECT fs.id FROM point_in_time_feature_snapshots fs
        WHERE fs.entity_type='token' AND fs.entity_id=e.mint
          AND fs.feature_set_version=?
          AND fs.assessment_at<=e.entry_observed_at
          AND fs.source_cutoff_at<=fs.assessment_at
        ORDER BY fs.assessment_at DESC LIMIT 1
      )
      WHERE e.mint_rank=1
      ORDER BY e.entry_observed_at ASC,e.mint ASC`,
    ).bind(horizon,featureSetVersion).all<any>();
    const candidates = latest.results || [];
    const eligible = candidates.filter(row => row.feature_snapshot_id);
    const totalDistinct = candidates.length;
    const n = eligible.length;
    const trainCount = Math.floor(n * 0.5);
    const calibrationCount = Math.floor(n * 0.2);
    const testCount = n - trainCount - calibrationCount;
    const train = eligible.slice(0,trainCount);
    const calibration = eligible.slice(trainCount,trainCount+calibrationCount);
    const test = eligible.slice(trainCount+calibrationCount);
    const trainEnd = train.at(-1)?.entry_observed_at || null;
    const calibrationStart = calibration[0]?.entry_observed_at || null;
    const calibrationEnd = calibration.at(-1)?.entry_observed_at || null;
    const testStart = test[0]?.entry_observed_at || null;
    const chronologicalSplitPassed = Boolean(
      trainCount > 0 && calibrationCount > 0 && testCount > 0 &&
      trainEnd && calibrationStart && calibrationEnd && testStart &&
      Date.parse(trainEnd) < Date.parse(calibrationStart) &&
      Date.parse(calibrationEnd) < Date.parse(testStart)
    );
    const leakageChecksPassed = eligible.every(row =>
      Date.parse(row.assessment_at) <= Date.parse(row.entry_observed_at) &&
      Date.parse(row.source_cutoff_at) <= Date.parse(row.assessment_at)
    );
    const coveragePct = totalDistinct ? this.round((n / totalDistinct) * 100) : 0;
    const enoughIndependentMints = n >= 100 && trainCount >= 50 && calibrationCount >= 20 && testCount >= 30 && coveragePct >= 70;
    const status = leakageChecksPassed ? "research_only" : "rejected";
    const generatedAt = now();
    const limitations = [
      "This is a split manifest, not a fitted or calibrated probability model.",
      "One independent sample per mint is retained; multiple entries and horizons from the same mint are not counted as independent tokens.",
      "Only mints with a matching point-in-time feature snapshot before the outcome entry are eligible.",
      "Manual review, leakage audit, coverage review and out-of-sample calibration metrics are still required before approval.",
      ...(!enoughIndependentMints ? ["The sample does not meet the 100-distinct-mint, 50/20/30 chronological split and 70% point-in-time feature coverage gates."] : []),
    ];
    const reportId = uid();
    await db.prepare(
      `INSERT INTO calibration_reports
       (id,model_version,feature_set_version,horizon,status,train_mint_count,calibration_mint_count,
        test_mint_count,distinct_mint_count,train_start_at,train_end_at,calibration_start_at,
        calibration_end_at,test_start_at,test_end_at,leakage_checks_passed,chronological_split_passed,
        coverage_pct,metrics_json,limitations_json,generated_at,approval_basis)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    ).bind(
      reportId,modelVersion,featureSetVersion,horizon,status,trainCount,calibrationCount,testCount,n,
      train[0]?.entry_observed_at || null,trainEnd,calibrationStart,calibrationEnd,testStart,
      test.at(-1)?.entry_observed_at || null,leakageChecksPassed ? 1 : 0,
      chronologicalSplitPassed ? 1 : 0,coveragePct,
      JSON.stringify({ totalDistinctComputedMints: totalDistinct, eligibleDistinctMints: n,
        excludedForMissingPointInTimeFeatures: totalDistinct-n,
        splitMethod: "mint-level chronological 50/20/30; one earliest eligible outcome per mint" }),
      JSON.stringify(limitations),generatedAt,
      "Automatically generated research manifest; approval is intentionally withheld.",
    ).run();
    return {
      id: reportId,status,horizon,featureSetVersion,totalDistinctComputedMints: totalDistinct,
      eligibleDistinctMints: n,trainMintCount: trainCount,calibrationMintCount: calibrationCount,
      testMintCount: testCount,coveragePct,leakageChecksPassed,chronologicalSplitPassed,
      meetsMinimumIndependentMintGate: enoughIndependentMints,probabilitiesEnabled: false,limitations,
    };
  }

  static async getLabels(db: D1Database, mint: string, limit = 100): Promise<OutcomeLabel[]> {
    const rows = await db.prepare(
      `SELECT * FROM outcome_labels WHERE mint=?
       ORDER BY entry_observed_at DESC,horizon ASC LIMIT ?`,
    ).bind(mint, Math.max(1, Math.min(500, limit))).all<any>();
    return (rows.results || []).map(row => this.mapRow(row));
  }

  static async getSummary(db: D1Database) {
    const byStatus = await db.prepare(
      `WITH latest AS (
        SELECT r.*,ROW_NUMBER() OVER (
          PARTITION BY mint,entry_observed_at,horizon ORDER BY revision DESC
        ) AS rn FROM outcome_label_revisions r
      )
      SELECT status,horizon,COUNT(*) AS n,COUNT(DISTINCT mint) AS distinct_mints,
        AVG(forward_return_pct) AS avg_forward_return_pct,
        AVG(liquidity_adjusted_return_pct) AS avg_liquidity_adjusted_return_pct
      FROM latest WHERE rn=1 GROUP BY status,horizon ORDER BY horizon,status`,
    ).all<any>();
    const cohort = await db.prepare(
      "SELECT status,COUNT(*) AS n FROM outcome_cohort_tokens GROUP BY status ORDER BY status",
    ).all<any>();
    const total = await db.prepare(
      `SELECT COUNT(*) AS n FROM (
        SELECT mint,entry_observed_at,horizon FROM outcome_label_revisions
        GROUP BY mint,entry_observed_at,horizon
      )`,
    ).first<any>();
    const computed = await db.prepare(
      `SELECT COUNT(*) AS n FROM (
        SELECT mint,entry_observed_at,horizon,
          ROW_NUMBER() OVER (PARTITION BY mint,entry_observed_at,horizon ORDER BY revision DESC) rn,
          status FROM outcome_label_revisions
      ) WHERE rn=1 AND status='computed'`,
    ).first<any>();
    const distinctMints = await db.prepare(
      `SELECT COUNT(DISTINCT mint) AS n FROM (
        SELECT mint,status,ROW_NUMBER() OVER (
          PARTITION BY mint,entry_observed_at,horizon ORDER BY revision DESC
        ) rn FROM outcome_label_revisions
      ) WHERE rn=1 AND status='computed'`,
    ).first<any>();
    const approved = await db.prepare(
      `SELECT * FROM calibration_reports WHERE status='approved'
       AND leakage_checks_passed=1 AND chronological_split_passed=1
       AND train_mint_count>=50 AND calibration_mint_count>=20 AND test_mint_count>=30
       AND distinct_mint_count>=100 AND coverage_pct>=70
       ORDER BY generated_at DESC LIMIT 1`,
    ).first<any>();
    return {
      totalLabels: Number(total?.n || 0),
      computedLabels: Number(computed?.n || 0),
      distinctComputedMints: Number(distinctMints?.n || 0),
      calibrationReady: Boolean(approved),
      calibrationReportId: approved?.id || null,
      calibrationNotice: approved
        ? "An approved chronological, mint-independent calibration report exists. Probabilities still require a matching model/feature/horizon report at assessment time."
        : "Calibration is blocked: raw label counts do not qualify. An approved chronological train/calibration/test report with leakage checks and at least 100 distinct mints is required.",
      byStatus: byStatus.results || [],
      cohortStatuses: cohort.results || [],
    };
  }

  private static pickEntrySnapshots(rows: Snapshot[], count: number): Snapshot[] {
    if (rows.length <= count) return rows;
    const selected = new Map<number, Snapshot>();
    for (let index = 0; index < count; index++) {
      const position = count === 1
        ? 0
        : Math.floor((index / (count - 1)) * (rows.length - 1));
      selected.set(position, rows[position]);
    }
    return Array.from(selected.values()).sort((a,b) => a.observed_at.localeCompare(b.observed_at));
  }

  private static mapRow(row: any): OutcomeLabel {
    let evidence: Record<string, unknown> = {};
    try { evidence = JSON.parse(row.evidence_json || "{}"); } catch { evidence = {}; }
    return {
      id: row.id,
      mint: row.mint,
      entryObservedAt: row.entry_observed_at,
      horizon: row.horizon,
      entryPriceUsd: row.entry_price_usd,
      exitPriceUsd: row.exit_price_usd,
      forwardReturnPct: row.forward_return_pct,
      maxFavourableExcursionPct: row.mfe_pct,
      maxAdverseExcursionPct: row.mae_pct,
      exitLiquidityUsd: row.exit_liquidity_usd,
      liquidityAdjustedReturnPct: row.liquidity_adjusted_return_pct,
      status: row.status,
      computedAt: row.computed_at,
      evidence,
    };
  }

  private static round(value: number): number {
    return Number(value.toFixed(4));
  }
}
