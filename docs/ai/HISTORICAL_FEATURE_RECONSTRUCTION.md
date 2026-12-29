# Historical Feature Reconstruction

**Feature set:** `historical-token-v1`  
**Implementation:** `apps/worker/src/intelligence/historical-feature-reconstruction.ts`

## Purpose

Turn stored market snapshots and canonical evidence events into immutable, reproducible token feature vectors at each historical observation time. The output is intended for strategy research and later chronological model evaluation; it is not a trade signal or calibrated probability.

## How reconstruction works

1. Select one deterministic market snapshot per mint and observation timestamp (highest observed liquidity, then stable pair/id ordering).
2. Append that snapshot to `evidence_events` using the canonical ledger and a deterministic idempotency key. Legacy snapshots are labelled `market_snapshot_pipeline`; they are not falsely attributed to DexScreener or GeckoTerminal because the original aggregator was not consistently retained.
3. Retrieve only token evidence for which both `observed_at` and any non-null `source_event_at` are no later than the feature's assessment time.
4. Build a versioned feature vector with market, security, route, mint-initialization, exact-mint social, launchpad and selected on-chain activity fields.
5. Persist values, explicit missingness, coverage metadata and the exact evidence IDs through `EvidenceLedger.snapshotFeatures`. Existing snapshots are append-only and reruns are idempotent.

## Feature families

- **Market:** price, liquidity, volume windows, market cap, FDV, momentum, buy/sell counts and pair age.
- **Security:** mint/freeze authority, holder count, top-10 concentration, LP-lock and creator-holder fields when a time-valid security snapshot exists.
- **Execution:** point-in-time Jupiter sellability probe status at the tested size/time.
- **Creator:** mint-initialization signature, slot and mint authority at initialization, plus creator fee-payer/address and bounded funding-edge observations when a time-valid creator-resolution event and wallet funding evidence exist. The fee payer is not inferred from mint authority and is never presented as proof of beneficial ownership.
- **Social:** exact-mint mention count and distinct provider/platform count in the preceding 24 hours. Authors and narrative associations are not counted as independent providers.
- **Launch/on-chain:** observed launchpad events, monitored program interactions, Jito tip-transfer indicators and bridge-program interactions, with the same conservative interpretation as their source evidence.

## Point-in-time integrity

- A record observed after the assessment cutoff is excluded even if its source-event timestamp is earlier. Late-arriving evidence cannot rewrite what was knowable at the historical decision time.
- A source event timestamp after the cutoff is excluded even if it was ingested earlier.
- Missing evidence is represented in `missingness_json`; no mention, route, holder or creator evidence is not treated as a clean pass.
- The feature snapshot stores the exact evidence IDs and source cutoff used.
- Feature-set changes require a new version rather than rewriting prior snapshots.

## Operation

The Worker cron attempts up to 25 unprocessed historical snapshots per five-minute run. The protected internal/admin endpoint can process a larger bounded batch:

- `POST /api/research/features/reconstruct` with optional `{"limit":100}` (maximum 250).
- `GET /api/research/features/summary` returns feature-set coverage counts and explicitly reports that probabilities are disabled.

## Known limitations

- Legacy market snapshots do not consistently retain the original upstream market aggregator identity; reconstructed market evidence is therefore attributed to the storage pipeline, not an invented provider.
- The current dataset contains only snapshots and evidence actually captured and retained by this repository. It cannot recreate missing pre-deployment history, complete historical social feeds, every token that never entered discovery, full pool reserves, or executable fills.
- Market-pair selection uses the highest-liquidity pair observed at a timestamp. Multi-pool aggregation and pool migration continuity need a later dedicated feature-set version.
- Complete wallet funding trees, transaction-level unique buyers and actual historical swap fills are not asserted by this feature set. Creator/funder features remain bounded by the recorded RPC history and observed resolution time.
- No model training, calibration approval, probability exposure, autonomous trading or live swap execution is enabled by reconstruction.
