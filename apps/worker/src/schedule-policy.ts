/**
 * Stagger expensive background jobs while keeping the fast discovery lanes live.
 * The Worker cron remains every five minutes; the PumpPortal stream, market scan,
 * social scan and alert dispatch stay on that cadence.
 */
export function getScheduledJobNames(scheduledAt: Date): string[] {
  const minute = scheduledAt.getUTCMinutes();
  const jobs = [
    "pumpportal-stream-start",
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
