# AI-1 Repository and Ingestion Audit

**Audit date:** 2026-12-29  
**Audited baseline:** `main` at `c26adc370f1408e0effd0c5a29a168f058543fac`  
**Scope:** source-to-Worker-to-D1 mapping and research-readiness review. This is a code/schema audit, not a live D1 data-quality or production deployment verification.

## Executive finding

The repository already has useful collection and evidence primitives. AI-1 should extend them with a canonical, versioned evidence ledger and immutable point-in-time assessments rather than create a second discovery pipeline.

The current platform is **not yet a reliable historical research dataset**. Its largest gaps are missing ingestion-time/source-quality metadata, incomplete wallet transaction ingestion, creator-history counters that can inflate during repeated scans, sparse/selection-biased token snapshots, and a backtest path that is not suitable for research-grade conclusions.

## 1. Current collection and ingestion map

### Market and on-chain sources

| Source | Code path | Current behaviour | Stored destination / limitations |
|---|---|---|---|
| DexScreener | `apps/worker/src/discovery/dexscreener.ts`, `apps/worker/src/index.ts:runMarketScan` | Latest token profiles, boosts and pair lookups for candidate mints. Chooses one highest-liquidity pair per mint. | `tokens`, `token_snapshots`, `risk_assessments`, `discovery_evidence`. Only up to 40 candidates are considered per scan; on-chain security/holder/sellability checks run only for the first 10 liquidity-ranked pairs. |
| Solana RPC / Helius | `apps/worker/src/discovery/solana-rpc.ts` | Recent mint initializations and on-demand mint security, holders, owner resolution, signatures and parsed transactions. Helius is optional; public RPC is fallback. | Token metadata and evidence, holder snapshots and partial wallet history. RPC pagination/backfill and historical completeness are not established by this audit. |
| PumpPortal | `apps/worker/src/pumpportal.ts`, `apps/worker/src/discovery/pumpfun.ts` | Optional Durable Object WebSocket subscribes to new-token and migration events only. API key is optional. | `pumpportal_events`, `tokens`, then `launchpad_observations`. No paid per-token trade stream is subscribed to. |
| Configured Solana programs / Jito hints | `apps/worker/src/discovery/multi-source.ts` | Optional program IDs and tip accounts add weak discovery evidence. A tip is explicitly not proof of bundle membership. | `discovery_evidence`, `bundle_observations` where applicable. Requires configuration and further verification of coverage. |
| Jupiter route/sellability | `apps/worker/src/discovery/solana-rpc.ts`, trading services | Route/sellability checks and execution quotes/simulation. | `route_observations` schema exists; verify all paths persist outcomes consistently before using it as historical sellability evidence. |

### Social and narrative sources

| Source | Code path | Current behaviour | Stored destination / limitations |
|---|---|---|---|
| X | `apps/worker/src/adapters/x.ts` | Official X API v2 recent search only; up to five query lanes, up to 10 tweets per lane, default lanes or configured queries/tracked accounts. D1 cooldown defaults to 15 minutes. No unofficial scraping. | `social_events`, `x_social_accounts`, `x_mint_mentions`, `x_engagement_snapshots`, plus weak `discovery_evidence`. Requires `X_BEARER_TOKEN`; public recent search is not a complete historical archive. |
| Reddit | `apps/worker/src/adapters/reddit.ts` | Public JSON adapter. | `social_events` and narrative signals. Actual coverage depends on adapter query limits and availability. |
| RSS/news | `apps/worker/src/adapters/rss.ts` | Configured/default RSS feeds. | `social_events` and narrative signals. Feed set and source quality need explicit registry metadata. |
| Telegram | `apps/worker/src/adapters/telegram.ts`, Worker webhook | Push/webhook ingestion; scheduled adapter itself returns no observations. Optional channel allowlist. | `social_events`, narrative signals. Only configured webhook channels are observed; this is not broad Telegram search. |
| TikTok | `apps/worker/src/adapters/tiktok.ts` | Disabled pending approved official Research API access; adapter returns no observations. | No active native collection. External pushes may use protected social-ingest endpoint. |
| Generic social ingest | `apps/worker/src/index.ts` | Protected `POST /api/social/ingest`; Telegram webhook uses the same ingestion function. | `social_events` and derived X/narrative rows. Input is external/untrusted and needs schema validation/source authentication. |

