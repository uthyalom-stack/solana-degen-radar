# AI-0 Repository Audit — Intelligence Foundation

**Audited baseline:** main at merge commit c26adc370f1408e0effd0c5a29a168f058543fac  
**Audit date:** 2026-12-29  
**Scope:** Shared domain types/scoring, documented repository architecture, and selected D1 migrations. This is a targeted first-pass audit, not a claim that every provider or Worker route has been independently exercised.

## Executive finding

The repository already has a meaningful deterministic intelligence foundation: token snapshots, social observations, narratives, risk assessments, creator profiles, wallet activities/relationships, holder snapshots, breakout signals, X mention/engagement records, and deterministic backtesting.

It does **not yet contain a verified proprietary learning system**. The central gaps are point-in-time evidence contracts, reliable forward-outcome labels, model training/evaluation, calibrated probability outputs, and an evidence-grounded analyst interface.

Do not start by fine-tuning an LLM. First make historical observations and outcomes trustworthy.

## Requirement matrix

| Capability | Current state | Evidence / gap |
|---|---|---|
| Token market history | **Partial / foundation exists** | token_snapshots stores timestamped price, liquidity, volume, market cap, FDV, momentum and raw JSON. Need audit retention, sampling gaps, pair migration continuity, source provenance and executable-price quality. |
| Social observations | **Partial / foundation exists** | social_events, narrative_signals, x_mint_mentions, x_social_accounts, and x_engagement_snapshots exist. Generic SourceObservation has source/sourceId/observedAt/text/metrics. Missing a common versioned event contract, ingestion timestamp, source-quality score, deduplication across providers, and explicit coverage/freshness semantics. |
| Creator launch history | **Partial / foundation exists** | creators and creator_tokens exist, with counts and reputation fields. Need verify how creator identity is resolved, how failed launches are labelled, and whether creator histories are complete rather than limited to observed tokens. |
| Wallet activity history | **Partial / foundation exists** | wallets, wallet_activities, wallet_relationships, and holder snapshots exist. Transaction signatures are represented. Need verify complete transaction decoding, pagination/coverage, token-account handling, cost-basis reconstruction, and historical backfill. |
| Funding/relationship graph | **Partial** | Typed relationship records, confidence score, and evidence JSON exist. Relationship history lacks explicit first/last-seen fields in the inspected migration; confidence calibration and transaction-evidence completeness need work. Shared funding must not be treated as proof of common ownership. |
| Holder concentration | **Partial / foundation exists** | holder_snapshots records top-holder data. Need verify beneficial-owner treatment, vault/program exclusions, snapshot cadence and historical completeness. |
| Deterministic risk engine | **Implemented as heuristics; validation pending** | assessTokenRisk emits flags, passes, unknowns and a bounded 0–100 heuristic score. This is not a calibrated probability. Unknown fields affect score, but the result still receives a low/medium/high level; the API/UI should not imply low risk when evidence coverage is poor. |
| Momentum and breakout | **Implemented as heuristics; validation pending** | scoreMomentum and detectBreakoutSignals use fixed rules and confidence constants. Those confidence values are not shown to be empirically calibrated. Missing previous volume is replaced with half current volume, which can manufacture a 100% acceleration signal without a real baseline. |
| Survival estimate | **Present but not model-grade** | estimateTokenSurvival starts from hard-coded baseline percentages and adjusts them with hand-authored rules. These outputs must not be presented as learned/calibrated probabilities. It clamps minimum values to 1, so a configured zero probability is returned as 1. Replace or clearly relabel before relying on it. |
| Trade viability | **Present but heuristic** | evaluateTradeViability combines momentum and risk into a recommendation label. This is not a validated expected-return or risk-adjusted opportunity model. It needs evidence-coverage gates and an explicit insufficient-evidence/no-trade state. |
| Backtesting | **Foundation exists; research validity unverified** | runBacktestSimulation sorts snapshots chronologically and uses configurable momentum/risk entry rules, take-profit, stop-loss, holding time, fees and slippage. It does not by itself provide MFE/MAE labels, flexible return distributions, survival labels, confidence intervals, or proof of no look-ahead leakage. Need test missing-snapshot, migration, liquidity/exit, and point-in-time feature cases. |
| Forward outcome labels | **Missing in inspected schema/code** | No dedicated outcome-label store was found in the inspected files. Need forward returns by horizon, MFE/MAE, time-to-band, drawdown-before-band, liquidity-adjusted exit proceeds, and failed/untradeable status. |
| Point-in-time feature store | **Missing / incomplete** | Current snapshots and evidence JSON are useful raw ingredients, but no versioned feature snapshot contract with feature-definition version, model cutoff, ingestion time and source freshness was identified. |
| Model training and evaluation | **Missing** | No reproducible training pipeline, chronological split/walk-forward harness, calibration report, frozen test set, model registry or promotion gate was identified in the inspected repository. |
| LLM evidence analyst | **Missing** | No grounded retrieval/answer contract was identified. It should be added only after evidence references and structured assessments are reliable. |
| Assessment history and feedback loop | **Partial / missing** | Risk and signal records are stored, but no immutable, versioned prediction ledger tied to later outcomes and model versions was identified. |
| Flexible return outcomes | **Partial** | Backtesting has configurable take-profit/stop-loss values, but no flexible, empirical outcome distribution. No 2x/3x ceiling should be introduced. |
| No-trade / abstention | **Missing from current viability contract** | Existing viability recommendations are candidate/caution/disqualified labels. Add explicit insufficient-evidence and no-trade outcomes before presenting AI decisions. |

