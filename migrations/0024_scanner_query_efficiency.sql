-- Phase 2 scanner query efficiency.
-- These indexes support bounded recent-snapshot reads, source filters, scanner
-- reservation checks and latest-snapshot lookups without full-table scans.

CREATE INDEX IF NOT EXISTS idx_tokens_source_first_seen
  ON tokens(source, first_seen_at DESC);

CREATE INDEX IF NOT EXISTS idx_token_snapshots_recent
  ON token_snapshots(observed_at DESC, mint, pair_address);

CREATE INDEX IF NOT EXISTS idx_token_snapshots_recent_pool
  ON token_snapshots(observed_at DESC, mint, pair_address)
  WHERE pair_address IS NOT NULL AND pair_address <> '';

CREATE INDEX IF NOT EXISTS idx_token_snapshots_mint_observed_liquidity
  ON token_snapshots(mint, observed_at DESC, liquidity_usd DESC, pair_address, id);

CREATE INDEX IF NOT EXISTS idx_scanner_runs_job_status_started
  ON scanner_runs(job_name, status, started_at DESC);

CREATE INDEX IF NOT EXISTS idx_token_snapshots_observed_mint
  ON token_snapshots(observed_at ASC, mint);
