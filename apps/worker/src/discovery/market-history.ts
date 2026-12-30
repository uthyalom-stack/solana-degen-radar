import type { Env } from "../types.ts";
import { GeckoTerminalClient } from "./geckoterminal.ts";

/** Collect a small free-public-API OHLCV batch. Missing pools remain explicit errors, never synthetic candles. */
export async function collectPoolOhlcv(
  env: Env,
  options: { poolLimit?: number; candleLimit?: number } = {},
): Promise<{ poolsAttempted: number; candlesFetched: number; candlesInserted: number; errors: string[] }> {
  const poolLimit = Math.max(1, Math.min(5, Math.floor(options.poolLimit ?? 3)));
  const candleLimit = Math.max(1, Math.min(1000, Math.floor(options.candleLimit ?? 250)));
  const pools = await env.DB.prepare(
    `SELECT t.mint,
       (SELECT s.pair_address FROM token_snapshots s WHERE s.mint=t.mint AND s.pair_address IS NOT NULL AND s.pair_address<>'' ORDER BY s.observed_at DESC LIMIT 1) AS pool_address
     FROM tokens t
     WHERE EXISTS (SELECT 1 FROM token_snapshots s WHERE s.mint=t.mint AND s.pair_address IS NOT NULL AND s.pair_address<>'')
     ORDER BY t.first_seen_at DESC LIMIT ?`,
  ).bind(poolLimit).all<{ mint: string; pool_address: string }>();
  const client = new GeckoTerminalClient(env);
  const errors: string[] = [];
  let candlesFetched = 0;
  let candlesInserted = 0;
  const observedAt = new Date().toISOString();
  for (const pool of pools.results || []) {
    try {
      const candles = await client.getPoolOhlcv(pool.pool_address, {
        timeframe: "hour", aggregate: 1, limit: candleLimit, tokenMint: pool.mint,
      });
      candlesFetched += candles.length;
      for (const candle of candles) {
        const candleAt = new Date(candle.timestamp * 1000).toISOString();
        const result = await env.DB.prepare(
          `INSERT OR IGNORE INTO pool_ohlcv_candles
            (id,mint,pool_address,timeframe,aggregate,candle_at,open_usd,high_usd,low_usd,close_usd,volume_usd,provider,raw_json,observed_at)
           VALUES (?,?,?,'hour',1,?,?,?,?,?,?,'geckoterminal',?,?)`,
        ).bind(
          `ohlcv:${pool.mint}:${pool.pool_address}:hour:1:${candle.timestamp}`,
          pool.mint, pool.pool_address, candleAt, candle.open, candle.high, candle.low,
          candle.close, candle.volumeUsd, JSON.stringify(candle), observedAt,
        ).run();
        candlesInserted += Number(result.meta?.changes || 0);
      }
    } catch (error) {
      errors.push(`${pool.mint}:${String(error).slice(0, 240)}`);
    }
  }
  return { poolsAttempted: (pools.results || []).length, candlesFetched, candlesInserted, errors };
}
