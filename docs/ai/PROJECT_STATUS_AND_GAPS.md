# Solana Degen Radar — Project Status and Remaining Work

**Audit date:** 2026-12-30  
**Repository:** `uthyalom-stack/solana-degen-radar`  
**Baseline:** `main` after PR #14 merge commit `77cc2c303ca6a432a2a4c8a51e4a1ea89f941038`.

## Executive finding

The project has moved beyond a schema-only foundation. The merged code now has an append-only evidence ledger, provider-attributed observations, immutable outcome-label revisions, a durable discovered-token outcome cohort, point-in-time feature snapshot storage and strict calibration gates.

PR #10 added the first historical feature reconstruction pipeline. PRs #11–#14 then completed the offline engineering layer: wallet lifecycle safety and transfer history, direct pool discovery, OHLCV history/backfill, candle-aware price-data replay, and the AI Analyst/Knowledge Base. These changes are now part of main.

**The biggest delay is no longer the architecture. It is the absence of a configured runtime and a sufficiently broad, continuously collected historical dataset.** The repository's Wrangler config still contains a placeholder D1 database ID, disables `workers.dev`, and sets the dashboard origin to localhost. There is therefore no verified production Worker/D1 environment in which to prove the scheduled ingestion, migrations, credentials or accumulated feature dataset.

## 1. Repository delivery status

| Work | Status | What is actually present |
|---|---|---|
| PR #6 — production-readiness foundation | Merged | Creator attribution, bounded funding traces, launch outcomes, opportunity assessment, provider health and paper-trading controls. |
| PR #8 — research-integrity foundation | Merged | Append-only evidence ledger, immutable outcome-label revisions, durable token cohort, horizon safeguards, liquidity sensitivity and distinct-mint calibration gates. |
| PR #9 — provider evidence ingestion | Merged | Canonical evidence writes for mint initialization, security/holder snapshots, Jupiter sellability probes, social posts/exact-mint mentions, PumpPortal events and selected on-chain interactions. |
| PR #7 | Closed/superseded | Its evidence-ledger changes were incorporated into the combined PR #8 review surface. |
| PR #10 — historical feature reconstruction | Merged | Versioned point-in-time feature reconstruction, scheduled bounded batches, protected API endpoints, creator/funding feature links, wallet activity schema fix, provider smoke workflow and research documentation. |
| PR #11 — offline readiness and wallet/provider diagnostics | Merged | Phantom account-generation safety, SOL/SPL balance reconciliation, provider configuration-vs-health semantics, and chronological portfolio snapshot replay. |
| PR #12 — wallet history pagination | Merged | Bounded pagination and retained-evidence coverage for wallet history. |
| PR #13 — wallet evidence integrity | Merged | Point-in-time wallet enrichment, exact holder-address membership and removal of low-liquidity-only rug classification. |
| PR #14 — offline engineering completion | Merged | Wallet transfer backfill, direct Raydium CPMM/CLMM and Meteora DLMM pool parsing, incremental scan cursors/retries, hourly OHLCV collection/backfill, candle-aware price-data replay, AI Analyst, local lexical Knowledge Base and mocked Phantom browser regression. |

PR #14 is merged as `77cc2c303ca6a432a2a4c8a51e4a1ea89f941038`. Its final PR-head CI run `52710386224` passed 85 tests (13 shared, 68 Worker, 4 web wallet-guard), monorepo typecheck, shared build, Worker build and web production build. The separate mocked-Phantom Playwright browser workflow `52710386208` also passed. The post-merge main-branch verification is tracked in GitHub Actions; production Cloudflare/D1 runtime checks remain intentionally unperformed.

## 2. Live provider smoke test

A separate GitHub Actions runner executed real HTTP/WebSocket checks on 29 December 2026. It did not use a deployed Worker or D1.

