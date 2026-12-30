# Backtest data sources and interpretation

The backtest service combines chronological datasets by mint:

1. **Hourly GeckoTerminal OHLCV**, when candle history exists. Candles are ordered by mint and candle time. A momentum proxy is calculated only from prior closes and prior volume observations. Risk assessments are joined point-in-time (assessed_at <= candle_at).
2. **Recorded token snapshots**, when no OHLCV candles are available. Risk assessments are also joined point-in-time.

The persisted run summary records whether OHLCV, snapshots or a mixed dataset was used, row count, truncation, missing required signals, and whether a derived candle momentum proxy was used. Missing momentum or risk inputs do not receive neutral defaults; the simulation skips those entries.

## Candle momentum proxy

The current research-only proxy uses the latest close return versus the preceding close and current volume versus up to three preceding hourly candle volumes. It is a deterministic feature-construction baseline, not a trained or calibrated signal. Its coefficients are not evidence of strategy edge.

## Limitations that remain

- OHLCV close prices do not prove an executable entry or exit.
- The dataset does not include historical pool reserves/depth, route availability, transaction priority fees, MEV, failed sells or transaction-level fills.
- Candle high/low are stored but the current replay uses candle closes for trade decisions.
- GeckoTerminal public OHLCV is bounded historical coverage, not an all-time archive.
- Results must not be presented as forecast probabilities or live-trading performance.

A run with OHLCV is still a price-data replay, not an execution-grade backtest.
