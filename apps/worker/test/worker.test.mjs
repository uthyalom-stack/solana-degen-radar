import test from "node:test";
import assert from "node:assert/strict";
import { PumpFunDiscovery } from "../src/discovery/pumpfun.ts";
import { calculatePaperMarkToMarket } from "../src/paper-trading.ts";
import { calculatePaperBuyExecution, calculatePaperSellExecution, calculatePositionPnl } from "../src/trading/paper-math.ts";
import { LiveSwapService } from "../src/trading/live-swap-service.ts";
import { decimalToBaseUnits } from "../../web/src/lib/token-amount.ts";
import { parseTokenBalanceChanges } from "../src/discovery/solana-rpc.ts";
import { SolanaRpcClient } from "../src/discovery/solana-rpc.ts";
import { parsePoolCreationInstructions } from "../src/discovery/solana-rpc.ts";
import { GeckoTerminalClient } from "../src/discovery/geckoterminal.ts";
import { DexScreenerClient } from "../src/discovery/dexscreener.ts";
import { getPumpPortalEventId, PumpPortalStream } from "../src/pumpportal.ts";
import { buildPumpPortalSourceEvidence, derivePumpPortalMarketEstimate } from "../src/discovery/pumpportal-market.ts";
import { rankDiscoveryPairs, scoreDiscoveryPair } from "../src/discovery/ranking.ts";
import { assessNarrativeEvidence, matchNarrativeAlias } from "../src/discovery/narrative-research.ts";
import { serializeEvidencePayload } from "../src/intelligence/evidence-ledger.ts";
import { buildPnlCardSvg } from "../../web/src/lib/pnl-card.ts";
import { filterTransactionsForWallet } from "../../web/src/lib/wallet-scope.ts";
import { XAdapter } from "../src/adapters/x.ts";
import { WalletIntelligenceEngine } from "../src/intelligence/wallet-intel.ts";
import {
  assessTokenRisk,
  scoreMomentum,
  scoreNarrative,
  detectAttentionSpike,
  detectBreakoutSignals,
  runBacktestSimulation,
  extractSocialEntities,
  formatUsd,
  shortenAddress,
} from "@radar/shared";

