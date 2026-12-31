# Phase 4 — AI intelligence and decision engine

## Implemented in this phase branch

- `POST /api/ai/model-status` performs a real, small verification request against the configured Cloudflare Workers AI binding or external OpenAI-compatible provider. It reports `connected`, `not_configured`, or `error`; configuration presence alone is not called a successful connection.
- The dashboard workspace is available at `/decision` (linked from the Analyst page) and presents the model probe, score coverage, factor breakdown, supporting/counter evidence, assumptions, unknowns and conditional entry/exit considerations.\n- `POST /api/ai/decision` accepts a token mint and builds an evidence context from the latest market snapshot, risk assessment, narrative research, captured social observations, creator profile, bounded funding edges, wallet relationship records and the canonical evidence ledger.
- A deterministic factor breakdown separates market freshness, liquidity, momentum, token risk, creator history, narrative and social attention. Each factor can be observed, partial or unknown. Missing inputs are excluded from the weighted score and lower coverage; they are never silently changed to zero or treated as positive.
- When a model is configured and daily AI budget remains, the model returns a structured thesis, status, supporting/opposing claims, assumptions, unknowns, entry/exit considerations and invalidation conditions. Factual claims without a valid evidence-ledger reference are discarded.
- Every assessment is versioned and persisted in `ai_decision_assessments` with model status, deterministic score, coverage, status, assessment JSON and evidence IDs.
- Creator/funder logic inspects prior launch outcomes, observed wallet activity, direct SOL funding edges and repeated upstream funders across wallets that launched tokens. Closely timed common-funder patterns are surfaced only as weak investigation hypotheses; they do not prove common ownership or coordinated control.
- The endpoints require admin authentication. No wallet signing, live trading or transaction submission is part of this phase.

## API usage

Both endpoints require the existing admin authorization header.

```http
POST /api/ai/model-status
```

```http
POST /api/ai/decision
Content-Type: application/json

{"mint":"<Solana token mint>"}
```

## Important boundaries / remaining verification

- The model connection probe is a live request only when an operator calls the protected endpoint. CI does not call external AI providers.
- The daily AI request limit defaults to 5 and is shared with existing AI workloads through `ai_usage_daily`.
- Social matching is a bounded seven-day query against observations already captured by configured adapters; it is not a complete search of X, Telegram, Discord or the public internet.
- Wallet relationships and funding edges are only as complete as the bounded RPC history already collected. Shared funders and temporal clustering are not proof of shared control.
- Entry/exit considerations are conditional research checks, not buy/sell instructions or price targets.
- The deterministic score is a research-prioritisation score, not a probability of profit, survival or virality. It is not yet calibrated against an out-of-sample outcome dataset.
- Before production use, run the migration, verify the configured model via the protected endpoint, exercise the decision endpoint against known tokens, and review output/evidence references. Production deployment is separate from this development PR.
