# Production D1 Workload Audit — 2027-01-01

**Status:** Live workload investigation in progress. Read-only inspection and exports only. No database schema/data changes, no project provisioning, and no migration.
**Repository:** `uthyalom-stack/solana-degen-radar`
**Development branch:** `phase-2/scanner-market-data-engine`
**Production database:** Cloudflare D1 `solana-degen-radar`
**Database ID:** `469ebb76-bb06-4bb5-be63-e8dc21f48f1d`
**Account ID:** `61aece9fb45d1e944c2368cc4b58c232`

## 1. Confirmed production state

Cloudflare's live D1 metadata returned:

| Metric | Observed value |
|---|---:|
| Database version | production |
| Created | 2026-12-30 09:05:19 UTC |
| Tables reported by Cloudflare | 76 |
| Current database file size | 179,380,224 bytes (about 171.05 MiB) |
| Primary region | WEUR |
| Read replicas | Disabled |

A previous metadata snapshot recorded 178,221,056 bytes. The difference is 1,159,168 bytes, but the exact elapsed time and intervening workload are not established, so this must not be presented as a reliable growth rate.

### Applied migration ledger

A table-specific D1 export of `d1_migrations` was successfully fetched and parsed. Production has applied migrations **0001 through 0022 only**. The latest recorded migration is:

- `0022_market_cap_sol_and_pnl_details.sql`
- Applied at `2026-12-30 13:40:58 UTC`

The migration ledger records 22 migrations from `0001_initial.sql` through `0022_market_cap_sol_and_pnl_details.sql`. Migrations 0023–0027 present in the development branch are not recorded as applied in production. This is direct production evidence, not an inference from the branch.

The development migration set currently defines 78 application tables; Cloudflare reports 76 production tables. The schema-only production export completed and was readable, but the full schema text exceeded the extraction output limit. A complete normalized production-vs-development table/column diff is still pending. The 76-vs-78 discrepancy must not be resolved by assuming two specific tables are absent.

## 2. Measured D1 usage

Cloudflare D1 Insights was queried read-only. Usage windows are UTC and end-exclusive.

| Window | Rows read | Rows written | Queries |
|---|---:|---:|---:|
| 2026-12-30 00:00–2026-12-31 00:00 | 6,208,624 | 234,820 | 109,040 |
| 2026-12-31 00:00–2027-01-01 00:00 | 12,600,801 | 235,186 | 89,166 |
| 2027-01-01 00:00–18:02 | 15,074,040 | 144,338 | 53,052 |
| 2026-12-25 00:00–2027-01-01 23:59 (aggregate window) | 33,883,465 | 614,344 | 251,258 |

The Dec 25–Jan 1 aggregate is the provider's aggregate response for that requested window. Daily rows were returned only for Dec 30, Dec 31 and Jan 1; earlier days in the requested period returned no per-database record. Do not interpret those missing daily records as a confirmed zero-usage history.

Jan 1 had already accumulated 15.07 million D1 row-read units by 18:02 UTC. The Free allowance was therefore already exceeded during the partial day. These are D1 usage units; they are not interchangeable with Turso's row-read accounting or Supabase's API/egress/compute limits.

## 3. Highest-cost production query families

The following figures are from D1 Insights for the exact windows shown. The top queries are listed individually; do not sum them as if they were a complete reconciliation of the provider's daily usage total.

### Dec 31, 2026 (00:00–Jan 1 00:00 UTC)

| Query family | Executions | Rows read | Avg duration |
|---|---:|---:|---:|
| Token list with correlated latest-snapshot lookup | 469 | 9,253,534 | 93.4 ms |
| Pool selection with correlated latest-pair and cursor lookups | 308 | 5,780,549 | 39.6 ms |
| Full count of tokens where source = solana_rpc | 155 | 1,657,990 | 10.3 ms |
| PumpPortal 7-day distinct-mint aggregation | 52 | 1,228,968 | 16.8 ms |
| Point-in-time snapshot candidate selection | 233 | 947,882 | 8.1 ms |
| Social text search using lower(text_content) LIKE | 2,821 | 299,219 | 0.23 ms |

