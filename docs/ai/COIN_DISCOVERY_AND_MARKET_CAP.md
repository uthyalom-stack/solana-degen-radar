# Phase 3 — Coin discovery and market capitalisation

## Eligibility

Discovery has no fixed minimum market-cap threshold. A token is eligible for research at any reported positive market cap, including approximately $1,000, $1,200, $1,500, $2,000 and values above that. These are examples, not buckets, floors, or required targets. Missing market cap does not exclude a newly launched token; it remains visible with market-cap data marked missing until a provider reports it.

A reported zero is not used as a substitute for missing data. FDV is not silently substituted for market cap.

## Market observations

For each available pair observation, retain:
- USD price and native/SOL price where the provider reports it.
- USD liquidity and 5-minute / 1-hour volume where available.
- Market cap in USD and SOL when a usable SOL/USD conversion is available.
- The market-data source and observation timestamp.
- The raw provider response and source-attributed evidence.

DEX pair market cap is provider-reported market cap. PumpPortal bonding-curve market cap is a separate indicative estimate derived from virtual reserves; it is not withdrawable liquidity, pool depth, or proof of an executable buy/sell route. Keep that distinction visible.

Freshness is based on the observation timestamp. The dashboard marks market-cap observations older than 30 minutes as stale. Missing, stale, and observed values must remain distinguishable.

## Evidence-weighted ranking

The market rank is a research ordering, not a buy signal. It combines:
- Launch/pair freshness.
- Volume relative to observed liquidity.
- Buy pressure when transaction counts are available.
- Liquidity depth.
- Short-term price momentum.
- Convergence across distinct recorded evidence source types when prior evidence exists.
- Market-cap stage as a modest component.

Market cap contributes only 10% of the available weighted score. There is no market-cap cutoff. The rank is normalized over available inputs, and a separate coverage percentage indicates how much evidence was available. Missing fields are excluded from the score rather than interpreted as zero or as a negative signal. Candidates with sparse evidence remain discoverable but should be treated as lower-confidence research.

The market rank includes source-type convergence when available and is separate from the persisted multi-source evidence score. The latter reflects source-attributed discovery evidence and source-type count; neither score is a probability of success.

## Candidate coverage and limits

The scanner merges recent Solana mint initialization, PumpPortal launch events, DEX Screener latest profiles/boosts and social-originated token candidates. Market pairs are deduplicated by mint, with the deepest observed pair retained for that mint. Up to 30 market pairs are persisted per pass for richer early discovery; the scanner remains bounded to protect free-tier resources. PumpPortal raw launch events remain retained even when a token has not yet obtained a DEX pair.

The discovery candidates endpoint removes records that have not been rediscovered within the previous 24 hours. Market-cap observations older than 30 minutes are still displayed as stale rather than silently presented as current.

This is bounded polling, not complete chain indexing. A token can be missed between polls, and a token without an indexed pair may have no price, liquidity, or volume yet. Source failures and missing data must be surfaced rather than hidden.

## Completion checks

- Any positive reported market cap is eligible; no $3k/$5k/$20k floor or bucket is applied.
- USD and SOL market cap are shown when conversion is available.
- Price, liquidity, 5m/1h volume, source, and freshness are visible.
- Missing values are labelled as missing, never fabricated as zero.
- Ranking uses multiple observed signals and reports evidence coverage.
- Duplicate mints are collapsed and stale market-cap observations are labelled.
- PumpPortal virtual-reserve estimates remain explicitly distinct from real pool liquidity.


## Public narrative and viral-potential research

Phase 3 also researches whether a token's meme or cultural narrative could attract wider attention. A bounded hourly pass checks Google News RSS search, public Reddit search and previously captured social observations. Exact token name/symbol matching reduces ticker collisions; each retained item keeps its URL, source, timestamp and available engagement.

When Cloudflare Workers AI is configured and the shared daily AI budget permits, one batch inference evaluates the meme hook, cultural timing, shareability, community participation, creator/influencer pickup, cross-platform spread, attention acceleration and counter-evidence. It returns a qualitative score, thesis, catalysts, risks, momentum label and confidence. The score is not a probability of virality. If AI is unavailable or rate-limited, an explicitly labelled deterministic evidence-only fallback is saved.

Narrative potential contributes 15% of the market-discovery rank when research is present. Missing research stays unknown and lowers coverage; it is not imputed as a positive or zero signal. Research is capped at five due candidates per scan, with a one-hour per-token refresh window. See `NARRATIVE_VIRAL_POTENTIAL_RESEARCH.md`.
