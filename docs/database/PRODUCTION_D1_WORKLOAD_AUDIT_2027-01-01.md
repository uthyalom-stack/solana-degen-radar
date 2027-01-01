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