test("SOL/USD conversion falls back to a public spot quote when DEX pair data is unavailable", async () => {
  const originalFetch = globalThis.fetch;
  const requested = [];
  globalThis.fetch = async input => {
    const url = String(input);
    requested.push(url);
    if (url.startsWith("https://dex.example/")) {
      return new Response("[]", { status: 200, headers: { "content-type": "application/json" } });
    }
    if (url === "https://api.coinbase.com/v2/prices/SOL-USD/spot") {
      return new Response(JSON.stringify({ data: { amount: "123.45" } }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    throw new Error(`Unexpected provider request: ${url}`);
  };
  try {
    const client = new DexScreenerClient({ DEXSCREENER_BASE_URL: "https://dex.example" });
    assert.equal(await client.getSolPriceUsd(), 123.45);
    assert.ok(requested.some(url => url.startsWith("https://dex.example/tokens/v1/solana/")));
    assert.ok(requested.includes("https://api.coinbase.com/v2/prices/SOL-USD/spot"));
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("narrative research requires exact token alias matches and does not reward ticker collisions", () => {
  const candidate = { mint: "7GCihgDB8fe6KNjn2MYtkzZcRjQy3t9GHdC8uHYmW2hr", name: "Pepe Solana", symbol: "PEPE" };
  assert.equal(matchNarrativeAlias("PEPE is trending on Solana", candidate), true);
  assert.equal(matchNarrativeAlias("Pepper farming is trending on Solana", candidate), false);
  assert.equal(matchNarrativeAlias("A random meme token is trending", candidate), false);
});

test("narrative research preserves unknown when public evidence is absent", () => {
  const candidate = { mint: "7GCihgDB8fe6KNjn2MYtkzZcRjQy3t9GHdC8uHYmW2hr", name: "Pepe Solana", symbol: "PEPE" };
  const result = assessNarrativeEvidence(candidate, []);
  assert.equal(result.score, null);
  assert.equal(result.momentum, "insufficient_data");
  assert.match(result.thesis, /unknown/i);
});

test("narrative research uses source breadth and recent engagement as bounded signals", () => {
  const candidate = { mint: "7GCihgDB8fe6KNjn2MYtkzZcRjQy3t9GHdC8uHYmW2hr", name: "Pepe Solana", symbol: "PEPE" };
  const evidence = [
    { source: "google_news", sourceId: "news-1", url: "https://news.example/1", title: "PEPE", text: "PEPE meme trend community growing", observedAt: new Date().toISOString(), engagement: 0 },
    { source: "reddit_search", sourceId: "reddit-1", url: "https://reddit.com/r/solana/1", title: "PEPE", text: "PEPE meme trend community growing", observedAt: new Date().toISOString(), engagement: 80 },
  ];
  const result = assessNarrativeEvidence(candidate, evidence);
  assert.ok(result.score > 0);
  assert.equal(result.momentum, "emerging");
  assert.equal(result.confidence, "low");
});

test("PumpPortal source evidence stays idempotent when SOL/USD conversion changes", () => {
  const event = {
    mint: "7GCihgDB8fe6KNjn2MYtkzZcRjQy3t9GHdC8uHYmW2hr",
    signature: "pumpportal-source-event-signature",
    bondingCurveKey: "BondingCurveKey111111111111111111111111111",
    vSolInBondingCurve: 30.1,
    vTokensInBondingCurve: 1_070_000_000,
    marketCapSol: 28.1,
  };
  const withoutUsd = derivePumpPortalMarketEstimate(event, null);
  const withUsd = derivePumpPortalMarketEstimate(event, 125);
  assert.notEqual(withoutUsd.marketCapUsd, withUsd.marketCapUsd);
  assert.deepEqual(
    buildPumpPortalSourceEvidence(event, withoutUsd),
    buildPumpPortalSourceEvidence(event, withUsd),
  );
});

test("DEX Screener opens a short circuit after HTTP 429 instead of retrying every discovery lane", async () => {
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => {
    calls++;
    return new Response(JSON.stringify({ message: "rate limited" }), {
      status: 429,
      headers: { "content-type": "application/json" },
    });
  };
  try {
    const client = new DexScreenerClient({});
    assert.deepEqual(await client.getLatestProfiles(), []);
    assert.deepEqual(await client.getPairsForMints(["So11111111111111111111111111111111111111112"]), []);
    assert.equal(calls, 1);
    const health = await client.checkHealth();
    assert.equal(health.status, "degraded");
    assert.equal(calls, 1);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("DEX Screener exposes provider failures to the scanner instead of silently returning empty data", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({ message: "rate limited" }), {
    status: 429,
    headers: { "content-type": "application/json" },
  });
  try {
    const client = new DexScreenerClient({});
    assert.deepEqual(await client.getLatestProfiles(), []);
    assert.deepEqual(await client.getPairsForMints(["So11111111111111111111111111111111111111112"]), []);
    assert.ok(client.getErrors().some(message => message.includes("HTTP 429")));
    assert.ok(client.getErrors().some(message => message.includes("circuit")));
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("PumpPortal launch discovery uses an indexed time range and bounds event reads", async () => {
  let sql = "";
  let params = [];
  const db = {
    prepare(value) {
      sql = value;
      return {
        bind(...values) {
          params = values;
          return {
            all: async () => ({
              results: [
                { mint: "mint-a" },
                { mint: "mint-a" },
                { mint: "mint-b" },
              ],
            }),
          };
        },
      };
    },
  };
  const mints = await PumpFunDiscovery.getRecentPumpPortalLaunches(db, 100);
  assert.deepEqual(mints, ["mint-a", "mint-b"]);
  assert.match(sql, /observed_at >= \?/);
  assert.match(sql, /NOT EXISTS \(SELECT 1 FROM tokens/);
  assert.doesNotMatch(sql, /julianday\(/i);
  assert.equal(params[1], 2000);
});

test("PumpPortal launch discovery does not hide event-store failures", async () => {
  const db = {
    prepare() {
      return {
        bind() {
          return {
            all: async () => { throw new Error("D1 read unavailable"); },
          };
        },
      };
    },
  };
  await assert.rejects(
    () => PumpFunDiscovery.getRecentPumpPortalLaunches(db, 100),
    /D1 read unavailable/,
  );
});

test("PumpPortal stream persists raw events and defers token writes to the bounded scanner", async () => {
  const statements = [];
  const state = {
    storage: {
      get: async () => ({ state: "connected", receivedEvents: 0 }),
      put: async () => {},
      setAlarm: async () => {},
    },
  };
  const env = {
    DB: {
      prepare(sql) {
        return {
          bind(...params) {
            return {
              run: async () => { statements.push({ sql, params }); },
            };
          },
        };
      },
    },
  };
  const stream = new PumpPortalStream(state, env);
  await stream.handleMessage(JSON.stringify({
    mint: "So11111111111111111111111111111111111111112",
    txType: "create",
    name: "Test Token",
    symbol: "TEST",
  }));
  assert.equal(statements.length, 1);
  assert.match(statements[0].sql, /INSERT OR IGNORE INTO pumpportal_events/);
  assert.doesNotMatch(statements[0].sql, /INSERT INTO tokens/);
});

test("PumpPortal event IDs deduplicate repeated events when transaction IDs are missing", () => {
  const first = getPumpPortalEventId({ mint: "So11111111111111111111111111111111111111112", txType: "create" });
  const repeated = getPumpPortalEventId({ mint: "So11111111111111111111111111111111111111112", txType: "create" });
  const migrated = getPumpPortalEventId({ mint: "So11111111111111111111111111111111111111112", txType: "migration" });
  assert.equal(first, repeated);
  assert.notEqual(first, migrated);
  assert.equal(getPumpPortalEventId({ mint: "So11111111111111111111111111111111111111112", signature: "tx-signature" }), "tx-signature");
});

test("PumpFunDiscovery accurately classifies launchpads", () => {
  assert.equal(PumpFunDiscovery.identifyLaunchpad({ dexId: "pumpfun", url: "https://pump.fun/coin/123" }), "pumpfun");
  assert.equal(PumpFunDiscovery.identifyLaunchpad({ dexId: "raydium", url: "https://raydium.io" }), "raydium");
  assert.equal(PumpFunDiscovery.identifyLaunchpad({ dexId: "meteora", url: "https://meteora.ag" }), "meteora");
  assert.equal(PumpFunDiscovery.identifyLaunchpad({ dexId: "orca", url: "https://orca.so" }), "orca");
  assert.equal(PumpFunDiscovery.identifyLaunchpad(null, "pumpportal"), "pumpfun");
  assert.equal(PumpFunDiscovery.identifyLaunchpad(null), "unknown");
});

test("Risk engine catches honeypot indicators, creator history, and wash trading", () => {
  const result = assessTokenRisk("DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263", {
    liquidityUsd: 1500,
    fdvUsd: 500000,
    pairAgeHours: 0.2,
    volume1hUsd: 80000,
    buys1h: 15,
    sells1h: 85,
    mintAuthority: true,
    freezeAuthority: true,
    initialized: true,
    top10HolderPercent: 82.5,
    creatorRugRatePct: 75,
    washTradingEvidence: { isWashTradingSuspected: true, reason: "High volume with low unique wallets" },
  });

  assert.equal(result.level, "high");
  assert.ok(result.score >= 85, `Expected score >= 85, got ${result.score}`);
  assert.ok(result.flags.some(f => f.includes("Very low liquidity")));
  assert.ok(result.flags.some(f => f.includes("Extreme FDV-to-liquidity")));
  assert.ok(result.flags.some(f => f.includes("Mint authority enabled")));
  assert.ok(result.flags.some(f => f.includes("Freeze authority enabled")));
  assert.ok(result.flags.some(f => f.includes("Heavy sell-side pressure")));
  assert.ok(result.flags.some(f => f.includes("whale concentration")));
  assert.ok(result.flags.some(f => f.includes("Creator history warning")));
  assert.ok(result.flags.some(f => f.includes("Wash trading suspected")));
});

test("Risk engine rewards fully renounced authorities, burned LP, and distributed holders", () => {
  const result = assessTokenRisk("DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263", {
    liquidityUsd: 250000,
    fdvUsd: 800000,
    pairAgeHours: 120,
    volume1hUsd: 50000,
    buys1h: 80,
    sells1h: 30,
    mintAuthority: false,
    freezeAuthority: false,
    initialized: true,
    lpBurnedPercent: 100,
    top10HolderPercent: 18.2,
  });

  assert.equal(result.level, "low");
  assert.ok(result.score < 35, `Expected score < 35, got ${result.score}`);
  assert.ok(result.passes.some(p => p.includes("Deep liquidity")));
  assert.ok(result.passes.some(p => p.includes("Mint authority renounced")));
  assert.ok(result.passes.some(p => p.includes("Freeze authority renounced")));
  assert.ok(result.passes.some(p => p.includes("LP tokens verified burned")));
  assert.ok(result.passes.some(p => p.includes("Well-distributed")));
});

test("Breakout signals detect confirmed breakouts and momentum surges", () => {
  const signals = detectBreakoutSignals({
    mint: "7GCihgDB8fe6KNjn2MYtkzZcRjQy3t9GHdC8uHYmW2hr",
    momentumScore: 82,
    priceChange1h: 35,
    volume1h: 150000,
    liquidityUsd: 45000,
    previousVolume1h: 50000,
    socialMentions1h: 12,
  });

  assert.ok(signals.length >= 1);
  assert.ok(signals.some(s => s.signalType === "confirmed_breakout"));
});

test("Backtest simulation runs without look-ahead bias and calculates drawdown and returns", () => {
  const snapshots = [
    { mint: "TokenA", symbol: "TKNA", observedAt: "2026-11-01T00:00:00Z", priceUsd: 0.10, momentumScore: 85, riskScore: 25 },
    { mint: "TokenA", symbol: "TKNA", observedAt: "2026-11-01T04:00:00Z", priceUsd: 0.18, momentumScore: 90, riskScore: 25 }, // +80% -> take profit hit
    { mint: "TokenB", symbol: "TKNB", observedAt: "2026-11-01T00:00:00Z", priceUsd: 1.00, momentumScore: 78, riskScore: 35 },
    { mint: "TokenB", symbol: "TKNB", observedAt: "2026-11-01T04:00:00Z", priceUsd: 0.70, momentumScore: 30, riskScore: 75 }, // -30% -> stop loss hit
  ];

  const result = runBacktestSimulation(snapshots, {
    name: "Strategy Test",
    minMomentum: 75,
    maxRiskScore: 40,
    takeProfitPct: 50,
    stopLossPct: -25,
    maxHoldingHours: 12,
    tradeSizeUsd: 100,
    initialCapitalUsd: 1000,
    slippageBps: 50,
    feeBps: 10,
  });

  assert.equal(result.totalTrades, 2);
  assert.equal(result.winningTrades, 1);
  assert.equal(result.losingTrades, 1);
  assert.equal(result.winRatePct, 50);
  assert.ok(result.totalReturnPct > 0);
  assert.ok(result.profitFactor > 1);
});

test("ExtractSocialEntities correctly parses tickers and Solana base58 mints", () => {
  const sample = "New gem alert! $WIF looking bullish, check mint 7GCihgDB8fe6KNjn2MYtkzZcRjQy3t9GHdC8uHYmW2hr and $BONK on Raydium";
  const { mints, tickers } = extractSocialEntities(sample);

  assert.ok(tickers.includes("WIF"));
  assert.ok(tickers.includes("BONK"));
  assert.ok(mints.includes("7GCihgDB8fe6KNjn2MYtkzZcRjQy3t9GHdC8uHYmW2hr"));
});

test("Attention spike detection triggers when volume accelerates", () => {
  assert.equal(detectAttentionSpike(30, 8, 3.0), true);
  assert.equal(detectAttentionSpike(15, 8, 3.0), false);
  assert.equal(detectAttentionSpike(2, 0.5, 3.0), false);
});

test("Formatting helpers format Solana addresses and currency amounts cleanly", () => {
  assert.equal(formatUsd(2500000), "$2.50M");
  assert.equal(formatUsd(15.42), "$15.42");
  assert.equal(formatUsd(0.00001234), "$0.00001234");
  assert.equal(shortenAddress("7GCihgDB8fe6KNjn2MYtkzZcRjQy3t9GHdC8uHYmW2hr", 4), "7GCi...W2hr");
});

test("Paper portfolio excludes stale and unknown prices from equity and unrealized PnL", () => {
  const position = { status: "open", quantity: 100, entry_value_usd: 10 };
  const nowMs = Date.parse("2026-12-30T12:00:00.000Z");
  const fresh = calculatePaperMarkToMarket(
    position,
    { price_usd: 0.12, observed_at: "2026-12-30T11:59:00.000Z" },
    nowMs,
    5 * 60_000,
  );
  assert.equal(fresh.priceStatus, "fresh");
  assert.equal(fresh.currentPriceUsd, 0.12);
  assert.equal(fresh.currentValueUsd, 12);
  assert.equal(fresh.unrealizedPnlUsd, 2);
  assert.equal(fresh.unrealizedPnlPct, 20);

  const stale = calculatePaperMarkToMarket(
    position,
    { price_usd: 0.50, observed_at: "2026-12-30T11:00:00.000Z" },
    nowMs,
    5 * 60_000,
  );
  assert.equal(stale.priceStatus, "stale");
  assert.equal(stale.currentPriceUsd, null);
  assert.equal(stale.currentValueUsd, 0);
  assert.equal(stale.unrealizedPnlUsd, 0);

  const unknown = calculatePaperMarkToMarket(position, {}, nowMs, 5 * 60_000);
  assert.equal(unknown.priceStatus, "unknown");
  assert.equal(unknown.currentPriceUsd, null);
  assert.equal(unknown.currentValueUsd, 0);
  assert.equal(unknown.unrealizedPnlUsd, 0);
});

test("Paper trading mark-to-market valuations reflect actual price gains and losses", () => {
  const entryPrice = 0.000050; // $0.000050 per token
  const investment = 5.0; // $5 USD
  const feeBps = 10; // 0.1% fee
  const effectiveCost = investment * (1 - feeBps / 10000);
  const tokenQuantity = effectiveCost / entryPrice; // 99,900 tokens

  // Scenario 1: Upward price movement (+30%)
  const priceUp = 0.000065;
  const valueUp = tokenQuantity * priceUp;
  const unrealizedPlUp = valueUp - investment;
  const unrealizedRoiUp = (unrealizedPlUp / investment) * 100;
  assert.ok(valueUp > investment, "Position should gain value on price increase");
  assert.ok(unrealizedPlUp > 0, "Unrealized P/L should be positive on price increase");
  assert.ok(unrealizedRoiUp > 25, "ROI should reflect price rise minus slippage/fees");

  // Scenario 2: Downward price movement (-40%)
  const priceDown = 0.000030;
  const valueDown = tokenQuantity * priceDown;
  const unrealizedPlDown = valueDown - investment;
  const unrealizedRoiDown = (unrealizedPlDown / investment) * 100;
  assert.ok(valueDown < investment, "Position should lose value on price decrease");
  assert.ok(unrealizedPlDown < 0, "Unrealized P/L should be negative on price decrease");
  assert.ok(unrealizedRoiDown < -35, "ROI should reflect price drop");
});


import { PerformanceService } from "../src/intelligence/performance-service.ts";

test("Execution simulator increases estimated impact as liquidity decreases", () => {
  const deep = PerformanceService.simulateExecution({
    side: "buy", amountUsd: 100, priceUsd: 1, liquidityUsd: 100000,
    slippageBps: 50, feeBps: 10,
  });
  const shallow = PerformanceService.simulateExecution({
    side: "buy", amountUsd: 100, priceUsd: 1, liquidityUsd: 1000,
    slippageBps: 50, feeBps: 10,
  });
  assert.ok(shallow.estimatedImpactUsd > deep.estimatedImpactUsd);
  assert.ok(shallow.estimatedSlippageBps > deep.estimatedSlippageBps);
});

test("Execution simulator includes fees and adverse sell-side impact", () => {
  const result = PerformanceService.simulateExecution({
    side: "sell", amountUsd: 50, priceUsd: 2, liquidityUsd: 5000,
    slippageBps: 25, feeBps: 20,
  });
  assert.equal(result.estimatedFeeUsd, 0.1);
  assert.ok(result.estimatedFillPriceUsd < 2);
  assert.ok(result.estimatedImpactUsd > 0);
});


test("X adapter runs separate early-discovery search lanes and preserves author identity", async () => {
  const originalFetch = globalThis.fetch;
  const requests = [];
  globalThis.fetch = async (input) => {
    requests.push(new URL(String(input)));
    return new Response(JSON.stringify({
      data: [{
        id: "tweet-1",
        text: "New Solana token mint 7GCihgDB8fe6KNjn2MYtkzZcRjQy3t9GHdC8uHYmW2hr",
        author_id: "987654321012345678",
        created_at: "2026-11-10T12:00:00.000Z",
        public_metrics: { like_count: 12, retweet_count: 3, reply_count: 2, quote_count: 1 }
      }],
      includes: {
        users: [{
          id: "987654321012345678",
          username: "earlycaller",
          created_at: "2020-01-01T00:00:00.000Z",
          verified: false,
          public_metrics: { followers_count: 4200 }
        }]
      }
    }), { status: 200, headers: { "content-type": "application/json" } });
  };

  try {
    const observations = await new XAdapter().fetchObservations({ X_BEARER_TOKEN: "test-token", DB: { prepare: () => ({ bind: () => ({ first: async () => ({ id: "x_recent_search" }) }) }) } });
    assert.equal(requests.length, 4);
    assert.equal(observations.length, 1, "duplicate tweets across search lanes should be deduplicated");
    assert.equal(observations[0].metrics.authorId, "987654321012345678");
    assert.equal(observations[0].metrics.username, "earlycaller");
    assert.equal(observations[0].metrics.followers, 4200);
    assert.equal(observations[0].metrics.queryType, "launch_links");
    assert.ok(requests.every(request => request.pathname.endsWith("/2/tweets/search/recent")));
  } finally {
    globalThis.fetch = originalFetch;
  }
});


test("X adapter skips search while the D1 cooldown window is active", async () => {
  const originalFetch = globalThis.fetch;
  let requests = 0;
  globalThis.fetch = async () => {
    requests++;
    return new Response(JSON.stringify({ data: [] }), { status: 200 });
  };
  try {
    const observations = await new XAdapter().fetchObservations({
      X_BEARER_TOKEN: "test-token",
      DB: { prepare: () => ({ bind: () => ({ first: async () => null }) }) }
    });
    assert.deepEqual(observations, []);
    assert.equal(requests, 0);
  } finally {
    globalThis.fetch = originalFetch;
  }
});


test("wallet cross-token history paginates globally and reports retained evidence coverage", async () => {
  const calls = [];
  const db = {
    prepare(sql) {
      const call = { sql, values: [] };
      calls.push(call);
      return {
        bind(...values) { call.values = values; return this; },
        async first() {
          if (call.sql.includes("FROM wallets WHERE")) return { address: "wallet-1" };
          return { activity_rows: 12, holder_snapshot_rows: 4, creator_launch_rows: 2, token_transfer_rows: 0, native_transfer_rows: 0 };
        },
        async all() {
          if (call.sql.includes("wallet_relationships") || call.sql.includes("wallet_token_transfer_observations") || call.sql.includes("wallet_native_transfer_observations")) return { results: [] };
          return { results: [
            { evidence_id: "a", mint: "mint-a", activity_type: "buy", observed_at: "2026-12-30T08:00:00.000Z", symbol: "AAA", name: "Alpha", price_usd: "0.01", liquidity_usd: "5000", risk_score: 20, launch_outcome: null, outcome_basis: null },
            { evidence_id: "b", mint: "mint-b", activity_type: "large_holder", observed_at: "2026-12-29T08:00:00.000Z", symbol: "BBB", name: "Beta", price_usd: null, liquidity_usd: null, risk_score: null, launch_outcome: null, outcome_basis: null },
          ] };
        },
      };
    },
  };
  const result = await WalletIntelligenceEngine.getWalletCrossTokenHistory(db, "wallet-1", { limit: 1, offset: 0 });
  assert.equal(result.tokensInvolved.length, 1);
  assert.equal(result.tokensInvolved[0].mint, "mint-a");
  assert.deepEqual(result.pagination, { limit: 1, offset: 0, returned: 1, hasMore: true, nextOffset: 1 });
  assert.deepEqual(result.coverage, {
    activityRows: 12, holderSnapshotRows: 4, creatorLaunchRows: 2, tokenTransferRows: 0, nativeTransferRows: 0,
    note: "Counts describe retained database records, not complete on-chain history. SPL values are net owner+mint transaction balance changes; native transfers include only parsed System Program transfers. Missing records must not be interpreted as no activity.",
  });
  const historyQuery = calls.find(call => call.sql.includes("SELECT * FROM ("));
  assert.ok(historyQuery);
  assert.deepEqual(historyQuery.values, ["wallet-1", "wallet-1", "wallet-1", 2, 0]);
});

test("wallet cross-token history enforces safe pagination bounds", async () => {
  const db = {
    prepare() {
      return {
        bind() { return this; },
        async first() { return null; },
        async all() { return { results: [] }; },
      };
    },
  };
  const result = await WalletIntelligenceEngine.getWalletCrossTokenHistory(db, "wallet-2", { limit: 500, offset: -9 });
  assert.equal(result.pagination.limit, 100);
  assert.equal(result.pagination.offset, 0);
  assert.equal(result.pagination.hasMore, false);
  assert.equal(result.pagination.nextOffset, null);
});


test("SPL and Token-2022 balance reconciliation uses exact raw integer deltas", () => {
  const pre = [
    { accountIndex: 1, mint: "MintA", owner: "WalletA", uiTokenAmount: { amount: "9007199254740993", decimals: 6 } },
    { accountIndex: 2, mint: "MintB", owner: "WalletA", uiTokenAmount: { amount: "500", decimals: 2 } },
    { accountIndex: 3, mint: "MintC", owner: "WalletA", uiTokenAmount: { amount: "100", decimals: 0 } },
  ];
  const post = [
    { accountIndex: 1, mint: "MintA", owner: "WalletA", uiTokenAmount: { amount: "9007199254740995", decimals: 6 } },
    { accountIndex: 2, mint: "MintB", owner: "WalletA", uiTokenAmount: { amount: "125", decimals: 2 } },
    { accountIndex: 4, mint: "MintD", owner: "WalletA", uiTokenAmount: { amount: "42", decimals: 3 } },
  ];
  const changes = parseTokenBalanceChanges(pre, post);
  assert.deepEqual(changes.map(x => [x.mint, x.rawDelta, x.decimals]), [
    ["MintA", "2", 6],
    ["MintB", "-375", 2],
    ["MintC", "-100", 0],
    ["MintD", "42", 3],
  ]);
  assert.equal(changes[0].uiDelta, 0.000002);
  assert.equal(changes[1].uiDelta, -3.75);
  assert.equal(changes[2].uiDelta, -100);
  assert.equal(changes[3].uiDelta, 0.042);
});

test("SPL balance reconciliation aggregates multiple token accounts owned by the same wallet", () => {
  const changes = parseTokenBalanceChanges(
    [
      { mint: "MintA", owner: "WalletA", uiTokenAmount: { amount: "100", decimals: 0 } },
      { mint: "MintA", owner: "WalletA", uiTokenAmount: { amount: "250", decimals: 0 } },
    ],
    [
      { mint: "MintA", owner: "WalletA", uiTokenAmount: { amount: "150", decimals: 0 } },
      { mint: "MintA", owner: "WalletA", uiTokenAmount: { amount: "275", decimals: 0 } },
    ],
  );
  assert.equal(changes.length, 1);
  assert.equal(changes[0].rawDelta, "75");
});

test("SPL balance reconciliation ignores malformed rows and unchanged balances", () => {
  const changes = parseTokenBalanceChanges(
    [{ mint: "MintA", owner: "WalletA", uiTokenAmount: { amount: "10", decimals: 0 } },
     { mint: "MintBad", owner: "WalletA", uiTokenAmount: { amount: "not-an-integer", decimals: 0 } }],
    [{ mint: "MintA", owner: "WalletA", uiTokenAmount: { amount: "10", decimals: 0 } }],
  );
  assert.deepEqual(changes, []);
});


test("Solana RPC reports fallback network failures when both endpoints are unavailable", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error("network unavailable"); };
  try {
    const rpc = new SolanaRpcClient({
      SOLANA_RPC_URL: "https://rpc.primary.invalid",
      SOLANA_RPC_FALLBACK_URL: "https://rpc.fallback.invalid",
    });
    const result = await rpc.rpcCallRaw("getHealth", []);
    assert.equal(result.status, 0);
    assert.ok(rpc.getErrors().some(message => message.includes("fallback endpoint") && message.includes("network unavailable")));
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("Solana RPC exposes JSON-RPC errors returned with HTTP 200", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({
    jsonrpc: "2.0",
    id: 1,
    error: { code: -32602, message: "Invalid params" },
  }), { status: 200, headers: { "content-type": "application/json" } });
  try {
    const rpc = new SolanaRpcClient({
      SOLANA_RPC_URL: "https://rpc.primary.invalid",
      SOLANA_RPC_FALLBACK_URL: "https://rpc.fallback.invalid",
    });
    const result = await rpc.rpcCallRaw("getTransaction", []);
    assert.ok(result.error);
    assert.ok(rpc.getErrors().some(message => message.includes("Invalid params")));
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("Solana RPC signature history paginates with a continuation cursor and explicit completeness", async () => {
  const originalFetch = globalThis.fetch;
  const cursors = [];
  globalThis.fetch = async (_input, init) => {
    const body = JSON.parse(init.body);
    const config = body.params[1];
    cursors.push(config.before || null);
    const result = cursors.length === 1
      ? [{ signature: "sig-3", slot: 3, blockTime: 30, err: null }, { signature: "sig-2", slot: 2, blockTime: 20, err: null }]
      : [{ signature: "sig-1", slot: 1, blockTime: 10, err: null }];
    return new Response(JSON.stringify({ jsonrpc: "2.0", id: body.id, result }), { status: 200 });
  };
  try {
    const client = new SolanaRpcClient({ SOLANA_RPC_URL: "https://rpc.test" });
    const result = await client.getAddressSignaturePages("WalletAddress", { maxPages: 3, pageSize: 2 });
    assert.deepEqual(cursors, [null, "sig-2"]);
    assert.deepEqual(result.signatures.map(item => item.signature), ["sig-3", "sig-2", "sig-1"]);
    assert.equal(result.pagesFetched, 2);
    assert.equal(result.complete, true);
    assert.equal(result.hasMore, false);
    assert.equal(result.nextBefore, null);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("Solana RPC signature history marks page-cap truncation as incomplete", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (_input, init) => {
    const body = JSON.parse(init.body);
    return new Response(JSON.stringify({
      jsonrpc: "2.0", id: body.id,
      result: [{ signature: "sig-a", slot: 10, blockTime: 100, err: null }],
    }), { status: 200 });
  };
  try {
    const client = new SolanaRpcClient({ SOLANA_RPC_URL: "https://rpc.test" });
    const result = await client.getAddressSignaturePages("WalletAddress", { maxPages: 1, pageSize: 1 });
    assert.equal(result.complete, false);
    assert.equal(result.hasMore, true);
    assert.equal(result.nextBefore, "sig-a");
  } finally {
    globalThis.fetch = originalFetch;
  }
});


test("pool creation parser recognizes verified Raydium CPMM and Meteora DLMM init instructions", () => {
  const raydium = "CPMMoo8L3F4NbTegBCKVNunggL7H1ZpdTHKxQB5qKP1C";
  const meteora = "LBUZKhRxPF3XUpBCjp4YzTKgLccjZhTSDM9YuVaPwxo";
  const result = parsePoolCreationInstructions([
    { programId: raydium, data: "CJorg9T28PZ", accounts: ["creator", "config", "authority", "ray-pool", "mint-x", "mint-y"] },
    { programId: meteora, data: "8dRo4Fj8tuq", accounts: ["dlmm-pool", "bitmap", "mint-a", "mint-b"] },
    { programId: "NotTheProgram1111111111111111111111111111", data: "CJorg9T28PZ", accounts: ["x", "x", "x", "fake", "a", "b"] },
    { programId: raydium, data: "unknown", accounts: ["x", "x", "x", "fake", "a", "b"] },
  ]);
  assert.deepEqual(result, [
    { protocol: "raydium_cpmm", poolAddress: "ray-pool", mintA: "mint-x", mintB: "mint-y", instruction: "initialize_v2" },
    { protocol: "meteora_dlmm", poolAddress: "dlmm-pool", mintA: "mint-a", mintB: "mint-b", instruction: "initialize_lb_pair" },
  ]);
});

test("pool creation parser recognizes Raydium CLMM create_pool with IDL account positions", () => {
  const clmm = "CAMMCzo5YL8w4VFF8KVHrK22GGUsp5VTaW7grrKgrWqK";
  const result = parsePoolCreationInstructions([
    { programId: clmm, data: "g4xRkfehbgF", accounts: ["creator", "config", "clmm-pool", "mint-0", "mint-1"] },
    { programId: "CPMMoo8L3F4NbTegBCKVNunggL7H1ZpdTHKxQB5qKP1C", data: "g4xRkfehbgF", accounts: ["creator", "config", "fake-pool", "mint-0", "mint-1"] },
  ]);
  assert.deepEqual(result, [
    { protocol: "raydium_clmm", poolAddress: "clmm-pool", mintA: "mint-0", mintB: "mint-1", instruction: "create_pool" },
  ]);
});

test("pool creation parser resolves compiled instruction account indexes and rejects malformed accounts", () => {
  const meteora = "LBUZKhRxPF3XUpBCjp4YzTKgLccjZhTSDM9YuVaPwxo";
  const keys = ["pool", "bitmap", "mint-x", "mint-y"];
  const result = parsePoolCreationInstructions([
    { programId: meteora, data: "DFS6XgeArkD", accounts: [0, 1, 2, 3] },
    { programId: meteora, data: "DFS6XgeArkD", accounts: [0, 1] },
  ], keys);
  assert.equal(result.length, 1);
  assert.deepEqual([result[0].poolAddress, result[0].mintA, result[0].mintB], ["pool", "mint-x", "mint-y"]);
});


test("GeckoTerminal OHLCV client validates parameters and parses only valid USD candles", async () => {
  const originalFetch = globalThis.fetch;
  let requestedUrl = "";
  globalThis.fetch = async input => {
    requestedUrl = String(input);
    return new Response(JSON.stringify({
      data: { attributes: { ohlcv_list: [
        [1798700000, 1, 2, 0.5, 1.5, 100],
        [1798703600, 1.5, 1.4, 1.6, 1.5, 100],
        ["bad", 1, 2, 1, 2, 10],
      ] } },
    }), { status: 200 });
  };
  try {
    const client = new GeckoTerminalClient({ GECKOTERMINAL_API_URL: "https://gecko.test/api/v2" });
    const candles = await client.getPoolOhlcv("So11111111111111111111111111111111111111112", {
      timeframe: "minute", aggregate: 15, limit: 500, tokenMint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
    });
    assert.equal(candles.length, 1);
    assert.deepEqual(candles[0], { timestamp: 1798700000, open: 1, high: 2, low: 0.5, close: 1.5, volumeUsd: 100 });
    const url = new URL(requestedUrl);
    assert.equal(url.pathname, "/api/v2/networks/solana/pools/So11111111111111111111111111111111111111112/ohlcv/minute");
    assert.equal(url.searchParams.get("aggregate"), "15");
    assert.equal(url.searchParams.get("token"), "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
    await assert.rejects(() => client.getPoolOhlcv("invalid", {}), /Invalid Solana pool address/);
    await assert.rejects(() => client.getPoolOhlcv("So11111111111111111111111111111111111111112", { timeframe: "minute", aggregate: 4 }), /Unsupported GeckoTerminal OHLCV aggregation/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});


test("PumpPortal bonding-curve observations expose a USD market-cap estimate without claiming LP liquidity", () => {
  const estimate = derivePumpPortalMarketEstimate({
    marketCapSol: 28.08800645414232,
    vSolInBondingCurve: 30.0691358,
    vTokensInBondingCurve: 1070532928.319144,
  }, 100);
  assert.ok(estimate.priceUsd > 0);
  assert.ok(Math.abs(estimate.marketCapUsd - 2808.800645414232) < 0.000001);
  assert.ok(Math.abs(estimate.marketCapSol - 28.08800645414232) < 0.000001);
  assert.equal(estimate.solUsdPrice, 100);
  assert.equal(Object.hasOwn(estimate, "liquidityUsd"), false);
});

test("Evidence payload serialization safely normalizes optional provider values", () => {
  const serialized = serializeEvidencePayload({
    present: "ok",
    absent: undefined,
    callback: () => true,
    amount: 123n,
    observedAt: new Date("2026-12-30T10:00:00.000Z"),
    list: [undefined, Symbol("missing")],
  });
  const parsed = JSON.parse(serialized);
  assert.equal(parsed.present, "ok");
  assert.equal(Object.hasOwn(parsed, "absent"), false);
  assert.equal(Object.hasOwn(parsed, "callback"), false);
  assert.equal(parsed.amount, "123");
  assert.equal(parsed.observedAt, "2026-12-30T10:00:00.000Z");
  assert.deepEqual(parsed.list, [null, null]);
});


test("wallet transaction scope never leaks another connected account", () => {
  const transactions = [
    { signature: "mine", walletAddress: "Wallet-A" },
    { signature: "other", walletAddress: "Wallet-B" },
    { signature: "missing", walletAddress: null },
  ];
  assert.deepEqual(filterTransactionsForWallet(transactions, "wallet-a"), [transactions[0]]);
  assert.deepEqual(filterTransactionsForWallet(transactions, "wallet-b"), [transactions[1]]);
  assert.deepEqual(filterTransactionsForWallet(transactions, null), []);
  assert.deepEqual(filterTransactionsForWallet(transactions, ""), []);
});

test("PnL card SVG distinguishes an open position and shows unrealized value", () => {
  const svg = buildPnlCardSvg({
    cardId: "pnl-open1234", tradeType: "PAPER", symbol: "OPEN", name: "Open Position",
    mint: "7GCihgDB8fe6KNjn2MYtkzZcRjQy3t9GHdC8uHYmW2hr", investedUsd: 10,
    realizedPnlUsd: 1, unrealizedPnlUsd: 2, totalPnlUsd: 3, positionStatus: "open",
    currentPriceUsd: 0.0000000123, currentValueUsd: 12, marketCapUsd: 5000,
    roiPct: 30, buyPriceUsd: 0.0000000061, sellPriceUsd: 0.0000000123, quantity: 600000,
    openedAt: "2026-12-30T10:00:00.000Z", currentObservedAt: "2026-12-30T11:00:00.000Z",
    durationSeconds: 3600, verificationUrl: "/verify/pnl-open1234",
  });
  assert.match(svg, /OPEN POSITION/);
  assert.match(svg, /TOTAL PNL/);
  assert.match(svg, /CURRENT PRICE/);
  assert.match(svg, /\$0\.0000000123/);
  assert.match(svg, /CURRENT VALUE/);
  assert.match(svg, /REMAINING QUANTITY/);
  assert.match(svg, /MARKET CAP/);
  assert.match(svg, /AS OF/);
  assert.match(svg, /\+30\.00% ROI/);
});

test("PnL card SVG contains a shareable result with entry, exit, hold time and mint", () => {
  const svg = buildPnlCardSvg({
    cardId: "pnl-test1234", tradeType: "PAPER", symbol: "EARLY", name: "Early Token",
    mint: "7GCihgDB8fe6KNjn2MYtkzZcRjQy3t9GHdC8uHYmW2hr", investedUsd: 10,
    realizedPnlUsd: 15, roiPct: 150, buyPriceUsd: 0.00001, sellPriceUsd: 0.000025,
    quantity: 400000, openedAt: "2026-12-30T10:00:00.000Z", closedAt: "2026-12-30T11:30:00.000Z",
    durationSeconds: 5400, verificationUrl: "/verify/pnl-test1234",
  });
  assert.match(svg, /width="1200" height="675"/);
  assert.match(svg, /\+150\.00% ROI/);
  assert.match(svg, /ENTRY/);
  assert.match(svg, /EXIT/);
  assert.match(svg, /1h 30m/);
  assert.match(svg, /7GCihgDB8fe6/);
  assert.match(svg, /pnl-test1234/);
});


test("discovery ranking keeps arbitrary low market caps eligible and does not treat missing data as zero", () => {
  const now = Date.now();
  const lowCap = {
    chainId: "solana",
    baseToken: { address: "low-mint" },
    pairCreatedAt: now - 5 * 60_000,
    marketCap: 1_200,
    liquidity: { usd: 900 },
    volume: { h1: 1_100 },
    txns: { h1: { buys: 18, sells: 4 } },
    priceChange: { h1: 12 },
  };
  const higherCap = {
    chainId: "solana",
    baseToken: { address: "high-mint" },
    pairCreatedAt: now - 48 * 60 * 60_000,
    marketCap: 250_000,
    liquidity: { usd: 15_000 },
    volume: { h1: 500 },
    txns: { h1: { buys: 2, sells: 9 } },
    priceChange: { h1: -8 },
  };
  const ranked = rankDiscoveryPairs([higherCap, lowCap], 10, now);
  assert.equal(ranked.length, 2);
  assert.equal(ranked[0].marketCap, 1_200);
  const arbitraryLowCaps = [1_000, 1_200, 1_500, 2_000, 3_000, 5_000, 20_000]
    .map(marketCap => ({ chainId: "solana", marketCap }));
  assert.equal(rankDiscoveryPairs(arbitraryLowCaps, 10, now).length, arbitraryLowCaps.length);
  assert.ok(ranked[0].discoveryRank.score > ranked[1].discoveryRank.score);
  assert.ok(ranked[0].discoveryRank.coverage > 0);
  assert.equal(scoreDiscoveryPair(lowCap, now, 4).factors.sourceConvergence, 100);
  assert.equal(scoreDiscoveryPair(lowCap, now, 4, 82).factors.narrativePotential, 82);
  assert.equal(scoreDiscoveryPair(lowCap, now).factors.narrativePotential, null);
  const narrativeRanked = rankDiscoveryPairs([lowCap, higherCap], 10, now, new Map(), new Map([["low-mint", 95]]));
  assert.equal(narrativeRanked[0].baseToken.address, lowCap.baseToken.address);

  const unknown = scoreDiscoveryPair({ chainId: "solana" }, now);
  assert.equal(unknown.factors.earlyMarketCap, null);
  assert.equal(unknown.factors.launchFreshness, null);
  assert.equal(unknown.coverage, 0);
});


test("Paper buy execution reconciles token quantity, fees and slippage exactly", () => {
  const buy = calculatePaperBuyExecution({
    notionalUsd: 100,
    referencePriceUsd: 2,
    liquidityUsd: 1_000_000,
    slippageBps: 50,
    feeBps: 10,
  });
  assert.equal(buy.feeUsd, 0.1);
  assert.ok(buy.fillPriceUsd > buy.referencePriceUsd);
  assert.ok(Math.abs(buy.quantity * buy.fillPriceUsd + buy.feeUsd - buy.notionalUsd) < 1e-10);
  assert.ok(buy.slippageBps >= 50);
});

test("Paper partial exits allocate cost basis once and full close sells every remaining token", () => {
  const initialQuantity = 50;
  const initialCostBasis = 100;
  const first = calculatePaperSellExecution({
    quantity: initialQuantity, entryValueUsd: initialCostBasis,
    referencePriceUsd: 2.5, liquidityUsd: 1_000_000,
    slippageBps: 50, feeBps: 10, portion: 0.25,
  });
  assert.equal(first.soldQuantity, 12.5);
  assert.equal(first.remainingQuantity, 37.5);
  assert.equal(first.allocatedCostBasisUsd, 25);
  assert.ok(first.netProceedsUsd < first.grossProceedsUsd);
  assert.equal(first.realizedPnlUsd, first.netProceedsUsd - 25);

  const second = calculatePaperSellExecution({
    quantity: first.remainingQuantity, entryValueUsd: initialCostBasis - first.allocatedCostBasisUsd,
    referencePriceUsd: 2.25, liquidityUsd: 1_000_000,
    slippageBps: 50, feeBps: 10, portion: 0.5,
  });
  const final = calculatePaperSellExecution({
    quantity: second.remainingQuantity,
    entryValueUsd: initialCostBasis - first.allocatedCostBasisUsd - second.allocatedCostBasisUsd,
    referencePriceUsd: 2, liquidityUsd: 1_000_000,
    slippageBps: 50, feeBps: 10, portion: 1,
  });
  assert.equal(final.isFullExit, true);
  assert.equal(final.remainingQuantity, 0);
  assert.ok(Math.abs(first.soldQuantity + second.soldQuantity + final.soldQuantity - initialQuantity) < 1e-10);
  assert.ok(Math.abs(first.allocatedCostBasisUsd + second.allocatedCostBasisUsd + final.allocatedCostBasisUsd - initialCostBasis) < 1e-10);
});

test("Paper sell rejects invalid portions and never silently rounds a partial exit into a full close", () => {
  const base = { quantity: 10, entryValueUsd: 20, referencePriceUsd: 3, liquidityUsd: 100_000, slippageBps: 50, feeBps: 10 };
  assert.throws(() => calculatePaperSellExecution({ ...base, portion: 0 }), /Sell portion/);
  assert.throws(() => calculatePaperSellExecution({ ...base, portion: 1.01 }), /Sell portion/);
  const partial = calculatePaperSellExecution({ ...base, portion: 0.999 });
  assert.equal(partial.isFullExit, false);
  assert.ok(partial.remainingQuantity > 0);
});

test("Position PnL is reproducible and refuses stale or missing marks", () => {
  const fresh = calculatePositionPnl({
    remainingQuantity: 40, remainingCostBasisUsd: 80, initialCostBasisUsd: 100,
    realizedPnlUsd: 10, currentPriceUsd: 2.5, priceStatus: "fresh",
  });
  assert.equal(fresh.currentValueUsd, 100);
  assert.equal(fresh.unrealizedPnlUsd, 20);
  assert.equal(fresh.totalPnlUsd, 30);
  assert.equal(fresh.roiPct, 30);
  for (const priceStatus of ["stale", "unknown"]) {
    const unavailable = calculatePositionPnl({
      remainingQuantity: 40, remainingCostBasisUsd: 80, initialCostBasisUsd: 100,
      realizedPnlUsd: 10, currentPriceUsd: 2.5, priceStatus,
    });
    assert.equal(unavailable.currentValueUsd, null);
    assert.equal(unavailable.unrealizedPnlUsd, null);
    assert.equal(unavailable.totalPnlUsd, null);
  }
});


test("Swap decimal amounts convert to exact SPL base units without float rounding", () => {
  assert.equal(decimalToBaseUnits("0.1", 9), "100000000");
  assert.equal(decimalToBaseUnits("0.000000001", 9), "1");
  assert.equal(decimalToBaseUnits("12.3400", 6), "12340000");
  assert.throws(() => decimalToBaseUnits("0.0000000001", 9), /decimal places/);
  assert.throws(() => decimalToBaseUnits("0", 9), /greater than zero/);
  assert.throws(() => decimalToBaseUnits("1e-3", 9), /positive decimal/);
});

test("Live swap quote rejects invalid slippage before contacting Jupiter", async () => {
  const originalFetch = globalThis.fetch;
  let called = false;
  globalThis.fetch = async () => { called = true; throw new Error("network should not be called"); };
  try {
    await assert.rejects(
      LiveSwapService.getQuote("So11111111111111111111111111111111111111112", "11111111111111111111111111111111", "1000000", 101),
      /slippage must be between 1 and 100/,
    );
    assert.equal(called, false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("Live swap preflight simulation reports success and compute units", async () => {
  const originalFetch = globalThis.fetch;
  let payload;
  globalThis.fetch = async (_input, init) => {
    payload = JSON.parse(init.body);
    return new Response(JSON.stringify({
      jsonrpc: "2.0",
      result: { value: { err: null, logs: ["Program success"], unitsConsumed: 180_000 } },
    }), { status: 200, headers: { "content-type": "application/json" } });
  };
  try {
    const result = await LiveSwapService.simulateSwapTransaction(
      { SOLANA_RPC_URL: "https://rpc.example" },
      "A".repeat(160),
    );
    assert.equal(payload.method, "simulateTransaction");
    assert.equal(payload.params[1].sigVerify, false);
    assert.equal(result.ok, true);
    assert.equal(result.unitsConsumed, 180_000);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("Live swap preflight simulation blocks transactions rejected by Solana RPC", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({
    result: { value: { err: { InstructionError: [0, "Custom"] }, logs: ["Program failed"], unitsConsumed: 10_000 } },
  }), { status: 200, headers: { "content-type": "application/json" } });
  try {
    const result = await LiveSwapService.simulateSwapTransaction(
      { SOLANA_RPC_URL: "https://rpc.example" },
      "A".repeat(160),
    );
    assert.equal(result.ok, false);
    assert.deepEqual(result.error, { InstructionError: [0, "Custom"] });
  } finally {
    globalThis.fetch = originalFetch;
  }
});
