# AI-1 Review of OpenHands Production-Readiness PR #6

**Review date:** 2026-12-29  
**Reviewed head:** `e20416b75678066df3aaa6784ba423fc6691cd1c`  
**Base:** `main` at `c26adc370f1408e0effd0c5a29a168f058543fac`  
**Scope:** static review of the PR diff and selected new services/migrations. GitHub Actions CI for the PR head completed successfully. No live D1, provider, or Cloudflare deployment verification was performed.

## Executive decision

PR #6 substantially advances the platform and should be treated as the new implementation baseline for the next AI work. It adds creator attribution, bounded funding traces, evidence graph tables, forward outcome labels, versioned opportunity assessments, provider health and paper-trading hardening.

**Do not duplicate these systems.** Our next AI work should build on them. However, PR #6 does not yet provide a complete canonical evidence ledger or a research-grade historical cohort. Some new data products also need methodological safeguards before they can support model training or strategy claims.

PR #6 is still open and draft; this review does not approve merging or deployment.

## 1. What PR #6 now provides

| Capability | PR #6 contribution | Remaining qualification |
|---|---|---|
| Creator attribution | Parses mint initialization transaction and records fee-payer attribution with evidence and limitations. | Fee payer is not proof of beneficial ownership or control. |
| Funding graph | Persists bounded SOL funding edges with signature, slot, time, amount, confidence and evidence. | Coverage is bounded; shared funder is not common-owner proof. |
| Creator launch outcomes | Persists status, current/peak liquidity and market-cap evidence. | Status thresholds are heuristic and must not be presented as calibrated creator skill. |
| Forward outcome labels | Adds entry/exit return, MFE/MAE, exit liquidity and status fields. | Current cohort selection and upsert behaviour are not suitable for immutable research labels. |
| Opportunity assessments | Stores append-only assessment JSON, evidence JSON/hash, engine version, verdict and no-trade. | Evidence payload needs canonical evidence IDs, complete source coverage and reproducible feature versioning. |
| Provider health | Adds adapter health and disabled/unavailable semantics. | Health is not equivalent to source coverage or successful historical ingestion. |
| Paper trading | Adds sessions, partial exits, fees, stale-price checks and controls. | Paper results remain separate from live fills and must not be represented as realized on-chain performance. |

## 2. Findings requiring follow-up

### A. Outcome labels are currently mutable

`OutcomeService.computeOutcomeLabels` uses an upsert on `(mint, entry_observed_at, horizon)`. Re-running the job can rewrite an existing label as new snapshots arrive. This conflicts with the immutable-label requirement.

**Required direction:** preserve every label computation as an append-only revision, or make the label immutable after a defined horizon-completion rule. Record label version, source snapshot IDs, computation version and the exact observation cutoff. A later correction must create a new revision and retain the prior value.

### B. Outcome cohort selection is biased

The service selects only the latest bounded set of mints by latest snapshot (default 20), then a small number of entry snapshots per mint. Tokens with no market snapshot are excluded entirely. This is a useful bounded worker job, not a representative historical research cohort.

**Required direction:** introduce a durable token-launch cohort registry/queue with cursor-based processing. Include failed launches, never-paired tokens, no-route tokens, abandoned tokens and tokens that never became tradeable. Keep absence of data distinct from a zero return or a successful outcome.

### C. Horizon matching needs an explicit tolerance

The current query accepts a snapshot at or after the target time minus two minutes. A snapshot slightly before the nominal horizon can therefore be used as the exit observation.

**Required direction:** require an observation at/after the horizon, or record actual elapsed time and use a documented symmetric tolerance that cannot silently turn a pre-horizon observation into the horizon exit.

### D. Liquidity-adjusted return is only an illustrative execution estimate

The current calculation simulates one fixed notional (up to $100 or 2% of exit liquidity) with fixed slippage and fee assumptions. It does not model entry execution, position-size sensitivity, pool-specific price impact, failed exits or route availability over the full holding period.

**Required direction:** label this field as an illustrative exit estimate until a full entry-and-exit simulator exists. Future evaluation should test multiple notionals and use observed route/pool depth, fees, price impact and failed-exit states.

