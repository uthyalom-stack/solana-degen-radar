# Solana Degen Radar

A complete Solana meme-coin discovery, social viral intelligence, on-chain token risk analysis, wallet intelligence, breakout detection, backtesting, paper-trading simulation, and non-custodial live-trading terminal.

---

## Core Features

### 1. Token Discovery Engine
- **Multi-Source Discovery**: Discovers candidates from DEX Screener (latest profiles and boosts), GeckoTerminal (new and trending Solana pools), Pump.fun / PumpPortal launches, configured Solana program IDs, and raw Tokenkeg / Token-2022 mint-initialization history.
- **On-Chain & Market Tracking**: Stores mint address, pair address, name, symbol, decimals, launch venue, liquidity, market cap, FDV, volume, transaction flow, holder concentration and price snapshots. Every observation carries `observed_at` and a source.
- **Deduplication & History**: Uses deterministic snapshot and evidence keys, provider retries with timeouts, provider health history, and stale-data reporting in `/api/status`.
- **Creator Attribution**: Creator identity is only recorded when the mint-initialization transaction proves the fee payer. DEX metadata is never treated as a creator proof.

### 2. Social & Viral Intelligence Engine
- **Replaceable Provider Adapters**:
  - **Reddit Communities**: Ingests public discussions from `r/solana`, `r/CryptoMoonShots`, `r/memecoins`, and `r/SolanaMemeCoins` via documented public JSON endpoints.
  - **Crypto News (RSS/Atom)**: Ingests news from CoinDesk, Decrypt, CoinTelegraph, and custom feeds.
  - **Telegram**: Channel webhook ingestion and instant Telegram bot alert notifications.
  - **X (Twitter)**: Documented v2 search integration with graceful status reporting.
  - **TikTok**: Documented trend discovery adapter interface with capability status tracking.
- **Entity & Narrative Extraction**: Automatically extracts Solana base58 mints and cashtags (`$TICKER`), clusters conversations into emerging meme themes (AI agents, dogs, cats, frogs, surreal memes, DeFi utility, political), and calculates mention velocity, novelty, and cross-platform spread.
- **Attention Spike Detection**: Detects sudden mention surges (e.g. >2.5x normal volume) and triggers priority alerts.

### 3. Advanced Wallet Intelligence Engine
- **Creator & Deployer Profiling**:
  - Resolves the mint-initialization fee payer from parsed on-chain transactions and records the resolution method, confidence and limitations.
  - Aggregates observed launches and labels outcomes (active, collapsed, abandoned, suspicious, exceptional, unknown) from stored market and risk evidence.
  - Traces bounded direct funding edges from RPC history and stores them separately from inferred relationships.
  - Answers: *"This creator made token X. What other tokens did they create and what happened to them?"* without claiming beneficial ownership.
- **Large-Holder Tracking & Concentration**:
  - Tracks top 10 and top 20 holders using `getTokenLargestAccounts`.
  - Excludes known burn addresses (`11111111111111111111111111111111`) and DEX AMM authority vaults (`5Q544fKrFoe6tsEbD7S8EmxGTJYAKtTVhAW5Q5pge4j1`) to reflect true beneficial owner centralization.
- **Wallet Clustering & Relationship Analysis**:
  - Detects shared funding sources, repeated transfer patterns, and coordinated buying/exiting behavior.
  - Retains underlying transaction evidence and calculates confidence scores (0–100).
- **Cross-Token Wallet History**:
  - Reconstructs bounded SPL/Token-2022 owner+mint balance deltas and parsed native SOL transfers from transaction history; raw token amounts are retained as strings and transfer evidence is not mislabeled as buys/sells or proof of common ownership.
  - Offers an authenticated, bounded on-demand history backfill with pagination, continuation cursors and retained-evidence coverage.
  - Answers: *"This wallet is buying token X. What other tokens has it participated in, and did those tokens collapse?"*

