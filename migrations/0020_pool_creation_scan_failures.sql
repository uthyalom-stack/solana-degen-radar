CREATE TABLE IF NOT EXISTS pool_creation_scan_failures (
  program_id TEXT NOT NULL,
  signature TEXT NOT NULL,
  attempt_count INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','resolved','skipped_unavailable')),
  first_seen_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  last_error TEXT,
  PRIMARY KEY(program_id,signature)
);
CREATE INDEX IF NOT EXISTS idx_pool_creation_scan_failures_status ON pool_creation_scan_failures(status,last_seen_at);