### E. Label count is not calibration sample size

The summary's `calibrationReady` flag becomes true at 100 computed labels. Multiple horizons and entry points from the same mint are not independent samples.

**Required direction:** rename this to a review threshold or calculate unique-mint and unique-launch cohort counts. Calibration must additionally require chronological train/calibration/test separation, coverage checks and leakage controls. Do not expose probabilities merely because a row count threshold is reached.

### F. Social source diversity is conflated

`OpportunityService` sets `independentSources` to the maximum of narrative source count and X author count. X author count measures author breadth, not independent providers; narrative association does not necessarily prove an exact mint match.

**Required direction:** keep provider/source diversity, unique-author breadth, exact-mint match confidence and narrative association as separate fields. A single provider with many authors must not be described as independent multi-source corroboration.

### G. Canonical evidence ledger remains incomplete

The new migrations add funding edges, creator launch outcomes, outcome labels, provider health history and immutable opportunity-assessment rows. They do not yet define one normalized evidence-event contract for all market, on-chain, wallet, social and provider observations.

**Required direction:** implement a minimal append-only evidence ledger or extend existing `discovery_evidence` with a versioned contract containing:
- stable evidence ID and entity/type;
- provider/source and source-record ID;
- source event time, system observed time and ingestion time separately;
- payload hash/reference, schema version and parser/decoder version;
- confidence/quality plus reason and evidence basis;
- idempotency key, deduplication rule and explicit missingness;
- links from assessments/features to the exact evidence IDs consumed.

Do not duplicate raw payloads unnecessarily; preserve immutable references and hashes.

## 3. Existing audit findings to re-check against PR #6

The earlier AI-1 ingestion audit identified a wallet activity column mismatch, creator counter idempotency risk, sparse wallet transaction coverage, selection-biased token snapshots, missing two-clock provenance and heuristic defaults. PR #6 changes several of the affected write paths, so these findings must be re-verified against the final merged code rather than assumed still present or fixed.

In particular:
- Confirm the wallet activity insert uses the actual migrated column name and add a real-schema integration test.
- Confirm creator/mint association insertion and aggregate counters are idempotent under repeated scans.
- Confirm bounded wallet history records coverage windows, pagination state, decoder limitations and ingestion failures.
- Confirm every new migration is applied in a disposable D1/SQLite test database; production D1 remains unverified.
- Confirm unknown/missing market and social values remain null/unknown and are not converted to neutral-looking feature values.

## 4. Recommended next implementation sequence

1. **Review and reconcile PR #6.** Resolve correctness findings and verify migrations/write paths before merging.
2. **AI-1A — Canonical evidence ledger.** Build a minimal normalized, append-only event contract and idempotent writer; attach exact evidence references to assessments.
3. **AI-1B — Point-in-time feature snapshots.** Persist versioned features, source coverage/freshness and missingness at assessment time. Never join future evidence into past features.
4. **AI-2 — Historical cohort and outcome lab.** Add launch cohort tracking and immutable/revisioned outcome labels, including untradeable and no-data outcomes.
5. **AI-3 — Research evaluation.** Chronological replay, liquidity/fee/slippage/failed-exit modelling, unique-token sample counts and walk-forward validation.
6. **AI-4 — Grounded analyst.** Only after the evidence and evaluation contracts are reliable; LLM claims must cite internal evidence IDs and abstain when evidence is insufficient.

## 5. Verification boundary

Verified from GitHub:
- PR #6 is open and draft, targeting `main`.
- Its head is `e20416b75678066df3aaa6784ba423fc6691cd1c`.
- It is one commit ahead of main and zero commits behind at review time.
- The pull-request CI workflow completed successfully.

Not verified:
- Live provider calls or real-world data coverage.
- Production D1 migration state or live D1 contents.
- Cloudflare deployment or Vercel production behaviour.
- Completeness of historical token/wallet data.
- Statistical validity of any risk, creator, opportunity or return estimate.

No merge, deployment, secret changes or live trading action was performed.