| Provider | Result | Interpretation |
|---|---|---|
| DEX Screener | Healthy, HTTP 200 | Latest Solana token profile endpoint returned the expected response shape. |
| GeckoTerminal | Healthy, HTTP 200 | Solana new-pools endpoint returned pool data. |
| RugCheck | Healthy, HTTP 200 | Token report returned the requested mint. |
| Solana RPC | Healthy, HTTP 200 | Public RPC health request returned successfully. No Helius key was present in the smoke environment. |
| Jupiter Quote | Healthy, HTTP 200 | A live SOL-to-USDC quote returned a positive output amount without a configured Jupiter key. This tests quote access, not an executable sell for a target token. |
| Decrypt RSS | Healthy, HTTP 200 | RSS response was parseable. Other configured/default feeds were not individually certified by this probe. |
| Reddit public JSON | Blocked, HTTP 403 | GitHub Actions egress was denied. Do not bypass Reddit access controls; use approved API access or leave the source unavailable. |
| X API | Disabled | `X_BEARER_TOKEN` was absent from the smoke-test environment. No paid/restricted X request was made. |
| Telegram bot | Disabled | `TELEGRAM_BOT_TOKEN` was absent. |
| PumpPortal WebSocket | Disabled | `PUMPPORTAL_API_KEY` was absent. |
| TikTok | Disabled by design | No approved official Research API integration is configured. |

The workflow reports six healthy, one denied and three disabled/credential-absent checks. These results prove public endpoint reachability from GitHub Actions only. They do not prove Cloudflare Worker secret configuration, provider coverage inside the Worker, or production D1 writes.

## 3. Deployment and runtime blockers

The checked-in `apps/worker/wrangler.toml` currently has:

- `database_id = "REPLACE_AFTER_CREATING_D1"` — deployment cannot bind to the intended D1 until a real database is created and this ID is set.
- `workers_dev = false` and no configured Worker route/domain in this file — no default workers.dev endpoint is enabled.
- `DASHBOARD_ORIGIN = "http://localhost:3000"` — production CORS origin is not configured.
- A PumpPortal Durable Object binding exists, but the optional provider key is not present in the smoke-test environment.
- `LIVE_TRADING_ENABLED = "false"` — keep this safeguard.

The example environment file contains blank values for admin, internal-worker, social-ingest, Telegram, Helius, PumpPortal and X credentials. That is correct for a template, but actual secret values and validity must be verified in the intended runtime. The public provider smoke workflow did not have Helius, Jupiter, Telegram, PumpPortal or X secrets.

**Required before live runtime verification:** choose/create the D1 database, apply migrations 0001–0013 in order, set the actual Worker route and dashboard origin, configure only the approved provider secrets, deploy the Worker, then call its protected environment diagnostic and provider health endpoints. Do not enable live swaps.

## 4. What historical feature reconstruction now does

PR #10 introduces `historical-token-v1`:

- Selects one deterministic primary market pair per mint and timestamp (highest observed liquidity, then stable tie-break).
- Appends stored market snapshots to the canonical ledger. Legacy rows are labelled `market_snapshot_pipeline` where the original upstream aggregator was not consistently retained.
- Reconstructs features using only evidence with both `observed_at` and any non-null `source_event_at` at or before the assessment cutoff.
- Stores market, security, route, mint-initialization, creator attribution, bounded creator funding, exact-mint social, launchpad and selected on-chain activity fields.
- Stores explicit missingness, coverage, feature-set version and exact evidence IDs.
- Runs a bounded batch on the five-minute Worker cron and exposes protected manual reconstruction and summary endpoints.
- Includes tests for late-arriving evidence, creator/funding linkage, immutable snapshots and idempotent reruns.

**Important:** this is reconstruction code, not yet a populated historical dataset. It can only build from observations already retained in D1. Since the Worker/D1 runtime is not configured, no real production feature-snapshot count or historical coverage window has been verified.

## 5. Research PDF review

The supplied `memecoin-trading-compilation.pdf` is 120 pages and contains nine source contributions: Kallias, Principia, RUGWAY, Arch, OKSI, OLEKSA, spyzer, Koop and Repeat.

### What was extracted

