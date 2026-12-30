-- Migration 0022: preserve PumpPortal's SOL-denominated bonding-curve cap
-- and structured details for shareable PnL verification cards.
ALTER TABLE token_snapshots ADD COLUMN market_cap_sol REAL;
ALTER TABLE pnl_cards ADD COLUMN details_json TEXT;