### 4. Evidence-Based Rug-Pull & Manipulation Detection
- **Contract Security Checks**:
  - Mint authority disabled/renounced verification.
  - Freeze authority disabled/renounced verification.
  - Token mint account initialization verification.
  - LP burn/lock verification (detects burned LP to `11111111111111111111111111111111`).
- **Manipulation & Wash-Trading Signals**:
  - Identifies abnormally high volume turnover vs liquidity (e.g. 1h volume >10x pool liquidity).
  - Detects heavy sell-side dumping (>75% sells in 1h window).
  - Identifies honeypot risk patterns and deployer dump signatures.
- **Explainable Risk Scoring (0–100)**: Each assessment stores contributing factors, pass/fail/unknown checks and a coverage percentage. Missing checks remain explicit unknowns, not clean results.

### 5. Breakout Signals Engine
- Scans price, volume acceleration, liquidity growth, and social attention.
- Emits categorized signals:
  - `confirmed_breakout`: Momentum >= 75, price +25%+, volume expansion >= 50%, liquidity >= $15k.
  - `early_attention`: Sudden surge in social mentions before price takes off.
  - `momentum_surge`: Volume acceleration > 100% with high momentum.
  - `overextended`: Extreme short-term runup (>150% in 1h) alerting to imminent pullback.
  - `distribution_warning`: High volume with declining price and whale exits.

### 6. Opportunity, Outcome and Calibration
- **Scenario Assessment**: Produces strong-upside, moderate-upside, sideways, moderate-downside and severe-downside scenarios from observed liquidity, volatility, momentum, risk, creator evidence and social coverage. No fixed 2x/3x target and no guaranteed return.
- **No-Trade Decisions**: Hard blockers (honeypot evidence, stale data, failed sell route, severe risk) produce an explicit `avoid` verdict.
- **Probabilities Only After Explicit Calibration Approval**: Scenario probabilities stay `null` until a chronological, leakage-checked calibration report with distinct-mint train/calibration/test cohorts is explicitly approved. Raw label counts do not enable probabilities.
- **Point-in-Time Historical Features**: Reconstructs immutable, versioned feature vectors from market snapshots and canonical evidence using both source-event and system-observed time cutoffs. Each vector retains its exact evidence IDs, missingness and coverage.
- **Position Sizing Inputs**: Suggested paper position, maximum loss and invalidation level are exposed as inputs, not instructions.

### 7. Historical Backtesting Engine
- **Deterministic Backtesting**: Evaluates user-defined trading strategies against historical hourly OHLCV candles when available, using token snapshots for mints without candle history. Risk assessments are joined point-in-time.
- **Past-Only Candle Features**: Candle momentum is derived from prior closes and volume observations only; the run summary records dataset source, truncation and missing signals.
- **Configurable Parameters**: Entry momentum threshold, maximum risk score, take-profit %, stop-loss %, maximum holding period, trade size, bankroll, fee rate, and slippage.
- **Performance Analytics**: Win rate %, net return %, profit factor, maximum drawdown %, and trade-by-trade audit logs with mark-to-market dataset exit handling.

### 8. AI Analyst & Knowledge Base
- **Evidence-Grounded Analyst**: Protected API and research workspace retrieve bounded canonical evidence and show evidence IDs and knowledge citations with each answer.
- **Local Knowledge Base**: Ingests text into overlapping chunks, deduplicates source versions and performs transparent lexical retrieval without an embedding provider.
- **Default Model Adapter**: When the Cloudflare Workers AI binding is present, the Worker uses the configured Workers AI model (default `@cf/zai-org/glm-4.7-flash`) with a daily request limit controlled by `AI_DAILY_REQUEST_LIMIT` (default 5). If Workers AI is unavailable, evidence retrieval remains available and the response reports `not_configured`.
- **Optional External Override**: An OpenAI-compatible provider can be selected by configuring `AI_BASE_URL`, `AI_API_KEY`, and `AI_MODEL`. External-provider use takes precedence over the Workers AI binding.

