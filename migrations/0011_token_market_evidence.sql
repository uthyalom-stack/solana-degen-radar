-- Migration 0011: persist verified market-structure evidence separately from
-- the heuristic risk score. NULL means the value was not verified.

ALTER TABLE tokens ADD COLUMN creator_holder_percent REAL;
ALTER TABLE tokens ADD COLUMN lp_locked_percent REAL;
