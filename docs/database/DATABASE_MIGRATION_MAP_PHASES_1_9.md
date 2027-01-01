# Database Migration Map — Phases 1–9

**Status:** Audit / proposed target architecture only. No Supabase or Turso database has been provisioned. No production schema or data has been moved.
**Repository snapshot audited:** `bd0a98e79eb85c928a230ff1bc379e308cfef542` on `phase-2/scanner-market-data-engine`; PR #32 remains open against `main`.
**Current production database:** Cloudflare D1, database `solana-degen-radar`.

## Executive decision

A Supabase + Turso split is technically feasible, but **Turso Free is not automatically sufficient**. Its current Free allowance is 500 million rows read/month, 10 million rows written/month and 5 GB storage. At a hypothetical 60 million reads/day, that is 1.8 billion/month, 3.6 times the Free read allowance. The application's D1 counters cannot be translated one-for-one into Turso counters; the same query must be benchmarked using Turso's accounting.

The proposed ownership boundary is:

- **Supabase = authoritative transactional/core store:** token identity, user/session state, paper and live trade ledgers, AI decisions, canonical evidence references, outcome labels, settings and operational control state.
- **Turso = high-volume observation store:** market snapshots, raw stream events, OHLCV, social and on-chain observations, historical wallet/holder activity, discovery evidence and scanner cursors that advance those streams.
- **Cloudflare KV/Durable Objects = ephemeral edge controls:** rate-limit counters and connection/session coordination. Cloudflare Workers remain the application runtime. R2 is a candidate for bulky raw evidence payloads and off-site exports.

This boundary intentionally avoids cross-database foreign keys. The canonical identifiers are token mint, wallet address, event ID, pool address, and immutable evidence ID.


## Corrected hot-path allocation: Supabase is the operational database

This section supersedes any interpretation that all market-related tables should automatically be placed in Turso. **Supabase is the primary operational database for frequent application reads and writes.** Supabase Free includes unlimited API requests and does not meter individual row reads/writes like D1 or Turso. It is still constrained by a 500 MB database quota, shared Nano compute (up to 0.5 GB RAM), and 5 GB egress, so frequent queries must remain indexed, bounded and compact. See the official plan details: https://supabase.com/pricing and https://supabase.com/docs/guides/platform/compute-and-disk.

The correct separation is by *access pattern and retention*, not simply by data subject:

- **Supabase:** core records plus the latest/current/decision-facing projection of market, social, liquidity, holder, wallet, narrative and scanner state. These are the records the dashboard, scanner and AI repeatedly read or update. Hot operational queues and counters also stay here unless their cursor must commit atomically with a raw event batch in Turso.
- **Turso:** append-only/high-volume raw observations and historical time series whose full history would consume Supabase's 500 MB. Turso is the archive/observation store, not the default home for every live market read. Its Free plan currently has 5 GB storage, 500m rows read/month and 10m rows written/month: https://turso.tech/pricing.
- **Dual representation:** keep a compact current projection in Supabase and the detailed history in Turso. Update the Supabase projection from a durable, idempotent ingestion/outbox flow. The two copies are not independently authoritative: Turso holds observation history; Supabase holds the current operational projection and canonical decision/transaction record.

### Required Supabase current-state projections

These are proposed additions (not existing migration tables yet). They avoid repeated scans or cross-database joins for hot dashboard/scanner/AI paths:

| Proposed Supabase table | Source/history retained in Turso | Purpose |
|---|---|---|
| `token_current_market_state` | `token_snapshots` | One latest validated price, market cap, liquidity, volume, source and freshness row per mint. |
| `token_current_liquidity` | `liquidity_observations` | Latest pool/liquidity and buy/sell activity used by candidate ranking. |
| `token_current_social_state` | `social_events`, `x_mint_mentions`, `x_engagement_snapshots` | Compact latest mention velocity, engagement and source convergence. |
| `narrative_current_metrics` | `narrative_signals`, `emerging_narratives` history | Current narrative momentum and evidence counts. |
| `token_current_holder_state` | `holder_snapshots` | Latest concentration/top-holder summary. |
| `wallet_current_intelligence` | `wallet_activities`, transfer observations and funding edges | Latest wallet activity/reputation/funding-risk summary. |
| `pool_current_market_state` | `pool_ohlcv_candles`, route observations | Latest candle/route/liquidity summary needed by the UI and decision engine. |
| `discovery_current_evidence` | `discovery_evidence` | Bounded current evidence per mint/source; full raw evidence remains archived. |

These projections must be updated in batches, not one query per mint. A dashboard request should read a bounded Supabase projection and must not issue a cross-database N+1 lookup into Turso. If the projection is stale or missing, show an explicit stale/unknown state and schedule refresh; do not silently fetch unbounded history synchronously.

