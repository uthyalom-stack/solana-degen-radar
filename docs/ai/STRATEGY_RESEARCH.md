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


---

## Visual review addendum — all Arch and Koop charts inspected

**Review status:** Complete visual inspection of Arch images 1–20 (PDF pages 36–55) and Koop images 1–20 (PDF pages 99–118). This addendum supersedes the earlier first-pass statements above that those image sets had not yet been transcribed. The images are educational/illustrative chart cards supplied in the compilation, not independently verified trade records or forensic case files. Their labels and claims remain author assertions until independently reproduced.

### Arch — 20 exit-plan examples translated into testable policies

The cards cover the following concepts. They should be represented as configurable policy families, not fixed price-multiple rules.

1. **First partial / principal recovery:** staged partial realisation after a favourable move, with remaining inventory tracked separately. Test whether recovering cost basis improves drawdown or reduces expected net return after fees.
2. **Initials out at a later threshold:** sell a fraction intended to recover initial capital; model the fraction mathematically from actual entry and execution prices rather than hardcoding the author's example.
3. **Scale out in stages:** multiple partial exits at successive price/structure events, with a residual runner. Compare fixed schedules against liquidity- and volatility-aware schedules.
4. **Round-number liquidity:** measure order-book/pool depth, trade clustering, rejection and price impact around psychologically salient price levels. Do not assume a level will reject.
5. **Trail under higher lows:** detect confirmed swing lows and update a trailing invalidation level only after a new higher low is confirmed; exit on a defined close/structure break.
6. **Percent trailing stop:** track peak price since entry and evaluate a volatility-normalised drawdown trigger. The card's percentage examples are not defaults; calibrate by liquidity and volatility.
7. **Support break:** identify a repeatedly tested support region and test a close below it, optionally requiring a confirmation rule. Distinguish a wick sweep from a sustained break.
8. **Lower-high exit:** after a pullback, detect a recovery attempt that fails below the prior swing high and exits on a confirmed lower high / rejection.
9. **Failed breakout reclaim:** after a breakout, detect a close back inside the prior range; measure false-break frequency and subsequent adverse excursion.
10. **Fading volume at new highs:** compare volume and liquidity on successive highs, with comparable sampling windows; treat price/volume divergence as a warning feature, not an automatic sell.
11. **Blow-off top wick:** detect an unusually large range candle, upper-wick fraction and abnormal volume relative to a point-in-time baseline; test close-based and next-bar execution variants.
12. **Climax bearish engulfing:** detect a bearish reversal candle that engulfs prior body/range with elevated volume; test whether it adds information beyond simple momentum reversal.
13. **Time exit on dead chop:** define a maximum evaluation window and a measurable stagnation/volume-decay state; compare opportunity cost against holding and stop-only baselines.
14. **Exit at prior range high:** identify a previous range ceiling and test partial or full exit near retests/rejections. Treat resistance as probabilistic, not certain.
15. **Hard stop below invalidation:** define the thesis-invalidating price/structure before entry and size the position to a maximum portfolio-risk budget; simulate gaps, failed sells and slippage.
16. **Breakeven after round-trip:** test moving risk to entry after a specified favourable excursion. Include fees, priority fees and slippage: nominal entry price is not true net breakeven.
17. **Stopped out before rally:** measure stop-out followed by recovery, stop distance relative to realised volatility, and optional re-entry only after a fresh signal. Do not widen stops retrospectively.
18. **Wick through stop:** compare wick-triggered exits with candle-close confirmation and emergency catastrophic limits. A lower stop buffer can increase loss; do not treat stop hunting as established intent.
19. **Skipped stop / loss compounding:** record planned versus actual exits, stop cancellations and execution gaps; model the tail loss caused by non-execution or discretionary override.
20. **Combined exit plan:** compose an initial invalidation, staged partial realisation, structure/volatility trailing and final structure-break exit. Compare component ablations to establish which parts add value.

**Required features and labels for exit research**
- Point-in-time OHLCV at multiple resolutions, pool reserves/depth, executable sell quotes at realistic position sizes, volatility and volume baselines.
- Swing-high/low and range-boundary labels generated without future leakage; separate retrospective chart labels from signals that were knowable at the time.
- Per-policy event logs: entry, trigger observation, decision time, executable quote, fill/partial fill, fees, failed exit and remaining inventory.
- Outcomes: net realised return, MFE, MAE, time in position, maximum drawdown before each exit, liquidity-adjusted exit quality, probability of no fill, and opportunity cost after exit.
- Walk-forward comparison against hold-to-horizon, simple stop, simple trailing and randomised timing baselines. Report token/regime segments and confidence intervals.

