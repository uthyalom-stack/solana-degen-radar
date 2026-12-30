CREATE TABLE IF NOT EXISTS pool_ohlcv_backfill_cursors (
  pool_address TEXT PRIMARY KEY,
  mint TEXT NOT NULL,
  before_timestamp INTEGER,
  backfill_complete INTEGER NOT NULL DEFAULT 0 CHECK (backfill_complete IN (0,1)),
  last_backfill_at TEXT,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_pool_ohlcv_backfill_pending ON pool_ohlcv_backfill_cursors(backfill_complete,updated_at);