### Scheduling and entry points

- Worker cron is configured every five minutes in `apps/worker/wrangler.toml`.
- Scheduled handler runs `runMarketScan`, `runSocialScan`, `runMultiSourceDiscovery`, and pending alert delivery.
- Protected `POST /api/scan` runs market scan plus multi-source discovery; `POST /api/social/scan` runs social ingestion; `POST /api/breakouts/scan` runs breakout scanning.
- The X adapter has its own D1 cooldown to avoid calling X on every five-minute cron.
- Provider health is exposed by `GET /api/providers`; operational status is also recorded in `scanner_runs` and selected source-status rows.

## 2. Existing D1 evidence and history tables

The repository contains migrations `0001`–`0009`. The following table families are relevant:

| Family | Tables | What is retained |
|---|---|---|
| Token identity and market history | `tokens`, `token_snapshots`, `liquidity_observations` | Mint identity/metadata and observed price, liquidity, volume, market cap/FDV, momentum and raw pair payloads. |
| Risk and discovery provenance | `risk_assessments`, `discovery_candidates`, `discovery_evidence`, `discovery_source_status` | Timestamped heuristic risk results; source-attributed evidence with confidence, source ID, hash and payload; candidate aggregates and selected source health. |
| Launch lifecycle | `pumpportal_events`, `launchpad_observations`, `program_activity_cursors`, `bundle_observations` | Launch/migration events, optional program cursors and bundle-related observations. |
| Holder and wallet graph | `holder_snapshots`, `wallets`, `wallet_activities`, `wallet_relationships`, `wallet_observations` | Top-holder snapshots, wallet directory, partial activities and inferred relationship edges with evidence JSON. |
| Creator history | `creators`, `creator_tokens` | Creator aggregates and creator-to-mint associations. |
| Social and narrative | `social_events`, `narratives`, `narrative_signals`, `token_narratives`, `emerging_narratives` | Source posts, heuristic narrative clusters, captured mention/engagement summaries and token associations. |
| X-specific | `x_mint_mentions`, `x_social_accounts`, `x_engagement_snapshots`, `x_search_schedule` | Exact-mint public post mentions, observed author metadata, engagement snapshots and request cooldown. |
| Execution and strategy history | `paper_positions`, `paper_trades`, `live_transactions`, `backtest_runs`, `backtest_trades`, `survival_predictions`, `route_observations` | Paper/live execution records, basic backtest summaries, a survival-prediction history schema and route observations. These are not automatically a complete token outcome dataset. |

### What is good and reusable

- `discovery_evidence` is source-attributed, append-only by convention, includes a content hash, observed time and explicit confidence class.
- `token_snapshots`, `holder_snapshots`, `risk_assessments` and X engagement snapshots already establish the beginnings of time-series capture.
- The schema separates raw social events from derived narratives and exact-mint X mentions.
- Unknown/unavailable values are represented in parts of the risk contract; this is a useful foundation for coverage-aware assessments.
- Existing creator, wallet, launchpad and liquidity tables can be reused if their write paths and semantics are corrected.

## 3. Confirmed research-readiness defects and limitations

### A. Wallet activity write/schema mismatch — high priority

Migration `0004_wallet_intelligence_and_backtesting.sql` defines `wallet_activities.tx_signature`. The market-scan write in `apps/worker/src/index.ts` inserts into a column named `signature`. The insert is inside a catch-all block that suppresses the error. Unless the deployed schema has an untracked compatibility column, this path will fail silently and the intended wallet activity rows will not be stored.

**AI-1 action:** correct the write to the canonical `tx_signature` column, add an integration test against the migrated schema, and ensure ingestion failures are counted/observable rather than swallowed.

### B. Creator launch counter can inflate on repeated scans — high priority

`recordCreatorLaunch` increments `creators.total_tokens_created` whenever called for an existing creator. The market scan can call it again for the same creator/mint on later scans. Although `creator_tokens` has a unique creator/mint key, the aggregate increment is not conditional on a newly inserted association. This can count repeated observations as additional launches and distort creator history.

