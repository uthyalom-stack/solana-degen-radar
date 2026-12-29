# Architecture and implementation boundaries

## Runtime topology
- Next.js provides the human-facing terminal.
- Cloudflare Worker exposes typed HTTP endpoints and scheduled task entry points.
- D1 stores normalized observations, candidates, assessments, alerts, and paper trades.
- An optional Durable Object maintains one PumpPortal WebSocket for new-token and migration events; it is inactive unless an API key is configured.
- Worker-local provider functions handle DEX Screener, GeckoTerminal, optional PumpPortal, Solana RPC, Jupiter quote probes, RSS/Atom, X (when a bearer token exists), Reddit public JSON, and Telegram webhooks. Pump.fun official social API, Reddit API, and TikTok remain disabled until access is available.

## Data flow
1. Adapters fetch public/provider-authorized source data (DEX Screener and GeckoTerminal polling, raw Solana mint initialization, optional PumpPortal stream, RSS/Atom, X search and Telegram webhooks).
2. Ingestion normalizes it and stores immutable source observations with timestamps and source identifiers.
3. Narrative detection groups observations into candidate narratives.
4. Token discovery independently indexes Solana mint addresses and markets, then stores price, liquidity and transaction snapshots.
5. Matching links a token to a narrative only when the exact Solana mint address appears in an ingested social event; ticker-only matching is disabled.
6. Creator resolution parses the mint-initialization transaction and records only a proven fee payer. Funding traces are bounded and stored separately.
7. Risk assessment records known indicators, contributing factors, coverage and unknown fields separately.
8. Forward outcome labels record 1h, 6h and 24h observations where future snapshots exist.
9. Opportunity assessment combines risk, momentum, liquidity, creator and social evidence, and emits scenario ranges plus a no-trade option.
10. Alerts are deduplicated by deterministic fingerprint.
11. Paper execution uses timestamped quotes, explicit fees and slippage, and rejects stale prices. Live execution remains disabled by default.

## Initial polling defaults
These are conservative defaults, not guarantees of provider availability:
- market discovery: every 5 minutes
- RSS social ingestion: every 5 minutes when feeds are configured
- risk refresh: on candidate creation and every 5 minutes for watched tokens
- alert dispatch: immediate after durable alert creation

## Trust model
External content is untrusted input. Never execute content from posts, token metadata, or web pages. LLM outputs may classify or summarize evidence, but code owns arithmetic, scoring, state transitions, and trade simulation.

## Phase gates
No live deployment until local tests pass, secrets are configured, D1 migrations are verified, provider terms are checked, and alert delivery is tested. No real trading in this release.
