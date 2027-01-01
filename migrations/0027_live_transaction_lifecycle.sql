-- Phase 6: retain transaction expiry and fee estimates for safe confirmation tracking.
ALTER TABLE live_transactions ADD COLUMN last_valid_block_height INTEGER;
ALTER TABLE live_transactions ADD COLUMN priority_fee_lamports INTEGER;
CREATE INDEX IF NOT EXISTS idx_live_transactions_wallet_submitted
  ON live_transactions(wallet_address, submitted_at DESC);
CREATE INDEX IF NOT EXISTS idx_live_transactions_status
  ON live_transactions(status, submitted_at DESC);
ALTER TABLE live_transactions ADD COLUMN network_fee_lamports INTEGER;
ALTER TABLE live_transactions ADD COLUMN confirmed_slot INTEGER;
