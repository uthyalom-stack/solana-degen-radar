# Meme Narrative and Viral-Potential Research

## Goal

Discovery does not stop at a token's market cap or mention count. For a bounded set of newly discovered candidates, Radar checks public web and social evidence for a recognisable meme/cultural hook, current relevance, shareability, community participation, creator/influencer pickup, cross-platform spread, and attention acceleration.

## Sources

- Google News RSS search for the token name and symbol with Solana/meme context.
- Public Reddit search results.
- Previously captured social observations in the Radar database, including X where the official X API integration is configured.

Every retained item stores its source type, URL, text excerpt, observation time and engagement when supplied by the provider. Ticker/name matches use exact word-boundary matching to reduce accidental ticker collisions. Search results are bounded; private communities and sources not indexed by these providers are not covered.

## AI assessment

When the Cloudflare Workers AI binding is configured and the shared daily AI request budget is available, one batch request assesses up to five due candidates. The model must use only supplied evidence and return:
- a qualitative 0–100 narrative-potential score (not a probability);
- an evidence-grounded thesis;
- plausible attention catalysts;
- counter-evidence and risks;
- attention state (emerging, accelerating, flat, declining or insufficient data);
- confidence and evidence limitations.

When AI is unavailable or its daily budget is exhausted, Radar saves a deterministic evidence-only fallback with an explicit heuristic status. It does not pretend an AI assessment happened.

## Ranking and safeguards

Narrative potential contributes 15% of the market-discovery ranking when an assessment exists. Market cap remains 10%. Missing narrative research is NULL and reduces ranking coverage; it is never treated as a zero or a positive signal. The score is not a probability of virality, not a return forecast, and not a trade recommendation.

Candidates are researched in bounded batches of up to five per market scan, with a one-hour refresh window per mint. A manual operator endpoint can research up to eight due candidates. The persisted assessment retains the latest source evidence and is exposed through /api/discovery/narrative-assessments.

## Limitations

Public web search cannot establish whether a meme will go viral. It may miss private Telegram/Discord groups, emerging slang, regional communities, and unindexed content. Search results can contain bots, ticker collisions, paid promotion, impersonation or false claims. Scores remain qualitative and uncalibrated; they must be reviewed alongside contract, liquidity, creator, holder and market evidence.
