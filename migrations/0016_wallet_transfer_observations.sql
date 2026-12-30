-- Exact raw wallet transfer observations reconstructed from Solana transaction metadata.
CREATE TABLE IF NOT EXISTS wallet_token_transfer_observations (
  id TEXT PRIMARY KEY,
  wallet_address TEXT NOT NULL,
  mint TEXT NOT NULL,
  tx_signature TEXT NOT NULL,
  slot INTEGER,
  block_time INTEGER,
  raw_delta TEXT NOT NULL,
  decimals INTEGER NOT NULL,
  ui_delta REAL NOT NULL,
  direction TEXT NOT NULL CHECK (direction IN ('inflow','outflow')),
  observed_at TEXT NOT NULL,
  provider TEXT NOT NULL DEFAULT 'solana_rpc',
  evidence_json TEXT NOT NULL,
  UNIQUE(wallet_address,mint,tx_signature)
);
CREATE INDEX IF NOT EXISTS idx_wallet_token_transfers_wallet_time ON wallet_token_transfer_observations(wallet_address,observed_at DESC);
CREATE INDEX IF NOT EXISTS idx_wallet_token_transfers_mint_time ON wallet_token_transfer_observations(mint,observed_at DESC);

CREATE TABLE IF NOT EXISTS wallet_native_transfer_observations (
  id TEXT PRIMARY KEY,
  wallet_address TEXT NOT NULL,
  tx_signature TEXT NOT NULL,
  slot INTEGER,
  block_time INTEGER,
  counterparty TEXT NOT NULL,
  lamports TEXT NOT NULL,
  direction TEXT NOT NULL CHECK (direction IN ('inflow','outflow')),
  observed_at TEXT NOT NULL,
  provider TEXT NOT NULL DEFAULT 'solana_rpc',
  evidence_json TEXT NOT NULL,
  UNIQUE(wallet_address,tx_signature,counterparty,direction)
);
CREATE INDEX IF NOT EXISTS idx_wallet_native_transfers_wallet_time ON wallet_native_transfer_observations(wallet_address,observed_at DESC);
