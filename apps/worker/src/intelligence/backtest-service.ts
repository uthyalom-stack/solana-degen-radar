import type { BacktestConfig, BacktestResult } from "@radar/shared";
import { runBacktestSimulation } from "@radar/shared";

const id = () => crypto.randomUUID();

export class BacktestService {
  /**
   * Run backtest against recorded historical token snapshots in D1
   */
  static async executeBacktest(db: D1Database, config: BacktestConfig): Promise<BacktestResult> {
    const [datasetCount, snapshots] = await Promise.all([
      db.prepare(
        "SELECT COUNT(*) AS count FROM (" +
        "SELECT mint, observed_at FROM token_snapshots WHERE price_usd > 0 GROUP BY mint, observed_at)"
      ).first<any>(),
      db.prepare(
        "SELECT s.mint, t.symbol, s.observed_at, s.price_usd, s.momentum_score, " +
        "(SELECT r.risk_score FROM risk_assessments r " +
        " WHERE r.mint = s.mint AND r.assessed_at <= s.observed_at " +
        " ORDER BY r.assessed_at DESC, r.id DESC LIMIT 1) AS risk_score " +
        "FROM token_snapshots s JOIN tokens t ON t.mint = s.mint " +
        "WHERE s.price_usd > 0 AND s.id = (" +
        " SELECT candidate.id FROM token_snapshots candidate " +
        " WHERE candidate.mint = s.mint AND candidate.observed_at = s.observed_at " +
        " ORDER BY COALESCE(candidate.liquidity_usd, 0) DESC, candidate.pair_address ASC LIMIT 1" +
        ") ORDER BY s.observed_at ASC, s.mint ASC LIMIT 10000"
      ).all<any>(),
    ]);

    const rows = (snapshots.results || []).map(r => ({
      mint: r.mint,
      symbol: r.symbol || "UNKNOWN",
      observedAt: r.observed_at,
      priceUsd: Number(r.price_usd),
      momentumScore: r.momentum_score == null ? undefined : Number(r.momentum_score),
      riskScore: r.risk_score == null ? undefined : Number(r.risk_score),
    }));

    const result = runBacktestSimulation(rows, config);
    const availableSnapshots = Number(datasetCount?.count || 0);
    result.summary = {
      ...result.summary,
      datasetSnapshotCount: rows.length,
      availableDatasetSnapshotCount: availableSnapshots,
      datasetTruncated: availableSnapshots > 10_000 ? 1 : 0,
      snapshotsMissingRequiredSignals: rows.filter(row =>
        row.momentumScore == null || !Number.isFinite(row.momentumScore) ||
        row.riskScore == null || !Number.isFinite(row.riskScore)
      ).length,
      executionEvidenceComplete: 0,
    };

    // Save run in database
    const startRange = rows[0]?.observedAt || new Date().toISOString();
    const endRange = rows[rows.length - 1]?.observedAt || new Date().toISOString();

    await db
      .prepare(
        `INSERT INTO backtest_runs (
           id, name, strategy_config_json, dataset_range_start, dataset_range_end,
           total_trades, winning_trades, losing_trades, win_rate_pct, initial_capital_usd,
           ending_capital_usd, total_return_pct, max_drawdown_pct, profit_factor, summary_json
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        result.id,
        config.name,
        JSON.stringify(config),
        startRange,
        endRange,
        result.totalTrades,
        result.winningTrades,
        result.losingTrades,
        result.winRatePct,
        result.initialCapitalUsd,
        result.endingCapitalUsd,
        result.totalReturnPct,
        result.maxDrawdownPct,
        result.profitFactor,
        JSON.stringify(result.summary)
      )
      .run();

    // Persist every trade from the bounded replay in small D1 batches.
    for (let offset = 0; offset < result.trades.length; offset += 100) {
      const batch = result.trades.slice(offset, offset + 100).map(trade =>
        db.prepare(
          "INSERT INTO backtest_trades (" +
          "id, run_id, mint, symbol, entry_time, exit_time, entry_price, exit_price, " +
          "pnl_usd, pnl_pct, holding_hours, exit_reason, signal_type" +
          ") VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
        ).bind(
          id(), result.id, trade.mint, trade.symbol, trade.entryTime, trade.exitTime,
          trade.entryPrice, trade.exitPrice, trade.pnlUsd, trade.pnlPct,
          trade.holdingHours, trade.exitReason, trade.signalType
        )
      );
      await db.batch(batch);
    }

    return result;
  }

  /**
   * List recent backtest runs
   */
  static async getRecentRuns(db: D1Database, limit = 10): Promise<any[]> {
    const runs = await db
      .prepare("SELECT * FROM backtest_runs ORDER BY created_at DESC LIMIT ?")
      .bind(limit)
      .all<any>();

    return (runs.results || []).map(r => {
      let config: any = {};
      let summary: any = {};
      try {
        config = JSON.parse(r.strategy_config_json);
        summary = JSON.parse(r.summary_json);
      } catch {}
      return {
        ...r,
        config,
        summary,
      };
    });
  }
}