- **Kallias:** early token discovery, creator/deployer history, pre-launch social lead time, narrative acceleration, migration tracking and missed-runner review.
- **Principia:** a learning and safety syllabus covering wallets, bonding curves, fees, liquidity, authority/holder checks, insider behaviour, execution, slippage, MEV, sizing and exits. It is educational coverage, not evidence of a predictive edge.
- **RUGWAY:** attention and narrative catalysts, multi-role research, social confluence and stage-specific filters. The example thresholds are hypotheses, not universal rules.
- **Arch:** all 20 annotated exit charts were visually reviewed and translated into testable policy families: staged exits/principal recovery, round-number liquidity, higher-low trails, percentage trails, support breaks, lower highs, failed breakouts, volume exhaustion, wick/climax reversals, time exits, prior-range exits, invalidation stops, breakeven logic, re-entry discipline and combined plans.
- **OKSI:** holder concentration, linked-wallet hypotheses, wallet age, funding, trade-size diversity, volume/liquidity and copy-trading caveats.
- **OLEKSA:** wallet reputation and PnL reconstruction, smart-wallet cohorts, narrative regimes and staged exits. Public wallet history is not automatically complete cost basis or realised PnL.
- **spyzer:** the PDF contains a thread introduction and video reference, not the lesson transcript. A public chapter index was found for a 3.5-hour course, but lesson-level strategies, thresholds and win rates remain unreviewed. This is the outstanding source-material gap.
- **Koop:** all 20 annotated scam-pattern charts were visually reviewed and translated into evidence hypotheses: honeypot/freeze restrictions, liquidity pulls, slow rugs, bundled launches, ticker clones, fake CTOs, re-mint authority, Token-2022 taxes, paid boosts, KOL/cabal exits, fake burns, migration dumps, copy-trade traps, recycled social accounts, dust-drainer links, fake verification bots, liquidity spoofing, mutable metadata, fake LP locks and insider supply despite locked LP.
- **Repeat:** leveraged long/short product mechanics, not a token-discovery signal. Its collateral, liquidation, payout-solvency and counterparty risks are not evidence of an underlying trading edge.

### Research principles retained

- Do not hard-code author market-cap bands, fees, holder thresholds, win rates or terminal settings.
- No 2x/3x ceiling or fixed return target. Test the full downside-to-upside distribution, including total loss and large right-tail outcomes only where evidence supports them.
- Separate on-chain facts, inferences, hypotheses and unknowns.
- Shared funder, same-slot timing, chart shape, social overlap or common narrative is not proof of common beneficial ownership or fraud.
- Test entry/exit policies on point-in-time data and realistic executable costs, including failed/no-route exits.
- Preserve rugs, failed launches, delisted tokens and untradeable histories; never train only on survivors.

The detailed extraction is preserved in `docs/ai/STRATEGY_RESEARCH.md`.

## 6. Reconciliation of earlier repository audits and the master blueprint

The 21-page `Solana_Degen_Radar_Master_Blueprint_2026-12-29.pdf` describes the intended product workflow: discover, investigate, verify, contextualise, decide, simulate and learn. It also defines the target workspaces (AI Analyst, Knowledge Base, Strategy Lab, Backtesting, Paper Trading, Live Swaps, Trade Journal and Performance/Risk) and an open-source-first stack. Its repository baseline section is historical: it records main at a 9 November 2026 commit and PR #4 as open. That Git state is superseded by the current main branch and the merged PRs listed above.

The blueprint's model options (GPT-OSS via Groq or free OpenRouter models), embedding options and optional Helius tier are recommendations, not installed or verified integrations. No Groq/OpenRouter model adapter, embedding pipeline, source-ingestion knowledge base or evidence-grounded AI chat endpoint was found in the current repository. Spotify is a separate optional UI workspace; its OAuth/Premium/player flow is not part of the research evidence engine and has not been end-to-end verified.

The older November repository audits contain multiple findings that are now fixed. Current-code reconciliation:

