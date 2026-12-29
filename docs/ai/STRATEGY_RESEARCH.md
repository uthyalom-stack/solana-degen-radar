# Strategy Research — Memecoin Trading Field Guide

**Source:** `memecoin-trading-compilation.pdf` (120 pages; compiled 29 December 2026)  
**Scope:** Nine X posts by Kallias, Principia, RUGWAY, Arch, OKSI, OLEKSA, spyzer, Koop and Repeat.  
**Status:** First-pass extraction. Claims are hypotheses, not validated trading rules.

## Research principles

- Do not convert an author's thresholds, win-rate claims, market-cap bands or preferred terminal settings into universal rules.
- Preserve losses, rugs, dead tokens, failed migrations and untradeable markets in the dataset. Survivorship-biased examples are not a training set.
- Measure executable outcomes after fees, priority fees, slippage, failed transactions, liquidity depth and exit impact.
- Every feature must be computed only from information available at the assessment timestamp. No future data in features.
- Distinguish correlation from control: shared funders, timing or transfer patterns are evidence of a possible relationship, not proof of common ownership.
- No fixed return ceiling or target. Model loss, near-zero, modest returns and large upside; do not assume any outcome is achievable without evidence.
- If coverage is weak or the market cannot support a realistic exit, the correct output is `insufficient_evidence` or `no_trade`.

## Source-by-source extraction

### 1. Kallias — early discovery, attention and developer history

**Core ideas in the post**
- Scan new pairs broadly rather than relying on restrictive filters that hide fast-moving launches.
- Use fees paid / activity as a basic rug/no-activity screen, while accepting that loose filters still leave substantial noise.
- Observe current runners to infer which narratives the market is rewarding.
- Track X accounts whose posts precede token launches; identify recurring launchers/"slop devs", score their historical launches, and monitor their launch wallets.
- Review migrations and runners, hide noise manually, but keep hidden tokens visible if they later migrate so missed opportunities can be studied.
- Execution ergonomics, latency, MEV protection and slippage settings matter, but high slippage is not a free speed advantage.

**Candidate measurable signals**
- Creator/deployer launch history: number of launches, fraction reaching migration, time-to-peak, liquidity-adjusted returns, rug/failure rate, and outcomes by market regime.
- Pre-launch social lead time: timestamp of original post, first token creation, first tradable pool, first meaningful volume and first broad attention.
- Narrative acceleration: unique authors, author quality, engagement velocity, cross-community spread and concentration of attention.
- Launch activity: fees paid, unique buyers/sellers, trade-size distribution, volume/fee ratio, failed/blocked transactions and liquidity growth.
- Missed-runner review: retain every dismissed token and compare the reasons for dismissal with its later outcome.

**Important caveats**
- X-to-token matching is ambiguous; ticker/name similarity is not enough. Require confidence-scored entity resolution.
- Tracked accounts and developers can change behaviour or be impersonated.
- Fee thresholds and terminal filters are time- and launchpad-dependent. Treat them as features to evaluate, not fixed pass/fail cutoffs.
- Faster execution can worsen fills and adverse selection. Simulate actual fills, not click-time prices.

### 2. Principia — foundational learning and safety curriculum

This post is primarily a curated syllabus, not a trading edge. Its sequence covers wallet security, bonding curves, fees, liquidity, candles, mint/burn and holder checks, insider/sniper behaviour, paid boosts, trending mechanics, wallet performance, X tracking, slippage, failed transactions, sandwich/MEV, market versus limit orders, position sizing, stop loss and take profit.

**Implementation value**
- Use this as a coverage checklist for the product's explanations, analyst evidence cards and user education.
- Add explicit checks for mint/freeze authority, token program and supply controls where applicable; liquidity ownership/lock status; insider/bundle behaviour; transaction failure and MEV exposure.
- Provide wallet safety education. The intelligence service must never request seed phrases or private keys.

**Caveat:** A topic appearing in a syllabus does not prove it predicts returns. Educational completeness and predictive value are separate evaluation tracks.

### 3. RUGWAY — attention, social context and confluence

**Core ideas**
- Attention-driven catalysts include viral posts, TikTok trends, breaking news and group discussion.
- Group intelligence can combine separate roles: narrative scanning, wallet tracking, trend monitoring and due diligence.
- Beginners should build pattern recognition rather than blindly copy trades.
- Filters are presented for new tokens, near-migration pools and migrated pools, with example thresholds for socials, developer/sniper holdings, volume, market cap, fees, holder count and age.