### What this means for usage estimates

The Dec 31 D1 workload is evidence of query and ingestion volume, not a prediction of Supabase row-read charges. Supabase does not charge per row read/write or per API request within its Free plan. The migration benchmark must instead measure Postgres CPU/query latency, connection/concurrency behaviour, 500 MB database growth, and 5 GB monthly egress. Turso benchmark must measure its own 500m monthly row-read and 10m row-write counters for raw-history queries and writes. The target is to keep most interactive reads and routine state mutations on Supabase while making Turso queries bounded and relatively infrequent (history, replay, analytics windows, backfill).

## Production usage evidence

Cloudflare D1 Insights was queried read-only for database `solana-degen-radar`.

| UTC window | Rows read | Rows written | Queries |
|---|---:|---:|---:|
| 2026-12-30 | 6,208,624 | 234,820 | 109,040 |
| 2026-12-31 | 12,600,801 | 235,186 | 89,166 |
| Two active days combined | 18,809,425 | 470,006 | 198,206 |

The Dec 31 workload, if repeated for 30 days, would be approximately **378 million D1 rows-read units and 7.06 million D1 rows-written units/month**. This is a simple workload extrapolation, not a forecast and not a Turso-equivalent count. The 60m/day scenario in the project discussion would be 1.8b/month and would exceed Turso Free if its own counter reached that level.

Top Dec 31 D1 read-query shapes:

| Query shape | Executions | D1 rows read |
|---|---:|---:|
| Token list with correlated latest-snapshot lookup | 469 | 9,253,534 |
| Pool selection using tokens-first correlated snapshot/cursor lookups | 308 | 5,780,549 |
| Full count of `tokens WHERE source='solana_rpc'` | 155 | 1,657,990 |
| PumpPortal 7-day mint aggregation | 52 | 1,228,968 |
| Point-in-time snapshot candidate selection | 233 | 947,882 |

The first two are the dominant confirmed read hotspots. The pool-selection query is present on `main` in `apps/worker/src/discovery/market-history.ts`; the Phase 2 PR replaces it with a small cursor queue and a bounded recent-snapshot window. PR #32 also describes bounded PumpPortal aggregation, shared social-event windows, and capped raw-RPC candidate selection. Those changes are on the development branch, not production `main`. **One important gap remains even on the development branch:** the dashboard's latest-token query in `apps/worker/src/index.ts` still uses a correlated latest-`token_snapshots` subquery per token, and the production insights show a similarly expensive token-list shape. The pool selector fix alone is not enough. Before cutover, replace the remaining correlated snapshot/risk lookups with bounded batch reads or a maintained latest-observation projection. Moving the same inefficient SQL to Turso would merely move the quota problem.

High write activity on Dec 31 included approximately 18,794 PumpPortal event insert attempts, 18,496 token upsert attempts, 5,893 canonical evidence insert attempts, 2,783 discovery-evidence insert attempts, 760 point-in-time feature snapshot inserts and 456 token snapshot upserts. D1's `rows_written` metric includes storage/index work and must not be treated as a literal count of distinct application records.

Cloudflare reported a current D1 file size of **178,221,056 bytes (~170 MiB)** and 76 tables in its database metadata. The D1 Studio row-count/table-inventory query was blocked by the exhausted Free daily row-read allowance. Therefore per-table row counts and per-table byte sizes are not yet verified. The file size is a current snapshot, not a measured growth rate. The database metadata says it was created on 2026-12-30; if it began nearly empty, 178 MB over roughly 2.35 days would imply a crude run-rate near 76 MB/day (~2.3 GB/30 days). That is only a conditional stress-test estimate: an initial import or unknown starting contents would invalidate it, and no historical file-size series was available.

## Table-by-table target placement

The inspected development-branch migrations define 78 application tables. The production schema export contains 75 application tables plus the `d1_migrations` ledger. Production has applied migrations 0001–0022 only; migrations 0023–0027 are not applied. The missing application tables introduced by those migrations are `operational_errors` (0023), `token_narrative_assessments` (0025) and `ai_decision_assessments` (0026); 0024 adds indexes and 0027 alters `live_transactions`. The table placement below maps the full development-branch schema and is a target proposal; it does not imply that a migration has happened.