### Jan 1, 2027 (00:00–18:02 UTC)

| Query family | Executions | Rows read | Avg duration |
|---|---:|---:|---:|
| Token list with correlated latest-snapshot lookup | 246 | 7,240,582 | 163.4 ms |
| Pool selection with correlated latest-pair and cursor lookups | 232 | 5,065,280 | 95.1 ms |
| PumpPortal 7-day distinct-mint aggregation | 52 | 3,283,904 | 37.7 ms |
| Point-in-time snapshot candidate selection | 328 | 1,693,116 | 9.2 ms |
| Social text search using lower(text_content) LIKE | 2,083 | 254,385 | 0.24 ms |

The token-list query is the dominant confirmed read hotspot in both windows. It scans the token list and uses a correlated subquery to find the latest snapshot for each token. The current development-branch `apps/worker/src/index.ts` still contains correlated latest-snapshot and latest-risk lookups in dashboard/token-list paths. It therefore remains a required pre-cutover fix even though other Phase 2 query optimizations exist.

The pool-selection query is also confirmed expensive in production. The development-branch `apps/worker/src/discovery/market-history.ts` now uses a small backfill cursor table, a bounded 100-row recent-snapshot window, and a bounded set of known pool lookups. Production Insights still shows the old tokens-first correlated query shape, consistent with the production database/runtime not yet containing the Phase 2 optimization.

The PumpPortal aggregation reads a seven-day event window, groups by mint and orders by latest observation. It remains expensive and grows with raw event retention. It needs a bounded queue/materialized latest-event projection, not merely a database-provider change.

The point-in-time feature query also repeatedly searches snapshot history and counts observations per mint/time. It needs bounded batch processing with a maintained per-mint/time projection or a suitable precomputed index/queue.

The social text query wraps the content column in `lower()` and performs `LIKE`. Its row-read total is lower than the top market queries, but it is not a scalable full-text-search design. Move searchable text to a dedicated search index or maintain normalized/searchable terms; avoid repeatedly scanning raw post bodies.

## 4. Write workload observed

On Dec 31, the top write activity included:

| Query family | Executions | D1 rows written |
|---|---:|---:|
| PumpPortal raw event insert | 30,797 | 123,188 |
| Token insert/upsert | 30,608 | 119,818 |
| Canonical evidence insert | 5,893 | 41,195 |
| Discovery evidence insert | 4,636 | 22,600 |
| Discovery candidate insert/upsert | 3,897 | 11,510 |
| Discovery candidate update | 3,706 | 7,412 |
| Social event insert | 5,084 | 40 |

D1 rows-written counts include database/index work and are not literal counts of unique application records. In particular, PumpPortal raw events and token upserts are separate high-frequency write paths. The development code now avoids creating/upserting token rows on every PumpPortal stream message and stores raw events first; token materialization is deferred to a bounded scanner pass. Production Insights still shows the older high-frequency token-upsert pattern, so that optimization has not yet been proven live.

## 5. What the source code says about actual access patterns

The application currently uses D1 directly through `Env.DB: D1Database` and calls `prepare/bind/first/all/run/batch` throughout the Worker. This is not a connection-string-only migration.

The production workload is a mixture of:

- Frequent dashboard/token-list reads that need current token, market and risk state.
- Frequent scanner writes to token identity, discovery candidates and evidence.
- Continuous PumpPortal event ingestion into raw event history.
- Periodic market discovery and liquidity/snapshot writes.
- Pool OHLCV history/backfill and its cursors.
- Social scanning and raw social-event search.
- Immutable evidence/feature snapshots used to reproduce AI assessments.
- User-facing paper-trading ledger and idempotency operations, which require true transactional consistency.

The current development schedule policy keeps the Worker cron at five-minute intervals. The base five-minute job list includes PumpPortal stream start, stale-run recovery, market discovery, social intelligence scan and pending alert dispatch. Multi-source and direct-pool discovery are added every 15 minutes; pool OHLCV collection is added at minute 20 of each half-hour; historical feature reconstruction is added at minute 40 of each hour. PumpPortal's Durable Object maintains the WebSocket independently and persists raw events directly to D1.