**Candidate measurable signals**
- Attention velocity and breadth, unique independent authors, source credibility, repost/engagement quality, sentiment dispersion and decay.
- Catalyst-to-token latency and whether attention preceded or followed price/volume expansion.
- Confluence count across independent evidence families (social, creator history, wallet flows, liquidity, market structure).
- Filter features should be stored continuously so thresholds can be replayed across historical regimes.

**Caveats**
- Group-chat messages are difficult to source, timestamp and verify consistently; public social data is not equivalent to private chat access.
- Bots, paid promotion, coordinated shilling and engagement farming can inflate attention.
- The author's exact thresholds are not portable without out-of-sample testing and timestamp-correct data.

### 4. Arch — chart-based exits

The PDF contains 20 annotated exit-chart images, but the chart annotations have not yet been reliably transcribed into named, testable patterns in this first pass.

**Next extraction requirement**
- Inspect each image and record: pattern description, required prior price/volume context, trigger, invalidation, intended exit behaviour, timeframe, and whether it depends on subjective visual judgement.
- Translate any pattern into explicit OHLCV/liquidity features before testing. Keep a human-labelled reference set to measure whether automated detection agrees with the author's examples.

**Caveat:** Do not claim these chart patterns work until they are tested on unseen tokens and market regimes. Avoid hindsight labelling and cherry-picked chart examples.

### 5. OKSI — wallet/holder structure and suspicious activity

**Core ideas**
- Inspect position distribution, top-holder concentration, linked wallets, newly created wallets, volume relative to market cap, fees and migration-stage behaviour.
- The author describes stair-step price action as a possible sign of manufactured volume and argues that healthy activity has varied trade sizes and pullbacks.
- The article also promotes leaderboard/social trading and copying profitable accounts.

**Candidate measurable signals**
- Top 1/5/10/20 holder concentration, excluding LP/pool/program/known burn and infrastructure accounts.
- Wallet age at first interaction, funding-source clusters, synchronized buys, common transaction paths, repeated bundle patterns and concentration of early supply.
- Trade-size entropy, unique trader counts, buy/sell diversity, round-trip activity, price impact per unit volume and volume-to-liquidity ratio.
- Wallet track record computed from reconstructed cost basis and executable exits, including realised losses, open inventory, fees and failed exits.

**Caveats**
- A single top-holder percentage or newly created wallet is not proof of fraud. Legitimate users create new wallets; one controller may use many wallets.
- Volume exceeding market cap is not inherently healthy or suspicious; compare volume with liquidity, turnover, unique traders and price impact.
- Fixed rules such as a 5% holder threshold or a specific fee amount need calibration by launch stage and token age.
- Leaderboards can be gamed, and copy trading suffers latency, changed entry price, position-size mismatch and exit crowding.

### 6. OLEKSA — social trading, wallet reputation and market narratives

Much of this article overlaps with OKSI: wallet tracking, position distribution, connected wallets, trade activity, fee and migration observations. It additionally argues that public on-chain PnL and social visibility can affect attention and capital rotation, and recommends narrative focus, patience and staged exits.

**Candidate measurable signals**
- Wallet reputation based on point-in-time, independently reconstructed performance—not screenshots or current leaderboard rank.
- Realised PnL, mark-to-market inventory, drawdown, win/loss distribution, average holding time, liquidity-adjusted exit quality and performance by market regime.
- Smart-wallet cohort flows: net buys/sells, number of independent wallets, entry timing, concentration and whether their historical edge persists.
- Narrative regime features: attention, liquidity inflows, token breadth and capital rotation across themes.

**Caveats**
- Do not accept the article's claimed market-cycle forecasts, win rates, target market caps or fixed profit-taking multiples as facts.
- Public wallet history is not automatically a complete PnL record; transfers, airdrops, wallet splitting, token migrations and missing cost basis can distort it.
- A wallet that was profitable historically may have lost its edge or may be selling into followers.

### 7. spyzer — long-form video course reference

The PDF only contains the thread introduction and a link/description for a 3.5-hour video. It claims to cover wallet setup, early discovery, entries/exits, risk, psychology and scams, but the actual lesson content is not included in the PDF.

**Status:** Not yet extracted. Obtain the video/transcript or a detailed source before attributing specific strategies to this author.

### 8. Koop — scam and rug-pattern charts

The PDF contains 20 annotated chart images. Their visual annotations have not yet been reliably transcribed in this first pass.

**Next extraction requirement**
- Inspect all 20 images and classify each alleged scheme by observable evidence, required chain events, expected market/holder signature, false-positive cases and detection latency.
- Separate transaction-level manipulation patterns from chart-only warning signs.
- Build labelled examples with both positive and negative cases; do not train a detector from warning examples alone.

