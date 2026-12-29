import type { OutcomeLabel } from "@radar/shared";
import { PerformanceService } from "./performance-service.ts";

const now = () => new Date().toISOString();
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

export class OutcomeService {
  /**
   * Compute forward outcome labels from stored snapshots. Missing future data is
   * stored as an explicit status, never imputed.
   */
  static async computeOutcomeLabels(
    db: D1Database,
    options: { limitTokens?: number; entriesPerMint?: number; horizons?: OutcomeLabel["horizon"][] } = {},
  ): Promise<{ tokens: number; labels: number; computed: number; insufficient: number }> {
    const limitTokens = Math.max(1, Math.min(50, options.limitTokens ?? 20));
    const entriesPerMint = Math.max(1, Math.min(20, options.entriesPerMint ?? 4));
    const horizonKeys = options.horizons ?? ["1h", "6h", "24h"];
    const horizons = HORIZONS.filter(horizon => horizonKeys.includes(horizon.key));

    const mints = await db.prepare(
      `SELECT mint, MAX(observed_at) AS latest FROM token_snapshots
       GROUP BY mint ORDER BY latest DESC LIMIT ?`,
    ).bind(limitTokens).all<any>();

    let labels = 0;
    let computed = 0;
    let insufficient = 0;

    for (const row of mints.results || []) {
      const snapshots = await db.prepare(
        `SELECT id,observed_at,price_usd,liquidity_usd,market_cap_usd
         FROM token_snapshots WHERE mint=? ORDER BY observed_at ASC`,
      ).bind(row.mint).all<Snapshot>();
      const rows = (snapshots.results || []).filter(snapshot => snapshot.price_usd != null && Number(snapshot.price_usd) > 0);
      if (rows.length < 2) continue;

      const candidates = this.pickEntrySnapshots(rows, entriesPerMint);
      for (const entry of candidates) {
        const entryTime = Date.parse(entry.observed_at);
        if (!Number.isFinite(entryTime)) continue;
        for (const horizon of horizons) {
          const target = entryTime + horizon.ms;
          const future = rows.filter(snapshot => Date.parse(snapshot.observed_at) >= target - 120_000);
          const exit = future[0] || null;
          const elapsed = Date.now() >= target;
          let status: OutcomeLabel["status"];
          if (exit) status = "computed";
          else if (elapsed) status = "insufficient_future_data";
          else status = "unknown";

          const windowRows = rows.filter(snapshot => {
            const at = Date.parse(snapshot.observed_at);
            return at >= entryTime && at <= (exit ? Date.parse(exit.observed_at) : Date.now());
          });
          const prices = windowRows.map(snapshot => Number(snapshot.price_usd)).filter(value => Number.isFinite(value) && value > 0);
          const entryPrice = Number(entry.price_usd);
          const exitPrice = exit?.price_usd == null ? null : Number(exit.price_usd);
          const forwardReturn = exitPrice != null && entryPrice > 0 ? ((exitPrice - entryPrice) / entryPrice) * 100 : null;
          const mfe = prices.length ? ((Math.max(...prices) - entryPrice) / entryPrice) * 100 : null;
          const mae = prices.length ? ((Math.min(...prices) - entryPrice) / entryPrice) * 100 : null;
          const exitLiquidity = exit?.liquidity_usd == null ? null : Number(exit.liquidity_usd);

          let liquidityAdjustedReturn: number | null = null;
          if (exitPrice != null && exitLiquidity != null && exitLiquidity > 0) {
            const notional = Math.min(100, exitLiquidity * 0.02);
            const simulation = PerformanceService.simulateExecution({
              side: "sell",
              amountUsd: notional,
              priceUsd: exitPrice,
              liquidityUsd: exitLiquidity,
              slippageBps: 50,
              feeBps: 10,
            });
            liquidityAdjustedReturn = ((simulation.estimatedFillPriceUsd - entryPrice) / entryPrice) * 100;
          }

          if (status === "computed" && (forwardReturn == null || exitLiquidity == null || exitLiquidity <= 0)) {
            status = "untradeable";
          }

          const label: OutcomeLabel = {
            id: `ol:${row.mint}:${entry.observed_at}:${horizon.key}`,
            mint: row.mint,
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
            computedAt: now(),
            evidence: {
              entrySnapshotId: entry.id,
              exitSnapshotId: exit?.id || null,
              horizonHours: horizon.ms / 3_600_000,
              windowObservations: windowRows.length,
              exitLiquidityObserved: exitLiquidity != null,
              simulationAssumptions: { notionalUsd: exitLiquidity != null ? Math.min(100, exitLiquidity * 0.02) : null, slippageBps: 50, feeBps: 10 },
              note: "Forward labels use observed snapshots only. Missing future observations are not imputed.",
            },
          };

          await db.prepare(
            `INSERT INTO outcome_labels
              (id,mint,entry_observed_at,horizon,entry_price_usd,exit_price_usd,forward_return_pct,
               mfe_pct,mae_pct,exit_liquidity_usd,liquidity_adjusted_return_pct,status,computed_at,evidence_json)
             VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)
             ON CONFLICT(mint,entry_observed_at,horizon) DO UPDATE SET
               entry_price_usd=excluded.entry_price_usd,exit_price_usd=excluded.exit_price_usd,
               forward_return_pct=excluded.forward_return_pct,mfe_pct=excluded.mfe_pct,mae_pct=excluded.mae_pct,
               exit_liquidity_usd=excluded.exit_liquidity_usd,liquidity_adjusted_return_pct=excluded.liquidity_adjusted_return_pct,
               status=excluded.status,computed_at=excluded.computed_at,evidence_json=excluded.evidence_json`,
          ).bind(
            label.id, label.mint, label.entryObservedAt, label.horizon, label.entryPriceUsd, label.exitPriceUsd,
            label.forwardReturnPct, label.maxFavourableExcursionPct, label.maxAdverseExcursionPct,
            label.exitLiquidityUsd, label.liquidityAdjustedReturnPct, label.status, label.computedAt,
            JSON.stringify(label.evidence),
          ).run();

          labels++;
          if (status === "computed") computed++;
          if (status === "insufficient_future_data" || status === "untradeable") insufficient++;
        }
      }
    }

    return { tokens: mints.results?.length || 0, labels, computed, insufficient };
  }