The observed execution counts should be compared against this schedule and manual API paths during the next stage. Do not assume every query execution is exactly one scheduled run.

## 6. Architecture implications for Supabase + Turso

The evidence supports the intended split, with important refinements:

### Supabase should own the hot operational read/write surface

Keep canonical token identity, active discovery queues, current candidate/risk/narrative/market projections, scanner control state, provider status, user/session state, paper/live trade ledgers, AI decisions and canonical evidence manifests in Supabase. Dashboard and decision endpoints should use compact indexed current-state projections rather than reaching into the historical store for each token.

The proposed `token_current_market_state`, `token_current_liquidity`, `token_current_social_state`, `narrative_current_metrics`, `token_current_holder_state`, `wallet_current_intelligence`, `pool_current_market_state` and `discovery_current_evidence` projections remain design candidates, not existing tables.

### Turso should own detailed append-only observation history

Use Turso for raw PumpPortal events, full market snapshots, OHLCV candles, raw social/mention/engagement history, wallet/holder/transfer observations, raw funding edges, route/launchpad/pool observations and historical discovery evidence. Keep reads bounded to explicit history ranges and replay/backfill operations. Turso must not become the default hot dashboard database.

### R2 should be considered for bulky payloads and backups

Canonical evidence records in Supabase should hold stable IDs, hashes, provider/source metadata and a payload reference. Large raw JSON/text payloads and periodic encrypted exports can be stored in R2. Supabase Free has a 500 MB database cap and no automatic backups; the design needs off-site backups and tested restores.

### Do not migrate before these conditions are met

1. Complete production table/column diff against the development migrations.
2. Extract production row counts and per-table data-size estimates from table-specific exports or an allowed read-only inventory path.
3. Reconcile D1 Insights query families to exact Worker endpoints/jobs and quantify executions per scheduled/manual run.
4. Replace correlated latest-snapshot/risk queries and full-table counts with compact Supabase projections/counters before shadow testing.
5. Benchmark Supabase query CPU, concurrency and egress, and Turso's own monthly row-read/write counters using replayed query shapes.
6. Verify atomic paper-trade and decision/evidence transaction boundaries in Postgres.
7. Establish idempotent ingestion/outbox, replay cursors, cross-store reconciliation and independent backup/restore tests.

## 7. Export progress and limitations

- Full production data export completed through Cloudflare's D1 export API in 16 parts.
- A schema-only export completed in one part and was successfully extracted through the signed export URL.
- A table-specific export of `d1_migrations` was successfully extracted; it confirms production migrations 0001–0022.
- A multi-table export of `d1_migrations`, `tokens`, `pumpportal_events`, `token_snapshots` and `social_events` completed in 10 parts, but the extraction service rejected it as too large.
- A table-specific `tokens` export completed in 6 parts, but the current extraction route cannot read that larger SQL artifact. The signed R2 URL is not accessible through the web-open tool or the container download route.
- Consequently, per-table row counts and per-table byte sizes are still not extracted. The overall D1 file size is known; a precise table-by-table storage allocation is not yet known.
- These exports are read-only backups. No production SQL query was run after the exhausted daily quota; no import or write action was performed.

## 8. Current conclusion

The biggest confirmed problem is not simply that D1 counts rows. The application repeatedly scans historical snapshots to reconstruct current state, while simultaneously writing high-volume raw observations. A new provider alone will not fix this. The target architecture must separate **hot current state** from **cold detailed history**, replace repeated correlated scans with indexed projections, and keep transaction-critical ledgers together.

The current evidence is already sufficient to reject a direct move of the existing D1 schema/query patterns to Turso. It is not yet sufficient to approve a final per-table storage allocation or migration. Table-level production inventory and query-to-job attribution remain open audit tasks.


## 9. Production-main source verification

A direct source comparison was performed against GitHub `main` (the production branch) and `phase-2/scanner-market-data-engine` (the development branch).

