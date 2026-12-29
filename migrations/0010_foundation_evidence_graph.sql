-- Migration 0010: evidence-based creator attribution, wallet funding graph,
-- versioned opportunity assessments, forward outcome labels, and paper-trade audit keys.
-- All records keep their source and observation time. Unknown facts remain NULL.

ALTER TABLE tokens ADD COLUMN creator_resolution_json TEXT;
ALTER TABLE tokens ADD COLUMN creator_confidence TEXT;
ALTER TABLE tokens ADD COLUMN creator_resolved_at TEXT;

ALTER TABLE risk_assessments ADD COLUMN factors_json TEXT NOT NULL DEFAULT '[]';
ALTER TABLE risk_assessments ADD COLUMN coverage_json TEXT;

ALTER TABLE paper_trades ADD COLUMN operation_id TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_paper_trades_operation
  ON paper_trades(operation_id) WHERE operation_id IS NOT NULL;

-- Optional operator-maintained labels. Never seed guessed exchange or protocol addresses.
CREATE TABLE IF NOT EXISTS address_labels (
  address TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  label_type TEXT NOT NULL, -- 'exchange', 'protocol', 'launchpad', 'burn', 'operator'
  source TEXT NOT NULL,
  confidence TEXT NOT NULL DEFAULT 'unknown',
  reviewed_at TEXT,
  notes TEXT
);
CREATE INDEX IF NOT EXISTS idx_address_labels_type ON address_labels(label_type);

-- One row per observed SOL funding transfer. A shared funder is a funding
-- relationship, not proof that two wallets share an owner.
CREATE TABLE IF NOT EXISTS wallet_funding_edges (
  id TEXT PRIMARY KEY,
  from_wallet TEXT NOT NULL,
  to_wallet TEXT NOT NULL,
  signature TEXT NOT NULL,
  slot INTEGER,
  block_time TEXT,
  lamports INTEGER NOT NULL DEFAULT 0,
  sol_amount REAL NOT NULL DEFAULT 0,
  relationship TEXT NOT NULL DEFAULT 'direct_funding',
  confidence TEXT NOT NULL DEFAULT 'weak',
  evidence_json TEXT NOT NULL DEFAULT '{}',
  observed_at TEXT NOT NULL,
  UNIQUE(from_wallet, to_wallet, signature)
);
CREATE INDEX IF NOT EXISTS idx_wallet_funding_edges_to
  ON wallet_funding_edges(to_wallet, block_time DESC);
CREATE INDEX IF NOT EXISTS idx_wallet_funding_edges_from
  ON wallet_funding_edges(from_wallet, block_time DESC);
CREATE INDEX IF NOT EXISTS idx_wallet_funding_edges_signature
  ON wallet_funding_edges(signature);

CREATE INDEX IF NOT EXISTS idx_tokens_creator ON tokens(creator_address);

-- Historical outcomes of tokens associated with an observed creator.
CREATE TABLE IF NOT EXISTS creator_launch_outcomes (
  id TEXT PRIMARY KEY,
  creator_address TEXT NOT NULL,
  mint TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'unknown',
  status_basis TEXT NOT NULL,
  current_liquidity_usd REAL,
  peak_liquidity_usd REAL,
  current_market_cap_usd REAL,
  peak_market_cap_usd REAL,
  age_hours REAL,
  evidence_json TEXT NOT NULL DEFAULT '{}',
  computed_at TEXT NOT NULL,
  UNIQUE(creator_address, mint)
);
CREATE INDEX IF NOT EXISTS idx_creator_launch_outcomes_creator
  ON creator_launch_outcomes(creator_address, computed_at DESC);

-- Immutable, versioned opportunity assessments. Probabilities remain NULL
-- unless a calibration report is supplied.
CREATE TABLE IF NOT EXISTS opportunity_assessments (
  id TEXT PRIMARY KEY,
  mint TEXT NOT NULL REFERENCES tokens(mint) ON DELETE CASCADE,
  generated_at TEXT NOT NULL,
  verdict TEXT NOT NULL,
  no_trade INTEGER NOT NULL DEFAULT 1,
  risk_score INTEGER,
  momentum_score INTEGER,
  calibration_status TEXT NOT NULL DEFAULT 'uncalibrated',
  engine_version TEXT NOT NULL,
  assessment_json TEXT NOT NULL,
  evidence_json TEXT NOT NULL DEFAULT '{}',
  evidence_hash TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_opportunity_assessments_mint_time
  ON opportunity_assessments(mint, generated_at DESC);
CREATE INDEX IF NOT EXISTS idx_opportunity_assessments_verdict
  ON opportunity_assessments(verdict, generated_at DESC);

-- Forward-looking labels for later model calibration. A missing future
-- observation is stored as insufficient_future_data; it is never imputed.
CREATE TABLE IF NOT EXISTS outcome_labels (
  id TEXT PRIMARY KEY,
  mint TEXT NOT NULL REFERENCES tokens(mint) ON DELETE CASCADE,
  entry_observed_at TEXT NOT NULL,
  horizon TEXT NOT NULL,
  entry_price_usd REAL,
  exit_price_usd REAL,
  forward_return_pct REAL,
  mfe_pct REAL,
  mae_pct REAL,
  exit_liquidity_usd REAL,
  liquidity_adjusted_return_pct REAL,
  status TEXT NOT NULL DEFAULT 'unknown',
  computed_at TEXT NOT NULL,
  evidence_json TEXT NOT NULL DEFAULT '{}',
  UNIQUE(mint, entry_observed_at, horizon)
);
CREATE INDEX IF NOT EXISTS idx_outcome_labels_mint_horizon
  ON outcome_labels(mint, horizon, entry_observed_at DESC);
CREATE INDEX IF NOT EXISTS idx_outcome_labels_status
  ON outcome_labels(status, computed_at DESC);

-- Provider health history keeps stale/disabled/rate-limited states visible
-- without overwriting the last successful observation.
CREATE TABLE IF NOT EXISTS provider_health_history (
  id TEXT PRIMARY KEY,
  provider_id TEXT NOT NULL,
  status TEXT NOT NULL,
  latency_ms INTEGER,
  checked_at TEXT NOT NULL,
  details_json TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS idx_provider_health_history_time
  ON provider_health_history(provider_id, checked_at DESC);
