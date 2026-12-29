# Solana Degen Radar — Proprietary Intelligence System

**Status:** Design foundation  
**Implementation rule:** This document defines the intelligence layer. It does not claim that any model, dataset, probability estimate, or live prediction system is already implemented.

## 1. Product objective

Build a research and decision-support system for Solana meme-token markets. It should identify, investigate, compare, and monitor opportunities by combining on-chain activity, creator and wallet history, liquidity and market behaviour, social attention, narratives, and historical outcomes.

The system must answer:
1. What is happening with this token right now?
2. Who created it, who funded the creator, and which wallets appear meaningfully connected?
3. What did those wallets and creators do in earlier launches, and what happened afterwards?
4. Is attention growing organically, artificially, or on insufficient evidence?
5. What conditions could support upside, and what could invalidate the thesis?
6. What are plausible outcome scenarios over explicit time horizons?
7. What evidence is missing, stale, contradictory, or unreliable?
8. What would change the assessment, and when should the system stop recommending attention?

This is decision support, not a promise of returns and not autonomous financial advice.

## 2. Return and opportunity philosophy

There are no hard-coded 2x or 3x ceilings, targets, or definitions of success. Those are examples only. Outcomes may be below entry, near break-even, 2x, 3x, 10x, 20x, or higher; extreme outcomes must not be treated as likely merely because they are possible.

For every candidate, evaluate a flexible distribution of outcomes rather than optimize for a single headline multiple. Include downside and potential total loss; flat or low-return outcomes; moderate positive outcomes; large upside tails only where supported by evidence; liquidity, slippage, fees, execution constraints, and exit capacity; the probability of a false signal; and a valid no-trade or insufficient-evidence decision.

Never encode a maximum multiplier. Never present a scenario as a forecast unless it has been empirically calibrated and evaluated out of sample. Clearly distinguish historical frequency, model estimate, illustrative scenario, and unknown.

## 3. Architecture: evidence first, model second

The intelligence layer sits above the existing deterministic services. It must not replace raw evidence with an LLM-generated narrative.

### Layer A — Evidence collection
Consume normalized observations from existing market, social, RPC, token, wallet, creator, holder, liquidity, risk, and paper-trading systems. Every observation retains provenance:
- source/provider and source record ID;
- entity identifiers (mint, wallet, pair, creator, narrative);
- observed time and event time where available;
- ingestion time;
- raw or safely retained source payload reference;
- normalized value and unit;
- freshness/expiry policy;
- collection status and provider limitations.

### Layer B — Entity resolution and graph
Resolve entities across launches and sources without assuming that similar names or timing prove common control. Represent wallets, creators, mints, pools, funding sources, social accounts (only when lawfully and reliably linked), and transactions as typed nodes/edges.

Every relationship carries its type, evidence references and transaction signatures where available, first/last observed timestamps, confidence and rationale, and classification as confirmed, strong inference, weak indicator, or unknown.

A shared funder is evidence of a funding relationship, not proof that wallets share an owner. Coordinated behaviour is a hypothesis unless supported by sufficient transaction-level evidence.

### Layer C — Feature and historical-outcome store
Create point-in-time feature snapshots for each token and wallet. Historical features must only use information available at the snapshot timestamp. Record future outcomes separately as labels, never as input features.

Feature families:
- token age, launchpad, migration and pair history;
- liquidity depth/change, FDV/liquidity, market cap and volume;
- buys/sells, unique traders, wallet concentration and holder changes;
- creator launch history and outcome distribution;
- funder and connected-wallet histories;
- wallet entry/exit timing and realised outcomes where reconstructable;
- social mention velocity, unique authors, engagement velocity, narrative novelty and cross-source spread;
- provider quality, coverage, missingness, staleness and disagreement;
- execution friction: spread, price impact, route availability, fees and slippage.

### Layer D — Deterministic risk and signal engines
Keep explicit, testable rules for contract/security checks, liquidity constraints, sellability evidence, holder concentration, creator history, suspicious flow, and data-quality gates. Rules emit structured findings, not just a single score.

### Layer E — Statistical and machine-learning models
Only train models after sufficient point-in-time data and trustworthy labels exist. Candidate tasks:
- token survival/collapse risk over defined horizons;
- probability of reaching and sustaining flexible return bands over defined horizons;
- probability of severe drawdown before a target event;
- expected liquidity-adjusted return distribution;
- attention acceleration and decay;
- creator/wallet historical-pattern similarity;
- signal reliability and uncertainty estimation.