| Area | Production `main` | Development branch | Audit conclusion |
|---|---|---|---|
| Dashboard/token list | `apps/worker/src/index.ts` still selects the latest snapshot with a correlated subquery per token, and the latest risk row with another correlated subquery. | Same correlated lookup remains in the current development file. | This hotspot is not yet fixed on either branch; a latest-state projection and bounded batch reads are still required. |
| Pool OHLCV selection | `apps/worker/src/discovery/market-history.ts` selects from all tokens and uses correlated snapshot/cursor lookups. | Replaced with a cursor-first selection, a bounded 100-row recent-snapshot window and bounded known-pool lookup. | Phase 2 contains a material fix, but production `main` does not. |
| PumpPortal event ingestion | `apps/worker/src/pumpportal.ts` batches a token upsert and a raw event insert for each incoming message. | Stores the raw event first; token materialization is deferred to a bounded scanner pass. | This directly explains why production Insights records roughly one token upsert for nearly every event insert. The development change removes that repeated hot token write, but is not deployed. |
| PumpPortal history lookup | Main uses the seven-day event-store aggregation path. | Development adds bounded materialization/queue behaviour in scanner paths. | The historical aggregation still needs a compact current-event projection or bounded cursor queue before cutover. |

Relevant production-main source snapshot:
- `apps/worker/src/index.ts`: blob `8f65eae323c94c04952a1464e87a5cdc9325d8a1`; correlated latest-snapshot query in the dashboard/token-list path around line 1341 and filtered token path around line 1566.
- `apps/worker/src/discovery/market-history.ts`: blob `2d3f3eafe6ba1ce19d7712d67430d25a5c33b8d4`; correlated pool-selection query around line 12.
- `apps/worker/src/pumpportal.ts`: blob `fc240bdae3b2935a74b3d53a3b7376500dbd5209`; token upsert and raw event insert are issued together around lines 100–104.

This comparison removes ambiguity about the quota issue: the expensive production query patterns are present in `main`, and the pool-selector/PumpPortal optimizations are only in the unmerged development branch. The dashboard latest-snapshot lookup is still a gap in both branches.


## 10. Exact production schema inventory

The complete schema-only D1 export was extracted and parsed locally within the analysis response. It contains:

- **76 tables total**, including the internal `d1_migrations` ledger (therefore 75 application tables).
- **93 indexes**.
- **6 triggers**, protecting append-only evidence, feature-snapshot and outcome-label-revision records.
- Production migration ledger: **0001–0022**.
- Development branch migrations: **0001–0027**.

The three application tables introduced by migrations 0023–0026 that are absent from the production schema are:

| Missing production table | Migration | Intended use |
|---|---|---|
| `operational_errors` | 0023 | Persist bounded API/scheduled/provider/database errors |
| `token_narrative_assessments` | 0025 | Latest source-backed narrative assessment per mint |
| `ai_decision_assessments` | 0026 | Versioned explainable AI decision assessments |

Migration 0024 only adds indexes. Migration 0027 alters `live_transactions` and adds indexes; its columns are absent from the production schema because the migration ledger stops at 0022.

### Complete production application-table names

`social_events`, `narratives`, `narrative_signals`, `tokens`, `token_snapshots`, `token_narratives`, `risk_assessments`, `wallet_observations`, `alerts`, `paper_portfolios`, `paper_positions`, `paper_trades`, `scanner_runs`, `pumpportal_events`, `provider_statuses`, `creators`, `creator_tokens`, `wallets`, `wallet_relationships`, `wallet_activities`, `holder_snapshots`, `breakout_signals`, `paper_sessions`, `live_transactions`, `backtest_runs`, `backtest_trades`, `idempotency_keys`, `idempotency_reservations`, `rate_limits`, `pnl_cards`, `survival_predictions`, `discovery_candidates`, `discovery_evidence`, `discovery_source_status`, `liquidity_observations`, `bridge_flow_observations`, `launchpad_observations`, `bundle_observations`, `route_observations`, `token_media_fingerprints`, `developer_signals`, `program_activity_cursors`, `emerging_narratives`, `performance_activity`, `trade_journal_entries`, `portfolio_risk_settings`, `portfolio_risk_events`, `strategy_templates`, `x_mint_mentions`, `x_social_accounts`, `x_engagement_snapshots`, `x_search_schedule`, `address_labels`, `wallet_funding_edges`, `creator_launch_outcomes`, `opportunity_assessments`, `outcome_labels`, `provider_health_history`, `evidence_events`, `assessment_evidence`, `point_in_time_feature_snapshots`, `outcome_cohort_tokens`, `outcome_cohort_cursors`, `outcome_label_revisions`, `calibration_reports`, `pool_creation_events`, `pool_ohlcv_candles`, `wallet_token_transfer_observations`, `wallet_native_transfer_observations`, `knowledge_documents`, `knowledge_chunks`, `pool_ohlcv_backfill_cursors`, `pool_creation_scan_cursors`, `pool_creation_scan_failures`, `ai_usage_daily`.