| Table | Migration / phase | Target | Role and consistency note |
|---|---|---|---|
| `social_events` | 0001 / P1 | **Turso** | Raw public social posts and metrics; append-only observation history. |
| `narratives` | 0001 / P1 | **Supabase** | Canonical narrative definitions and current status. |
| `narrative_signals` | 0001 / P1 | **Turso** | Time-series mention and engagement aggregates. |
| `tokens` | 0001 / P1 | **Supabase** | Canonical token identity and curated metadata; mint is the stable cross-store key. |
| `token_snapshots` | 0001 / P1 | **Turso** | High-volume price/liquidity/volume observations; queried in bounded batches by mint. |
| `token_narratives` | 0001 / P1 | **Supabase** | Current token-to-narrative association used by decision/UI. |
| `risk_assessments` | 0001, 0010 / P1,P4 | **Supabase** | Versioned risk outputs; retain with token identity and assessment history. |
| `wallet_observations` | 0001 / P1 | **Turso** | Raw wallet observations; no cross-database FK to canonical wallets. |
| `alerts` | 0001 / P1 | **Supabase** | Alert fingerprint and delivery state must update atomically. |
| `paper_portfolios` | 0001,0002,0003 / P1,P6-7 | **Supabase** | Cash balance and operation idempotency are part of the paper ledger. |
| `paper_positions` | 0001,0002,0005 / P1,P6-7 | **Supabase** | Position quantity, cost basis, close state and session linkage. |
| `paper_trades` | 0001,0002,0005,0010 / P1,P6-7 | **Supabase** | Immutable trade ledger; must commit with cash and position mutations. |
| `scanner_runs` | 0001,0024 / P1,P2 | **Supabase** | Atomic scanner reservation and operational run state. |
| `pumpportal_events` | 0001 / P1 | **Turso** | High-volume raw launch/migration stream; durable ingestion queue. |
| `provider_statuses` | 0003 / P1 | **Supabase** | Small current provider-health/control-plane state. |
| `creators` | 0004 / P1,P4 | **Supabase** | Canonical creator profile and derived reputation summary. |
| `creator_tokens` | 0004 / P1,P4 | **Supabase** | Creator-to-token relationship; keep with creator and token core records. |
| `wallets` | 0004 / P1,P4 | **Supabase** | Canonical wallet directory and reputation summary. |
| `wallet_relationships` | 0004 / P1,P4 | **Supabase** | Derived relationship graph used by decisions; keep summary with wallet profiles. |
| `wallet_activities` | 0004 / P1,P4 | **Turso** | High-volume per-wallet activity history; mint/address keys only. |
| `holder_snapshots` | 0004 / P1,P4 | **Turso** | Historical holder concentration and top-holder observations. |
| `breakout_signals` | 0004 / P1,P3 | **Supabase** | Current actionable breakout state used by dashboard/alerts; archive expired signal history to Turso. |
| `paper_sessions` | 0004,0005 / P1,P6-7 | **Supabase** | Session cash and lifecycle are transactionally coupled to paper trades. |
| `live_transactions` | 0004,0027 / P1,P6-7 | **Supabase** | Submitted/confirming/confirmed/failed/expired state and fee reconciliation. |
| `backtest_runs` | 0004 / P1,P6-7 | **Supabase** | User-created backtest run configuration and result summary. |
| `backtest_trades` | 0004 / P1,P6-7 | **Supabase** | Child records must remain consistent with backtest run. |
| `idempotency_keys` | 0005 / P1,P6-7 | **Supabase** | Persisted API replay responses; keep near protected transactional operations. |
| `idempotency_reservations` | 0006 / P1,P6-7 | **Supabase** | Pending/completed/failed request reservation; must serialize duplicate trade requests. |
| `rate_limits` | 0006 / P1 | **Cloudflare KV/DO** | Ephemeral counters with TTL; avoid spending relational DB reads/writes on request throttling. |
| `pnl_cards` | 0006,0022 / P1,P8 | **Supabase** | Public card source IDs and verification digest must match source ledger. |
| `survival_predictions` | 0006 / P1,P3 | **Supabase** | Latest per-token prediction and decision-facing state; archive superseded prediction history to Turso. |
| `discovery_candidates` | 0007 / P2 | **Supabase** | Hot operational candidate queue read and updated by scanner, dashboard and decision flows; bounded/TTL cleanup. |
| `discovery_evidence` | 0007 / P2-P4 | **Turso** | Source-specific discovery observations; canonical decision evidence is separately persisted in Supabase. |
| `discovery_source_status` | 0007 / P2 | **Supabase** | Small current source status used by scanner diagnostics. |
| `liquidity_observations` | 0007 / P2-P3 | **Turso** | Time-series liquidity/volume/buy-sell observations. |
| `bridge_flow_observations` | 0007 / P2-P4 | **Turso** | Raw cross-chain flow observations. |
| `launchpad_observations` | 0007 / P2-P3 | **Turso** | Launchpad event history; stable mint/event keys. |
| `bundle_observations` | 0007 / P2-P4 | **Turso** | Bundle/tip/wallet evidence observations. |
| `route_observations` | 0007 / P2,P6-7 | **Turso** | Historical quote/route availability and price impact. |
| `token_media_fingerprints` | 0007 / P2-P3 | **Supabase** | Current fingerprint/dedup state consulted during token processing; old media observations can be archived to Turso. |
| `developer_signals` | 0007 / P2-P4 | **Supabase** | Compact current developer/domain risk signals used by decision scoring; raw source history belongs in Turso. |
| `program_activity_cursors` | 0007 / P2 | **Turso** | Cursor must commit with the on-chain observation stream it advances. |
| `emerging_narratives` | 0007 / P2-P3 | **Supabase** | Current trending narrative terms and velocity used by discovery/dashboard; archive time-series observations in Turso. |
| `performance_activity` | 0008 / P6-7 | **Supabase** | Session-level user activity and streak ledger. |
| `trade_journal_entries` | 0008 / P6-7 | **Supabase** | User-authored trade thesis, notes and lessons. |
| `portfolio_risk_settings` | 0008 / P6-7 | **Supabase** | Risk settings read and enforced alongside paper portfolio operations. |
| `portfolio_risk_events` | 0008 / P6-7 | **Supabase** | Auditable user/session risk events. |
| `strategy_templates` | 0008 / P6-7 | **Supabase** | User strategy configuration and versionable settings. |
| `x_mint_mentions` | 0009 / P2-P3 | **Turso** | High-volume post/token mention history. |
| `x_social_accounts` | 0009 / P2-P4 | **Supabase** | Canonical social account profile/reputation summary. |
| `x_engagement_snapshots` | 0009 / P2-P3 | **Turso** | Engagement time series per post. |
| `x_search_schedule` | 0009 / P2 | **Supabase** | Hot scanner scheduling/cooldown state; raw X post and engagement history remains in Turso. |
| `address_labels` | 0010 / P4 | **Supabase** | Operator-reviewed canonical address labels and confidence. |
| `wallet_funding_edges` | 0010 / P4 | **Turso** | Raw funding-transfer graph edges; large append-only chain observation history. |
| `creator_launch_outcomes` | 0010 / P4 | **Supabase** | Derived creator/token outcome summary used in assessments. |
| `opportunity_assessments` | 0010 / P3-P4 | **Supabase** | Immutable/versioned opportunity decisions and evidence hash. |
| `outcome_labels` | 0010,0013 / P3-P4 | **Supabase** | Latest outcome projection used for model evaluation. |
| `provider_health_history` | 0010 / P2 | **Supabase** | Bounded operational provider-health history. |
| `evidence_events` | 0012 / P3-P4 | **Supabase** | Canonical immutable evidence ledger; compact metadata/hash in Postgres, bulky payloads externalised to R2. |
| `assessment_evidence` | 0012 / P4 | **Supabase** | Must commit with assessment and canonical evidence IDs; no cross-database FK. |
| `point_in_time_feature_snapshots` | 0012 / P3-P4 | **Supabase** | Immutable feature set and cutoff used to reproduce a decision. |
| `outcome_cohort_tokens` | 0013 / P3-P4 | **Supabase** | Durable outcome-research cohort state. |
| `outcome_cohort_cursors` | 0013 / P3-P4 | **Supabase** | Must advance atomically with completed outcome batches. |
| `outcome_label_revisions` | 0013 / P3-P4 | **Supabase** | Append-only versioned labels and supersession chain. |
| `calibration_reports` | 0013 / P4 | **Supabase** | Approval gate and model-calibration audit record. |
| `pool_creation_events` | 0014 / P2 | **Turso** | On-chain pool-init event history. |
| `pool_ohlcv_candles` | 0015 / P2 | **Turso** | Largest expected historical time-series table; partition/retention by pool/timeframe. |
| `wallet_token_transfer_observations` | 0016 / P4 | **Turso** | Raw SPL transfer/net-delta history. |
| `wallet_native_transfer_observations` | 0016 / P4 | **Turso** | Raw native SOL transfer history. |
| `knowledge_documents` | 0017 / P4 | **Turso** | Document metadata kept with its chunks to preserve ingestion consistency. |
| `knowledge_chunks` | 0017 / P4 | **Turso** | Potentially large searchable text corpus; keep document/chunk writes local to one DB. |
| `pool_ohlcv_backfill_cursors` | 0018 / P2 | **Turso** | Cursor state must commit with candle ingestion progress. |
| `pool_creation_scan_cursors` | 0019 / P2 | **Turso** | Cursor state must commit with processed program signatures. |
| `pool_creation_scan_failures` | 0020 / P2 | **Turso** | Retry/dead-letter state for pool scan signatures. |
| `ai_usage_daily` | 0021 / P4 | **Supabase** | Daily AI budget counter; atomic increment and decision accounting. |
| `operational_errors` | 0023 / P2 | **Supabase** | Bounded 30-day operational error records; consider log/R2 export for bulky stacks. |
| `token_narrative_assessments` | 0025 / P3 | **Supabase** | Latest narrative research result and evidence summary. |
| `ai_decision_assessments` | 0026 / P4 | **Supabase** | Immutable AI decision result; commit with evidence links and feature snapshot. |