Additionally, the current reputation calculation uses stored rug/success counters, but this audit did not find a complete outcome-labeling pipeline that updates those counters from verified token outcomes.

**AI-1 action:** make creator-to-mint insertion idempotent and update aggregates only when a new association is inserted; separate observed launch count from outcome-labelled success/failure counts; preserve evidence and assessment time.

### C. Wallet coverage is very sparse — high priority

The current market scan inspects at most the first three resolved holders and requests only two recent signatures per holder. It does not constitute a full wallet transaction history or a reliable cost-basis reconstruction. Exceptions are swallowed. Wallet relationship edges and co-holding must remain inferences with explicit evidence and alternative explanations.

**AI-1 action:** track pagination/backfill cursors, transaction coverage windows, decoder coverage, last successful sync, missing ranges and per-wallet ingestion errors. Do not calculate trader skill or PnL from this partial sample.

### D. Snapshot population is selection-biased — high priority

Market snapshots are written for tokens that make it into the current discovery candidate list and have a DEX pair response. Security/holder checks are restricted to the top 10 liquidity-ranked pairs. The candidate list is capped at 40 and the pipeline chooses the highest-liquidity pair per mint. This is useful for live radar but does not capture every launched token or preserve a complete cohort of dead, failed, never-migrated and untradeable launches.

**AI-1 action:** preserve every discovered mint in a cohort registry with first-seen source/time and lifecycle state, even when no pair or quote exists. Record explicit unavailable/no-route/failed states and sampling coverage. Do not interpret absence of a snapshot as survival or safety.

### E. Provenance lacks a consistent two-clock model — high priority

Several records store `observed_at`, but there is no common contract that always distinguishes source event time from our ingestion/capture time. For example, social `observed_at` is normalised from the post creation timestamp, while X engagement snapshots separately record capture time. Market snapshots use Worker observation time. These meanings are not consistent across all source families.

**AI-1 action:** canonical evidence fields must include `source_event_at` (nullable), `observed_at` (when our system observed/fetched it), `ingested_at` (when persisted), source/provider, source record ID, payload hash, parser/decoder version, schema version, quality, freshness and explicit missingness. Never overwrite original source timestamps.

### F. Assessment rows are not fully reproducible — high priority

`risk_assessments` stores time, score, flags, unknowns and evidence JSON, but no explicit engine/model version, feature-set version, source snapshot IDs or canonical assessment ID. Current risk and momentum scores are deterministic heuristics, not calibrated probabilities. The survival function uses hand-authored baseline percentages and adjustments; the presence of a `survival_predictions` table does not make those estimates empirically calibrated.

**AI-1 action:** immutable assessment snapshots must pin exact evidence IDs, feature values, engine/model version, configuration, coverage/freshness, and output status. Label heuristic outputs as heuristic; do not display them as probability estimates.

### G. Current backtest is not research-grade — high priority

`BacktestService.executeBacktest` loads at most 1,000 positive-price snapshots and joins risk only where assessment time exactly equals snapshot time. Missing momentum/risk are converted to neutral-looking defaults. The shared simulation processes each mint's history separately while sharing cash, rather than replaying all candidate events in one global chronological portfolio timeline. The simulation does not retain MFE/MAE, full forward outcome distributions, token cohorts that never produced a positive-price snapshot, or reliable executable exit depth at each horizon.

**AI-1 action:** do not use current backtest results to validate trader strategies. AI-2 must build a separate point-in-time outcome lab and chronological replay harness with realistic liquidity, fills, costs, failures and delisted/untradeable cohorts.

### H. Heuristic defaults can disguise missing evidence

The shared scoring code defaults missing price change, volume, liquidity and transaction counts to zero in momentum scoring, and defaults buy ratio to 50 when transaction counts are absent. Breakout detection substitutes half of current volume when previous volume is absent, manufacturing a 100% acceleration baseline. Backtest service similarly defaults missing momentum/risk to 50.