The exact table names were obtained from the production schema export, not inferred from the development migration map.

## 11. Production row inventory extracted from table-specific exports

Table-specific D1 exports bypassed the exhausted SQL query allowance. The following INSERT records were counted from the returned SQL dumps. These are exact counts at export time for the listed tables.

| Production table | Exported rows |
|---|---:|
| `discovery_candidates` | 3,232 |
| `provider_health_history` | 840 |
| `discovery_evidence` | 873 |
| `evidence_events` | 407 |
| `scanner_runs` | 230 |
| `social_events` | 128 |
| `wallets` | 79 |
| `risk_assessments` | 45 |
| `narrative_signals` | 43 |
| `holder_snapshots` | 42 |
| `outcome_labels` | 27 |
| `creator_tokens` | 9 |
| `creators` | 8 |
| `narratives` | 6 |
| `pool_creation_scan_failures` | 55 |
| `pool_creation_scan_cursors` | 3 |
| `paper_portfolios` | 1 |
| `paper_sessions` | 1 |
| `idempotency_reservations` | 1 |
| `rate_limits` | 2 |
| `outcome_cohort_cursors` | 1 |

The following requested table exports contained no INSERT records at export time: `alerts`, `paper_positions`, `paper_trades`, `provider_statuses`, `wallet_relationships`, `wallet_activities`, `live_transactions`, `backtest_runs`, `backtest_trades`, `idempotency_keys`, `pnl_cards`, `discovery_source_status`, `emerging_narratives`, `performance_activity`, `trade_journal_entries`, `portfolio_risk_settings`, `portfolio_risk_events`, `strategy_templates`, `x_social_accounts`, `x_search_schedule`, `address_labels`, `calibration_reports`, `knowledge_documents`, `pool_ohlcv_backfill_cursors`, `ai_usage_daily`, `breakout_signals`, `survival_predictions`, `token_narratives`, `pool_creation_events`, `assessment_evidence`, `opportunity_assessments`, `outcome_label_revisions`, `point_in_time_feature_snapshots`, `liquidity_observations`, `bridge_flow_observations`, `launchpad_observations`, `bundle_observations`, `route_observations`, `token_media_fingerprints`, `developer_signals`, `knowledge_chunks`, `x_mint_mentions`, `x_engagement_snapshots`.

**Not yet counted:** exact row counts for `tokens` and `pumpportal_events`. The `tokens` and `pumpportal_events` data-only exports exceeded the extraction service's content-size limit. `token_snapshots`, `pool_ohlcv_candles`, `wallet_funding_edges`, `creator_launch_outcomes`, `outcome_cohort_tokens`, `wallet_token_transfer_observations`, and `wallet_native_transfer_observations` have since been counted in Section 16. The full database export is intact, but its larger data parts have not yet been parsed. Exact per-table physical byte allocations remain unavailable for all tables.

A zero-row export result means no INSERT statements were present in that table-specific dump; it does not prove the table is unreferenced in code or that it should be deleted.

## 12. Scanner run ledger and schedule reliability

A table-specific export of `scanner_runs` yielded 230 records spanning 2026-12-30 09:50:42 UTC through 2027-01-01 17:40:42 UTC.

| Job / status | Records |
|---|---:|
| `social-intelligence-scan` / success | 152 |
| `market-discovery-solana` / error | 34 |
| `market-discovery-solana` / still running | 44 |
| **Total** | **230** |