### 9. Direct Pool Creation Evidence
- Parses verified Raydium CPMM, Raydium CLMM and Meteora DLMM initialization instructions.
- Uses per-program signature cursors, retry accounting and idempotent event persistence.
- This is a bounded subset of Solana pool programs, not a comprehensive DEX indexer. See docs/ai/DIRECT_POOL_DETECTION.md.

### 10. Dual-Mode Trading Terminal
- **Simulation Mode (Default)**:
  - Configurable virtual bankroll ($10 to $10,000, or custom).
  - Session-based paper trading support with atomic buy and sell execution.
  - Models realistic 50 bps slippage and 0.1% transaction fee.
  - Real-time P&L analytics: cash balance, total equity, open positions, realized P&L, and win-rate percentage.
- **Non-Custodial Live Mode (Restored Direct In-Dashboard Trading)**:
  - Phantom wallet integration: 1-click connection via `window.phantom.solana`, address display, and live SOL balance.
  - **Full In-Dashboard Swap Lifecycle**:
    1. Jupiter v6 quote retrieval (`/api/swap/quote`).
    2. VersionedTransaction serialization (`/api/swap/transaction`).
    3. User approval and signing via Phantom browser wallet.
    4. On-chain transaction broadcast and confirmation tracking.
    5. Swap reconciliation recorded in D1 (`live_transactions`).
  - 1-click external swap fallbacks: Jupiter Swap, Raydium, DEX Screener, Photon, and BullX.

### 11. Mobile-First Responsive Terminal UI (21 Navigation Views)
- **Overview**: Terminal summary, market counts, active signals, top tokens.
- **Launches**: Fresh launchpad streams with filterable launchpads (Pump.fun, Raydium, Meteora).
- **Trending**: Tokens sorted by 1h volume, price momentum, and market cap.
- **Opportunity Desk**: Latest evidence-based scenarios, no-trade calls and calibration status.
- **Wallets**: Wallet Intelligence Investigator (cross-token history and reputation).
- **Creators**: Creator attribution, launch outcomes, funding edges and limitations.
- **Narratives**: Emerging meme themes, novelty, persistence, and cross-platform spread.
- **Risk**: Contract audit scorecard, honeypot detection, LP burns, and whale concentration.
- **Breakouts**: Real-time breakout scanner and active signal feed.
- **Paper**: Simulated trading terminal, order placement, and position manager.
- **Live Swaps**: Non-custodial Phantom + Jupiter direct trading interface.
- **Portfolio**: Realized PnL, equity curve, and closed trade audit logs.
- **Alerts**: Real-time security and momentum alerts center.
- **Backtesting**: Strategy builder, historical simulation runner, and performance history.
- **Providers**: Live health and latency matrix across all 8 integrated services.
- **Settings**: RPC endpoint configuration, slippage tolerance, and terminal preferences.
- **AI Analyst**: Separate evidence-grounded research workspace.
- **Knowledge Base**: Research document ingestion and local retrieval workspace.

---

## Monorepo Architecture

