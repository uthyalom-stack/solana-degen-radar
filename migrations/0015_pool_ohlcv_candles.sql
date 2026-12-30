-- Hourly/daily/minute market candles retained with their source and pool identity.
CREATE TABLE IF NOT EXISTS pool_ohlcv_candles (
  id TEXT PRIMARY KEY,
  mint TEXT NOT NULL,
  pool_address TEXT NOT NULL,
  timeframe TEXT NOT NULL CHECK (timeframe IN ('minute','hour','day')),
  aggregate INTEGER NOT NULL,
  candle_at TEXT NOT NULL,
  open_usd REAL NOT NULL,
  high_usd REAL NOT NULL,
  low_usd REAL NOT NULL,
  close_usd REAL NOT NULL,
  volume_usd REAL NOT NULL,
  provider TEXT NOT NULL DEFAULT 'geckoterminal',
  raw_json TEXT NOT NULL,
  observed_at TEXT NOT NULL,
  UNIQUE(mint,pool_address,timeframe,aggregate,candle_at)
);
CREATE INDEX IF NOT EXISTS idx_pool_ohlcv_mint_time ON pool_ohlcv_candles(mint,timeframe,aggregate,candle_at DESC);
CREATE INDEX IF NOT EXISTS idx_pool_ohlcv_pool_time ON pool_ohlcv_candles(pool_address,timeframe,aggregate,candle_at DESC);
