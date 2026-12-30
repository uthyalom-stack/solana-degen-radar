-- Direct pool creation evidence from verified on-chain initialization instructions.
CREATE TABLE IF NOT EXISTS pool_creation_events (
  id TEXT PRIMARY KEY,
  signature TEXT NOT NULL,
  slot INTEGER,
  protocol TEXT NOT NULL CHECK (protocol IN ('raydium_cpmm','raydium_clmm','meteora_dlmm')),
  instruction_name TEXT NOT NULL,
  pool_address TEXT NOT NULL,
  mint_a TEXT NOT NULL,
  mint_b TEXT NOT NULL,
  observed_at TEXT NOT NULL,
  evidence_json TEXT NOT NULL,
  UNIQUE(signature, pool_address, instruction_name)
);
CREATE INDEX IF NOT EXISTS idx_pool_creation_events_observed ON pool_creation_events(observed_at DESC);
CREATE INDEX IF NOT EXISTS idx_pool_creation_events_mint_a ON pool_creation_events(mint_a, observed_at DESC);
CREATE INDEX IF NOT EXISTS idx_pool_creation_events_mint_b ON pool_creation_events(mint_b, observed_at DESC);