**Placement totals after the hot-path correction:** 51 Supabase, 26 Turso, 1 Cloudflare KV/Durable Objects (78 existing tables). The eight proposed projection tables above are additional schema work and are not included in these counts.

## Transactional consistency boundaries

These groups must remain inside one database transaction on Supabase:

1. **Paper trading:** `paper_sessions`, `paper_portfolios`, `paper_positions`, `paper_trades`, plus the operation/idempotency reservation. A buy/sell must not change cash without its matching trade and position mutation. The current D1 implementation uses `db.batch([...])` for these mutations; the Supabase implementation must use a real Postgres transaction and retain uniqueness/idempotency constraints.
2. **Live transaction lifecycle:** `live_transactions` status, wallet identity, blockhash expiry, confirmed slot and network-fee fields. Status changes are idempotent. No live transaction is enabled by this migration plan.
3. **PnL verification:** `pnl_cards` must reference a source position and exact trade IDs/digest from the same Supabase ledger. Public verification recomputes the digest against the ledger; do not move only one side.
4. **Canonical decision evidence:** `evidence_events`, `assessment_evidence`, `point_in_time_feature_snapshots`, `opportunity_assessments`, `ai_decision_assessments`, and relevant risk/narrative assessments. The immutable assessment must persist its evidence IDs, source cutoff and hashes together.
5. **Outcome research:** `outcome_cohort_tokens`, `outcome_cohort_cursors`, `outcome_label_revisions`, and the latest `outcome_labels` projection. Cursor advancement and inserted revisions must commit atomically in Supabase.
6. **Backtests and calibration:** each `backtest_run` and its `backtest_trades`; each calibration report and its approval state.