**Interpretation cautions**
- The examples are selected chart narratives; there is no denominator showing all trades or failures.
- Chart candles can hide intrabar path, pool depth, failed transactions and actual fill prices.
- A stop cannot guarantee execution at its trigger. Thin liquidity, RPC delay, congestion and sell restrictions can create materially worse outcomes.
- The cards contain illustrative fixed percentages and multiples; none are platform defaults or targets.

### Koop — 20 scam-pattern cards converted to evidence requirements

The first four cards were previously summarised; the complete visual set now yields these categories:

1. **Honeypot / freeze trap:** inspect mint and freeze authorities, token program and extensions, transfer hooks, account restrictions, and actual sell-route simulation. A simulated quote is not proof that a live transaction will succeed.
2. **Liquidity pull / hard rug:** monitor pool reserve changes, LP-token ownership, burn/lock transactions, locker identity and withdrawal events. A lock claim must be verified against the actual program and unlock schedule.
3. **Slow rug / developer bleed:** trace deployer and early-holder transfers and sell flows over time; detect repeated supply distribution into liquidity. Transfers alone do not prove beneficial ownership or intent.
4. **Bundled launch:** inspect same-slot / same-transaction-group buys, launch transaction structure, early supply and subsequent wallet coordination. Shared slot timing is a cluster feature, not proof that one person controls all wallets.
5. **Ticker clones and impersonators:** resolve assets by full mint address, not symbol/name/logo. Track creation time, pool liquidity, verified metadata and routing; prevent ticker-only joins in social matching.
6. **Fake CTO / takeover trap:** compare pre- and post-takeover wallet clusters, deployer-linked holdings, account creation and social identity history. A new community account or banner is not evidence of control; verify holder accumulation and transfer trails.
7. **Mint authority re-mint:** verify current mint authority and authority-change history for the correct token program. Distinguish revoked/null authority from active authority; account for Token-2022 and program-specific semantics.
8. **Token-2022 hidden tax:** enumerate extensions, transfer-fee configuration, permanent delegate and transfer-hook behaviour; simulate expected input/output for realistic sells. Extension presence is not itself proof of malicious intent; quantify actual fee and authority risk.
9. **DEX paid / boost bait:** treat paid listings and boosts as promotion metadata, not safety evidence. Test whether paid promotion coincides with concentrated early supply, unusual insider selling or weak organic holder growth.
10. **KOL / cabal exit liquidity:** timestamp public calls and compare with labelled wallet flows before/after publication. Measure caller-wallet sell timing, concentration and follower entry latency. Synchronized posts alone can be coincidental or copied from a common news source.
11. **Fake burn theatre:** verify an actual burn instruction or recognised irrecoverable burn address and recompute circulating/controllable supply after the event. A transfer to an ordinary wallet is not a burn; assess remaining live float and connected holdings.
12. **Migration dump:** for bonding-curve launches, identify who acquired the final curve supply and compare concentration with post-migration pool inflows and early sells. Model migration as a distinct liquidity regime; a sell-off is not proof of insider coordination.
13. **Copy-trade trap:** measure tracked-wallet holding time, buy-to-sell latency, follower execution delay, pool depth and price impact. Backtest the follower's executable fill, not the leader's historical entry. Wallets can change strategy; a fast round trip is not inherently fraud.
14. **Recycled X account:** compare account/user identity history, handle changes, archived public content, follower/engagement quality and token-linked post history. Missing or private history is unknown, not proof of fraud.
15. **Airdrop / dust drainer:** distinguish receipt of unsolicited tokens from signing a transaction or visiting a linked site. Product-side wallet guidance should warn against unknown claim links and require transaction simulation; never ask for seed phrases or private keys.
16. **Fake Telegram verification bot:** classify requests to run terminal commands, paste scripts, install software or expose secrets as off-chain security threats. This is primarily a user-security education/control issue, not a token-return predictor.
17. **Liquidity spoofing / paper market cap:** compare headline market cap with pool reserves, executable sell-side depth and price impact at multiple notional sizes. Market cap is not withdrawable liquidity; a single tiny quote is not enough.
18. **Mutable metadata switch:** monitor update authority and metadata changes, including website/social link revisions. Treat mutable links as an identity/impersonation risk; metadata immutability does not establish token safety.
19. **Fake LP lock / short cliff:** verify locker program, LP token amount, locked percentage, unlock timestamp and contract authority. Separately inspect unlocked insider token balances: locked LP does not prevent token-holder sells.
20. **LP lock vs insider supply:** model locked liquidity and unlocked token inventory as separate risk dimensions. Even a fully locked pool can face price collapse from large insider token sales; a small locked fraction or short cliff provides limited protection.