| Earlier finding | Current state |
|---|---|
| Token-2022 TLV parser started at the wrong byte and read transfer-fee fields incorrectly | Fixed: parser uses the documented mint padding/account-type boundary and extension-specific fee offsets; tests cover extension decoding. |
| LP burn verification used placeholder addresses | Fixed: current code checks the System Program and Incinerator addresses and resolves token-account owners before counting balances. |
| D1 rate limiter had a SELECT/INSERT race and failed open on writes | Fixed for mutations: atomic upsert counters; mutation requests fail closed when D1/rate limiting is unavailable. Read-only requests still fail open. |
| Idempotency was an in-memory cache and covered only paper buys | Fixed: D1-backed reservations bind identity, endpoint and payload hash; the Worker uses the reservation for state-changing requests when an idempotency key is supplied. |
| Origin headers could pass authentication / arbitrary CORS reflection | Fixed: admin, internal and social-ingest authentication require separate configured secrets; CORS only reflects an allowed origin. |
| Paper trading ignored independent sessions and partial-exit realised PnL | Fixed in current engine: session IDs are used and realised PnL is aggregated across open positions with partial exits as well as closed positions. |
| Creator/holder snapshot methods were disconnected | Fixed: market ingestion calls creator resolution/profile persistence and holder snapshot/cluster persistence. |
| Wallet activity ingestion was absent or used the wrong column | Fixed in PR #10: bounded recent activity writes through a deterministic, idempotent helper using the actual `tx_signature` column. Coverage remains sparse. |
| Creator launch counts could be inflated by repeated scans | Repeated mint association is idempotent; PR #10 adds a regression test. |
| UI assumed six token decimals | Fixed in current UI quote flow: it requests mint decimals and converts input/output amounts using the resolved decimal count. |

Some older findings remain partially true and are listed below rather than being treated as resolved: limited wallet history, sparse supplemental transfer ingestion, incomplete SPL balance reconciliation in the live-swap UI, and wallet-account-change state cleanup.

## 7. Confirmed remaining technical gaps

### A. Runtime and data accumulation — blocking
No verified production Worker/D1 environment exists in the checked configuration. Until deployed with a real D1 and secrets, the cron cannot continuously collect provider observations or populate historical features.

### B. Historical coverage and survivorship — high priority
The launch cohort now retains all tokens known to the repository, including those awaiting market observations. It cannot include tokens the discovery pipeline never found. Current discovery still uses a bounded candidate list, one primary pair per mint and on-chain security enrichment only for the top ten liquidity-ranked candidates. Direct Raydium/Meteora pool-creation parsers are not complete; aggregator discovery and weak program-interaction clues are not equivalent to full direct pool monitoring. Historical feature reconstruction cannot invent missing past observations.

### C. Wallet history — high priority
The funding trace and wallet transaction paths remain bounded by page, wallet and transaction limits. Market-scan supplemental activity is sparse (top two holders and a small recent-signature sample). It is not complete wallet cost basis, unique trader history or a valid smart-wallet win rate.

### D. Market and execution data — high priority
The feature set currently uses persisted snapshots and bounded quote probes. It does not have complete multi-resolution OHLCV, pool reserve/depth history, transaction-level unique buyers, historical executable route/fill data, priority-fee outcomes or reliable failed-exit reconstruction. Legacy market snapshots also lack consistent upstream provider attribution.

### E. Backtesting — not research-grade
The current `BacktestService` selects at most 1,000 positive-price snapshots, joins risk only on exact timestamp matches and defaults missing momentum/risk values to 50. It is not a global chronological portfolio replay with full token cohort coverage and realistic pool-level entry/exit fills. Do not use its headline returns as evidence of a strategy edge.

### F. Social coverage
X requires a valid official API bearer token and is not an unlimited historical archive. Reddit was denied with HTTP 403 in the live smoke runner. Telegram is push/webhook-only for permitted channels; it is not broad Telegram search. TikTok is disabled pending official approval. RSS coverage depends on the actual feed list and each publisher's availability.

The current social status matrix still labels Reddit `public_json_active` when a User-Agent is configured; that is configuration presence, not proof of a successful live fetch. The smoke test's 403 shows this should be renamed to a configured/unverified state and tied to last-success health data before the dashboard can claim the source is active. Narrative extraction can identify tickers, but reliable ticker/name-to-mint resolution with collision handling and match confidence remains incomplete.

