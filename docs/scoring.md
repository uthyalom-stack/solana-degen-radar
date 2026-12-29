# Scoring model

Scores are deterministic heuristics for sorting research candidates. They are not probabilities, investment recommendations, or guarantees of safety. Keep the component evidence alongside each score and recalibrate against timestamped historical outcomes before using scores for decisions.

## Narrative score (0–100)

The shared function normalizes each input to 0–100 and applies these weights:

| Dimension | Weight | Current input interpretation |
|---|---:|---|
| Mention growth | 30% | Number of narrative signals captured in the last 24 hours, scaled by eight per mention |
| Source coverage | 20% | Distinct source identifiers in the last 24 hours, scaled by 25 per source |
| Engagement acceleration | 15% | Log-scaled sum of reported engagement metrics |
| Novelty | 10% | 100 for narratives first observed within 24h, 50 within 72h, otherwise 0 |
| Cross-platform spread | 15% | Distinct source prefixes/platforms, scaled by 35 |
| Persistence | 10% | Distinct active UTC dates in the 24h window, scaled by 25 |

The current keyword taxonomy is intentionally small and transparent. A narrative with zero recent signals can still exist in storage, but its score will fall as its recent activity disappears.

## Momentum score (0–100)

Momentum combines one-hour price change, one-hour volume relative to liquidity, and buy share of one-hour transactions. Missing market values currently fall back to neutral/zero inputs, so inspect raw snapshots and do not interpret a low score as an absence of activity.

## Risk score (0–100; higher means more risk)

Risk starts at 50 and adjusts for observed liquidity, FDV/liquidity, pair age, volume/liquidity, sell pressure, mint authority, freeze authority, Token-2022 transfer fee/hook/permanent-delegate/non-transferable state, holder concentration, LP burn evidence, sell-route evidence, creator evidence, and price/liquidity deterioration. Unknown inputs add a bounded uncertainty penalty. `partial` means at least one relevant field was unavailable or not checked; it does not mean the token passed checks.

Every assessment now returns:
- `factors`: scored contributions with category, direction, weight and observed value.
- `coverage`: known checks, total checks, percentage and confidence (`confirmed`, `strong`, `weak` or `unknown`).
- `passes`, `flags`, `unknowns`, `evidence` and `heuristicNotice`.

A high coverage percentage means more checks were available. It does not guarantee safety: sellability and LP checks are bounded by RPC/Jupiter availability, and creator attribution proves the mint-initialization fee payer rather than beneficial ownership.

## Opportunity assessment

`assessTradeOpportunity` combines risk, momentum, liquidity, observation freshness, creator resolution, sell-route evidence, social coverage and optional calibration data.

- It always produces five scenarios: strong upside, moderate upside, sideways, moderate downside and severe downside.
- Multipliers are derived from observed liquidity, volatility and risk. There is no fixed 2x/3x target.
- `probabilityPct` stays `null` unless an explicitly approved calibration report passes leakage and chronological split checks and contains the required distinct-mint train/calibration/test cohorts. A research-only report never enables probabilities. Approved values are empirical bucket frequencies, not model confidence.
- Hard blockers produce `verdict: "avoid"` and `noTrade: true`.
- Position sizing returns a recommended paper amount, maximum loss and invalidation level. It does not execute a trade.

## Forward outcomes and calibration

`OutcomeService` stores forward returns at 1h, 6h and 24h from recorded snapshots. It marks missing future observations as `insufficient_future_data`, preserves immutable outcome-label revisions, and keeps calibration blocked until an explicitly approved, leakage-checked chronological report meets distinct-mint cohort gates. Until then, opportunity probabilities remain hidden.