Market snapshots in Turso are read inputs, not part of a paper-trade transaction. A paper trade should record the exact market snapshot ID, observed timestamp and price used. The compact latest market projection is read from Supabase; the full snapshot history remains in Turso. Enforce freshness immediately before the Supabase transaction; if the market read is unavailable or stale, fail closed rather than substituting zero or an old price.

## Cross-database contracts

- `tokens.mint` in Supabase is the canonical identity. Turso market/observation tables store the mint as a plain key; no foreign key can span the two databases.
- No direct SQL join can cross Supabase and Turso. The Worker must bulk-fetch a bounded set from each database and join in application memory. Never implement a per-token N+1 query.
- Each Turso observation has a deterministic ID/idempotency key, provider, source timestamp, observed timestamp and schema/parser version.
- Canonical AI assessments store a frozen evidence manifest (IDs + hashes + source cutoff) in Supabase. If an observation is later unavailable, the assessment remains auditable.
- Keep raw/high-volume payloads out of Supabase's 500 MB Free database quota where possible. Store bulky payload bodies in R2 or the observation store and retain compact, hashed evidence metadata and `payload_ref` in Supabase.
- Token deletion must become a tombstone/retention operation. Moving `token_snapshots` away from `tokens` removes the current same-database `ON DELETE CASCADE` relationship; an accidental core-token delete must not erase market history.

## Storage and usage model

### What is known

- Current D1 file: ~170 MiB.
- Dec 31 D1 usage: 12.60m reads and 235,186 writes.
- Simple 30-day continuation of Dec 31: ~378m D1 reads and ~7.06m D1 writes.
- Turso Free currently advertises 5 GB storage, 500m rows read/month and 10m rows written/month. Turso is now part of Supabase as a product organisation; separate products do not guarantee separate failure domains.
- Supabase Free currently advertises 500 MB database size/project and unlimited API requests, but no automatic database backups.

### What is not yet measurable

The per-table row counts, average payload sizes, index overhead and daily database-size deltas were not available because D1's read quota was exhausted during this audit. The 170 MiB current file size cannot be split accurately by table without a successful read-only table/byte inventory. Do not present a precise monthly GB-growth figure until that inventory exists.

### Preliminary storage-growth drivers