### G. Model and analyst layer — not started
No trained/calibrated model, approved probability output, walk-forward evaluation report or evidence-grounded LLM analyst is being shipped by this foundation. That is deliberate. Calibration gates remain closed until the dataset has enough distinct mints and a valid chronological split.

### H. Dashboard research experience
The current work exposes feature reconstruction endpoints and stored data contracts; a complete evidence explorer, feature timeline, source coverage dashboard and analyst interface still need to be built and validated against real D1 data. CI runs 11 shared and 43 Worker tests, typechecking and production builds; there is no root lint script or browser/Playwright end-to-end workflow, and Phantom/Jupiter signing is not exercised in CI.

## 8. What is actually delaying the project

1. **No real D1 ID / production Worker route.** This is the first hard blocker.
2. **No confirmed provider credentials in the intended runtime.** Public market/security/RPC endpoints respond, but X, Telegram and PumpPortal credentials were absent in the smoke environment.
3. **Reddit access denied.** Need approved access or mark it unavailable; do not work around the 403.
4. **No populated, measured historical feature dataset yet.** PR #10 is merged and adds the pipeline; production observations must run before coverage can be quantified.
5. **Insufficient wallet, social and execution history for strategy research.** This requires sustained collection and/or licensed/indexer data, not a larger model.
6. **Backtest/outcome methodology still needs a full chronological execution replay.** Existing backtests are not research evidence.
7. **spyzer lesson transcript remains missing.** This is a research-source gap, not a software blocker.

## 9. Recommended next order

1. PR #10 is merged and its post-merge CI passed; do not repeat the foundation work.
2. Configure a real D1 database and Worker route, apply migrations 0001–0013, and keep live trading disabled.
3. Set the dashboard origin and verify the admin environment/provider health endpoints in the deployed Worker. Correct the Reddit status matrix so configured is not reported as live/active without a successful provider observation.
4. Add approved secrets only for providers the operator actually wants to use; verify each credential without logging it. Keep Reddit unavailable until approved access works.
5. Run market/social/multi-source ingestion and historical feature reconstruction; measure feature count, distinct mints, date range, missingness, provider coverage and source freshness.
6. Improve wallet pagination/backfill and pool/transaction-level execution evidence; add direct Raydium/Meteora pool parsers and finish Phantom account-change/SPL-balance reconciliation.
7. Replace the current backtest path with chronological, liquidity-aware entry/exit replay; then extend outcome horizons and evaluate MFE/MAE, survival, no-route and failed-exit states.
8. Only after those gates, run interpretable baselines and walk-forward calibration. Keep probabilities hidden until an explicit approval report passes.
9. Add the evidence explorer and analyst UI last, grounded in the verified evidence IDs.

## Definition of “continuous learning”

A scheduled ingestion loop plus a database is not yet a continuously learning system. The loop becomes research-grade only when new observations are collected reliably, features are reconstructed without leakage, future outcomes are labelled immutably, strategies/models are evaluated chronologically against frozen baselines, and model changes are promoted only after out-of-sample review.


## 10. Offline work completed after PR #11

The wallet cross-token endpoint now supports bounded pagination: `GET /api/wallets/:address?limit=25&offset=0` returns a globally ordered page across activity, stored holder snapshots and creator-launch records. The API validates limit (1–100) and offset (0–100,000); the response includes `hasMore`, `nextOffset`, and retained-record counts per evidence source. It no longer applies separate small hard limits to each evidence family before combining results. This remains a view of retained database evidence, not complete chain history. Holder membership is only as complete as stored top-holder snapshots, and offset pages can shift when new records arrive between requests.

This change does not backfill chain history or add SPL transfer ingestion, direct Raydium/Meteora pool parsing, OHLCV/reserve history, executable fills or calibrated models. Those require verified source data, provider access and/or runtime collection. No parser layouts or strategy thresholds were fabricated to make those gaps appear complete.