- `apps/web`: Next.js 15 / React 19 mobile-first trading terminal with `@solana/web3.js` integration.
- `apps/worker`: Cloudflare Worker API, scheduled scanner cron (`*/5 * * * *`), and Durable Objects.
- `packages/shared`: Domain types, narrative scoring, momentum calculation, evidence-based risk assessment, breakout detection, backtesting runner, and entity extraction.
- `migrations`: Cloudflare D1 SQL schema:
  - `0001_initial.sql`: Core tokens, snapshots, narratives, alerts, paper tables.
  - `0002_atomic_paper_trades.sql`: Atomic positions and portfolios.
  - `0003_enhanced_radar.sql`: Launchpads, LP burns, holders, provider health.
  - `0004_wallet_intelligence_and_backtesting.sql`: Creators, wallets, relationships, breakout signals, backtest runs, backtest trades, live transactions.
  - `0005_paper_sessions_and_intel.sql` through `0009_x_early_intelligence.sql`: sessions, PnL, multi-source discovery, performance/journal/risk controls, X early intelligence.
  - `0010_foundation_evidence_graph.sql`: creator resolution, funding edges, launch outcomes, opportunity assessments, outcome labels and provider health history.
  - `0011_token_market_evidence.sql`: market evidence extensions.
  - `0012_canonical_evidence_ledger.sql`: append-only evidence events and point-in-time feature snapshots.
  - `0013_outcome_research_integrity.sql`: durable launch cohorts, immutable outcome-label revisions and explicit calibration gates.
  - `0014_pool_creation_events.sql`–`0020_pool_creation_scan_failures.sql`: direct pool events/cursors, OHLCV candles/backfill, wallet SPL/SOL transfer observations, local knowledge chunks and bounded scan retries.
  - `0021_ai_usage_daily.sql`: daily Workers AI request accounting.
  - `0022_market_cap_sol_and_pnl_details.sql`: SOL-denominated market-cap and detailed P&L fields.
  - `0023_operational_errors.sql`: bounded API and scheduled-job error reporting (30-day retention).
  - `0024_scanner_query_efficiency.sql`: indexes for bounded recent-token, pool, snapshot and scanner-reservation queries.

### Scanner and market-data behavior
- Manual scans (POST /api/scan) and scheduled market-discovery runs share the same scanner and atomic run reservation; a concurrent request is returned as skipped rather than creating a duplicate run.
- Scan responses distinguish success, partial, error and skipped, include a human-readable message, and retain DEX Screener, PumpPortal and Solana RPC provider failures.
- PumpPortal's Durable Object persists raw new-token and migration events. The scanner materializes token rows and bonding-curve snapshots only for bounded launch candidates; unprocessed launches remain discoverable from the raw event table.
- PumpPortal event IDs and token-snapshot IDs are deterministic, while database uniqueness constraints prevent duplicate token and snapshot records.
- Multi-source discovery reads a bounded recent snapshot window and one shared recent social-event window. OHLCV collection prioritizes the cursor queue and checks only a bounded recent snapshot window for new pools.
- DEX Screener 403/429 responses open a provider cooldown and are reported in scan diagnostics; Solana RPC uses configured primary/fallback endpoints and reports failures when no endpoint returns usable data.

### Operational error reporting
- Unexpected API failures are persisted with a request ID, route, error name/message and bounded stack trace; client responses return HTTP 500 with the request ID rather than exposing internal exception text.
- Scheduled task rejections and returned partial/error results are recorded independently, so one failed task does not prevent other scheduled tasks from being observed.
- The five-minute trigger keeps PumpPortal, market discovery, social scanning and alert dispatch frequent. Multi-source and direct-pool discovery run every 15 minutes, OHLCV collection every 30 minutes, and historical feature reconstruction hourly; expensive jobs are staggered rather than all launched on every tick.
- Authenticated operators can inspect the latest records with `GET /api/operator/errors?limit=30` (maximum 100). The endpoint requires `ADMIN_SECRET`.
- Error records never include request bodies, authorization headers or query-string values. Records older than 30 days are pruned during writes.
- Cloudflare Worker invocation logs are enabled for the API Worker in Wrangler configuration; this takes effect on the next deployment.

---

## Local Development & Testing

Requires Node.js 20+ and npm.

```bash
# 1. Install dependencies across monorepo
npm install

# 2. Run automated test suites (shared + worker + web wallet guard tests, including SQLite migration/service integration tests)
npm test

# 3. Typecheck all workspaces (shared, web, worker)
npm run typecheck

# 4. Production build (Next.js 15 + Worker bundle)
npm run build

# 5. Apply local D1 database migrations
cd apps/worker && npx wrangler d1 migrations apply solana-degen-radar --local

# 6. Start local Worker API (port 8787)
npm run dev:worker

# 7. In a separate terminal, start Next.js Dashboard (port 3000)
npm run dev
```

---

## API Endpoints Reference

