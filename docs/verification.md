# Solana Degen Radar — Verification Report

**Last updated:** 2026-12-30  
**Repository:** `uthyalom-stack/solana-degen-radar`

## CI verification

The historical feature reconstruction PR passed the full GitHub Actions verification on its final head `385947517387c089c9263e08eca760166e38c5c4` (run `52613071809`), and was merged to main as `e950b31ea29e645e24d44fb77c1780eb335b56d3`:

- Shared package tests: **11 passed**.
- Worker tests: **43 passed**.
- Total: **54 passed, 0 failed**.
- Monorepo TypeScript typecheck: passed.
- Worker and web production builds: passed.
- Shared package build: passed.

The post-merge main-branch CI run `52613371708` also passed all required steps, including all tests, typecheck and Worker/web production builds. Subsequent main-branch commits updated documentation only.

## Latest offline engineering verification

PR #14 completed the code-only readiness pass and was merged to main. Final PR-head CI run: `52710386224`.

- Shared package tests: **13 passed**.
- Worker tests: **68 passed**.
- Web wallet-operation guard tests: **4 passed**.
- Total: **85 passed, 0 failed**.
- Monorepo TypeScript typecheck: passed.
- Shared package build: passed.
- Worker and web production builds: passed.
- Separate Playwright mocked-Phantom browser regression: passed. It covers connection, account switching during a delayed old-wallet RPC balance request, stale response rejection, and listener cleanup on disconnect.

PR #14 adds bounded wallet transfer reconstruction, direct pool parsers for Raydium CPMM/CLMM and Meteora DLMM, incremental pool scan cursors and retries, GeckoTerminal OHLCV collection/backfill, candle-aware price-data replay, AI Analyst and local lexical Knowledge Base. See `docs/ai/OFFLINE_READINESS_AUDIT_2026-12-30.md` for exact scope and limitations.

## Database migration verification

The automated integration suite applies migrations **0001–0020** in numeric order against its disposable SQLite/D1-compatible test database. The suite verifies the canonical evidence ledger, append-only triggers, outcome cohorts, immutable label revisions, feature snapshots, and selected Worker persistence routes.

This does **not** establish that migrations have been applied to a production Cloudflare D1 database. The checked-in Wrangler config still contains `database_id = "REPLACE_AFTER_CREATING_D1"`.

## Historical feature reconstruction coverage

PR #10 adds `historical-token-v1` and integration tests for:

- deterministic selection of one primary market snapshot per mint/time;
- market-snapshot evidence backfill with explicit legacy provider attribution;
- source-event and system-observed cutoff enforcement;
- exclusion of late-arriving observations from earlier feature snapshots;
- creator attribution and funding-edge linkage through token-level evidence;
- exact-mint social, security, route and launch/on-chain feature coverage;
- explicit missingness, evidence IDs, immutable feature snapshots and idempotent reruns;
- wallet activity persistence using the actual `tx_signature` schema column and deterministic IDs;
- repeated creator/mint scans without inflating creator launch counts.

The service is code-verified only. No populated production feature dataset exists until the Worker runs against a configured D1 database with real observations.

## Live public-provider smoke test

A separate GitHub Actions workflow made real read-only requests from the Actions runner on 2026-12-29:

| Provider | Result |
|---|---|
| DEX Screener | HTTP 200; expected Solana profile response |
| GeckoTerminal | HTTP 200; Solana new-pools data |
| RugCheck | HTTP 200; requested token report |
| Solana public RPC | HTTP 200; `getHealth` returned successfully |
| Jupiter Quote | HTTP 200; positive SOL-to-USDC quote |
| Decrypt RSS | HTTP 200; RSS payload parseable |
| Reddit public JSON | HTTP 403; access denied from GitHub Actions egress |
| X API | Not tested; no bearer token was available, and the smoke workflow avoids billable X search requests |
| Telegram | Disabled; no bot token available |
| PumpPortal | Disabled; no API key available |
| TikTok | Disabled pending official approved access |

These are endpoint probes from GitHub Actions, not provider calls from the Worker runtime. They do not prove Cloudflare secrets, webhook configuration, source coverage, D1 persistence or continuous collection.

## Deployment status and explicit non-claims

Not verified / not ready:

- Production Worker deployment and routing.
- Production D1 database creation, migration state or contents.
- Cloudflare Worker secret presence/validity.
- Provider health and collection coverage inside the deployed Worker.
- Historical snapshot retention duration or completeness.
- Complete wallet transaction history, unique trader counts or reconstructed wallet PnL. The new backfill is bounded by provider retention and configured page limits.
- Full pool reserve/depth history and actual historical execution fills. Direct pool initialization parsing currently covers Raydium CPMM, Raydium CLMM and Meteora DLMM, not every Solana AMM.
- Research-grade chronological backtesting or a validated strategy edge.
- Model training or calibrated probabilities. The evidence-grounded AI Analyst and local lexical Knowledge Base are implemented, but a hosted model is optional/unconfigured by default and vector embeddings are not used.

The Wrangler config still uses a placeholder D1 ID, `workers_dev = false`, and `DASHBOARD_ORIGIN = "http://localhost:3000"`. Live trading remains disabled. Do not enable live swaps as part of this research foundation.