The 44 market-discovery rows still marked `running` were not merely recent in-flight jobs. The oldest began 2026-12-30 16:00:42 UTC; the newest began 2027-01-01 17:40:42 UTC. Many were already well beyond the 30-minute healthy-run threshold at export time.

Observed run spacing also has large gaps:
- Market-discovery runs: median interval about 10 minutes; 12 intervals exceeded 15 minutes; maximum gap about 1,165 minutes.
- Social-intelligence runs: median interval about 5 minutes; 3 intervals exceeded 15 minutes; maximum gap about 1,175 minutes.

The Worker configuration declares a five-minute cron (`*/5 * * * *`). The schedule policy selects five base jobs every cron tick, adds multi-source and direct-pool discovery every 15 minutes, pool OHLCV at minutes 20 and 50, and historical feature reconstruction at minute 40. This is a theoretical schedule of 288 cron invocations/day, with up to 1,704 selected job invocations/day if all scheduled handlers execute. It is not evidence that Cloudflare actually delivered that many successful jobs.

The observed ledger is incomplete relative to that theoretical cadence. The reasons cannot be conclusively separated from the database records alone: cron delivery gaps, Worker execution failures, database quota failures, and unrecorded job attempts are all possible. Cloudflare Worker invocation/cron logs need to be reconciled before attributing the gaps to a single cause.

The development/main source now includes a `stale-scanner-run-recovery` task, but the latest live Worker deployment metadata shows version 16 deployed at **2026-12-30 18:46:15 UTC**. The current `main` branch Phase 1 commit containing the stale-recovery/observability work was committed at **2026-12-30 23:20:32 UTC**, approximately 4 hours 34 minutes after that deployment. Therefore, the current main-branch recovery code is not proven to be in the latest deployed Worker. The 44 stale run records are consistent with this deployment lag, but the exact causal path still requires Worker log inspection.

Production schema also lacks `operational_errors` (migration 0023), so the current source's database-backed operational error persistence is not available in the production schema. The observability helper catches logging failures and falls back to console output; it should not crash the job solely because the table is absent.

## 13. Refined query/write workload by period

The D1 Insights API returns the following high-frequency write patterns:

| Query family | Dec 30 executions / rows written | Dec 31 executions / rows written | Jan 1 to 19:00 executions / rows written |
|---|---:|---:|---:|
| PumpPortal raw event inserts | 11,948 / 47,792 | 18,794 / 75,176 | 12,366 / 49,464 |
| PumpPortal token upserts | 10,182 / 39,464 | 18,496 / 72,566 | 12,516 / 48,748 |
| Canonical evidence inserts | 10,885 / 74,466 | 5,893 / 41,195 | 3,298 / 22,855 |
| Discovery evidence inserts | 5,414 / 20,480 | 2,783 / 13,615 | 1,853 / 8,985 |
| Discovery candidate inserts/upserts | 4,914 / 14,164 | 3,897 / 11,510 | 1,805 / 5,148 |
| Discovery candidate updates | 6,255 / 12,510 | 3,706 / 7,412 | 1,413 / 2,826 |

These figures are D1 query-level rows-written units and may include indexes or other database work. They must not be relabelled as distinct records.

The top read workload is concentrated in:
1. Dashboard token lists and correlated latest-snapshot/risk lookups.
2. Pool selection with repeated latest-pair and cursor subqueries.
3. PumpPortal seven-day aggregation by mint.
4. Point-in-time snapshot reconstruction and per-mint counts.
5. Full token/source counts.
6. Repeated lower(text_content) LIKE scans over social-event bodies.
7. Holder snapshot distinct-mint counting.

The dashboard query family consumed 7.60M reads by 19:00 UTC on Jan 1 (250 executions, average about 164 ms); pool selection consumed 5.07M (232 executions, average about 95 ms); PumpPortal aggregation consumed 3.28M (52 executions). Those three families alone explain a large share of the partial-day read pressure.

## 14. Production Worker deployment reconciliation

Cloudflare Worker deployment metadata for `solana-degen-radar` shows:
- Latest deployment ID `fd8dc215-cee6-45e1-ae2e-ae8499f6acff`.
- Latest deployed version number **16**.
- Deployed version ID `b857b86e-6a8a-4def-a798-4b7f341bb275`.
- Deployment timestamp **2026-12-30 18:46:15 UTC**.
- 16 Worker versions exist in the account's deployment history at the time of inspection.

