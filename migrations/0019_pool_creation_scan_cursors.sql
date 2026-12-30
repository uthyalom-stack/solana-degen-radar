CREATE TABLE IF NOT EXISTS pool_creation_scan_cursors (
  program_id TEXT PRIMARY KEY,
  latest_signature TEXT,
  pending_before TEXT,
  pending_until TEXT,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_pool_creation_scan_updated ON pool_creation_scan_cursors(updated_at);