**AI-1 action:** preserve nulls and missingness indicators. A signal requiring a baseline must return unknown/insufficient evidence when that baseline is absent. Never synthesize a prior observation from the current value.

### I. Source coverage and status are incomplete

Provider health endpoints exist, but `discovery_source_status` is not a complete, standardised health ledger for all source adapters and ingestion jobs. X, PumpPortal and configured program monitoring have special cooldown/status handling; Telegram is push-based; TikTok is disabled. A configured provider or successful HTTP response is not proof that expected data coverage was achieved.

**AI-1 action:** persist per-run source attempts, successful fetch time, event time range, records fetched/inserted/deduplicated/rejected, cursor, latency, rate-limit state, error class and coverage estimate. Keep disabled, unavailable and zero-results distinct.

## 4. AI-1 target design

AI-1 should be a **minimal additive foundation**, not a new model or a wholesale rewrite.

### Canonical evidence record

Every normalized evidence item should support:

- Stable evidence ID and entity reference (mint, wallet, creator, pool, social author, narrative).
- Evidence family/type and source/provider.
- Source record ID / transaction signature / URL where available.
- Source event time, system observed time and ingestion time as separate fields.
- Raw payload reference or immutable payload hash; avoid duplicating large raw blobs unnecessarily.
- Normalized payload with schema version and parser/decoder version.
- Confidence/quality class plus explicit reason and evidence basis.
- Freshness/coverage state and explicit missingness; no silent zero defaults.
- Idempotency key and deduplication semantics.
- Links to the exact assessment and feature snapshot that consumed it.

### Immutable point-in-time assessment

An assessment should pin:
- Mint and assessment timestamp.
- Evidence IDs and source time cut-off.
- Feature-set version and exact feature values, including missingness.
- Risk/signal engine version and configuration hash.
- Source coverage and freshness summary.
- Decision status: `investigate`, `watch`, `candidate`, `avoid`, `insufficient_evidence`, or `no_trade`.
- Fact / inference / hypothesis / unknown separation and reasoned invalidation conditions.

### Build sequence

1. **Schema and write-path reconciliation:** verify migrations and runtime writes against one canonical schema; fix the wallet activity column mismatch and creator aggregate idempotency.
2. **Source inventory/health contract:** standardise source run metadata and coverage without pretending disabled providers are active.
3. **Evidence ledger:** add append-only canonical evidence records or a compatible versioned extension to `discovery_evidence`; retain raw source references and two-clock timestamps.
4. **Assessment ledger:** persist immutable point-in-time feature and assessment snapshots linked to exact evidence.
5. **Backfill/coverage diagnostics:** report what can and cannot be reconstructed from existing D1 data; do not fabricate historical observations.
6. **Tests:** migration integration tests, duplicate ingestion/idempotency tests, source timestamp tests, missingness tests, creator repeat-scan tests and wallet transaction write tests.

## 5. Concurrency and OpenHands boundary

At audit time, GitHub showed PR #5 as the only open PR. No OpenHands PR was visible, so the agent's current local working state cannot be verified from GitHub.

A separate branch named `fix/deployment-api-and-dashboard-ui` exists and is **135 commits ahead / 1 behind** main with changes overlapping `apps/worker/src/index.ts`, X adapter, Solana RPC, multi-source discovery and migrations. Its ownership and current status are not established here. It is not treated as OpenHands work and must not be merged, rebased or modified as part of AI-1 without checking with the user/agent.

Our AI branch remains `feat/proprietary-intelligence-foundation`. This audit document is documentation-only. Before any AI-1 code change, compare the latest OpenHands branch/PR and current main, then isolate schema/write changes to avoid simultaneous edits.

## 6. Explicit non-claims

This audit does not establish:
- Which migrations have actually been applied to production D1.
- Whether current production secrets/providers are configured or returning complete data.
- The quantity, continuity or retention duration of real token snapshots.
- Full wallet transaction decoding or reliable realised wallet PnL.
- A statistically valid survival, momentum, risk or creator-skill model.
- A validated strategy edge or expected return.

Those require live D1 inspection, source coverage reports, and replay tests. Until then, the existing scores are heuristics and the dataset is a partial observation sample.