- `pumpportal_events.raw_json`: likely the largest continuous raw-event growth driver; Dec 31 had 18.8k insert attempts.
- `evidence_events.payload_json`: canonical evidence growth; keep compact and move bulky source payloads to R2.
- `discovery_evidence.evidence_json`, `social_events`, X mentions/engagement and wallet-transfer observations: append-only history; require retention/roll-up policies.
- `token_snapshots` and `pool_ohlcv_candles`: time-series growth; define per-mint/pool retention, hourly/daily aggregation and cold export.
- `knowledge_chunks.content`: corpus growth is user-driven; keep document metadata and chunks together in Turso to avoid split ingestion transactions.

For planning only, stress-test Turso's 5 GB limit against the conditional ~2.3 GB/month proxy; do not treat that proxy as the forecast. No storage forecast should be approved until the two largest unresolved table counts are recovered, physical per-table bytes are measured with an offline SQLite-aware parser, and daily size deltas are measured for at least 7 representative days.

## Read/write budget and controls

1. Add per-query telemetry in the Worker: query family, database, execution count, elapsed time, rows returned, rows changed, and an application-level estimate of scanned rows where the engine exposes it.
2. Capture actual Turso monthly usage from its usage API/dashboard after a representative shadow test. D1 and Turso row-read semantics are not assumed equivalent.
3. Build a workload replay/benchmark from anonymized production query shapes: dashboard token list, latest snapshot lookup, pool selection, PumpPortal queue selection, social lookup, evidence retrieval, wallet history, OHLCV reads and paper-trade flows.
4. Add hard budgets and alerts at 50%, 70%, 85% and 95% of each provider's monthly allowance. Stop nonessential historical scans/backfills before core market refresh or transaction ledger work is affected.
5. Add retention/roll-up policies before moving unbounded tables. Do not rely on a 5 GB quota as a substitute for data lifecycle management.
6. Batch reads by mint/wallet/pool and use bounded time windows. Replace full-table counts with maintained counters or indexed summary tables where exact counts are not needed.
7. Revisit the 5-minute cron and the actual job execution count. The D1 Insights query counts and scheduled cadence should be compared to explain duplicate/manual/overlapping runs.

## Failure and recovery design

### If Supabase is offline

- Core trading, paper buy/sell, wallet-bound transaction persistence, AI decision persistence and PnL verification fail closed. Do not accept a trade that cannot atomically persist its ledger.
- Turso ingestion may continue to collect market/social/on-chain observations. Raw PumpPortal events remain queued in Turso.
- The Worker retries Supabase materialization with deterministic IDs. A crash after the Supabase write but before marking a Turso event processed is safe because replay is idempotent.
- On recovery, reconcile token identities, decision manifests and any pending materialization queue before resuming market-dependent trading actions.

### If Turso is offline

- Supabase user portfolios, historical trades, live transaction statuses, saved decisions and verification ledger remain readable.
- Market-dependent actions and new AI assessments that require current observations pause or return explicit unavailable/stale status. Never substitute a stale quote.
- Scanner ingestion should buffer in a durable queue/stream where possible; otherwise pause upstream consumers and rely on provider replay/cursors. Do not advance a source cursor until the corresponding event batch is durably stored.
- After recovery, replay from the last committed cursor, deduplicate by deterministic event IDs, and reconcile gaps before marking the market feed healthy.

### Backups and restore

- Supabase Free has no automatic database backups; manual CLI exports and off-site storage are required. Keep scheduled schema+data dumps encrypted in R2 or another independent location and test restore into a fresh project.
- Turso Free advertises only 1 day of audit-log retention; its Trust Center says WAL deltas are periodically backed up to S3. Turso is now part of Supabase's product organisation, so do not treat the Supabase/Turso split as two fully independent vendor failure domains. Do not treat provider-level WAL backup as the application's independent disaster-recovery copy. Export periodic SQLite/libSQL snapshots and store them off-site.
- Keep Supabase and Turso backup manifests with timestamp, schema version, row counts, hashes and restore-test result. A restore must reconcile cross-store IDs and cursors.
- Never restore only one database and immediately resume trading. Run a reconciliation gate first: token/mint references, trade ledger digest, assessment evidence hashes, cursor continuity and duplicate event checks.

## Migration sequence (not yet authorised or executed)

1. **Baseline:** the full D1 data export and schema-only export have already been captured. Finish parsing the `tokens` and `pumpportal_events` data exports, obtain physical per-table sizes with an offline SQLite-aware parser, and preserve an immutable backup.
2. **Schema design:** create Supabase Postgres schemas/constraints and Turso SQLite schemas. Replace cross-database FKs with stable IDs and explicit application-level reconciliation.
3. **Repository layer:** remove direct D1 assumptions from `Env.DB`; create typed Supabase and Turso repositories. Keep query ownership explicit so no hidden fallback sends core writes to the observation store.
4. **Shadow reads:** mirror a read-only subset to the new stores and compare outputs against D1 without changing user-visible writes.
5. **Dual-write with outbox:** use a durable outbox/idempotent replay for event ingestion; never depend on distributed two-phase commit across the two databases.
6. **Backfill:** migrate core records to Supabase and observation history to Turso in bounded cursor batches; verify counts, hashes, foreign-key-equivalent relationships and latest-state projections.
7. **Cut over one domain at a time:** market observations first, then read paths, then core ledger only after transaction and restore tests pass.
8. **Rollback:** retain D1 read-only until the new stores pass workload, consistency and recovery gates. Rollback must be a deliberate routing switch, not a reverse dual-write assumption.