**Caveat:** A chart shape alone rarely establishes intent or common control. Detection should combine transaction traces, liquidity changes, holder behaviour and market impact.

### 9. Repeat — leveraged long/short product mechanics

This is a product-mechanics description, not a token-discovery strategy. It describes 1x–10x long/short positions using a margin asset, a time-limited loss-recovery feature, a fee, and a vault-funded payout mechanism.

**Research value**
- Highlights demand for defined downside, transparent receipts and explicit liquidation rules.
- Useful as a product-risk case study: collateral quality, oracle/mark price, liquidation, payout solvency, vault reserves, counterparty and smart-contract risk.

**Caveats**
- The post's description is promotional and does not independently verify solvency or payout guarantees.
- Leverage amplifies price moves, execution costs and liquidation risk. Do not interpret a loss-recovery feature as risk-free protection.
- This is not a signal to trade the underlying token.

## Cross-source synthesis: candidate research families

1. **Creator/deployer intelligence:** identify repeat launchers, launch quality and changes in behaviour.
2. **Wallet intelligence:** measure historical skill and current cohort activity with point-in-time PnL and confidence.
3. **Funding/coordination graph:** detect clusters using transaction evidence, timing and repeated flows; label relationships probabilistically.
4. **Attention/narrative intelligence:** detect early, broadening attention and distinguish organic spread from concentrated promotion.
5. **Market quality and execution:** liquidity depth, slippage, fees, unique traders, price impact, MEV and sellability.
6. **Manipulation/rug detection:** combine holder concentration, bundle patterns, linked-wallet evidence, suspicious trading and liquidity risk.
7. **Entry/exit research:** formalize chart patterns and staged exits as testable policies, not fixed multipliers.
8. **Risk and portfolio discipline:** position sizing, exposure, drawdown, correlated positions and abstention.

## Priority experiments

| ID | Hypothesis | Minimum data | Evaluation |
|---|---|---|---|
| H1 | Repeat-launcher history adds predictive value beyond market/volume baselines | Creator-to-token links; full launch outcomes | Walk-forward lift, calibration, segment stability |
| H2 | Early independent attention predicts subsequent liquidity-adjusted opportunity | Timestamped social events; token matching; OHLCV/liquidity | Lead time, precision at top-k, net executable returns |
| H3 | Wallet cohort quality predicts future flows/returns | Complete wallet activity and point-in-time PnL | Out-of-sample cohort lift vs random and momentum baselines |
| H4 | Funding/coordination clusters identify concentrated supply risk | Transaction-level funding and token transfers | Precision/recall on manually reviewed cases; false-positive rate |
| H5 | Trade diversity and price impact reveal artificial activity | Swap-level trades, unique wallets, pool liquidity | Detection quality against independently labelled manipulation cases |
| H6 | Chart exit patterns improve risk-adjusted outcomes | Complete OHLCV, liquidity and chart labels | Blind pattern test, net returns, drawdown, MFE/MAE |
| H7 | Multi-family confluence improves candidate ranking | Point-in-time feature snapshots across all families | Ablation tests, calibration and regime robustness |

## Build order

1. Finish transcription/visual review of Arch's 20 exit charts and Koop's 20 scam charts; obtain spyzer's actual video transcript before claiming coverage.
2. Map each candidate signal to existing Solana Degen Radar tables, ingestion routes and provider coverage.
3. Add a versioned evidence contract and immutable point-in-time assessment snapshots.
4. Build a complete token outcome lab, including failed/untradeable tokens, MFE/MAE, time-to-event and liquidity-adjusted exits.
5. Establish simple baselines and chronological walk-forward evaluation.
6. Only then add an LLM analyst that explains evidence and uncertainty; it must not invent probabilities or override deterministic risk gates.

## Explicitly rejected as hard-coded rules

- Fixed market-cap entry bands, fee minimums, holder percentages or migration thresholds from individual posts.
- Claims of 80–90% win rates without independently reconstructed, timestamped records.
- Blind copy trading or assuming a current "smart wallet" label means future skill.
- Treating one chart pattern, one wallet age, one linked funder or one social mention as proof.
- Fixed 2x/3x/5x profit targets or a maximum return multiple.
- Treating leverage or a marketed loss-recovery mechanism as risk-free.

**Research status:** This is a first-pass extraction of the available PDF text. Arch and Koop image annotations and spyzer's underlying video remain explicit gaps. No strategy in this document is approved for live trading.
