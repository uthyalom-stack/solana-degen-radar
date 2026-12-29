# Multi-source meme-coin discovery

The discovery system stores source-attributed evidence in D1. A candidate's source count and discovery score are derived from persisted evidence; they are not a prediction of profitability.

## Pipelines and current coverage

| Method | Current implementation | Coverage / limitation |
|---|---|---|
| Raw Solana RPC | Bounded recent Tokenkeg and Token-2022 mint-initialization polling | Best-effort polling, not complete historical or real-time coverage. A streaming/indexer feed is needed for reliable early discovery. |
| Wallet relationships | Holder snapshots, wallet-cluster comparisons, shared-funder/co-holding evidence | Depends on wallet ingestion completeness. Co-holding is an inference, not proof of common control. |
| Liquidity and pools | DEX pair observations, persisted liquidity snapshots, configured AMM/launchpad program activity | Unique buyers and organic volume require transaction-level swap decoding; pool transaction counts are not unique buyers. |
| Social narrative before token | Repeated hashtags/cashtags from ingested social posts, plus token-alias matching | Coverage is limited to configured/ingested social sources; a viral term is not proof that a token will be created. |
| Launchpads and graduation | PumpPortal launch events and Pump.fun-to-Raydium/Meteora pool matching | Graduation is inferred from matching launch and downstream-pool evidence; retain the evidence chain. |
| Jito/bundle analysis | Optional configured Jito tip-account transfer indicators | Tip transfers are weak clues only. They do not prove bundle membership, coordinated ownership, or malicious activity. |
| Cross-chain capital | Optional configured bridge-program interaction monitoring | Program interaction alone does not decode bridge direction, source chain, asset, or USD value. Wormhole/deBridge message decoding/indexer data is still required. |
| Trading-route discovery | Bounded Jupiter mint-to-SOL quote checks | A quote is not a successful execution or a guaranteed sell. Provider errors and no-route responses remain unknown. |
| Image similarity | Exact normalized metadata image-URL reuse detection | Experimental. This is not perceptual hashing or visual embedding similarity. |
| Search-engine-assisted X research | Dashboard-generated Google queries restricted to publicly indexed X pages | Manual research only. Results may be incomplete, delayed or stale; no X API, automated X scraping, guaranteed coverage, engagement tracking or first-caller claims. Found mints must be independently verified through market and on-chain sources. |
| Developer/domain/community | Website, social, Telegram and GitHub URLs extracted from token metadata; creator attribution evidence | Does not yet validate domain age, repository history, developer identity, or community authenticity. |

## D1 migration

Apply migrations 0001–0013 in numeric order before deploying the Worker build. Migrations 0012 and 0013 add the append-only evidence ledger, point-in-time feature snapshots, durable outcome cohorts, immutable outcome-label revisions and calibration approval gates.

## Worker configuration

Optional Worker configuration:

- X_SEARCH_QUERIES: optional newline-separated official X API v2 recent-search queries (maximum 4 custom lanes).
- X_TRACKED_ACCOUNTS: optional comma-separated X usernames to monitor with from: searches (maximum 8 usernames; queried together in one lane).
- X_SCAN_INTERVAL_MINUTES: minimum minutes between X recent-search scans (default 15; bounded from 5 to 1440). The five-minute Worker cron does not call X on every tick.
- SOLANA_DISCOVERY_PROGRAM_IDS: verified launchpad/AMM program IDs to poll for recent activity.
- JITO_TIP_ACCOUNTS: verified Jito tip destination accounts. Tip activity is not bundle proof.
- BRIDGE_PROGRAM_IDS: verified Solana bridge program IDs. Full cross-chain attribution requires bridge-specific message decoding.

These values are intentionally empty by default. Do not populate them with guessed addresses.

## Read APIs

- GET /api/discovery/candidates
- GET /api/discovery/evidence?mint=<mint>
- GET /api/discovery/sources
- GET /api/discovery/narratives
- GET /api/social/x/early-signals (optional ?mint=<mint>)
- GET /api/social/x/callers

## Safety and interpretation

- Unknown data must remain unknown, never be treated as safe.
- Every evidence record retains source, timestamp, evidence type, confidence and payload.
- Do not infer unique beneficial ownership from a shared funder, shared bundle, or co-holding alone.
- Do not use discovery score as a buy signal. Risk and trade viability remain separate assessments.

## Canonical evidence and historical features

Provider observations are also appended to `evidence_events` with provider/source identity, source-event time (when known), system-observed time, ingestion time, payload hash, parser/schema versions, quality and confidence. Token-level exact-mint social observations remain separate from general social-post records and narrative associations.

The `historical-token-v1` feature set reconstructs immutable features from stored market snapshots and evidence that was both observed and source-dated no later than the historical assessment cutoff. It preserves missingness and exact evidence references. Legacy market snapshots are labelled as storage-pipeline observations when the original aggregator was not retained; they are not retroactively attributed to DexScreener or GeckoTerminal. See [Historical Feature Reconstruction](ai/HISTORICAL_FEATURE_RECONSTRUCTION.md).
