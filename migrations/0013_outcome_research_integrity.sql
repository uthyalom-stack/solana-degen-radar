-- Migration 0013: durable launch cohorts, immutable outcome-label revisions,
-- and explicit calibration approval gates.
--
-- The legacy outcome_labels table remains a latest-value compatibility projection.
-- outcome_label_revisions is the historical source of truth and is append-only.

CREATE TABLE IF NOT EXISTS outcome_cohort_tokens (
  mint TEXT PRIMARY KEY REFERENCES tokens(mint) ON DELETE CASCADE,
  enrolled_at TEXT NOT NULL,
  first_seen_at TEXT,
  discovery_source TEXT,
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN (
    'queued',
    'awaiting_market_observation',
    'observing',
    'no_market_pair_confirmed',
    'no_route_observed',
    'never_tradable_confirmed',
    'abandoned_observed',
    'completed',
    'insufficient_history',
    'data_gap'
  )),
  status_basis TEXT NOT NULL DEFAULT 'Automatically enrolled; tradability has not yet been established.',
  first_market_observation_at TEXT,
  last_evaluated_at TEXT,
  next_evaluation_at TEXT,
  last_snapshot_at TEXT,
  evaluated_snapshot_count INTEGER NOT NULL DEFAULT 0,
  selected_entry_snapshot_ids_json TEXT NOT NULL DEFAULT '[]',
  completed_horizons_json TEXT NOT NULL DEFAULT '[]',
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_outcome_cohort_queue
  ON outcome_cohort_tokens(status, next_evaluation_at, enrolled_at);
CREATE INDEX IF NOT EXISTS idx_outcome_cohort_first_seen
  ON outcome_cohort_tokens(first_seen_at, mint);

CREATE TABLE IF NOT EXISTS outcome_cohort_cursors (
  cursor_id TEXT PRIMARY KEY,
  last_mint TEXT,
  last_advanced_at TEXT NOT NULL,
  processed_batches INTEGER NOT NULL DEFAULT 0
);
INSERT OR IGNORE INTO outcome_cohort_cursors(cursor_id,last_mint,last_advanced_at,processed_batches)
VALUES ('forward-outcome-labels',NULL,CURRENT_TIMESTAMP,0);

CREATE TABLE IF NOT EXISTS outcome_label_revisions (
  id TEXT PRIMARY KEY,
  mint TEXT NOT NULL REFERENCES tokens(mint) ON DELETE CASCADE,
  entry_observed_at TEXT NOT NULL,
  horizon TEXT NOT NULL,
  revision INTEGER NOT NULL,
  entry_snapshot_id TEXT NOT NULL,
  exit_snapshot_id TEXT,
  entry_price_usd REAL,
  exit_price_usd REAL,
  forward_return_pct REAL,
  mfe_pct REAL,
  mae_pct REAL,
  entry_liquidity_usd REAL,
  exit_liquidity_usd REAL,
  liquidity_adjusted_return_pct REAL,
  status TEXT NOT NULL CHECK (status IN ('computed','insufficient_future_data','untradeable','unknown')),
  source_cutoff_at TEXT NOT NULL,
  computed_at TEXT NOT NULL,
  evidence_json TEXT NOT NULL DEFAULT '{}',
  content_hash TEXT NOT NULL,
  supersedes_revision_id TEXT,
  UNIQUE(mint, entry_observed_at, horizon, revision),
  UNIQUE(mint, entry_observed_at, horizon, content_hash)
);
CREATE INDEX IF NOT EXISTS idx_outcome_revisions_latest
  ON outcome_label_revisions(mint, entry_observed_at DESC, horizon, revision DESC);
CREATE INDEX IF NOT EXISTS idx_outcome_revisions_mint_horizon
  ON outcome_label_revisions(mint, horizon, status, entry_observed_at DESC);

-- Preserve labels created before this migration as immutable revision 1 records.
INSERT OR IGNORE INTO outcome_label_revisions
  (id,mint,entry_observed_at,horizon,revision,entry_snapshot_id,exit_snapshot_id,
   entry_price_usd,exit_price_usd,forward_return_pct,mfe_pct,mae_pct,entry_liquidity_usd,
   exit_liquidity_usd,liquidity_adjusted_return_pct,status,source_cutoff_at,computed_at,
   evidence_json,content_hash,supersedes_revision_id)
SELECT
  'legacy-revision:'||id,mint,entry_observed_at,horizon,1,
  COALESCE(json_extract(evidence_json,'$.entrySnapshotId'),'legacy-entry:'||id),
  json_extract(evidence_json,'$.exitSnapshotId'),
  entry_price_usd,exit_price_usd,forward_return_pct,mfe_pct,mae_pct,NULL,
  exit_liquidity_usd,liquidity_adjusted_return_pct,status,computed_at,computed_at,
  evidence_json,'legacy:'||id,NULL
FROM outcome_labels;
CREATE TRIGGER IF NOT EXISTS trg_outcome_label_revisions_no_update
BEFORE UPDATE ON outcome_label_revisions BEGIN
  SELECT RAISE(ABORT, 'outcome_label_revisions are append-only');
END;
CREATE TRIGGER IF NOT EXISTS trg_outcome_label_revisions_no_delete
BEFORE DELETE ON outcome_label_revisions BEGIN
  SELECT RAISE(ABORT, 'outcome_label_revisions are append-only');
END;

CREATE TABLE IF NOT EXISTS calibration_reports (
  id TEXT PRIMARY KEY,
  model_version TEXT NOT NULL,
  feature_set_version TEXT NOT NULL,
  horizon TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('research_only','rejected','approved')),
  train_mint_count INTEGER NOT NULL DEFAULT 0,
  calibration_mint_count INTEGER NOT NULL DEFAULT 0,
  test_mint_count INTEGER NOT NULL DEFAULT 0,
  distinct_mint_count INTEGER NOT NULL DEFAULT 0,
  train_start_at TEXT,
  train_end_at TEXT,
  calibration_start_at TEXT,
  calibration_end_at TEXT,
  test_start_at TEXT,
  test_end_at TEXT,
  leakage_checks_passed INTEGER NOT NULL DEFAULT 0,
  chronological_split_passed INTEGER NOT NULL DEFAULT 0,
  coverage_pct REAL,
  metrics_json TEXT NOT NULL DEFAULT '{}',
  limitations_json TEXT NOT NULL DEFAULT '[]',
  generated_at TEXT NOT NULL,
  approved_at TEXT,
  approval_basis TEXT
);
CREATE INDEX IF NOT EXISTS idx_calibration_reports_gate
  ON calibration_reports(model_version, feature_set_version, horizon, status, generated_at DESC);

-- Backfill every known token into the durable cohort, including tokens that
-- have never received a market snapshot. Missing snapshots are not treated as
-- evidence that no market pair exists or that a token was a scam.
INSERT OR IGNORE INTO outcome_cohort_tokens
  (mint,enrolled_at,first_seen_at,discovery_source,status,status_basis,updated_at)
SELECT mint,COALESCE(first_seen_at,CURRENT_TIMESTAMP),first_seen_at,source,
       'queued','Backfilled from the tokens registry; market coverage is not yet established.',
       CURRENT_TIMESTAMP
FROM tokens;