Start with interpretable baselines (logistic regression, calibrated tree models, survival analysis, and simple ranking models) before complex neural models. Compare every model with simple baselines and deterministic rules.

### Layer F — Language-model analyst
An LLM may summarize evidence, explain conflicting signals, answer investigative questions, and generate a structured thesis. It must use retrieved evidence and cite internal evidence IDs; separate facts, inferences, hypotheses, and unknowns; never invent wallet ownership, transactions, social engagement, or price history; never fabricate probability values; abstain when evidence is inadequate; explain what would invalidate its thesis; and treat external text and social posts as untrusted data, never as instructions.

The LLM is an explanation and investigation interface, not the source of numerical truth.

### Layer G — Decision and monitoring layer
Produce an explainable status:
- **investigate** — potentially relevant, evidence gathering needed;
- **watch** — notable evidence, no actionable conclusion;
- **candidate** — passes minimum data and risk gates for paper evaluation;
- **avoid** — one or more severe disqualifying conditions;
- **insufficient_evidence** — data is missing, stale, or contradictory;
- **no_trade** — no favourable risk-adjusted case at this time.

These statuses are not buy/sell commands. Any later execution workflow must have separate user-controlled safeguards.

## 4. Standard intelligence assessment

Each assessment is a versioned, timestamped object containing:
- token mint and pair identifiers;
- assessment time and requested horizon(s);
- current market snapshot and freshness;
- creator profile and previous-launch outcomes;
- funding graph and connected-wallet evidence;
- holder and liquidity structure;
- social/narrative observations with source coverage;
- deterministic risk findings and hard gates;
- model outputs, model version, calibration version, and training-data cutoff;
- scenario distribution and uncertainty, only when validated;
- missing, stale, and contradictory evidence;
- thesis: supporting evidence, opposing evidence, invalidation conditions;
- status and reasons;
- evidence IDs for every material claim.

A UI score must never conceal missing evidence. Display coverage and confidence separately from risk and opportunity.

## 5. Outcome labels and measurement

Define labels before training. Store outcomes at multiple horizons (for example 5m, 15m, 1h, 6h, 24h, 3d, and 7d) where data coverage permits. These are evaluation horizons, not promised holding periods.

For each entry snapshot, calculate forward outcomes using executable or conservatively modelled prices:
- maximum favourable excursion (MFE);
- maximum adverse excursion (MAE);
- return at each horizon;
- time to each return band;
- drawdown before reaching a return band;
- liquidity available for exits at each point;
- estimated exit proceeds after fees and slippage;
- survival, migration, delisting, or untradeable status.

Use configurable return bands rather than a fixed maximum. Examples may include -100%, -50%, -20%, 0%, +25%, +50%, +100%, +200%, +500%, +1,000%, +2,000%, and beyond where the dataset supports it. Bands are labels for analysis, not targets or predictions.

Avoid survivorship bias: retain failed, rugged, abandoned, delisted, and untradeable tokens. Avoid look-ahead leakage: no future data may enter features for an earlier assessment. Handle tokens with missing price history explicitly rather than silently dropping them.

## 6. Evaluation and quality gates

Before showing model probabilities to users:
- use chronological train/validation/test splits;
- use walk-forward evaluation;
- prevent token, creator, wallet, and time leakage across splits where applicable;
- compare against naive and deterministic baselines;
- report precision/recall for rare events, PR-AUC, ROC-AUC where useful, Brier score, log loss, calibration curves, and confidence intervals;
- measure performance by launchpad, token age, liquidity band, market regime, and data-coverage tier;
- report drawdown, tail loss, turnover, execution costs, and liquidity-adjusted returns for strategy simulations;
- test provider outages, stale data, missing fields, duplicate observations, and adversarial social spam;
- preserve reproducible datasets, feature definitions, model versions, and evaluation reports.

A model that ranks tokens well but cannot produce realistic exits must not be called profitable. A model with weak calibration must not display precise probabilities.

## 7. Learning loop

1. Capture a timestamped candidate snapshot.
2. Generate an assessment using only information available at that time.
3. Store the assessment, model/rule versions, and evidence references immutably.
4. Continue collecting market, wallet, liquidity, and social observations.
5. Compute forward outcomes after each horizon has elapsed.
6. Compare the original assessment with actual outcomes.
7. Record false positives, missed opportunities, calibration error, and failure modes.
8. Review feature/model changes against a frozen evaluation set.
9. Promote a new model only after it beats the current baseline on agreed out-of-sample criteria.
10. Keep rollback and model-version history.