## Important implementation findings

### 1. Current numeric outputs must be labelled correctly

- Momentum, narrative, risk, viability, breakout confidence, and survival outputs are deterministic heuristics or rule outputs.
- A 0–100 score is not automatically a probability.
- Hard-coded breakout confidence values (for example 70/75/80/85) are not calibrated confidence intervals.
- The survival estimator's baseline percentages are hand-authored. Do not feed them to an LLM as ground-truth probabilities or train on them as labels.

### 2. Missing data must not silently become a neutral signal

The inspected momentum function defaults absent price change, volume, liquidity, buys and sells to zero. Its buy ratio defaults to 50 when transaction counts are absent. This may be acceptable for a display heuristic, but it is unsafe as a model feature without separate missingness indicators and data-coverage gates.

The breakout function defaults previous volume to half of current volume when no previous volume is provided. This creates an artificial volume acceleration. Require an actual comparable prior observation or return an unknown/insufficient-baseline state.

### 3. Historical truth is the highest-priority gap

Existing token snapshots and backtest trades are not equivalent to a complete labelled outcome dataset. Build point-in-time labels that preserve:
- tokens that failed, rugged, migrated, delisted or became untradeable;
- the maximum favourable and adverse excursion after each observation;
- returns at explicit horizons;
- time to return bands and drawdown before reaching them;
- exit liquidity, price impact, fees and slippage;
- gaps and uncertainty in the underlying data.

### 4. Wallet intelligence needs evidence-strength controls

The database has wallet relationship confidence fields and evidence JSON, but the inspected schema alone does not prove that transaction-level evidence is complete or that the confidence score is calibrated. Retain signatures and source references; separate confirmed links from inference; never equate a shared funding source with common ownership.

## Recommended next implementation order

1. **AI-1: Evidence contract and assessment ledger.** Define one versioned observation envelope, provenance IDs, event/ingestion timestamps, units, freshness, missingness, and immutable assessment records. Reuse existing tables where appropriate; do not duplicate raw event stores.
2. **AI-2: Outcome lab.** Build point-in-time forward labels and lifecycle status, including failed/untradeable tokens. Add leakage and reproducibility tests.
3. **AI-3: Backtest research audit.** Validate timestamp ordering, feature availability at entry, pair/migration handling, exit liquidity, fees/slippage, partial exits, and dataset-end treatment. Fix the volume-baseline issue in breakout detection.
4. **AI-4: Interpretable baseline models.** Only after dataset quality passes, train and calibrate survival/drawdown/return-band models using chronological and walk-forward evaluation.
5. **AI-5: Evidence-grounded analyst.** Add retrieval and LLM explanations only over structured, versioned evidence and validated model outputs.
6. **AI-6: Shadow/paper validation.** Record every prediction before outcomes occur and compare against later realised data. Do not enable autonomous live trading.

## Audit limitations

This first pass inspected the README, shared domain/scoring module, initial schema, wallet/backtesting migration, X early-intelligence migration, workspace package manifests, and Worker Wrangler configuration. It did not execute the repository's tests, replay production D1 data, validate provider credentials, inspect every Worker route/provider adapter, or prove deployment state. Items marked partial require deeper code/data verification before implementation is considered complete.

## Decision

Proceed with AI-1 only after mapping the existing migrations and Worker ingestion paths in detail. Preserve the current deterministic engines as baselines. The proprietary AI should learn from timestamped evidence and observed outcomes, not from invented labels or uncalibrated heuristic scores.
