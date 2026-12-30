import type { BacktestConfig, BacktestResult } from "@radar/shared";
import { runBacktestSimulation } from "@radar/shared";

const id = () => crypto.randomUUID();

export class BacktestService {
  /**
   * Run backtest against recorded historical token snapshots in D1
   */
  static async executeBacktest(db: D1Database, config: BacktestConfig): Promise<BacktestResult> {
    const [snapshotCount, candleCount, candleRows, snapshotRows] = await Promise.all([
      db.prepare(
        `SELECT COUNT(*) AS count FROM (
          SELECT s.mint,s.observed_at FROM token_snapshots s
          WHERE s.price_usd>0 AND NOT EXISTS (
            SELECT 1 FROM pool_ohlcv_candles c WHERE c.mint=s.mint AND c.timeframe='hour' AND c.aggregate=1
          )
          GROUP BY s.mint,s.observed_at
        )`,
      ).first<any>(),
      db.prepare(
        "SELECT COUNT(*) AS count FROM pool_ohlcv_candles WHERE timeframe='hour' AND aggregate=1 AND close_usd>0"
      ).first<any>(),
      db.prepare(
        `SELECT c.mint,t.symbol,c.candle_at,c.close_usd,c.volume_usd,
          (SELECT r.risk_score FROM risk_assessments r WHERE r.mint=c.mint AND r.assessed_at<=c.candle_at
           ORDER BY r.assessed_at DESC,r.id DESC LIMIT 1) AS risk_score
         FROM pool_ohlcv_candles c JOIN tokens t ON t.mint=c.mint
         WHERE c.timeframe='hour' AND c.aggregate=1 AND c.close_usd>0
         ORDER BY c.mint ASC,c.candle_at ASC LIMIT 10000`,
      ).all<any>(),
      db.prepare(
        `SELECT s.mint,t.symbol,s.observed_at,s.price_usd,s.momentum_score,
          (SELECT r.risk_score FROM risk_assessments r WHERE r.mint=s.mint AND r.assessed_at<=s.observed_at
           ORDER BY r.assessed_at DESC,r.id DESC LIMIT 1) AS risk_score
         FROM token_snapshots s JOIN tokens t ON t.mint=s.mint
         WHERE s.price_usd>0 AND NOT EXISTS (
           SELECT 1 FROM pool_ohlcv_candles c WHERE c.mint=s.mint AND c.timeframe='hour' AND c.aggregate=1
         ) AND s.id=(
           SELECT candidate.id FROM token_snapshots candidate
           WHERE candidate.mint=s.mint AND candidate.observed_at=s.observed_at
           ORDER BY COALESCE(candidate.liquidity_usd,0) DESC,candidate.pair_address ASC LIMIT 1
         )
         ORDER BY s.observed_at ASC,s.mint ASC LIMIT 10000`,
      ).all<any>(),
    ]);

    const candles = candleRows.results || [];
    const snapshots = snapshotRows.results || [];
    const candleHistory = new Map<string, Array<{ close: number; volume: number }>>();
    const candleObservations = candles.map(candle => {
      const history = candleHistory.get(candle.mint) || [];
      const close = Number(candle.close_usd);
      const volume = Number(candle.volume_usd);
      const previous = history.slice(-3);
      let momentumScore: number | undefined;
      if (previous.length && close > 0) {
        const priorClose = previous[previous.length - 1].close;
        const returnPct = priorClose > 0 ? ((close / priorClose) - 1) * 100 : 0;
        const priorVolumes = previous.map(item => item.volume).filter(value => Number.isFinite(value) && value > 0);
        const averageVolume = priorVolumes.length ? priorVolumes.reduce((sum, value) => sum + value, 0) / priorVolumes.length : 0;
        const volumeRatio = averageVolume > 0 ? volume / averageVolume : 1;
        momentumScore = Math.max(0, Math.min(100, 50 + returnPct * 1.2 + Math.max(-20, Math.min(20, (volumeRatio - 1) * 8))));
      }
      history.push({ close, volume });
      candleHistory.set(candle.mint, history);
      return {
        mint: candle.mint, symbol: candle.symbol || "UNKNOWN", observedAt: candle.candle_at,
        priceUsd: close, momentumScore,
        riskScore: candle.risk_score == null ? undefined : Number(candle.risk_score),
      };
    });
    const snapshotObservations = snapshots.map(row => ({
      mint: row.mint, symbol: row.symbol || "UNKNOWN", observedAt: row.observed_at,
      priceUsd: Number(row.price_usd),
      momentumScore: row.momentum_score == null ? undefined : Number(row.momentum_score),
      riskScore: row.risk_score == null ? undefined : Number(row.risk_score),
    }));
    const rows = [...candleObservations, ...snapshotObservations];
    const datasetSource = candles.length && snapshots.length ? "mixed_ohlcv_and_snapshots"
      : candles.length ? "geckoterminal_hourly_ohlcv" : "token_snapshots";

    const result = runBacktestSimulation(rows, config);
    const availableDatasetCount = Number(candleCount?.count || 0) + Number(snapshotCount?.count || 0);
    result.summary = {
      ...result.summary,
      datasetSnapshotCount: rows.length,
      availableDatasetSnapshotCount: availableDatasetCount,
      datasetTruncated: availableDatasetCount > 10_000 ? 1 : 0,
      datasetSourceIsOhlcv: candles.length ? 1 : 0,
      datasetSourceIsMixed: datasetSource === "mixed_ohlcv_and_snapshots" ? 1 : 0,
      momentumUsesDerivedCandleProxy: candles.length ? 1 : 0,
      snapshotsMissingRequiredSignals: rows.filter(row =>
        row.momentumScore == null || !Number.isFinite(row.momentumScore) ||
        row.riskScore == null || !Number.isFinite(row.riskScore)
      ).length,
      executionEvidenceComplete: 0,
    };

    const orderedTimes = rows.map(row => row.observedAt).filter(Boolean).sort();
    const startRange = orderedTimes[0] || new Date().toISOString();
    const endRange = orderedTimes[orderedTimes.length - 1] || new Date().toISOString();
    await db.prepare(
      `INSERT INTO backtest_runs (
         id,name,strategy_config_json,dataset_range_start,dataset_range_end,total_trades,
         winning_trades,losing_trades,win_rate_pct,initial_capital_usd,ending_capital_usd,
         total_return_pct,max_drawdown_pct,profit_factor,summary_json
       ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    ).bind(
      result.id, config.name, JSON.stringify(config), startRange, endRange,
      result.totalTrades, result.winningTrades, result.losingTrades, result.winRatePct,
      result.initialCapitalUsd, result.endingCapitalUsd, result.totalReturnPct,
      result.maxDrawdownPct, result.profitFactor, JSON.stringify(result.summary),
    ).run();

    for (let offset = 0; offset < result.trades.length; offset += 100) {
      const batch = result.trades.slice(offset, offset + 100).map(trade =>
        db.prepare(
          "INSERT INTO backtest_trades (id,run_id,mint,symbol,entry_time,exit_time,entry_price,exit_price,pnl_usd,pnl_pct,holding_hours,exit_reason,signal_type) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)",
        ).bind(
          id(), result.id, trade.mint, trade.symbol, trade.entryTime, trade.exitTime,
          trade.entryPrice, trade.exitPrice, trade.pnlUsd, trade.pnlPct,
          trade.holdingHours, trade.exitReason, trade.signalType,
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