  static async getLabels(db: D1Database, mint: string, limit = 100): Promise<OutcomeLabel[]> {
    const rows = await db.prepare(
      `SELECT * FROM outcome_labels WHERE mint=? ORDER BY entry_observed_at DESC, horizon ASC LIMIT ?`,
    ).bind(mint, Math.max(1, Math.min(500, limit))).all<any>();
    return (rows.results || []).map(row => this.mapRow(row));
  }

  static async getSummary(db: D1Database) {
    const byStatus = await db.prepare(
      `SELECT status, horizon, COUNT(*) AS n,
         AVG(forward_return_pct) AS avg_forward_return_pct,
         AVG(liquidity_adjusted_return_pct) AS avg_liquidity_adjusted_return_pct
       FROM outcome_labels GROUP BY status, horizon ORDER BY horizon, status`,
    ).all<any>();
    const total = await db.prepare("SELECT COUNT(*) AS n FROM outcome_labels").first<any>();
    const computed = await db.prepare("SELECT COUNT(*) AS n FROM outcome_labels WHERE status='computed'").first<any>();
    return {
      totalLabels: Number(total?.n || 0),
      computedLabels: Number(computed?.n || 0),
      calibrationReady: Number(computed?.n || 0) >= 100,
      calibrationNotice: Number(computed?.n || 0) >= 100
        ? "Enough computed labels exist to begin a chronological calibration review. This endpoint does not itself produce probabilities."
        : "Not enough computed labels for calibration. Probabilities must remain omitted.",
      byStatus: byStatus.results || [],
    };
  }

  private static pickEntrySnapshots(rows: Snapshot[], count: number): Snapshot[] {
    if (rows.length <= count) return rows.slice(0, Math.max(0, rows.length - 1));
    const selected = new Map<number, Snapshot>();
    for (let index = 0; index < count; index++) {
      const position = Math.floor((index / count) * (rows.length - 1));
      selected.set(position, rows[position]);
    }
    return Array.from(selected.values());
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
    return Number(value.toFixed(2));
  }
}
