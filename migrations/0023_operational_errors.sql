-- Migration 0023: bounded operational error reporting for API and scheduled work.
CREATE TABLE operational_errors (
  id TEXT PRIMARY KEY,
  scope TEXT NOT NULL,
  name TEXT NOT NULL,
  message TEXT NOT NULL,
  stack TEXT,
  route TEXT,
  job_name TEXT,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);

CREATE INDEX idx_operational_errors_created_at
  ON operational_errors(created_at DESC);

CREATE INDEX idx_operational_errors_scope_created_at
  ON operational_errors(scope, created_at DESC);
