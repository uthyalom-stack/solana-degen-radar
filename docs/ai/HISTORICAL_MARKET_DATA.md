# Historical market data collection

The Worker can collect bounded hourly OHLCV candles from GeckoTerminal for a small number of recently observed Solana pools.

## Collection behavior

- Uses the public GeckoTerminal V2 pool OHLCV endpoint.
- Requests hourly candles with USD volume and the tracked mint selected as the price token.
- Limits each collection batch to at most five pools and at most 1,000 candles per request; defaults are three pools and 250 candles per request.
- Stores candle time, OHLC, USD volume, pool address, mint, timeframe, aggregation, provider and observation time.
- Uses a uniqueness constraint on mint + pool + timeframe + aggregation + candle timestamp so repeat scans do not duplicate candles.
- Exposes stored rows through `GET /api/research/ohlcv/{mint}`.

## Important limitations

- GeckoTerminal public OHLCV is documented as covering up to approximately six months. It is not a complete all-time market archive.
- Public API rate limits are approximate and can fluctuate. Keep scheduled batches bounded; do not parallelize large backfills against the public endpoint.
- OHLCV candles are market observations, not transaction-level executable fills.
- Candles do not reconstruct historical pool reserves, route availability, failed sells, priority fees, MEV or the exact fill a strategy could have achieved.
- A candle may include aggregated activity from the pool but cannot identify individual buyer/seller wallets.
- Missing/invalid candle responses are skipped and reported; the collector never manufactures candles.

## References

- GeckoTerminal API V2 docs (OHLCV endpoint, caching and public rate-limit notes): https://api.geckoterminal.com/docs/index.html
- CoinGecko guide to GeckoTerminal OHLCV and approximate six-month history: https://www.coingecko.com/learn/dex-data-api
