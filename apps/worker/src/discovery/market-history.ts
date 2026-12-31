import type { Env } from "../types.ts";
import { GeckoTerminalClient, type GeckoOhlcvCandle } from "./geckoterminal.ts";

/** Collect recent candles and advance a bounded historical cursor for each selected pool. */
export async function collectPoolOhlcv(
  env: Env,
  options: { poolLimit?: number; candleLimit?: number } = {},
): Promise<{ poolsAttempted: number; candlesFetched: number; candlesInserted: number; historicalPagesFetched: number; backfillsComplete: number; errors: string[] }> {
  const poolLimit = Math.max(1, Math.min(5, Math.floor(options.poolLimit ?? 3)));
  const candleLimit = Math.max(1, Math.min(1000, Math.floor(options.candleLimit ?? 250)));
  // Existing pools are scheduled from the small cursor table. New pools are
  // detected from a bounded window of the newest indexed snapshots, rather than
  // scanning every token and running multiple correlated subqueries per token.
  const existingPools = await env.DB.prepare(
    `SELECT mint,pool_address FROM pool_ohlcv_backfill_cursors
     ORDER BY backfill_complete ASC,updated_at ASC LIMIT ?`,
  ).bind(poolLimit).all<{ mint: string; pool_address: string }>();
  const recentSnapshots = await env.DB.prepare(
    `SELECT mint,pair_address FROM token_snapshots
     WHERE pair_address IS NOT NULL AND pair_address<>''
     ORDER BY observed_at DESC LIMIT 100`,
  ).all<{ mint: string; pair_address: string }>();
  const recentPoolAddresses = Array.from(new Set(
    (recentSnapshots.results || []).map(row => row.pair_address).filter(Boolean),
  ));
  const knownPools = new Set<string>();
  if (recentPoolAddresses.length) {
    const placeholders = recentPoolAddresses.map(() => "?").join(",");
    const known = await env.DB.prepare(
      `SELECT pool_address FROM pool_ohlcv_backfill_cursors WHERE pool_address IN (${placeholders})`,
    ).bind(...recentPoolAddresses).all<{ pool_address: string }>();
    for (const row of known.results || []) knownPools.add(row.pool_address);
  }
  const newPools: Array<{ mint: string; pool_address: string }> = [];
  const seenNewPools = new Set<string>();
  for (const row of recentSnapshots.results || []) {
    if (!row.mint || !row.pair_address || knownPools.has(row.pair_address) || seenNewPools.has(row.pair_address)) continue;
    seenNewPools.add(row.pair_address);
    newPools.push({ mint: row.mint, pool_address: row.pair_address });
  }
  const existing = existingPools.results || [];
  const newPoolBudget = existing.length ? 1 : poolLimit;
  const selectedPools = [...newPools.slice(0, newPoolBudget), ...existing]
    .filter((row, index, all) => all.findIndex(item => item.pool_address === row.pool_address) === index)
    .slice(0, poolLimit);
  const pools = { results: selectedPools };
  const client = new GeckoTerminalClient(env);
  const errors: string[] = [];
  let candlesFetched = 0;
  let candlesInserted = 0;
  let historicalPagesFetched = 0;
  let backfillsComplete = 0;
  const observedAt = new Date().toISOString();

  const persist = async (mint: string, poolAddress: string, candles: GeckoOhlcvCandle[]) => {
    const statements = candles.map(candle => {
      const candleAt = new Date(candle.timestamp * 1000).toISOString();
      return env.DB.prepare(
        `INSERT OR IGNORE INTO pool_ohlcv_candles
          (id,mint,pool_address,timeframe,aggregate,candle_at,open_usd,high_usd,low_usd,close_usd,volume_usd,provider,raw_json,observed_at)
         VALUES (?,?,?,'hour',1,?,?,?,?,?,?,'geckoterminal',?,?)`,
      ).bind(
        `ohlcv:${mint}:${poolAddress}:hour:1:${candle.timestamp}`,
        mint, poolAddress, candleAt, candle.open, candle.high, candle.low,
        candle.close, candle.volumeUsd, JSON.stringify(candle), observedAt,
      );
    });
    for (let offset = 0; offset < statements.length; offset += 50) {
      const results = await env.DB.batch(statements.slice(offset, offset + 50));
      for (const result of results) candlesInserted += Number(result.meta?.changes || 0);
    }
  };

  for (const pool of pools.results || []) {
    try {
      const latest = await client.getPoolOhlcv(pool.pool_address, {
        timeframe: "hour", aggregate: 1, limit: candleLimit, tokenMint: pool.mint,
      });
      candlesFetched += latest.length;
      await persist(pool.mint, pool.pool_address, latest);

      const cursor = await env.DB.prepare(
        "SELECT before_timestamp,backfill_complete FROM pool_ohlcv_backfill_cursors WHERE pool_address=?",
      ).bind(pool.pool_address).first<any>();
      if (!cursor) {
        const oldest = latest.length ? Math.min(...latest.map(candle => candle.timestamp)) : null;
        const complete = latest.length < candleLimit || oldest == null;
        await env.DB.prepare(
          `INSERT OR IGNORE INTO pool_ohlcv_backfill_cursors
            (pool_address,mint,before_timestamp,backfill_complete,last_backfill_at,updated_at)
           VALUES (?,?,?,?,?,?)`,
        ).bind(pool.pool_address, pool.mint, complete ? null : oldest - 1, complete ? 1 : 0, observedAt, observedAt).run();
        if (complete) backfillsComplete++;
      } else if (!Number(cursor.backfill_complete)) {
        const beforeTimestamp = Number(cursor.before_timestamp);
        if (Number.isFinite(beforeTimestamp) && beforeTimestamp > 0) {
          const historical = await client.getPoolOhlcv(pool.pool_address, {
            timeframe: "hour", aggregate: 1, limit: candleLimit,
            beforeTimestamp, tokenMint: pool.mint,
          });
          historicalPagesFetched++;
          candlesFetched += historical.length;
          await persist(pool.mint, pool.pool_address, historical);
          const oldest = historical.length ? Math.min(...historical.map(candle => candle.timestamp)) : null;
          const complete = historical.length < candleLimit || oldest == null;
          await env.DB.prepare(
            `UPDATE pool_ohlcv_backfill_cursors
             SET before_timestamp=?,backfill_complete=?,last_backfill_at=?,updated_at=?
             WHERE pool_address=?`,
          ).bind(complete ? null : oldest - 1, complete ? 1 : 0, observedAt, observedAt, pool.pool_address).run();
          if (complete) backfillsComplete++;
        }
      } else {
        await env.DB.prepare("UPDATE pool_ohlcv_backfill_cursors SET updated_at=? WHERE pool_address=?")
          .bind(observedAt, pool.pool_address).run();
        backfillsComplete++;
      }
    } catch (error) {
      errors.push(`${pool.mint}:${String(error).slice(0, 240)}`);
    }
  }
  return { poolsAttempted: pools.results.length, candlesFetched, candlesInserted, historicalPagesFetched, backfillsComplete, errors };
}