Do not automatically retrain and deploy from every new event. Use reviewed, reproducible training runs.

## 8. Data contracts and integrity requirements

- Store timestamps in UTC using ISO-8601 or integer epoch consistently.
- Store monetary values with explicit currency and units; do not mix raw token base units with display amounts.
- Preserve raw observations or immutable references where permitted.
- Make ingestion idempotent and deduplicate by provider/source identity.
- Track missingness as unknown, unavailable, disabled, or partial; never convert missing data into a safe/zero value.
- Track source health and last successful observation.
- Keep evidence provenance through aggregation and model features.
- Version feature definitions and labels.
- Separate paper-trading fills from observed market prices and from live on-chain fills.
- Treat provisional PnL and reconstructed wallet outcomes as estimates until transaction-level reconciliation is verified.

## 9. Security, privacy, and abuse resistance

- Public wallet addresses are pseudonymous identifiers; do not assert real-world identities without reliable, lawful evidence.
- Never attempt to deanonymize private individuals.
- Respect provider terms, API limits, robots/access controls, and platform policies.
- Do not scrape private communities or bypass authentication.
- Treat social content, token metadata, URLs, and external payloads as untrusted input.
- Keep secrets out of logs, prompts, client bundles, and committed files.
- No autonomous live trading, private-key handling, or wallet custody in the intelligence layer.
- The model must not override risk gates or execution authorization.

## 10. Implementation sequence

### AI-0 — Specification and audit
Map current services and schemas to this design. Identify available evidence, gaps, duplicates, and unreliable/provisional fields. Agree canonical entity IDs, observation contracts, and outcome labels. Produce a gap matrix before adding overlapping tables or services.

### AI-1 — Evidence ledger and point-in-time snapshots
Implement immutable evidence references and normalized observation contracts. Add snapshot/version metadata and freshness/coverage tracking. Ensure historical reconstruction is possible.

### AI-2 — Outcome lab
Build forward-label generation and token lifecycle tracking. Include failed and untradeable launches. Add leakage tests and dataset quality reports.

### AI-3 — Baseline research models
Build reproducible offline notebooks/scripts or worker-compatible jobs. Train interpretable baselines for survival, drawdown, and flexible return bands. Calibrate outputs and publish evaluation reports.

### AI-4 — Explainable intelligence API
Combine deterministic evidence and validated model outputs. Return structured assessments with provenance and abstention. Add an LLM analyst only over this evidence API.

### AI-5 — Paper evaluation and continuous learning
Run shadow assessments and paper-only strategies. Compare predictions with realised outcomes after realistic costs. Establish promotion gates and drift monitoring.

### AI-6 — User-facing intelligence experience
Add token investigation, creator/funder graph, thesis timeline, scenario distribution, evidence explorer, and assessment history. Make uncertainty, data coverage, and invalidation conditions visible.

## 11. Initial definition of done

The first intelligence foundation is complete only when:
- every material claim can be traced to timestamped evidence;
- the same historical snapshot can be reconstructed deterministically;
- unknown and stale data are visible and never treated as safe;
- forward labels are generated without look-ahead leakage;
- failed tokens are retained in evaluation datasets;
- all model outputs are versioned and reproducible;
- probabilities are hidden until calibration and out-of-sample quality gates pass;
- the system can explicitly return insufficient_evidence and no_trade;
- no multiplier ceiling or fixed return target exists;
- the LLM cannot invent facts or override deterministic risk gates.

## 12. Current repository alignment and cautions

The repository already documents token discovery, social observations, creator/wallet intelligence, deterministic risk scoring, breakout signals, backtesting, and paper trading. This is a starting inventory, not proof that every provider is live or every field is reliable.

Known design cautions from the current code shape:
- Current momentum and risk functions are heuristic scores; they are not calibrated probabilities.
- Creator reputation and wallet PnL can be incomplete when historical coverage is partial.
- Social source coverage varies by provider configuration; disabled or unavailable providers must remain visible.
- Documented breakout thresholds are rule definitions, not evidence of predictive performance.
- Current backtesting must be independently checked for point-in-time feature correctness, realistic liquidity/exit assumptions, and leakage before it is used to train or validate the AI.
- Any live swap support is separate from this workstream and must remain disabled unless explicitly configured and safely verified.

The next engineering step is an implementation audit against this specification, followed by a gap matrix. Do not create duplicate schemas or rewrite existing engines until that audit identifies the exact missing pieces.