**Cross-cutting evidence contract for rug/manipulation research**
- Preserve raw transaction signatures, slot/block time, instruction/program IDs, token-account ownership, mint, pool and reserve deltas, wallet funding provenance and source timestamps.
- Distinguish direct on-chain facts (authority state, reserve movement, burn instruction, token transfer) from inferred relationships (common controller, insider, coordinated group) and external claims (social identity, paid promotion, alleged scam).
- For every inferred cluster, store method/version, evidence edges, confidence, alternative explanations and review outcome. A shared funder, same-slot activity, common timing or similar trade pattern must never be rendered as confirmed common ownership by itself.
- Include benign controls: market-maker/infrastructure wallets, launchpad fee accounts, exchange hot wallets, liquidity managers, arbitrage, legitimate migrations, airdrops and organic community coordination.
- Detection outputs should be risk flags with supporting evidence and uncertainty, not categorical accusations of criminality.

### Revised priority experiments

| ID | Testable question | Core features | Required control / baseline |
|---|---|---|---|
| E1 | Do structure-based trails improve net exit quality? | confirmed swing lows, close breaks, volatility, executable depth | hold, fixed stop, simple trailing |
| E2 | Do failed-breakout and lower-high exits reduce adverse excursion? | range reclaim, swing-high sequence, rejection volume | momentum-only exit |
| E3 | Do volume/price exhaustion signals add information? | relative volume, wick/body, successive-high divergence | price-only reversal |
| E4 | Does a time stop reduce capital lock-up without cutting future winners excessively? | range width, volume decay, attention decay, time-in-state | fixed horizon / no time stop |
| E5 | Which token authority/extension states predict sell restrictions or abnormal loss? | authority state/history, extensions, sell simulation and observed failures | token-program and launch-stage matched controls |
| E6 | Do LP ownership and unlock events predict liquidity loss? | LP holder distribution, lock contract, unlock time, reserve deltas | pool age/depth matched controls |
| E7 | Do early-wallet clusters predict concentrated sell pressure? | funding graph, same-slot buys, supply share, synchronized sells | random clusters and known infrastructure exclusions |
| E8 | Do social promotion bursts precede insider exits? | post timestamps, author overlap, wallet flow, liquidity and price impact | organic attention bursts without concentrated selling |
| E9 | Do metadata/identity changes predict impersonation or user harm? | update authority, metadata diffs, account identity history, link changes | legitimate project rebrands |
| E10 | Can executable-depth checks identify misleading market-cap displays? | reserve depth, sell quotes at notional sizes, price impact | headline market cap and volume-only ranking |

## Remaining source gap: spyzer

The compilation contains only the thread introduction and a link/description for a 3.5-hour video course. No lesson transcript or substantive video content was present in the PDF pages reviewed. The course's claimed subject areas (wallet setup, discovery, entries/exits, risk, psychology and scams) are not treated as extracted strategies. This source remains **unreviewed at lesson level** until the video or transcript is available.

## Updated research status

- Arch visual cards: 20/20 inspected and translated into testable exit-policy families.
- Koop visual cards: 20/20 inspected and translated into evidence-led risk hypotheses.
- spyzer: video lesson content not present in supplied PDF; remains a source gap.
- No author example, threshold, chart annotation or alleged scam is accepted as independently proven.
- No strategy is approved for live trading. All candidate policies require point-in-time replay, realistic execution costs, out-of-sample validation and false-positive review.


### spyzer video discovery update (chapter index only; not a transcript)

The supplied PDF page 97 reproduces the X announcement but omits the YouTube URL. A follow-up public-source lookup identified the linked video as **“How to Trade Memecoins in 2026 (FREE Beginner Course)”**, YouTube ID `8cmwK4Yz0bc`, at https://youtu.be/8cmwK4Yz0bc. The public video description/chapter index exposes this outline:

- 00:00 disclaimer / adults-only
- 00:30 why the course exists
- 09:11 wallet and trading-tool setup
- 12:30 blockchain, liquidity pools and slippage
- 42:50 what gives a memecoin value
- 01:01:00 early trade discovery
- 01:28:37 who to trust in crypto
- 01:35:32 trading-platform walkthrough
- 01:46:04 chart reading
- 02:00:46 market reading and risk management
- 02:14:35 entries, exits and position sizing
- 02:31:03 trading psychology
- 02:44:23 money and life beyond trading
- 03:00:23 wallet protection and scams
- 03:23:16 end-to-end trading process

**What this supports:** the video has relevant curriculum coverage across discovery, market structure, execution, risk, psychology, security and process. It also discloses an affiliate relationship with the Fomo trading platform in its public description; product/platform recommendations in the video should therefore be evaluated with that incentive context.

**What this does not support:** the chapter index is not the lesson content. No specific entry signal, threshold, wallet filter, exit rule, win rate or profitable strategy is attributed to spyzer based on chapter titles alone. Lesson-level extraction remains open until a reliable transcript or the video itself can be reviewed. The chapter index and description were located via a public SafeShare page: https://watch.safeshare.tv/watch/39b82d1f-5375-4f11-b89e-6f6894364087.