### Discovery & Intelligence
- `GET /health` — Health check
- `GET /api/status` — Comprehensive system overview
- `GET /api/tokens` — Discovered tokens list with filters (`q`, `launchpad`, `minLiquidity`, `maxRisk`)
- `GET /api/tokens/:mint` — Detailed token inspection (snapshots, security scorecard, matched narratives)
- `GET /api/tokens/:mint/holders` — Top beneficial holders snapshot
- `GET /api/tokens/:mint/clusters` — Wallet relationship clusters for a token
- `GET /api/tokens/:mint/creator` — Stored creator resolution, dossier and funding edges
- `POST /api/tokens/:mint/resolve-creator` — Resolve creator from mint initialization (admin/internal)
- `GET /api/tokens/:mint/opportunity` — Latest stored opportunity assessment
- `POST /api/tokens/:mint/opportunity` — Recompute an opportunity assessment (admin/internal)
- `GET /api/opportunities` — Latest opportunity assessment per token
- `GET /api/outcomes?mint=...` — Forward outcome labels for a token
- `GET /api/outcomes/summary` — Calibration readiness summary
- `POST /api/research/features/reconstruct` — Reconstruct a bounded batch of historical point-in-time features (admin/internal auth required).
- `GET /api/research/features/summary` — Historical feature-set coverage summary.
- `GET /api/creators/:address` — Creator profile, dossier, launch outcomes and funding edges
- `POST /api/creators/:address/trace` — Bounded funding trace (admin/internal)
- `GET /api/wallets/:address` — Cross-token wallet involvement, reconstructed SPL/SOL transfers, evidence coverage and relationships
- `POST /api/wallets/:address/backfill` — Bounded on-demand wallet transaction history reconstruction (admin auth required)
- `GET /api/research/pool-creations` — Recorded direct pool initialization events
- `GET /api/research/ohlcv/:mint` — Stored hourly OHLCV history
- `GET /api/narratives` — Trending meme narratives and scores
- `GET /api/alerts` — Real-time alerts feed
- `GET /api/social/feed` — Multi-platform social observation stream
- `POST /api/scan` — Trigger live market discovery scan
- `POST /api/social/scan` — Trigger social intelligence scan

### AI Analyst & Knowledge Base
- `POST /api/ai/analyst` — Evidence-grounded analysis using the optional configured OpenAI-compatible model adapter (admin auth required)
- `POST /api/knowledge` — Ingest a text research document into local chunks (admin auth required)
- `GET /api/knowledge/search?q=...` — Search locally indexed knowledge chunks (admin auth required)

### Breakouts & Backtesting
- `GET /api/breakouts` — Active breakout signals
- `POST /api/breakouts/scan` — Scan tokens for breakout patterns
- `POST /api/backtest/run` — Execute deterministic backtest strategy simulation
- `GET /api/backtest/runs` — History of backtest runs and performance summaries

### Paper Trading & Simulation
- `GET /api/portfolio` — Paper-trading portfolio and performance statistics
- `GET /api/paper/sessions` — List independent paper sessions
- `POST /api/paper/sessions` — Create an independent paper session
- `POST /api/paper/sessions/:id/archive` — Archive a paper session
- `POST /api/portfolio/reset` — Reset virtual bankroll
- `POST /api/paper/buy` — Execute simulated buy
- `POST /api/paper/sell` — Execute simulated sell

### Live Swaps (Phantom + Jupiter v6)
- `GET /api/swap/quote` — Jupiter v6 aggregator swap quote
- `POST /api/swap/transaction` — Build serialized VersionedTransaction for Phantom signing (disabled unless `LIVE_TRADING_ENABLED=true`, with max SOL, price-impact and slippage guards)
- `POST /api/swap/track` — Record live swap execution (requires explicit live-trading enablement)
- `GET /api/swap/history` — Query live swap transaction history
- `GET /api/swap/confirm/:signature` — On-chain RPC transaction confirmation status

### Infrastructure
- `GET /api/providers` — Real-time provider health matrix (DEX Screener, GeckoTerminal, Solana RPC, PumpPortal, Reddit, RSS, Telegram, X, TikTok) and provider-health history