## Explicit blockers / decisions before implementation

- Exact `tokens` and `pumpportal_events` row counts and physical per-table bytes remain unresolved because the current extraction service rejects large SQL dumps; D1 SQL reads are still blocked until the daily allowance resets.
- Turso usage counters must be benchmarked; D1 read/write counts are not a direct substitute.
- Supabase Free's 500 MB database cap and lack of automatic backups make payload minimisation and independent backups mandatory.
- Current app code uses D1's `prepare/bind/first/all/run/batch` interface and SQLite-specific SQL. Turso should require less SQL conversion than Supabase, but it still needs a proper client/repository adapter. Supabase requires PostgreSQL SQL and transaction rewrites; it is not a connection-string swap.
- No account/project creation, migration, dual-write, schema change or production deployment is included in this audit.

## Official plan/recovery references

- Turso pricing: https://turso.tech/pricing
- Turso backup FAQ: https://trust.turso.tech/faq
- Supabase Free backups: https://supabase.com/kb/faqs/platform/free-plan-backups
- Supabase backup guide: https://supabase.com/docs/guides/platform/backups
- Supabase pricing: https://supabase.com/pricing


## Production workload audit overlay — Jan 1, 2027

This overlay supersedes earlier assumptions where the development schema was treated as the live production schema. The live schema-only export contains **76 tables total (75 application tables plus `d1_migrations`)**, 93 indexes and 6 triggers. Production has applied migrations 0001–0022 only; migrations 0023–0027 are not applied. The three missing application tables are `operational_errors`, `token_narrative_assessments` and `ai_decision_assessments`.

### Measured production row counts

| Table | Current rows | Placement implication |
|---|---:|---|
| `discovery_candidates` | 3,232 | Supabase hot scanner queue/current candidates |
| `outcome_cohort_tokens` | 406 | Supabase active outcome-research queue |
| `provider_health_history` | 840 | Turso history; keep latest provider status in Supabase |
| `token_snapshots` | 818 | Turso detailed history; Supabase latest-market projection |
| `discovery_evidence` | 873 | Supabase compact current evidence; Turso can retain older/raw history |
| `evidence_events` | 407 | Supabase canonical evidence ledger/decision references |
| `scanner_runs` | 230 | Supabase recent operational state; age/archive completed run history |
| `social_events` | 128 | Turso raw social history; Supabase social-current projection |
| `wallets` | 79 | Supabase current wallet intelligence |
| `risk_assessments` | 45 | Supabase latest risk state; historical versions may be archived |
| `narrative_signals` | 43 | Turso history; Supabase narrative-current projection |
| `holder_snapshots` | 42 | Turso history; Supabase latest-holder projection |
| `outcome_labels` | 27 | Supabase canonical outcome labels |
| `creator_launch_outcomes` | 8 | Supabase current creator-performance state |
| `creators` | 8 | Supabase current creator identity/reputation |
| `narratives` | 6 | Supabase current narrative catalog |
| `pool_creation_scan_failures` | 55 | Supabase operational cursor/failure state |
| `pool_creation_scan_cursors` | 3 | Supabase operational cursor state |
| `creator_tokens` | 9 | Supabase creator-token relationship state |

Additional exact empty tables include `pool_ohlcv_candles`, `wallet_funding_edges`, `wallet_token_transfer_observations` and `wallet_native_transfer_observations`. Many other planned feature tables were also empty at export time. The `tokens` table has at least 3,232 rows because every discovery-candidate mint references it; exact token count remains unavailable. The raw `pumpportal_events` table is too large for the current extraction service to parse. D1 Insights recorded 43,108 PumpPortal event INSERT executions across Dec 30, Dec 31 and Jan 1 through 19:00 UTC; this is a strong activity measure, not a certified distinct-row count.

### Revised data-placement rules from the measured workload

