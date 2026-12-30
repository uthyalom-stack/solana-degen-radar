/**
 * Stagger expensive background jobs while keeping the fast discovery lanes live.
 * The Worker cron remains every five minutes; the PumpPortal stream, market scan,
 * social scan and alert dispatch stay on that cadence.
 */
export function getScheduledJobNames(scheduledAt: Date): string[] {
  const minute = scheduledAt.getUTCMinutes();
  const jobs = [
    "pumpportal-stream-start",
    "stale-scanner-run-recovery",
    "market-discovery-solana",
    "social-intelligence-scan",
    "pending-alert-dispatch",
  ];

  if (minute % 15 === 0) {
    jobs.push("multi-source-discovery", "direct-pool-discovery");
  }
  if (minute % 30 === 20) {
    jobs.push("pool-ohlcv-collection");
  }
  if (minute % 60 === 40) {
    jobs.push("historical-feature-reconstruction");
  }
  return jobs;
}


/**
 * Mark scanner runs abandoned by an interrupted Worker execution as failed.
 * A healthy market scan must never remain running for more than 30 minutes.
 */
export async function recoverStaleScannerRuns(db: D1Database, now = new Date()): Promise<number> {
  const finishedAt = now.toISOString();
  const cutoff = new Date(now.getTime() - 30 * 60 * 1000).toISOString();
  const result = await db.prepare(
    `UPDATE scanner_runs
     SET status = 'error',
         finished_at = ?,
         details_json = json_patch(
           COALESCE(details_json, '{}'),
           '{"phase":"stale_recovered","recoveryReason":"run_exceeded_30_minutes"}'
         )
     WHERE status = 'running' AND started_at < ?`,
  ).bind(finishedAt, cutoff).run();
  return Number(result.meta?.changes || 0);
}