GitHub `main` currently points to commit `2d606041010d0afd12c350b76382fe3a71b9b142`, committed 2026-12-30 23:20:32 UTC. The latest production Worker deployment predates that commit. Thus the source branch and deployed Worker cannot be treated as identical. The production D1 migration ledger independently confirms only migrations 0001–0022, while main/development source includes migration 0027.

Before a cutover or production patch, record the exact deployed Worker version/source, deploy the missing schema migrations in a quota-safe window, and verify that the Worker code and schema are compatible. Do not deploy the current branch against production D1 while the daily read allowance is exhausted.

## 15. Inventory completion boundary and remaining blocker

**Completed from production evidence:** exact 76-table schema, 93 indexes, 6 triggers, 22 applied migrations, missing migration objects, total database size, multiple daily D1 usage windows, highest-cost query families, write-heavy query families, a substantial set of exact row counts, scanner run-state anomalies, schedule policy, and latest Worker deployment metadata.

**Still not measured:** exact row counts and table-level bytes for the largest raw/market tables, especially `tokens`, `token_snapshots`, and `pumpportal_events`; exact per-table storage contribution; and Worker cron invocation/log reconciliation.

D1's daily SQL read allowance is exhausted, so the normal read-only SQL inventory route is unavailable until reset. The export API still creates full backups without spending the SQL row-read allowance, but the extraction service rejects large table SQL dumps with `content_too_large`. The container cannot directly resolve/download the provider-managed R2 export host in this environment. This is an extraction-path limitation, not a failure to create the backup.

No production data, schema, or Worker deployment was changed during this audit.


## 16. Additional table-level data extraction

Further single-table and small-group exports recovered these additional production counts:

| Production table | Exported rows |
|---|---:|
| `token_snapshots` | 818 |
| `outcome_cohort_tokens` | 406 |
| `creator_launch_outcomes` | 8 |
| `pool_ohlcv_candles` | 0 |
| `wallet_funding_edges` | 0 |
| `wallet_token_transfer_observations` | 0 |
| `wallet_native_transfer_observations` | 0 |

The `token_snapshots` data-only SQL export was 983,186 extracted characters for 818 rows (about 1.2 KB of SQL serialization per row). This is an export-format size, **not** the table's physical D1 storage allocation; indexes and SQLite page overhead are not included.

The 3,232 exported `discovery_candidates` rows reference `tokens(mint)` with a foreign key, so the production `tokens` table contains at least 3,232 rows. Its exact count remains unextracted.

The production `pool_ohlcv_candles` table is empty at export time. Thus the OHLCV historical store introduced by migration 0015 is currently not carrying production candle history. The current market history actually observed in production is represented by `token_snapshots` and PumpPortal raw events, not the pool-candle table.

The `wallet_funding_edges`, `wallet_token_transfer_observations` and `wallet_native_transfer_observations` tables are also empty at export time. The schema exists, but this particular production dataset does not yet contain persisted wallet funding/transfer graph observations in those tables. The `wallets` table does contain 79 rows and `creator_launch_outcomes` contains 8.

Data-only exports for `tokens` and `pumpportal_events` both exceeded the extraction service's content-size limit. Their exact row counts and per-table export byte sizes remain unavailable through the current extraction path. D1 Insights recorded 43,108 PumpPortal raw-event INSERT executions across Dec 30, Dec 31 and Jan 1 through 19:00 UTC (11,948 + 18,794 + 12,366). Those are executions, not a certified distinct-row count; the query-level rows-written units were exactly four per execution in the same windows, consistent with each successful event insert touching the table row and its three indexes. This strongly suggests a similar number of inserted events, but the exact count must still come from the table dump or a post-reset count query.


## 17. Cloudflare Worker observability cross-check

Cloudflare Workers Observability was queried for 2026-12-30 00:00 UTC through 2027-01-01 19:00 UTC.

