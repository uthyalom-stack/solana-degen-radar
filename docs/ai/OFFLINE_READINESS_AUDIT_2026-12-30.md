# Offline engineering readiness audit — 2026-12-30

This audit separates code that can be built and tested without Cloudflare resources from work that cannot be truthfully verified until a real Worker/D1/provider environment exists.

## Implemented in the offline engineering branch

- Phantom wallet operation generation guard, used by the live wallet UI and covered by deterministic unit tests.
- Mocked Phantom browser regression for connect, account switch during a delayed RPC balance response, stale-response rejection and listener cleanup.
- Exact raw SPL/Token-2022 owner+mint balance deltas from transaction metadata, including aggregation across multiple token accounts.
- Bounded Solana signature pagination, parsed transaction history, explicit completeness and continuation cursors.
- Protected on-demand wallet backfill that stores exact SPL delta and native SOL transfer observations. Wallet activity projections are added only for mints already tracked by the radar.
- Direct instruction parsers for Raydium CPMM, Raydium CLMM and Meteora DLMM initialization variants. Program IDs, discriminators and account positions are checked before creating evidence.
- Incremental per-program pool signature cursors, idempotent pool event storage and a read endpoint for recorded pool creation events.
- GeckoTerminal hourly OHLCV retrieval, validation, persistence, per-pool historical backfill cursors and rotation across tracked pools.
- Backtesting can use historical hourly OHLCV when present, with a past-only close/volume momentum proxy and point-in-time risk joins. Snapshot replay remains the fallback.
- Protected AI Analyst endpoint and /analyst workspace, with bounded evidence-ledger context and optional OpenAI-compatible provider adapter. No provider request is made without an API key and model.
- Local Knowledge Base ingestion, overlapping text chunks, deduplication and transparent lexical retrieval. Analyst prompts can cite retrieved knowledge chunk IDs.
- Regression tests for wallet history integrity, pool parser variants, cursor behavior, OHLCV persistence/backfill, backtest data source, AI context and knowledge retrieval.

## What this does not claim

- Direct pool parsing is limited to the documented Raydium CPMM, Raydium CLMM and Meteora DLMM instruction families. It is not a complete indexer for Raydium AMM v4/LaunchLab, Meteora DAMM/DBC, Orca or every Solana AMM.
- The first direct-program scan establishes a recent baseline; it does not download the entire historical program ledger. Later scans catch up between observed signatures.
- SPL transaction metadata provides a net owner+mint balance delta, not every individual transfer instruction or a reliable buy/sell classification.
- RPC backfill completeness is limited by the configured provider's history retention and the bounded page budget.
- GeckoTerminal candles do not provide historical pool reserves, route availability, exact executable fills, failed sells, priority fees or MEV. Candle replay is not execution-grade backtesting.
- The candle momentum proxy is a deterministic feature-construction baseline, not a trained or calibrated strategy signal.
- Knowledge retrieval is local lexical search, not vector-embedding retrieval. A hosted model is optional and unconfigured by default.
- No probability or strategy edge is validated by code tests alone.

## Deployment/runtime verification still requires real infrastructure

The following cannot be completed offline and are intentionally not represented as passed:

- Create/select the production D1 database, set the real database ID and apply every migration through 0019.
- Configure production Worker routes, dashboard origin, account bindings and secrets.
- Verify provider credentials and actual provider health in the deployed Worker.
- Run scheduled ingestion and historical reconstruction against real D1; measure actual data coverage and retention.
- Verify public RPC and GeckoTerminal availability/rate limits in the target runtime.
- Test Phantom with an actual browser wallet and real RPC, without submitting a live trade.
- Review hosted AI provider costs, data handling and rate limits before enabling its key.
- Validate backtests against collected chronological data; do not enable calibrated probabilities until sufficient independent data and out-of-sample calibration exist.

Live trading remains disabled. No deployment, D1 creation, secret provisioning or paid provider call is part of this offline pass.