1. Keep `tokens`, `discovery_candidates`, active outcome queues, latest risk/creator/wallet state, paper/live ledgers, canonical decision records and hot scanner state in Supabase.
2. Keep `token_snapshots`, raw PumpPortal events, detailed social history, holder/wallet observations and OHLCV history in Turso when those tables contain real production data. Their current/latest compact state belongs in Supabase.
3. Keep append-only evidence identity/hash/decision references in Supabase when they are needed to verify a saved decision; bulky raw payloads can be stored in R2/Turso with stable content hashes and references.
4. Do not treat every table in the development schema as an active migration payload. Several feature tables are currently empty. Create their target schemas when needed, but migrate zero data and do not spend operational complexity on them until production actually emits records.
5. `pool_ohlcv_candles` currently has zero rows. The expensive pool-selection query is scanning token/snapshot history to discover candidate pools; it is not evidence that the OHLCV archive is already populated.
6. The 818 `token_snapshots` rows show that a modest history table can still create millions of D1 read units when queried through correlated latest-row subqueries. Query shape and projection design matter more than row count alone.

### Operational findings that affect migration order

The production `scanner_runs` export contains 230 rows: 152 successful social scans, 34 failed market scans and 44 market scans still marked running. Those 44 running rows span from Dec 30 16:00 UTC to Jan 1 17:40 UTC, well beyond the code's 30-minute recovery threshold. The latest live API Worker deployment is version 16 from Dec 30 18:46 UTC, while main's Phase 1 stale-recovery commit is from Dec 30 23:20 UTC. The currently deployed Worker therefore predates that main commit.

Cloudflare Workers Observability returned 73 persisted events for the period, all attributed to `solana-degen-radar-dashboard` or `verane`; no API/scanner Worker telemetry was returned. Cron execution gaps cannot yet be reconciled from the available persisted telemetry. This needs to be fixed before a migration can be considered operationally safe.

### Updated baseline blocker

The full D1 export and production schema inventory are complete. Table-specific exports recovered exact row counts for a substantial set of tables, including `token_snapshots`. Exact counts for `tokens` and `pumpportal_events`, physical bytes per table, and the API Worker's cron/log attribution remain open. The large table exports exceed the current extraction service's content-size limit, and D1 SQL reads remain blocked by the exhausted daily allowance. No migration should be approved until those remaining facts are obtained and the query/cron reliability gaps are addressed.


## 19. Decision on unresolved inventory fields — 2027-01-01

The two blocked SQL counts and per-table physical byte allocation are **not blockers to completing the target architecture or repository migration adapter design**. They remain validation items for the eventual backfill, not prerequisites for choosing table ownership.

The migration baseline is now sufficient to proceed with non-production engineering:
- Production schema and applied migration boundary are known.
- Total live database footprint is approximately 172.44 MiB.
- A substantial set of table counts and empty tables is known.
- The largest read/write query families and their application paths are identified.
- The target ownership split and transaction boundaries are documented.

### Revised treatment of the remaining unknowns

| Unknown | How to close it | Does it block architecture/design? | Does it block production cutover? |
|---|---|---|---|
| Exact `tokens` row count | Retry a single read-only `COUNT(*)` after the D1 daily reset, or count records while parsing the existing export. | No | No, if backfill reconciliation verifies source/target counts and keys. |
| Exact `pumpportal_events` row count | Same: post-reset count or offline export parser. | No | No, if the backfill is cursor-based, idempotent and independently reconciled. |
| Physical bytes per table | Parse SQLite page/freelist and record payload data from a complete SQLite-aware export, or measure target sizes after staged backfill. | No | Not by itself. Total source size, target quotas, staged load measurements and safety headroom are sufficient for capacity approval. |
| API Worker cron/log attribution | Enable/verify deployed telemetry and reconcile scheduled invocations, scanner-run IDs and query-family timings. | No | **Yes for production rollout**, because scanner reliability and recovery must be demonstrated. |

Do not use D1 Insights row-write units or PumpPortal INSERT execution counts as substitute row counts. Do not infer per-table physical bytes from SQL dump character lengths.

### Safe next sequence

1. Continue non-production repository work using the verified 76-table production schema and the 78-table development target schema.
2. Design the Supabase/Turso schemas and typed repository interfaces without provisioning or modifying production.
3. Fix the remaining correlated dashboard latest-snapshot/risk lookup before shadow benchmarking.
4. Add durable event IDs, outbox/replay cursors and batch reconciliation. During the eventual backfill, count source rows as they stream and compare target counts, primary keys, hashes and per-table maxima.
5. After D1 daily reset, capture the two missing counts if still useful; if not, the streaming backfill itself supplies the authoritative migration counts.
6. Treat cron observability/recovery as a separate mandatory production-readiness gate.

**Decision:** Do not hold architecture, schema design or migration-adapter implementation for the two exact counts or per-table byte allocation. Do hold actual production cutover until source/target reconciliation, capacity headroom, backup/restore, scanner recovery and telemetry gates pass. No database has been provisioned and no production change is authorised by this document.