The account returned only **73 persisted telemetry events** in the `cloudflare-workers` dataset:
- `solana-degen-radar-dashboard`: 68 events on Dec 30.
- `verane`: 3 events on Dec 30 and 2 on Jan 1.
- `solana-degen-radar` (the API/scanner Worker): **no events returned** in this time window.

The discovered service values and trigger values likewise contain dashboard fetch routes but no API Worker scheduled-trigger events. This means Cloudflare Observability cannot currently reconcile the API Worker cron delivery/execution gaps from the available persisted telemetry. It does not prove that the API Worker had zero invocations; it proves that this Observability dataset has no matching persisted API Worker events for the requested window.

The current source `wrangler.toml` specifies observability enabled with a 0.1 sampling rate, but the latest deployed Worker version predates the main-branch commit containing the newer operational-observability work. The actual live Worker telemetry configuration and logging coverage therefore need verification after a compatible deployment. Do not use the dashboard's 73-event count as a proxy for scanner cron invocations.


## 18. Final live metadata and usage refresh — 2027-01-01 18:43 UTC

A fresh read-only Cloudflare API metadata/Insights pass was completed after the prior export analysis. This API route remains available even while D1 SQL queries are blocked by the daily row-read cap.

| Metric | Refreshed value |
|---|---:|
| Database file size | 180,817,920 bytes (172.44 MiB) |
| Previous recorded size in Section 1 | 179,380,224 bytes |
| Difference between metadata snapshots | +1,437,696 bytes (+1.37 MiB) |
| Tables reported by Cloudflare | 76 |
| Jan 1 rows read, 00:00–18:43 UTC | 16,164,057 |
| Jan 1 rows written, 00:00–18:43 UTC | 149,202 |
| Jan 1 queries, 00:00–18:43 UTC | 54,319 |

The database-size delta is a point-to-point difference only. It is not a reliable daily or monthly growth rate because the exact interval and all intervening workload are not established.

### Refreshed Jan 1 top query families

The latest D1 Insights query sample returned:

| Query family | Executions | Rows read | Rows returned | Avg duration |
|---|---:|---:|---:|---:|
| Token list with correlated latest-snapshot lookup | 260 | 7,780,602 | 3,180 | 166.2 ms |
| Pool selection with correlated latest-pair/cursor lookups | 234 | 5,065,280 | 219 | 94.6 ms |
| PumpPortal 7-day distinct-mint aggregation | 52 | 3,283,904 | 5,200 | 37.7 ms |
| Point-in-time snapshot candidate selection | 344 | 1,741,388 | 1,602 | 9.1 ms |
| Social text search using lower(text_content) LIKE | 2,083 | 254,385 | 0 | 0.24 ms |

The top four families above account for 17,871,174 sampled rows-read units in this Insights result. This is not a complete reconciliation against the 16,164,057 database aggregate because Insights per-statement samples and aggregate totals have different estimation/aggregation behaviour; do not add or compare these as if they were the same accounting dataset. The ordering and repeated correlated-scan shape are nevertheless clear.

### Latest write samples

| Query family | Executions | D1 rows written |
|---|---:|---:|
| PumpPortal raw event inserts | 12,576 | 50,304 |
| Token insert/upserts | 12,773 | 49,724 |
| Canonical evidence inserts | 3,298 | 22,855 |
| Discovery evidence inserts | 1,853 | 8,985 |
| Discovery candidate insert/upserts | 1,805 | 5,148 |
| Discovery candidate updates | 1,413 | 2,826 |

These remain query-level D1 write units, not literal unique-record counts.

### Quota retry result

Two read-only SQL count attempts were made against production after refreshing metadata:

- `SELECT COUNT(*) FROM tokens`
- `SELECT COUNT(*) FROM pumpportal_events`

Both were rejected by Cloudflare with the explicit error that the account exceeded D1's Free-tier daily row-read limit and must wait until midnight UTC or upgrade. No SQL was executed successfully and no production data was changed. Exact counts for these two largest tables therefore remain blocked; do not estimate them from write executions.

The production inventory is complete at the schema/usage/query-shape level, but not at the exact per-table row-count and physical-byte level. The remaining blocker is the provider-enforced D1 SQL quota plus the current extraction service's size limit on the two large export artifacts.
