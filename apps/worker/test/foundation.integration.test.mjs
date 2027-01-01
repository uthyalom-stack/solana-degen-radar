import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import {
  assessTokenRisk,
  assessTradeOpportunity,
  detectBreakoutSignals,
} from "@radar/shared";
import { PaperTradingEngine } from "../src/paper-trading.ts";
import { WalletIntelligenceEngine } from "../src/intelligence/wallet-intel.ts";
import { recordCreatorAttribution, buildCreatorDossier, parseMintCreationTransaction, resolveMintCreation, storeFundingEdges } from "../src/intelligence/creator-resolver.ts";
import { OutcomeService } from "../src/intelligence/outcome-service.ts";
import { OpportunityService } from "../src/intelligence/opportunity-service.ts";
import { HistoricalFeatureReconstructionService } from "../src/intelligence/historical-feature-reconstruction.ts";
import { SolanaRpcClient } from "../src/discovery/solana-rpc.ts";
import { BacktestService } from "../src/intelligence/backtest-service.ts";
import { getProviderConfigurationStatus } from "../src/provider-configuration.ts";
import { runDirectPoolDiscovery } from "../src/discovery/pool-discovery.ts";
import { collectPoolOhlcv } from "../src/discovery/market-history.ts";
import { AiAnalystService } from "../src/intelligence/ai-analyst.ts";
import { backfillWalletTransferHistory } from "../src/intelligence/wallet-backfill.ts";
import { KnowledgeBaseService } from "../src/intelligence/knowledge-base.ts";
import { recordOperationalError } from "../src/observability.ts";
import { getScheduledJobNames, recoverStaleScannerRuns } from "../src/schedule-policy.ts";


const MIGRATIONS_DIR = new URL("../../../migrations/", import.meta.url);

function normalizeParams(params) {
  return params.map(value => {
    if (value === undefined || value === null) return null;
    if (typeof value === "boolean") return value ? 1 : 0;
    if (typeof value === "number" && !Number.isFinite(value)) return null;
    return value;
  });
}

class Statement {
  constructor(db, sql, params = []) {
    this.db = db;
    this.sql = sql;
    this.params = params;
  }
  bind(...params) {
    return new Statement(this.db, this.sql, params);
  }
  async first() {
    const row = this.db.prepare(this.sql).get(...normalizeParams(this.params));
    return row ? { ...row } : null;
  }
  async all() {
    const rows = this.db.prepare(this.sql).all(...normalizeParams(this.params));
    return { results: rows.map(row => ({ ...row })), success: true, meta: {} };
  }
  async run() {
    const result = this.db.prepare(this.sql).run(...normalizeParams(this.params));
    return { success: true, meta: { changes: Number(result.changes || 0), last_row_id: Number(result.lastInsertRowid || 0) } };
  }
}

class TestD1 {
  constructor(db) { this.db = db; }
  prepare(sql) { return new Statement(this.db, sql); }
  async batch(statements) {
    const results = [];
    for (const statement of statements) results.push(await statement.run());
    return results;
  }
  async exec(sql) { this.db.exec(sql); }
}

function createDatabase() {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  const files = readdirSync(MIGRATIONS_DIR).filter(file => file.endsWith(".sql")).sort();
  for (const file of files) {
    db.exec(readFileSync(new URL(file, MIGRATIONS_DIR), "utf8"));
  }
  return new TestD1(db);
}

const env = {
  DB: null,
  PAPER_STARTING_BALANCE: "1000",
  PAPER_MAX_PRICE_AGE_MINUTES: "30",
  PAPER_FEE_BPS: "10",
  LIVE_TRADING_ENABLED: "false",
  MAX_PAPER_POSITION_PCT: "10",
  RISK_PER_TRADE_PCT: "1.5",
  MIN_OPPORTUNITY_LIQUIDITY_USD: "10000",
};

const MINT = "7GCihgDB8fe6KNjn2MYtkzZcRjQy3t9GHdC8uHYmW2hr";
const WALLET = "9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin";

async function insertToken(db, mint, overrides = {}) {
  await db.prepare(
    `INSERT INTO tokens (mint,name,symbol,decimals,first_seen_at,source,launchpad,creator_address,creator_confidence,top10_holder_percent,lp_burned_percent)
     VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
  ).bind(
    mint,
    overrides.name || "Test Token",
    overrides.symbol || "TEST",
    6,
    overrides.firstSeenAt || new Date(Date.now() - 2 * 3600_000).toISOString(),
    overrides.source || "test",
    overrides.launchpad || "raydium",
    overrides.creatorAddress ?? null,
    overrides.creatorConfidence ?? null,
    overrides.top10HolderPercent ?? null,
    overrides.lpBurnedPercent ?? null,
  ).run();
}

async function insertSnapshot(db, mint, observedAt, priceUsd, liquidityUsd, extra = {}) {
  await db.prepare(
    `INSERT INTO token_snapshots (id,mint,pair_address,observed_at,price_usd,liquidity_usd,volume_5m_usd,volume_1h_usd,market_cap_usd,fdv_usd,momentum_score,txns_5m_json,raw_json)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).bind(
    `snap:${mint}:${observedAt}`,
    mint,
    extra.pairAddress || "pair-test",
    observedAt,
    priceUsd,
    liquidityUsd,
    extra.volume5m ?? 5000,
    extra.volume1h ?? 50000,
    extra.marketCap ?? 500000,
    extra.fdv ?? 500000,
    extra.momentum ?? 80,
    JSON.stringify(extra.txns || { buys: 40, sells: 20 }),
    JSON.stringify(extra.raw || {
      pairCreatedAt: Date.now() - 2 * 3600_000,
      txns: { h1: { buys: 40, sells: 20 } },
      priceChange: { h1: 20, h24: 40 },
    }),
  ).run();
}

test("provider configuration diagnostics never claim live health from credentials alone", () => {
  const defaults = getProviderConfigurationStatus({});
  assert.equal(defaults.socialProviders.reddit.configured, false);
  assert.equal(defaults.socialProviders.reddit.status, "default_user_agent_unverified");
  assert.equal(defaults.marketProviders.dexscreener.status, "public_endpoint_unverified");
  assert.equal(defaults.marketProviders.jupiterSwap.status, "public_endpoint_unverified");

  const configured = getProviderConfigurationStatus({
    REDDIT_USER_AGENT: "Radar/1.0 contact@example.invalid",
    X_BEARER_TOKEN: "test-token",
    TELEGRAM_BOT_TOKEN: "test-token",
    PUMPPORTAL_API_KEY: "test-key",
    SOCIAL_RSS_FEEDS: "https://example.invalid/feed.xml",
  });
  assert.equal(configured.socialProviders.reddit.status, "configured_unverified");
  assert.equal(configured.socialProviders.xTwitter.status, "bearer_configured_unverified");
  assert.equal(configured.socialProviders.telegram.configured, false, "Telegram requires both a bot token and chat ID");
  assert.equal(configured.marketProviders.pumpPortal.status, "credential_configured_unverified");
  assert.equal(configured.socialProviders.rss.status, "custom_feeds_unverified");

  const telegramReady = getProviderConfigurationStatus({
    TELEGRAM_BOT_TOKEN: "test-token",
    TELEGRAM_CHAT_ID: "-100123",
    TELEGRAM_WEBHOOK_SECRET: "test-secret",
  });
  assert.equal(telegramReady.socialProviders.telegram.configured, true);
  assert.equal(telegramReady.socialProviders.telegram.status, "credentials_configured_unverified");
  assert.equal(telegramReady.socialProviders.telegram.webhookConfigured, true);
});

test("all migrations apply in order and create the foundation evidence schema", async () => {
  const db = createDatabase();
  const tables = await db.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all();
  const names = tables.results.map(row => row.name);
  for (const table of [
    "address_labels", "wallet_funding_edges", "creator_launch_outcomes",
    "opportunity_assessments", "outcome_labels", "outcome_cohort_tokens",
    "outcome_label_revisions", "outcome_cohort_cursors", "calibration_reports", "provider_health_history",
    "operational_errors",
    "paper_sessions", "paper_positions", "paper_trades", "risk_assessments",
  ]) {
    assert.ok(names.includes(table), `missing table ${table}`);
  }
  const riskColumns = await db.prepare("PRAGMA table_info(risk_assessments)").all();
  assert.ok(riskColumns.results.some(row => row.name === "factors_json"));
  assert.ok(riskColumns.results.some(row => row.name === "coverage_json"));
  const tradeColumns = await db.prepare("PRAGMA table_info(paper_trades)").all();
  assert.ok(tradeColumns.results.some(row => row.name === "operation_id"));
});

test("risk score exposes contributing factors and verified coverage", () => {
  const risk = assessTokenRisk(MINT, {
    liquidityUsd: 120000,
    fdvUsd: 400000,
    pairAgeHours: 12,
    volume1hUsd: 60000,
    buys1h: 80,
    sells1h: 30,
    mintAuthority: false,
    freezeAuthority: false,
    initialized: true,
    lpBurnedPercent: 100,
    top10HolderPercent: 20,
    creatorAddress: WALLET,
    sellabilityStatus: "route_available",
    priceAgeMinutes: 1,
  });
  assert.ok(risk.factors.length > 0);
  assert.ok(risk.factors.some(factor => factor.category === "security"));
  assert.ok(risk.coverage.pct >= 80);
  assert.equal(risk.coverage.confidence, "confirmed");
  assert.match(risk.heuristicNotice, /not a calibrated probability/i);
});

test("breakout detection never fabricates a previous-volume baseline", () => {
  const signals = detectBreakoutSignals({
    mint: MINT,
    momentumScore: 82,
    priceChange1h: 30,
    volume1h: 150000,
    liquidityUsd: 45000,
    socialMentions1h: 0,
  });
  assert.equal(signals.some(signal => signal.signalType === "confirmed_breakout"), false);
  assert.equal(signals.some(signal => signal.signalType === "momentum_surge"), false);
});

test("mint transaction parser only attributes a creator from a successful initialization", () => {
  const baseTx = {
    slot: 123,
    blockTime: 1767000000,
    transaction: {
      message: {
        accountKeys: [{ pubkey: WALLET, signer: true }, { pubkey: MINT, signer: false }],
        instructions: [{
          program: "spl-token",
          parsed: { type: "initializeMint2", info: { mint: MINT, mintAuthority: WALLET, decimals: 6 } },
        }],
      },
    },
    meta: { err: null },
  };
  const resolution = parseMintCreationTransaction(MINT, baseTx, "sig-create");
  assert.equal(resolution.creatorAddress, WALLET);
  assert.equal(resolution.confidence, "strong");
  assert.match(resolution.limitations.join(" "), /does not prove beneficial ownership/i);

  const failed = parseMintCreationTransaction(MINT, { ...baseTx, meta: { err: { InstructionError: [0, "Custom"] } } }, "sig-failed");
  assert.equal(failed.creatorAddress, null);
  assert.equal(failed.confidence, "unknown");

  const unrelated = parseMintCreationTransaction(MINT, {
    ...baseTx,
    transaction: { message: { ...baseTx.transaction.message, instructions: [] } },
  }, "sig-transfer");
  assert.equal(unrelated.creatorAddress, null);
});

test("RPC rate limits open a circuit breaker instead of retrying every call", async () => {
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => {
    calls++;
    return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, error: { code: -32005, message: "Rate limit exceeded" } }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  };
  try {
    const rpc = new SolanaRpcClient({ SOLANA_RPC_URL: "https://rpc.test.invalid" });
    const first = await rpc.rpcCallRaw("getSlot", []);
    assert.equal(first.status, 200);
    assert.equal(calls, 2);
    const second = await rpc.rpcCallRaw("getSlot", []);
    assert.equal(second.status, 429);
    assert.equal(calls, 2);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("creator resolver reads the full parsed transaction instead of a summary", async () => {
  const db = createDatabase();
  const tx = {
    slot: 456,
    blockTime: 1767000000,
    transaction: {
      message: {
        accountKeys: [{ pubkey: WALLET, signer: true }, { pubkey: MINT, signer: false }],
        instructions: [{
          program: "spl-token",
          parsed: { type: "initializeMint2", info: { mint: MINT, mintAuthority: WALLET, decimals: 6 } },
        }],
      },
    },
    meta: { err: null, innerInstructions: [] },
  };
  const signature = { signature: "sig-create", slot: 456, blockTime: 1767000000, err: null };
  const fakeRpc = {
    getAddressSignaturesWithStatus: async () => ({ signatures: [signature], error: null, status: 200 }),
    getAddressSignatures: async () => [signature],
    getRawParsedTransaction: async () => tx,
    getParsedTransaction: async () => {
      throw new Error("resolver must not use the summarized transaction helper");
    },
  };
  const resolution = await resolveMintCreation({ ...env, DB: db }, MINT, { rpcClient: fakeRpc });
  assert.equal(resolution.creatorAddress, WALLET);
  assert.equal(resolution.confidence, "strong");
  assert.equal(resolution.evidence.feePayer, WALLET);
});

test("paper trading supports independent sessions, fees, partial exits and stale-price rejection", async () => {
  const db = createDatabase();
  const testEnv = { ...env, DB: db };
  const session = await PaperTradingEngine.createSession(db, testEnv, "session-test-01", 1000, "Test Session");
  assert.equal(session.session.id, "session-test-01");
  assert.equal(session.cash_balance, 1000);

  const nowIso = new Date(Date.now() - 5_000).toISOString();
  await insertToken(db, MINT, { creatorAddress: WALLET, creatorConfidence: "strong" });
  await insertSnapshot(db, MINT, nowIso, 0.001, 60000);

  const buy = await PaperTradingEngine.buy(db, testEnv, MINT, 100, 50, "session-test-01", "integration-test");
  assert.ok(buy.quantity > 0);
  assert.ok(buy.feeUsd > 0);
  assert.equal(buy.portfolioId, undefined);

  await insertSnapshot(db, MINT, new Date().toISOString(), 0.002, 80000);
  const portfolio = await PaperTradingEngine.getPortfolio(db, testEnv, "session-test-01");
  assert.equal(portfolio.positions.length, 1);
  assert.ok(portfolio.positions[0].unrealized_pnl_usd > 90);
  assert.equal(portfolio.positions[0].price_status, "fresh");

  const partial = await PaperTradingEngine.sell(db, testEnv, buy.positionId, 50, "session-test-01", 0.5);
  assert.ok(partial.realizedPnlUsd > 0);
  assert.ok(partial.remainingQuantity > 0);

  const afterPartial = await PaperTradingEngine.getPortfolio(db, testEnv, "session-test-01");
  assert.equal(afterPartial.positions[0].status, "open");
  assert.ok(afterPartial.realized_pnl_usd >= partial.realizedPnlUsd - 0.01);

  const full = await PaperTradingEngine.sell(db, testEnv, buy.positionId, 50, "session-test-01", 1);
  assert.ok(full.realizedPnlUsd > 0);

  const otherSession = await PaperTradingEngine.createSession(db, testEnv, "session-test-02", 250, "Second");
  assert.equal(otherSession.cash_balance, 250);
  const sessions = await PaperTradingEngine.listSessions(db);
  assert.equal(sessions.length, 2);

  const staleMint = "4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R";
  await insertToken(db, staleMint, { symbol: "STALE" });
  await insertSnapshot(db, staleMint, new Date(Date.now() - 3 * 3600_000).toISOString(), 0.01, 40000);
  await assert.rejects(
    () => PaperTradingEngine.buy(db, testEnv, staleMint, 10, 50, "session-test-01"),
    /stale|Latest market observation/i,
  );
});

test("BacktestService uses point-in-time risk, one primary pair and persists all replay trades", async () => {
  const db = createDatabase();
  const mintA = MINT;
  const mintB = "4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R";
  const t0 = "2026-11-01T10:00:00.000Z";
  const tMid = "2026-11-01T10:30:00.000Z";
  const t1 = "2026-11-01T11:00:00.000Z";
  await insertToken(db, mintA, { symbol: "A" });
  await insertToken(db, mintB, { symbol: "B" });

  await insertSnapshot(db, mintA, t0, 1, 20000, { momentum: 90 });
  await insertSnapshot(db, mintA, t1, 1.5, 25000, { momentum: 90 });
  await db.prepare(
    "INSERT INTO risk_assessments (id,mint,assessed_at,risk_score,status,flags_json,unknowns_json) VALUES (?,?,?,?,'available','[]','[]')",
  ).bind("risk-a-mid", mintA, tMid, 20).run();
  await db.prepare(
    "INSERT INTO risk_assessments (id,mint,assessed_at,risk_score,status,flags_json,unknowns_json) VALUES (?,?,?,?,'available','[]','[]')",
  ).bind("risk-a-later", mintA, t1, 20).run();

  await insertSnapshot(db, mintB, t0, 1, 10000, { momentum: 90, pairAddress: "pair-low-liquidity" });
  await db.prepare(
    `INSERT INTO token_snapshots
     (id,mint,pair_address,observed_at,price_usd,liquidity_usd,volume_5m_usd,volume_1h_usd,market_cap_usd,fdv_usd,momentum_score,txns_5m_json,raw_json)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).bind("snapshot-b-primary", mintB, "pair-high-liquidity", t0, 2, 100000, 5000, 50000, 500000, 500000, 90, "{}", "{}").run();
  await insertSnapshot(db, mintB, t1, 2.5, 110000, { momentum: 90 });
  await db.prepare(
    "INSERT INTO risk_assessments (id,mint,assessed_at,risk_score,status,flags_json,unknowns_json) VALUES (?,?,?,?,'available','[]','[]')",
  ).bind("risk-b", mintB, t0, 20).run();

  const result = await BacktestService.executeBacktest(db, {
    name: "Point-in-time service test",
    minMomentum: 70,
    maxRiskScore: 40,
    takeProfitPct: 50,
    stopLossPct: -20,
    maxHoldingHours: 24,
    tradeSizeUsd: 100,
    initialCapitalUsd: 1000,
    slippageBps: 0,
    feeBps: 0,
  });

  assert.equal(result.summary.datasetSnapshotCount, 4);
  assert.equal(result.summary.availableDatasetSnapshotCount, 4);
  assert.equal(result.summary.datasetTruncated, 0);
  assert.equal(result.summary.snapshotsMissingRequiredSignals, 1);
  assert.equal(result.trades.length, 2);
  const tradeA = result.trades.find(trade => trade.mint === mintA);
  const tradeB = result.trades.find(trade => trade.mint === mintB);
  assert.equal(tradeA.entryTime, t1, "risk first observed after t0 must not leak into the t0 entry decision");
  assert.equal(tradeB.entryPrice, 2, "the highest-liquidity pair must be the deterministic primary snapshot");
  const persisted = await db.prepare(
    "SELECT COUNT(*) AS n FROM backtest_trades WHERE run_id=?",
  ).bind(result.id).first();
  assert.equal(persisted.n, 2, "every replay trade must be persisted");
});

test("wallet activity persistence uses tx_signature and is idempotent", async () => {
  const db = createDatabase();
  await insertToken(db, MINT);
  await db.prepare(
    `INSERT INTO wallets (address,first_seen_at,last_active_at,reputation_category,reputation_score)
     VALUES (?,?,?,'unknown',50)`,
  ).bind(WALLET,new Date().toISOString(),new Date().toISOString()).run();
  const activity = {
    walletAddress: WALLET,
    mint: MINT,
    activityType: "transfer",
    signature: "wallet-activity-signature",
    observedAt: new Date().toISOString(),
  };
  assert.equal(await WalletIntelligenceEngine.recordWalletActivity(db,activity),true);
  assert.equal(await WalletIntelligenceEngine.recordWalletActivity(db,activity),false);
  const stored = await db.prepare(
    "SELECT tx_signature,activity_type FROM wallet_activities WHERE wallet_address=? AND mint=?",
  ).bind(WALLET,MINT).first();
  assert.equal(stored.tx_signature,activity.signature);
  assert.equal(stored.activity_type,"transfer");
  const count = await db.prepare("SELECT COUNT(*) AS n FROM wallet_activities WHERE wallet_address=? AND mint=?")
    .bind(WALLET,MINT).first();
  assert.equal(count.n,1);
});

test("creator attribution, funding edges and observed launch outcomes are persisted without rug claims", async () => {
  const db = createDatabase();
  const testEnv = { ...env, DB: db };
  await insertToken(db, MINT, { name: "Creator Token", symbol: "CT" });

  await recordCreatorAttribution(db, MINT, {
    mint: MINT,
    creatorAddress: WALLET,
    method: "mint_initialization_fee_payer",
    confidence: "strong",
    signature: "sig-create",
    slot: 123,
    blockTime: new Date(Date.now() - 2 * 3600_000).toISOString(),
    feePayer: WALLET,
    mintAuthority: WALLET,
    metadata: { name: "Creator Token", symbol: "CT", uri: "https://example.invalid/meta.json", updateAuthority: WALLET },
    evidence: { historyComplete: true },
    resolvedAt: new Date().toISOString(),
    limitations: ["Fee payer is not proof of beneficial ownership."],
  });

  const token = await db.prepare("SELECT creator_address,creator_confidence FROM tokens WHERE mint=?").bind(MINT).first();
  assert.equal(token.creator_address, WALLET);
  assert.equal(token.creator_confidence, "strong");
  const creatorEvidence = await db.prepare(
    "SELECT COUNT(*) AS n FROM evidence_events WHERE entity_type='token' AND entity_id=? AND evidence_family='creator'",
  ).bind(MINT).first();
  assert.equal(creatorEvidence.n, 1);

  await insertSnapshot(db, MINT, new Date(Date.now() - 60_000).toISOString(), 0.001, 90000, { momentum: 90 });
  const profile = await WalletIntelligenceEngine.getCreatorProfile(db, WALLET);
  assert.equal(profile.totalTokensCreated, 1);
  await WalletIntelligenceEngine.recordCreatorLaunch(db,WALLET,MINT,95000,700000);
  const repeatedProfile = await WalletIntelligenceEngine.getCreatorProfile(db,WALLET);
  assert.equal(repeatedProfile.totalTokensCreated,1,"repeated scans of one mint must not inflate creator launch counts");
  const associationCount = await db.prepare(
    "SELECT COUNT(*) AS n FROM creator_tokens WHERE creator_address=? AND mint=?",
  ).bind(WALLET,MINT).first();
  assert.equal(associationCount.n,1);
  assert.equal(profile.rugCount, 0);
  assert.equal(profile.evidence.launchOutcomes[0].status, "active");

  await insertSnapshot(db, MINT, new Date().toISOString(), 0.00001, 1000, { momentum: 5 });
  const collapsed = await WalletIntelligenceEngine.getCreatorProfile(db, WALLET);
  assert.equal(collapsed.evidence.launchOutcomes[0].status, "collapsed");
  assert.equal(collapsed.rugCount, 0, "collapsed liquidity is not automatically labelled a rug");

  await storeFundingEdges(db, [{
    id: "edge-1",
    fromWallet: "FunderWallet111111111111111111111111111111111",
    toWallet: WALLET,
    signature: "funding-sig",
    slot: 100,
    blockTime: new Date(Date.now() - 7200000).toISOString(),
    lamports: 500000000,
    solAmount: 0.5,
    relationship: "direct_funding",
    confidence: "confirmed",
    evidence: { source: "test_fixture", historyComplete: true },
    observedAt: new Date().toISOString(),
  }]);
  const fundingEvidence = await db.prepare(
    "SELECT COUNT(*) AS n FROM evidence_events WHERE entity_type='wallet' AND entity_id=? AND evidence_family='funding'",
  ).bind(WALLET).first();
  assert.equal(fundingEvidence.n, 1);

  const dossier = await buildCreatorDossier(db, WALLET);
  assert.equal(dossier.launches[0].status, "collapsed");
  assert.match(dossier.limitations.join(" "), /not proof of common control/i);
});

test("outcome cohort keeps tokens without market snapshots visible and does not infer dead-token states", async () => {
  const db = createDatabase();
  const noSnapshotMint = "4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R";
  await insertToken(db, MINT);
  await insertToken(db, noSnapshotMint, { symbol: "NOOBS" });
  const result = await OutcomeService.computeOutcomeLabels(db, { limitTokens: 20 });
  assert.equal(result.tokens, 2);
  assert.equal(result.awaitingMarketObservation, 2);
  const row = await db.prepare(
    "SELECT status,status_basis FROM outcome_cohort_tokens WHERE mint=?",
  ).bind(noSnapshotMint).first();
  assert.equal(row.status, "awaiting_market_observation");
  assert.match(row.status_basis, /not inferred/i);
  const terminal = await db.prepare(
    "SELECT COUNT(*) AS n FROM outcome_cohort_tokens WHERE status IN ('no_market_pair_confirmed','never_tradable_confirmed','abandoned_observed')",
  ).first();
  assert.equal(terminal.n, 0);
});

test("outcome labels require observations at or after the horizon and preserve immutable revisions", async () => {
  const db = createDatabase();
  const nowMs = Date.now();
  const base = nowMs - 3 * 3600_000;
  const iso = ms => new Date(ms).toISOString();
  await insertToken(db, MINT, { firstSeenAt: iso(base) });
  await insertSnapshot(db, MINT, iso(base), 0.001, 10000);
  await insertSnapshot(db, MINT, iso(base + 3_600_000 - 30_000), 0.0012, 10000);
  await insertSnapshot(db, MINT, iso(base + 3_600_000 + 90_000), 0.0015, 8000);
  await OutcomeService.computeOutcomeLabels(db, { limitTokens: 10, entriesPerMint: 1, horizons: ["1h"] });
  const revision = await db.prepare(
    "SELECT * FROM outcome_label_revisions WHERE mint=? AND horizon='1h' ORDER BY revision DESC LIMIT 1",
  ).bind(MINT).first();
  assert.ok(revision);
  const frozenEntries = await db.prepare(
    "SELECT selected_entry_snapshot_ids_json FROM outcome_cohort_tokens WHERE mint=?",
  ).bind(MINT).first();
  assert.deepEqual(JSON.parse(frozenEntries.selected_entry_snapshot_ids_json), [`snap:${MINT}:${iso(base)}`]);
  assert.equal(revision.exit_snapshot_id, `snap:${MINT}:${iso(base + 3_600_000 + 90_000)}`);
  assert.ok(revision.exit_snapshot_id !== `snap:${MINT}:${iso(base + 3_600_000 - 30_000)}`);
  const evidence = JSON.parse(revision.evidence_json);
  assert.equal(evidence.exitObservationLagMs, 90_000);
  assert.equal(evidence.executionSweep.scenarios.length, 3);
  assert.ok(evidence.executionSweep.scenarios.every(s => s.netReturnPct < revision.forward_return_pct));
  assert.throws(
    () => db.db.prepare("UPDATE outcome_label_revisions SET status='unknown' WHERE id=?").run(revision.id),
    /append-only/i,
  );
  assert.throws(
    () => db.db.prepare("DELETE FROM outcome_label_revisions WHERE id=?").run(revision.id),
    /append-only/i,
  );
  const firstReturn = revision.forward_return_pct;
  await db.prepare("UPDATE outcome_cohort_tokens SET next_evaluation_at=? WHERE mint=?")
    .bind(new Date(Date.now() - 1000).toISOString(), MINT).run();
  await OutcomeService.computeOutcomeLabels(db, { limitTokens: 10, entriesPerMint: 1, horizons: ["1h"] });
  const unchangedRevisionCount = await db.prepare(
    "SELECT COUNT(*) AS n FROM outcome_label_revisions WHERE mint=? AND horizon='1h'",
  ).bind(MINT).first();
  assert.equal(unchangedRevisionCount.n,1,"an identical re-evaluation must not create another revision");
  db.db.prepare("UPDATE token_snapshots SET price_usd=? WHERE id=?")
    .run(0.0018, revision.exit_snapshot_id);
  await db.prepare("UPDATE outcome_cohort_tokens SET next_evaluation_at=? WHERE mint=?")
    .bind(new Date(Date.now() - 1000).toISOString(), MINT).run();
  await OutcomeService.computeOutcomeLabels(db, { limitTokens: 10, entriesPerMint: 1, horizons: ["1h"] });
  const latestRevision = await db.prepare(
    "SELECT * FROM outcome_label_revisions WHERE mint=? AND horizon='1h' ORDER BY revision DESC LIMIT 1",
  ).bind(MINT).first();
  assert.equal(latestRevision.revision, 2);
  assert.equal(latestRevision.supersedes_revision_id, revision.id);
  assert.equal(revision.forward_return_pct, firstReturn, "the previous revision remains unchanged");
  db.db.prepare("UPDATE token_snapshots SET price_usd=? WHERE id=?")
    .run(0.0015,revision.exit_snapshot_id);
  await db.prepare("UPDATE outcome_cohort_tokens SET next_evaluation_at=? WHERE mint=?")
    .bind(new Date(Date.now()-1000).toISOString(),MINT).run();
  await OutcomeService.computeOutcomeLabels(db,{limitTokens:10,entriesPerMint:1,horizons:["1h"]});
  const revertedRevision = await db.prepare(
    "SELECT * FROM outcome_label_revisions WHERE mint=? AND horizon='1h' ORDER BY revision DESC LIMIT 1",
  ).bind(MINT).first();
  assert.equal(revertedRevision.revision,3);
  assert.equal(revertedRevision.supersedes_revision_id,latestRevision.id);
  assert.equal(revertedRevision.content_hash,revision.content_hash,"a later reversion to old evidence is still a new revision");
  const report = await OutcomeService.createCalibrationResearchReport(db, { horizon: "1h" });
  assert.equal(report.status, "research_only");
  assert.equal(report.probabilitiesEnabled, false);
  assert.equal(report.eligibleDistinctMints, 0, "a token without a point-in-time feature snapshot is not calibration eligible");

  const summary = await OutcomeService.getSummary(db);
  assert.equal(summary.distinctComputedMints, 1);
  assert.equal(summary.calibrationReady, false);
  assert.match(summary.calibrationNotice, /100 distinct mints/i);
});

test("cohort cursor wrap preserves previously frozen entry snapshots", async () => {
  const db = createDatabase();
  const mintA = "CohortFreezeA";
  const mintB = "CohortFreezeB";
  const base = Date.now() - 3 * 3600_000;
  const iso = ms => new Date(ms).toISOString();
  await insertToken(db,mintA,{firstSeenAt:iso(base)});
  await insertToken(db,mintB,{firstSeenAt:iso(base)});
  for (const mint of [mintA,mintB]) {
    await insertSnapshot(db,mint,iso(base),0.001,10000);
    await insertSnapshot(db,mint,iso(base+2*3600_000),0.0015,9000);
  }
  await OutcomeService.computeOutcomeLabels(db,{limitTokens:1,entriesPerMint:1,horizons:["1h"]});
  await OutcomeService.computeOutcomeLabels(db,{limitTokens:1,entriesPerMint:1,horizons:["1h"]});
  const before = await db.prepare(
    "SELECT selected_entry_snapshot_ids_json FROM outcome_cohort_tokens WHERE mint=?",
  ).bind(mintA).first();
  assert.deepEqual(JSON.parse(before.selected_entry_snapshot_ids_json),[`snap:${mintA}:${iso(base)}`]);
  await insertSnapshot(db,mintA,iso(base-3600_000),0.0008,12000);
  await db.prepare("UPDATE outcome_cohort_tokens SET next_evaluation_at=? WHERE mint=?")
    .bind(new Date(Date.now()-1000).toISOString(),mintA).run();
  await OutcomeService.computeOutcomeLabels(db,{limitTokens:1,entriesPerMint:1,horizons:["1h"]});
  const after = await db.prepare(
    "SELECT selected_entry_snapshot_ids_json FROM outcome_cohort_tokens WHERE mint=?",
  ).bind(mintA).first();
  assert.deepEqual(JSON.parse(after.selected_entry_snapshot_ids_json),JSON.parse(before.selected_entry_snapshot_ids_json));
  const label = await db.prepare(
    "SELECT entry_observed_at FROM outcome_label_revisions WHERE mint=? AND horizon='1h' ORDER BY revision DESC LIMIT 1",
  ).bind(mintA).first();
  assert.equal(label.entry_observed_at,iso(base));
});

test("outcome cohort cursor advances across the full token registry without starvation", async () => {
  const db = createDatabase();
  const mints = Array.from({ length: 22 }, (_, index) => `CohortToken${String(index).padStart(2,"0")}`);
  for (const mint of mints) await insertToken(db,mint,{symbol:"COHORT"});
  const first = await OutcomeService.computeOutcomeLabels(db,{limitTokens:10});
  const second = await OutcomeService.computeOutcomeLabels(db,{limitTokens:10});
  const third = await OutcomeService.computeOutcomeLabels(db,{limitTokens:10});
  assert.equal(first.tokens,10);
  assert.equal(second.tokens,10);
  assert.equal(third.tokens,2);
  const enrolled = await db.prepare("SELECT COUNT(*) AS n FROM outcome_cohort_tokens").first();
  assert.equal(enrolled.n,22);
  const awaiting = await db.prepare(
    "SELECT COUNT(*) AS n FROM outcome_cohort_tokens WHERE status='awaiting_market_observation'",
  ).first();
  assert.equal(awaiting.n,22);
  const cursor = await db.prepare(
    "SELECT last_mint,processed_batches FROM outcome_cohort_cursors WHERE cursor_id='forward-outcome-labels'",
  ).first();
  assert.equal(cursor.last_mint,mints[21]);
  assert.equal(cursor.processed_batches,3);
});

test("a contemporaneous successful no-route quote marks the historical exit untradeable", async () => {
  const db = createDatabase();
  const base = Date.now() - 4 * 3600_000;
  const iso = ms => new Date(ms).toISOString();
  await insertToken(db,MINT,{firstSeenAt:iso(base)});
  await insertSnapshot(db,MINT,iso(base),0.001,10000);
  await insertSnapshot(db,MINT,iso(base+2*3600_000),0.0015,9000);
  await db.prepare(
    `INSERT INTO route_observations
     (id,mint,provider,observed_at,route_available,input_amount_raw,output_amount_raw,price_impact_pct,route_plan_json,error_code)
     VALUES (?,?,?,?,?,?,?,?,?,?)`,
  ).bind("route-no-exit",MINT,"jupiter",iso(base+2*3600_000-60_000),0,"1000000",null,null,null,null).run();
  await OutcomeService.computeOutcomeLabels(db,{limitTokens:10,entriesPerMint:1,horizons:["1h"]});
  const label = await db.prepare(
    "SELECT status,evidence_json FROM outcome_label_revisions WHERE mint=? AND horizon='1h' ORDER BY revision DESC LIMIT 1",
  ).bind(MINT).first();
  assert.equal(label.status,"untradeable");
  const evidence = JSON.parse(label.evidence_json);
  assert.equal(evidence.exitRouteObservation.status,"no_route_observed_for_test_size");
  assert.equal(evidence.exitRouteObservation.routeAvailable,false);
});

test("calibration research split counts independent mints once and keeps approval withheld", async () => {
  const db = createDatabase();
  const base = Date.parse("2026-01-01T00:00:00.000Z");
  for (let index = 0; index < 100; index++) {
    const mint = `CalibrationMint${String(index).padStart(3,"0")}`;
    const entryAt = new Date(base + index * 86_400_000).toISOString();
    const featureAt = new Date(Date.parse(entryAt) - 3_600_000).toISOString();
    await insertToken(db,mint,{firstSeenAt:entryAt,symbol:"CAL"});
    await db.prepare(
      `INSERT INTO point_in_time_feature_snapshots
       (id,entity_type,entity_id,assessment_at,source_cutoff_at,feature_set_version,
        feature_values_json,missingness_json,coverage_json,evidence_ids_json,created_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
    ).bind(`feature-${mint}`,"token",mint,featureAt,featureAt,"opportunity-v1",
      "{}", "{}", "{}", "[]", featureAt).run();
    for (let sample = 0; sample < 2; sample++) {
      const sampleAt = new Date(Date.parse(entryAt) + sample * 60_000).toISOString();
      await db.prepare(
        `INSERT INTO outcome_label_revisions
         (id,mint,entry_observed_at,horizon,revision,entry_snapshot_id,exit_snapshot_id,
          entry_price_usd,exit_price_usd,forward_return_pct,mfe_pct,mae_pct,entry_liquidity_usd,
          exit_liquidity_usd,liquidity_adjusted_return_pct,status,source_cutoff_at,computed_at,
          evidence_json,content_hash,supersedes_revision_id)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      ).bind(`label-${index}-${sample}`,mint,sampleAt,"1h",1,`entry-${index}-${sample}`,
        `exit-${index}-${sample}`,1,1.1,10,15,-5,10000,9000,8,"computed",
        new Date(Date.parse(sampleAt)+3_600_000).toISOString(),new Date().toISOString(),
        "{}",`hash-${index}-${sample}`,null).run();
    }
  }
  const report = await OutcomeService.createCalibrationResearchReport(db,{horizon:"1h"});
  assert.equal(report.totalDistinctComputedMints,100);
  assert.equal(report.eligibleDistinctMints,100);
  assert.equal(report.trainMintCount,50);
  assert.equal(report.calibrationMintCount,20);
  assert.equal(report.testMintCount,30);
  assert.equal(report.leakageChecksPassed,true);
  assert.equal(report.chronologicalSplitPassed,true);
  assert.equal(report.meetsMinimumIndependentMintGate,true);
  assert.equal(report.status,"research_only");
  assert.equal(report.probabilitiesEnabled,false);
  const summary = await OutcomeService.getSummary(db);
  assert.equal(summary.calibrationReady,false,"a research split is not an approved calibration report");
});

test("explicit cohort terminal dispositions require sourced evidence", async () => {
  const db = createDatabase();
  await insertToken(db, MINT);
  await assert.rejects(
    () => OutcomeService.setCohortDisposition(db, MINT, "never_tradable_confirmed", "No snapshots found", {
      provider: "unknown", sourceRecordId: "", observedAt: new Date().toISOString(), details: {},
    }),
    /source reference/i,
  );
  await OutcomeService.setCohortDisposition(db, MINT, "no_route_observed", "Jupiter quote check returned no route for the documented test size.", {
    provider: "jupiter", sourceRecordId: "quote-check-001",
    observedAt: new Date().toISOString(), details: { inputAmountRaw: "1000000", routeAvailable: false },
  });
  const row = await db.prepare("SELECT status,status_basis FROM outcome_cohort_tokens WHERE mint=?").bind(MINT).first();
  assert.equal(row.status, "no_route_observed");
  const evidence = await db.prepare(
    "SELECT COUNT(*) AS n FROM evidence_events WHERE entity_id=? AND evidence_family='cohort_disposition'",
  ).bind(MINT).first();
  assert.equal(evidence.n, 1);
  await OutcomeService.computeOutcomeLabels(db,{limitTokens:10});
  const rechecked = await db.prepare("SELECT status FROM outcome_cohort_tokens WHERE mint=?").bind(MINT).first();
  assert.equal(rechecked.status,"awaiting_market_observation","a point-in-time no-route observation must not permanently exclude a token");
});

test("forward outcome labels use observed snapshots and mark missing future data", async () => {
  const db = createDatabase();
  const nowMs = Date.now();
  const iso = ms => new Date(ms).toISOString();
  await insertToken(db, MINT, { firstSeenAt: iso(nowMs - 30 * 3600_000) });
  await insertSnapshot(db, MINT, iso(nowMs - 30 * 3600_000), 0.001, 20000);
  await insertSnapshot(db, MINT, iso(nowMs - 29 * 3600_000), 0.0015, 25000);
  await insertSnapshot(db, MINT, iso(nowMs - 24 * 3600_000), 0.0012, 22000);
  await insertSnapshot(db, MINT, iso(nowMs - 6 * 3600_000), 0.002, 30000);
  await OutcomeService.computeOutcomeLabels(db, { limitTokens: 5, entriesPerMint: 2, horizons: ["1h", "6h", "24h"] });
  const labels = await OutcomeService.getLabels(db, MINT);
  assert.ok(labels.length >= 3);
  assert.ok(labels.some(label => label.status === "computed"));
  assert.ok(labels.some(label => label.status === "insufficient_future_data"));
  assert.ok(labels.filter(label => label.status === "computed").every(label => label.forwardReturnPct != null));
  const summary = await OutcomeService.getSummary(db);
  assert.ok(summary.totalLabels >= 3);
  assert.equal(summary.calibrationReady, false);
  assert.match(summary.calibrationNotice, /Calibration is blocked/i);
});

test("historical feature reconstruction is point-in-time, immutable and idempotent", async () => {
  const db = createDatabase();
  const nowMs = Date.now();
  const t0 = new Date(nowMs - 2 * 3600_000).toISOString();
  const t1 = new Date(nowMs - 1 * 3600_000).toISOString();
  const tLate = new Date(nowMs - 59 * 60_000).toISOString();
  await insertToken(db, MINT, { firstSeenAt: t0 });
  await insertSnapshot(db, MINT, t0, 0.001, 20000, {
    raw: { pairCreatedAt: nowMs - 4 * 3600_000, priceChange: { h1: 4 }, txns: { h1: { buys: 8, sells: 3 } } },
  });
  await insertSnapshot(db, MINT, t1, 0.002, 30000, {
    raw: { pairCreatedAt: nowMs - 4 * 3600_000, priceChange: { h1: 12 }, txns: { h1: { buys: 18, sells: 5 } } },
  });

  const securityObservedAt = new Date(nowMs - 90 * 60_000).toISOString();
  await EvidenceLedger.record(db, {
    entityType: "token", entityId: MINT, evidenceFamily: "security",
    evidenceType: "token_security_holder_snapshot", provider: "rugcheck",
    sourceRecordId: "rugcheck-point-in-time", sourceEventAt: new Date(nowMs - 95 * 60_000).toISOString(),
    observedAt: securityObservedAt,
    payload: {
      mintSecurity: { mintAuthority: false, freezeAuthority: false },
      holderCount: 120, top10HolderPercent: 18, lpLockedPercent: null, creatorHolderPercent: null,
    },
    schemaVersion: "1", parserVersion: "test-v1", qualityStatus: "observed",
    confidenceClass: "moderate", confidenceReason: "Test point-in-time security observation.",
    idempotencyKey: "feature-test:security:observed-between",
  });
  await EvidenceLedger.record(db, {
    entityType: "token", entityId: MINT, evidenceFamily: "social",
    evidenceType: "exact_mint_social_observation", provider: "x:recent_search",
    sourceRecordId: "feature-test-social", sourceEventAt: new Date(nowMs - 70 * 60_000).toISOString(),
    observedAt: new Date(nowMs - 65 * 60_000).toISOString(),
    payload: { exactMintMatched: true }, schemaVersion: "1", parserVersion: "test-v1",
    qualityStatus: "observed", confidenceClass: "moderate",
    confidenceReason: "Test exact-mint social observation.", idempotencyKey: "feature-test:social:one",
  });
  await EvidenceLedger.record(db, {
    entityType: "token", entityId: MINT, evidenceFamily: "creator",
    evidenceType: "creator_attribution_resolution", provider: "solana_rpc",
    sourceRecordId: "creator-resolution-signature",
    sourceEventAt: new Date(nowMs - 105 * 60_000).toISOString(),
    observedAt: new Date(nowMs - 100 * 60_000).toISOString(),
    payload: {
      creatorAddress: WALLET, feePayer: WALLET, method: "mint_initialization_fee_payer",
      confidence: "strong", beneficialOwnershipEstablished: false,
    },
    schemaVersion: "1", parserVersion: "test-v1", qualityStatus: "observed",
    confidenceClass: "strong", confidenceReason: "Test creator attribution evidence.",
    idempotencyKey: "feature-test:creator:resolution",
  });
  await EvidenceLedger.record(db, {
    entityType: "wallet", entityId: WALLET, evidenceFamily: "funding",
    evidenceType: "direct_sol_funding_edge", provider: "solana_rpc",
    sourceRecordId: "creator-funding-signature",
    sourceEventAt: new Date(nowMs - 90 * 60_000).toISOString(),
    observedAt: new Date(nowMs - 85 * 60_000).toISOString(),
    payload: { fromWallet: "FunderWallet111111111111111111111111111111111", toWallet: WALLET, evidence: { historyComplete: true } },
    schemaVersion: "1", parserVersion: "test-v1", qualityStatus: "observed",
    confidenceClass: "confirmed", confidenceReason: "Test creator funding edge.",
    idempotencyKey: "feature-test:creator:funding",
  });
  await EvidenceLedger.record(db, {
    entityType: "token", entityId: MINT, evidenceFamily: "security",
    evidenceType: "token_security_holder_snapshot", provider: "rugcheck",
    sourceRecordId: "late-arriving-security", sourceEventAt: new Date(nowMs - 80 * 60_000).toISOString(),
    observedAt: tLate,
    payload: { mintSecurity: { mintAuthority: true }, holderCount: 10, top10HolderPercent: 90 },
    schemaVersion: "1", parserVersion: "test-v1", qualityStatus: "observed",
    confidenceClass: "moderate", confidenceReason: "Late-arriving evidence must not leak into earlier snapshots.",
    idempotencyKey: "feature-test:security:late",
  });

  const first = await HistoricalFeatureReconstructionService.reconstruct(db, { limit: 10 });
  assert.equal(first.snapshotsProcessed, 2);
  assert.equal(first.featuresInserted, 2);
  assert.equal(first.marketEvidenceInserted, 2);

  const features = await db.prepare(
    "SELECT assessment_at,feature_values_json,missingness_json,evidence_ids_json FROM point_in_time_feature_snapshots WHERE entity_type='token' AND entity_id=? AND feature_set_version=? ORDER BY assessment_at",
  ).bind(MINT, HistoricalFeatureReconstructionService.featureSetVersion).all();
  assert.equal(features.results.length, 2);
  const early = JSON.parse(features.results[0].feature_values_json);
  const earlyMissing = JSON.parse(features.results[0].missingness_json);
  const later = JSON.parse(features.results[1].feature_values_json);
  assert.equal(early.market.priceUsd, 0.001);
  assert.equal(early.security.mintAuthority, null);
  assert.equal(early.creator.creatorAddress, null);
  assert.ok(earlyMissing["security.mintAuthority"]);
  assert.ok(earlyMissing["creator.creatorAddress"]);
  assert.equal(later.market.priceUsd, 0.002);
  assert.equal(later.security.mintAuthority, false);
  assert.equal(later.security.top10HolderPercent, 18);
  assert.equal(later.creator.creatorAddress, WALLET);
  assert.equal(later.creator.creatorFeePayer, WALLET);
  assert.equal(later.creator.fundingEdgeCount, 1);
  assert.equal(later.creator.fundingHistoryCompleteness, true);
  assert.equal(later.social.exactMintMentions24h, 1);
  assert.equal(later.social.distinctProviders24h, 1);

  const earlyIds = JSON.parse(features.results[0].evidence_ids_json);
  const lateEvidence = await db.prepare(
    "SELECT id FROM evidence_events WHERE idempotency_key='feature-test:security:late'",
  ).first();
  assert.ok(!earlyIds.includes(lateEvidence.id));
  const summary = await HistoricalFeatureReconstructionService.summary(db);
  assert.equal(summary.featureSnapshots, 2);
  assert.equal(summary.distinctMints, 1);
  assert.equal(summary.probabilitiesEnabled, false);

  const rerun = await HistoricalFeatureReconstructionService.reconstruct(db, { limit: 10 });
  assert.equal(rerun.snapshotsProcessed, 0);
  assert.equal(rerun.featuresInserted, 0);
});

test("opportunity assessments use evidence, scenario ranges, and omit uncalibrated probabilities", async () => {
  const db = createDatabase();
  const testEnv = { ...env, DB: db };
  await insertToken(db, MINT, {
    creatorAddress: WALLET,
    creatorConfidence: "strong",
    top10HolderPercent: 12,
    lpBurnedPercent: 100,
  });
  await insertSnapshot(db, MINT, new Date(Date.now() - 60_000).toISOString(), 0.001, 120000, { momentum: 85 });
  await WalletIntelligenceEngine.recordCreatorLaunch(db, WALLET, MINT, 120000, 500000);
  await db.prepare(
    `INSERT INTO risk_assessments (id,mint,assessed_at,risk_score,status,flags_json,unknowns_json,evidence_json,factors_json,coverage_json)
     VALUES (?,?,?,?,?,?,?,?,?,?)`,
  ).bind(
    "risk-test", MINT, new Date().toISOString(), 20, "available", "[]", "[]",
    JSON.stringify({
      liquidityUsd: 120000, fdvUsd: 500000, pairAgeHours: 12, volume1hUsd: 50000,
      buys1h: 40, sells1h: 20, mintAuthority: false, freezeAuthority: false,
      initialized: true, lpBurnedPercent: 100, top10HolderPercent: 12,
      creatorAddress: WALLET, sellabilityStatus: "route_available", priceAgeMinutes: 1,
    }),
    "[]", JSON.stringify({ knownChecks: 12, totalChecks: 12, pct: 100, confidence: "confirmed" }),
  ).run();

  const assessment = await OpportunityService.buildAssessment(db, testEnv, MINT, { bankrollUsd: 1000 });
  assert.ok(assessment);
  assert.equal(assessment.verdict, "paper_entry_candidate");
  assert.equal(assessment.noTrade, false);
  assert.equal(assessment.calibrationStatus, "uncalibrated");
  assert.equal(assessment.scenarios.length, 5);
  assert.ok(assessment.scenarios.every(scenario => scenario.probabilityPct === null));
  assert.ok(assessment.scenarios.some(scenario => scenario.id === "severe_downside"));
  assert.ok(assessment.positionSizing.recommendedUsd > 0);
  assert.ok(assessment.positionSizing.maxLossUsd > 0);
  assert.match(assessment.limitations.join(" "), /not forecasts|guaranteed multipliers/i);
  const stored = await db.prepare("SELECT id,COUNT(*) OVER () AS n FROM opportunity_assessments").first();
  assert.equal(stored.n, 1);
  const normalizedEvidence = await db.prepare(
    "SELECT COUNT(*) AS n FROM evidence_events WHERE evidence_family='opportunity_assessment_inputs' AND entity_id=?",
  ).bind(MINT).first();
  assert.equal(normalizedEvidence.n, 1);
  const featureSnapshots = await db.prepare(
    "SELECT COUNT(*) AS n FROM point_in_time_feature_snapshots WHERE entity_type='token' AND entity_id=? AND feature_set_version='opportunity-v1'",
  ).bind(MINT).first();
  assert.equal(featureSnapshots.n, 1);
  const linkedEvidence = await db.prepare(
    "SELECT COUNT(*) AS n FROM assessment_evidence WHERE assessment_id=?",
  ).bind(stored.id).first();
  assert.equal(linkedEvidence.n, 1);
  const featureSnapshot = await db.prepare(
    "SELECT source_cutoff_at,assessment_at,evidence_ids_json FROM point_in_time_feature_snapshots WHERE entity_id=?",
  ).bind(MINT).first();
  assert.ok(Date.parse(featureSnapshot.source_cutoff_at) <= Date.parse(featureSnapshot.assessment_at));
  assert.deepEqual(JSON.parse(featureSnapshot.evidence_ids_json), [
    (await db.prepare("SELECT id FROM evidence_events WHERE evidence_family='opportunity_assessment_inputs' AND entity_id=?").bind(MINT).first()).id,
  ]);
});

test("social provider diversity is not inflated by X author count or narrative association count", async () => {
  const db = createDatabase();
  const testEnv = { ...env, DB: db };
  await insertToken(db, MINT, {
    creatorAddress: WALLET,
    creatorConfidence: "strong",
    top10HolderPercent: 12,
    lpBurnedPercent: 100,
  });
  await insertSnapshot(db, MINT, new Date().toISOString(), 0.001, 120000);
  for (let index = 0; index < 10; index++) {
    await db.prepare(
      `INSERT INTO x_mint_mentions (id,mint,tweet_id,author_id,username,observed_at,engagement)
       VALUES (?,?,?,?,?,?,?)`,
    ).bind(`mention-${index}`,MINT,`tweet-${index}`,`author-${index}`,`user-${index}`,
      new Date().toISOString(),10).run();
  }
  for (const [provider, sourceId] of [["x:recent_search","post-x-1"],["reddit:subreddit","post-reddit-1"]]) {
    await EvidenceLedger.record(db, {
      entityType: "token",entityId: MINT,evidenceFamily: "social",
      evidenceType: "exact_mint_social_observation",provider,sourceRecordId: sourceId,
      sourceEventAt: new Date().toISOString(),observedAt: new Date().toISOString(),
      payload: { mint: MINT, exactMintMatched: true },schemaVersion: "1",
      parserVersion: "test-v1",qualityStatus: "observed",confidenceClass: "moderate",
      confidenceReason: "Exact mint fixture",idempotencyKey: `social-test:${sourceId}`,
    });
  }
  const assessment = await OpportunityService.buildAssessment(db,testEnv,MINT,{bankrollUsd:1000});
  assert.ok(assessment);
  assert.ok(assessment.supportingEvidence.includes("2 independent social sources observed"));
  assert.ok(!assessment.supportingEvidence.includes("10 independent social sources observed"));
  const saved = await db.prepare("SELECT evidence_json FROM opportunity_assessments WHERE mint=?").bind(MINT).first();
  const social = JSON.parse(saved.evidence_json).social;
  assert.equal(social.xAuthors,10);
  assert.equal(social.exactMintProviderCount,2);
  assert.equal(social.narrativeAssociationSourceCount,0);
});

test("calibration probabilities appear only with a sufficient supplied sample", () => {
  const risk = assessTokenRisk(MINT, {
    liquidityUsd: 120000, fdvUsd: 500000, pairAgeHours: 12, volume1hUsd: 50000,
    buys1h: 40, sells1h: 20, mintAuthority: false, freezeAuthority: false,
    initialized: true, lpBurnedPercent: 100, top10HolderPercent: 12,
    creatorAddress: WALLET, sellabilityStatus: "route_available", priceAgeMinutes: 1,
  });
  const input = {
    mint: MINT,
    risk,
    momentumScore: 85,
    priceUsd: 0.001,
    liquidityUsd: 120000,
    priceChange1h: 20,
    observationAgeMinutes: 1,
    creator: { resolved: true, address: WALLET, confidence: "strong", fundingTraceComplete: true },
    social: { narrativeScore: 70, independentSources: 3, exactMintMatched: true },
    bankrollUsd: 1000,
    liveTradingAuthorized: false,
  };
  const uncalibrated = assessTradeOpportunity(input);
  assert.ok(uncalibrated.scenarios.every(scenario => scenario.probabilityPct === null));

  const observedReturnsPct = Array.from({ length: 100 }, (_, index) => (index - 50) * 2);
  const unapproved = assessTradeOpportunity({
    ...input,
    calibration: {
      reportId: "research-only-report",
      approved: false,
      distinctMintCount: 100,
      trainMintCount: 60,
      calibrationMintCount: 20,
      testMintCount: 20,
      coveragePct: 100,
      leakageChecksPassed: true,
      chronologicalSplitPassed: true,
      sampleSize: 100,
      outOfSampleSampleSize: 40,
      generatedAt: new Date().toISOString(),
      observedReturnsPct,
      notes: "Synthetic test fixture; approval intentionally withheld.",
    },
  });
  assert.equal(unapproved.calibrationStatus, "uncalibrated");
  assert.ok(unapproved.scenarios.every(scenario => scenario.probabilityPct === null));

  const calibrated = assessTradeOpportunity({
    ...input,
    calibration: {
      reportId: "approved-test-report",
      approved: true,
      distinctMintCount: 100,
      trainMintCount: 50,
      calibrationMintCount: 20,
      testMintCount: 30,
      coveragePct: 100,
      leakageChecksPassed: true,
      chronologicalSplitPassed: true,
      sampleSize: 100,
      outOfSampleSampleSize: 30,
      generatedAt: new Date().toISOString(),
      observedReturnsPct,
      notes: "Synthetic test fixture used only to test the explicit approval gate.",
    },
  });
  assert.equal(calibrated.calibrationStatus, "calibrated");
  assert.equal(calibrated.calibrationReportId, "approved-test-report");
  assert.ok(calibrated.scenarios.every(scenario => scenario.probabilityPct != null));
  assert.match(calibrated.limitations.join(" "), /historical frequencies/i);
});

test("hard risk evidence can force a no-trade assessment", () => {
  const risk = assessTokenRisk(MINT, {
    liquidityUsd: 5000,
    fdvUsd: 900000,
    pairAgeHours: 0.2,
    mintAuthority: true,
    freezeAuthority: true,
    sellabilityStatus: "confirmed_honeypot",
    top10HolderPercent: 90,
  });
  const assessment = assessTradeOpportunity({
    mint: MINT,
    risk,
    priceUsd: 0.001,
    liquidityUsd: 5000,
    observationAgeMinutes: 5,
  });
  assert.equal(assessment.noTrade, true);
  assert.equal(assessment.verdict, "avoid");
  assert.ok(assessment.blockers.length > 0);
});

test("worker API exposes health, token, session and creator routes", async () => {
  const db = createDatabase();
  const testEnv = { ...env, DB: db, ADMIN_SECRET: "test-admin-secret", SOCIAL_INGEST_SECRET: "test-social-secret", DASHBOARD_ORIGIN: "*" };
  await insertToken(db, MINT, { creatorAddress: WALLET, creatorConfidence: "strong", top10HolderPercent: 15 });
  await insertSnapshot(db, MINT, new Date().toISOString(), 0.001, 50000);
  await WalletIntelligenceEngine.recordCreatorLaunch(db, WALLET, MINT, 50000, 500000);
  await PaperTradingEngine.createSession(db, testEnv, "api-session-01", 500);

  const worker = (await import("../src/index.ts")).default;
  const health = await worker.fetch(new Request("https://radar.test/health"), testEnv, { waitUntil() {}, passThroughOnException() {} });
  assert.equal(health.status, 200);

  const socialEvent = {
    source: "x:test",
    sourceId: "tweet-ledger-test",
    text: `Watching this token ${MINT} closely`,
    observedAt: new Date(Date.now() - 60_000).toISOString(),
    metrics: { authorId: "author-ledger-test", username: "ledger_test", likes: 10, retweets: 2, engagement: 12 },
  };
  const socialIngest = () => worker.fetch(new Request("https://radar.test/api/social/ingest", {
    method: "POST",
    headers: { "content-type": "application/json", "x-radar-secret": "test-social-secret" },
    body: JSON.stringify({ events: [socialEvent] }),
  }), testEnv, { waitUntil() {}, passThroughOnException() {} });
  assert.equal((await socialIngest()).status, 201);
  const socialEvidenceFirst = await db.prepare(
    "SELECT COUNT(*) AS n FROM evidence_events WHERE entity_type='token' AND entity_id=? AND evidence_family='social'",
  ).bind(MINT).first();
  assert.equal(socialEvidenceFirst.n, 1);
  const postEvidenceFirst = await db.prepare(
    "SELECT provider,source_record_id,source_event_at,observed_at,payload_json FROM evidence_events WHERE entity_type='social_post' AND entity_id=? AND evidence_family='social'",
  ).bind(socialEvent.sourceId).first();
  assert.equal(postEvidenceFirst.provider, "x");
  assert.equal(postEvidenceFirst.source_record_id, socialEvent.sourceId);
  assert.equal(postEvidenceFirst.source_event_at, new Date(socialEvent.observedAt).toISOString());
  assert.ok(postEvidenceFirst.observed_at);
  assert.equal(JSON.parse(postEvidenceFirst.payload_json).exactMintMatches[0], MINT);
  await new Promise(resolve => setTimeout(resolve, 3));
  assert.equal((await socialIngest()).status, 201);
  const socialEvidenceRepeated = await db.prepare(
    "SELECT COUNT(*) AS n FROM evidence_events WHERE entity_type='token' AND entity_id=? AND evidence_family='social'",
  ).bind(MINT).first();
  assert.equal(socialEvidenceRepeated.n, 2, "repeated polls preserve a second time-stamped social observation");
  const postEvidenceRepeated = await db.prepare(
    "SELECT COUNT(*) AS n FROM evidence_events WHERE entity_type='social_post' AND entity_id=? AND evidence_family='social'",
  ).bind(socialEvent.sourceId).first();
  assert.equal(postEvidenceRepeated.n, 2, "each provider poll is retained as a separate observed-time snapshot");

  const narrativeOnlyPost = {
    source: "reddit:r/solana",
    sourceId: "reddit-no-mint-ledger-test",
    text: "A broad Solana meme narrative discussion without a token contract address.",
    observedAt: new Date(Date.now() - 30_000).toISOString(),
    metrics: { upvotes: 7, comments: 3, engagement: 13 },
  };
  const narrativeOnlyResponse = await worker.fetch(new Request("https://radar.test/api/social/ingest", {
    method: "POST",
    headers: { "content-type": "application/json", "x-radar-secret": "test-social-secret" },
    body: JSON.stringify({ events: [narrativeOnlyPost] }),
  }), testEnv, { waitUntil() {}, passThroughOnException() {} });
  assert.equal(narrativeOnlyResponse.status, 201);
  const narrativeOnlyEvidence = await db.prepare(
    "SELECT provider,payload_json FROM evidence_events WHERE entity_type='social_post' AND entity_id=?",
  ).bind(narrativeOnlyPost.sourceId).first();
  assert.equal(narrativeOnlyEvidence.provider, "reddit");
  assert.deepEqual(JSON.parse(narrativeOnlyEvidence.payload_json).exactMintMatches, []);

  const tokens = await worker.fetch(new Request("https://radar.test/api/tokens"), testEnv, { waitUntil() {}, passThroughOnException() {} });
  assert.equal(tokens.status, 200);
  const tokenRows = await tokens.json();
  assert.equal(tokenRows.length, 1);

  const detail = await worker.fetch(new Request(`https://radar.test/api/tokens/${MINT}`), testEnv, { waitUntil() {}, passThroughOnException() {} });
  assert.equal(detail.status, 200);

  const narratives = await worker.fetch(new Request(`https://radar.test/api/tokens/${MINT}/narratives`), testEnv, { waitUntil() {}, passThroughOnException() {} });
  assert.equal(narratives.status, 200);
  assert.ok(Array.isArray(await narratives.json()));

  const outcomes = await worker.fetch(new Request(`https://radar.test/api/tokens/${MINT}/outcomes`), testEnv, { waitUntil() {}, passThroughOnException() {} });
  assert.equal(outcomes.status, 200);
  assert.ok(Array.isArray(await outcomes.json()));

  const sessions = await worker.fetch(new Request("https://radar.test/api/paper/sessions"), testEnv, { waitUntil() {}, passThroughOnException() {} });
  assert.equal(sessions.status, 200);
  assert.equal((await sessions.json()).length, 1);

  const createSession = await worker.fetch(new Request("https://radar.test/api/paper/sessions", {
    method: "POST",
    headers: { "content-type": "application/json", "x-radar-secret": "test-admin-secret" },
    body: JSON.stringify({ sessionId: "api-session-02", startingBalance: 300 }),
  }), testEnv, { waitUntil() {}, passThroughOnException() {} });
  assert.equal(createSession.status, 201);

  const creator = await worker.fetch(new Request(`https://radar.test/api/creators/${WALLET}`), testEnv, { waitUntil() {}, passThroughOnException() {} });
  assert.equal(creator.status, 200);
  const creatorBody = await creator.json();
  assert.equal(creatorBody.address, WALLET);
  assert.ok(Array.isArray(creatorBody.fundingEdges));

  const creatorList = await worker.fetch(new Request("https://radar.test/api/creators?limit=10"), testEnv, { waitUntil() {}, passThroughOnException() {} });
  assert.equal(creatorList.status, 200);
  const creatorRows = await creatorList.json();
  assert.equal(creatorRows.length, 1);
  assert.equal(creatorRows[0].address, WALLET);
  assert.equal(Number(creatorRows[0].observed_tokens), 1);
});


import { EvidenceLedger } from "../src/intelligence/evidence-ledger.ts";

test("canonical evidence ledger is idempotent, timestamped and append-only", async () => {
  const db = createDatabase();
  const input = {
    entityType: "token",
    entityId: MINT,
    evidenceFamily: "market",
    evidenceType: "pool_observation",
    provider: "test-provider",
    sourceRecordId: "pool:123",
    sourceEventAt: "2026-12-29T10:00:00.000Z",
    observedAt: "2026-12-29T10:00:05.000Z",
    payload: { liquidityUsd: 12000, priceUsd: null, missing: { priceUsd: "not_returned" } },
    schemaVersion: "1",
    parserVersion: "test-1",
    qualityStatus: "observed",
    confidenceClass: "moderate",
    confidenceReason: "Synthetic integration fixture",
    idempotencyKey: "test-provider:pool:123:2026-12-29T10:00:05Z",
  };
  const first = await EvidenceLedger.record(db, input);
  const duplicate = await EvidenceLedger.record(db, input);
  assert.equal(first.inserted, true);
  assert.equal(duplicate.inserted, false);
  assert.equal(duplicate.id, first.id);
  assert.equal(duplicate.payloadHash, first.payloadHash);
  const laterRetry = await EvidenceLedger.record(db, {
    ...input,
    observedAt: "2026-12-29T10:30:00.000Z",
  });
  assert.equal(laterRetry.inserted, false);
  assert.equal(laterRetry.id, first.id);
  const changedPayload = await EvidenceLedger.record(db, {
    ...input,
    payload: { liquidityUsd: 99999 },
    observedAt: "2026-12-29T10:35:00.000Z",
  });
  const changedPayloadRetry = await EvidenceLedger.record(db, {
    ...input,
    payload: { liquidityUsd: 99999 },
    observedAt: "2026-12-29T10:40:00.000Z",
  });
  const changedMetadata = await EvidenceLedger.record(db, {
    ...input,
    confidenceReason: "Changed metadata",
    observedAt: "2026-12-29T10:45:00.000Z",
  });
  assert.equal(changedPayload.inserted, true);
  assert.notEqual(changedPayload.id, first.id);
  assert.equal(changedPayloadRetry.inserted, false);
  assert.equal(changedPayloadRetry.id, changedPayload.id);
  assert.equal(changedMetadata.inserted, true);
  assert.notEqual(changedMetadata.id, first.id);
  assert.notEqual(changedMetadata.id, changedPayload.id);

  const stored = await db.prepare("SELECT * FROM evidence_events WHERE id=?").bind(first.id).first();
  assert.equal(stored.source_event_at, "2026-12-29T10:00:00.000Z");
  assert.equal(stored.observed_at, "2026-12-29T10:00:05.000Z");
  assert.ok(stored.ingested_at);
  assert.throws(() => db.db.prepare("UPDATE evidence_events SET payload_json='{}' WHERE id=?").run(first.id), /append-only/);
  assert.throws(() => db.db.prepare("DELETE FROM evidence_events WHERE id=?").run(first.id), /append-only/);
});

test("point-in-time feature snapshots reject future evidence and cannot be rewritten", async () => {
  const db = createDatabase();
  const input = {
    entityType: "token",
    entityId: MINT,
    assessmentAt: "2026-12-29T10:05:00.000Z",
    sourceCutoffAt: "2026-12-29T10:00:00.000Z",
    featureSetVersion: "baseline-v1",
    featureValues: { liquidityUsd: 12000, priceUsd: null },
    missingness: { priceUsd: "provider_omitted" },
    coverage: { market: "partial", wallet: "unknown" },
    evidenceIds: [],
  };
  const evidence = await EvidenceLedger.record(db, {
    entityType: "token",
    entityId: MINT,
    evidenceFamily: "market",
    evidenceType: "pool_observation",
    provider: "test-provider",
    observedAt: "2026-12-29T10:00:00.000Z",
    payload: { liquidityUsd: 12000 },
    schemaVersion: "1",
    parserVersion: "test-1",
    qualityStatus: "observed",
    confidenceClass: "moderate",
    confidenceReason: "Point-in-time test evidence",
    idempotencyKey: "snapshot-evidence-1",
  });
  const withEvidence = { ...input, evidenceIds: [evidence.id] };
  const first = await EvidenceLedger.snapshotFeatures(db, withEvidence);
  const duplicate = await EvidenceLedger.snapshotFeatures(db, withEvidence);
  assert.equal(first.inserted, true);
  assert.equal(duplicate.inserted, false);
  assert.equal(duplicate.id, first.id);
  await assert.rejects(
    () => EvidenceLedger.snapshotFeatures(db, { ...withEvidence, featureValues: { liquidityUsd: 1 } }),
    /idempotency conflict/i,
  );
  await assert.rejects(
    () => EvidenceLedger.snapshotFeatures(db, { ...input, evidenceIds: ["missing-evidence-id"] }),
    /does not exist/i,
  );
  const futureEvidence = await EvidenceLedger.record(db, {
    entityType: "token",
    entityId: MINT,
    evidenceFamily: "market",
    evidenceType: "future_pool_observation",
    provider: "test-provider",
    observedAt: "2026-12-29T10:01:00.000Z",
    payload: { liquidityUsd: 15000 },
    schemaVersion: "1",
    parserVersion: "test-1",
    qualityStatus: "observed",
    confidenceClass: "moderate",
    confidenceReason: "Future cutoff test evidence",
    idempotencyKey: "snapshot-evidence-future",
  });
  await assert.rejects(
    () => EvidenceLedger.snapshotFeatures(db, { ...input, evidenceIds: [futureEvidence.id] }),
    /after its source cutoff/i,
  );
  const futureSourceEvent = await EvidenceLedger.record(db, {
    entityType: "token",
    entityId: MINT,
    evidenceFamily: "market",
    evidenceType: "late_arriving_future_source_event",
    provider: "test-provider",
    sourceEventAt: "2026-12-29T10:01:00.000Z",
    observedAt: "2026-12-29T09:59:00.000Z",
    payload: { liquidityUsd: 18000 },
    schemaVersion: "1",
    parserVersion: "test-1",
    qualityStatus: "observed",
    confidenceClass: "moderate",
    confidenceReason: "Future source event cutoff test evidence",
    idempotencyKey: "snapshot-evidence-future-source-event",
  });
  await assert.rejects(
    () => EvidenceLedger.snapshotFeatures(db, { ...input, evidenceIds: [futureSourceEvent.id] }),
    /source event is after its source cutoff/i,
  );
  await assert.rejects(
    () => EvidenceLedger.snapshotFeatures(db, { ...input, entityId: "DifferentToken1111111111111111111111111111111", evidenceIds: [evidence.id] }),
    /does not match snapshot entity/i,
  );
  await assert.rejects(
    () => EvidenceLedger.snapshotFeatures(db, { ...input, sourceCutoffAt: "2026-12-29T10:06:00.000Z", assessmentAt: "2026-12-29T10:05:00.000Z" }),
    /cannot be later/,
  );
  assert.throws(() => db.db.prepare("UPDATE point_in_time_feature_snapshots SET feature_values_json='{}' WHERE id=?").run(first.id), /append-only/);
});


test("wallet history uses exact holder membership and point-in-time market and risk evidence", async () => {
  const db = createDatabase();
  const otherMint = "AnotherMint111111111111111111111111111111111";
  const activityAt = "2026-12-01T12:00:00.000Z";
  await insertToken(db, MINT);
  await insertToken(db, otherMint, { symbol: "OTHER" });
  await db.prepare(
    `INSERT INTO wallets (address,first_seen_at,last_active_at,reputation_category,reputation_score)
     VALUES (?,?,?,'unknown',50)`,
  ).bind(WALLET, activityAt, activityAt).run();

  await insertSnapshot(db, MINT, "2026-12-01T11:00:00.000Z", 0.1, 12000);
  await insertSnapshot(db, MINT, "2026-12-01T13:00:00.000Z", 0.9, 90000);
  await db.prepare(
    "INSERT INTO risk_assessments (id,mint,assessed_at,risk_score,status,flags_json,unknowns_json,evidence_json) VALUES (?,?,?,?,?,?,?,?)",
  ).bind("risk-before", MINT, "2026-12-01T11:30:00.000Z", 20, "low", "[]", "[]", "{}").run();
  await db.prepare(
    "INSERT INTO risk_assessments (id,mint,assessed_at,risk_score,status,flags_json,unknowns_json,evidence_json) VALUES (?,?,?,?,?,?,?,?)",
  ).bind("risk-after", MINT, "2026-12-01T13:30:00.000Z", 95, "high", "[]", "[]", "{}").run();

  await WalletIntelligenceEngine.recordWalletActivity(db, {
    walletAddress: WALLET, mint: MINT, activityType: "buy",
    signature: "point-in-time-wallet-buy", observedAt: activityAt,
  });

  await WalletIntelligenceEngine.recordHolderSnapshot(
    db, otherMint, [{ address: "prefix" + WALLET, amount: "100", uiAmount: 100 }], 1000,
  );

  const history = await WalletIntelligenceEngine.getWalletCrossTokenHistory(db, WALLET);
  assert.equal(history.tokensInvolved.length, 1, "a wallet address embedded inside another address must not match");
  assert.equal(history.tokensInvolved[0].mint, MINT);
  assert.equal(history.tokensInvolved[0].currentPriceUsd, 0.1, "future price snapshots must not leak into an earlier wallet observation");
  assert.equal(history.tokensInvolved[0].riskScore, 20, "future risk assessments must not leak into an earlier wallet observation");
  assert.equal(history.tokensInvolved[0].isRuggedOrCollapsed, false, "low liquidity alone is not proof of a rug or collapse");
  assert.equal(history.coverage.holderSnapshotRows, 0);
});


test("direct pool scan catches up signature pages between a saved head and the prior cursor", async () => {
  const db = createDatabase();
  const originalFetch = globalThis.fetch;
  const raydium = "CPMMoo8L3F4NbTegBCKVNunggL7H1ZpdTHKxQB5qKP1C";
  globalThis.fetch = async (_input, init) => {
    const request = JSON.parse(init.body);
    let result = null;
    if (request.method === "getSignaturesForAddress") {
      const [programId, config] = request.params;
      if (programId === raydium) {
        if (!config.until) result = [{ signature: "base-head", slot: 1, blockTime: 1798700000, err: null }];
        else if (!config.before && config.until === "base-head") result = [{ signature: "new-head", slot: 3, blockTime: 1798703600, err: null }];
        else if (config.before === "new-head") result = [{ signature: "middle", slot: 2, blockTime: 1798701800, err: null }];
        else if (config.before === "middle") result = [{ signature: "base-head", slot: 1, blockTime: 1798700000, err: null }];
      }
    } else if (request.method === "getTransaction") {
      result = {
        slot: 1, blockTime: 1798700000,
        transaction: { message: { accountKeys: [], instructions: [] } },
        meta: { innerInstructions: [], preTokenBalances: [], postTokenBalances: [] },
      };
    }
    return new Response(JSON.stringify({ jsonrpc: "2.0", id: request.id, result }), { status: 200 });
  };
  try {
    const env = { DB: db, SOLANA_RPC_URL: "https://rpc.test" };
    await runDirectPoolDiscovery(env, { limitPerProgram: 1 });
    await runDirectPoolDiscovery(env, { limitPerProgram: 1 });
    const catchupOne = await runDirectPoolDiscovery(env, { limitPerProgram: 1 });
    const catchupTwo = await runDirectPoolDiscovery(env, { limitPerProgram: 1 });
    const final = await runDirectPoolDiscovery(env, { limitPerProgram: 1 });
    const cursor = await db.prepare("SELECT latest_signature,pending_before,pending_until FROM pool_creation_scan_cursors WHERE program_id=?").bind(raydium).first();
    assert.equal(catchupOne.programsWithPendingCatchup, 1);
    assert.equal(catchupTwo.programsWithPendingCatchup, 0);
    assert.equal(final.signaturesScanned, 0);
    assert.equal(cursor.latest_signature, "new-head");
    assert.equal(cursor.pending_before, null);
    assert.equal(cursor.pending_until, null);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("direct pool scan retries unavailable transactions before advancing a program cursor", async () => {
  const db = createDatabase();
  const originalFetch = globalThis.fetch;
  const raydium = "CPMMoo8L3F4NbTegBCKVNunggL7H1ZpdTHKxQB5qKP1C";
  const meteora = "LBUZKhRxPF3XUpBCjp4YzTKgLccjZhTSDM9YuVaPwxo";
  const clmm = "CAMMCzo5YL8w4VFF8KVHrK22GGUsp5VTaW7grrKgrWqK";
  let raydiumTransactionAttempts = 0;
  globalThis.fetch = async (_input, init) => {
    const request = JSON.parse(init.body);
    let result;
    if (request.method === "getSignaturesForAddress") {
      const programId = request.params[0];
      result = request.params[1]?.until ? [] : [{
        signature: programId === raydium ? "retry-ray-signature" : programId === meteora ? "retry-meteora-signature" : "retry-clmm-signature",
        slot: 123, blockTime: 1798700000, err: null,
      }];
    } else if (request.method === "getTransaction") {
      const signature = request.params[0];
      if (signature === "retry-ray-signature") {
        raydiumTransactionAttempts++;
        if (raydiumTransactionAttempts < 3) result = null;
        else result = {
          slot: 123, blockTime: 1798700000,
          transaction: { message: { accountKeys: [], instructions: [{
            programId: raydium, data: "CJorg9T28PZ", accounts: ["creator", "config", "authority", "ray-pool", "mint-x", "mint-y"],
          }] } }, meta: { innerInstructions: [], preTokenBalances: [], postTokenBalances: [] },
        };
      } else result = {
        slot: 123, blockTime: 1798700000,
        transaction: { message: { accountKeys: [], instructions: [{
          programId: signature === "retry-meteora-signature" ? meteora : clmm,
          data: signature === "retry-meteora-signature" ? "8dRo4Fj8tuq" : "g4xRkfehbgF",
          accounts: signature === "retry-meteora-signature" ? ["pool", "bitmap", "mint-a", "mint-b"] : ["creator", "config", "clmm-pool", "mint-0", "mint-1"],
        }] } }, meta: { innerInstructions: [], preTokenBalances: [], postTokenBalances: [] },
      };
    } else result = null;
    return new Response(JSON.stringify({ jsonrpc: "2.0", id: request.id, result }), { status: 200 });
  };
  try {
    const env = { DB: db, SOLANA_RPC_URL: "https://rpc.test" };
    const first = await runDirectPoolDiscovery(env, { limitPerProgram: 1 });
    const second = await runDirectPoolDiscovery(env, { limitPerProgram: 1 });
    const third = await runDirectPoolDiscovery(env, { limitPerProgram: 1 });
    const failure = await db.prepare("SELECT attempt_count,status FROM pool_creation_scan_failures WHERE signature='retry-ray-signature'").first();
    const rayCursor = await db.prepare("SELECT latest_signature FROM pool_creation_scan_cursors WHERE program_id=?").bind(raydium).first();
    assert.equal(first.programsWithPendingCatchup, 1);
    assert.equal(second.programsWithPendingCatchup, 1);
    assert.equal(third.eventsInserted, 1);
    assert.equal(failure.attempt_count, 2);
    assert.equal(failure.status, "resolved");
    assert.equal(rayCursor.latest_signature, "retry-ray-signature");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("direct pool scan records and skips permanently unavailable transactions after bounded retries", async () => {
  const db = createDatabase();
  const originalFetch = globalThis.fetch;
  const raydium = "CPMMoo8L3F4NbTegBCKVNunggL7H1ZpdTHKxQB5qKP1C";
  globalThis.fetch = async (_input, init) => {
    const request = JSON.parse(init.body);
    const result = request.method === "getSignaturesForAddress"
      ? request.params[0] === raydium && !request.params[1]?.until
        ? [{ signature: "permanently-unavailable-signature", slot: 1, blockTime: 1798700000, err: null }]
        : []
      : null;
    return new Response(JSON.stringify({ jsonrpc: "2.0", id: request.id, result }), { status: 200 });
  };
  try {
    const env = { DB: db, SOLANA_RPC_URL: "https://rpc.test" };
    const first = await runDirectPoolDiscovery(env, { limitPerProgram: 1 });
    const second = await runDirectPoolDiscovery(env, { limitPerProgram: 1 });
    const third = await runDirectPoolDiscovery(env, { limitPerProgram: 1 });
    const failure = await db.prepare("SELECT attempt_count,status FROM pool_creation_scan_failures WHERE signature='permanently-unavailable-signature'").first();
    const cursor = await db.prepare("SELECT latest_signature FROM pool_creation_scan_cursors WHERE program_id=?").bind(raydium).first();
    assert.equal(first.programsWithPendingCatchup, 1);
    assert.equal(second.programsWithPendingCatchup, 1);
    assert.equal(third.programsWithPendingCatchup, 0);
    assert.equal(failure.attempt_count, 3);
    assert.equal(failure.status, "skipped_unavailable");
    assert.equal(cursor.latest_signature, "permanently-unavailable-signature");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("direct pool discovery persists Raydium CPMM, Raydium CLMM and Meteora DLMM evidence idempotently", async () => {
  const db = createDatabase();
  const originalFetch = globalThis.fetch;
  const raydium = "CPMMoo8L3F4NbTegBCKVNunggL7H1ZpdTHKxQB5qKP1C";
  const meteora = "LBUZKhRxPF3XUpBCjp4YzTKgLccjZhTSDM9YuVaPwxo";
  const clmm = "CAMMCzo5YL8w4VFF8KVHrK22GGUsp5VTaW7grrKgrWqK";
  globalThis.fetch = async (_input, init) => {
    const request = JSON.parse(init.body);
    let result;
    if (request.method === "getSignaturesForAddress") {
      const programId = request.params[0];
      result = request.params[1]?.until ? [] : [{
        signature: programId === raydium ? "ray-signature" : programId === meteora ? "meteora-signature" : "clmm-signature",
        slot: 123, blockTime: 1798700000, err: null,
      }];
    } else if (request.method === "getTransaction") {
      const signature = request.params[0];
      const programId = signature === "ray-signature" ? raydium : signature === "meteora-signature" ? meteora : clmm;
      const data = signature === "ray-signature" ? "CJorg9T28PZ" : signature === "meteora-signature" ? "8dRo4Fj8tuq" : "g4xRkfehbgF";
      const accounts = signature === "ray-signature"
        ? ["creator", "config", "authority", "ray-pool", "mint-x", "mint-y"]
        : signature === "meteora-signature"
          ? ["dlmm-pool", "bitmap", "mint-a", "mint-b"]
          : ["creator", "config", "clmm-pool", "mint-0", "mint-1"];
      result = {
        slot: 123, blockTime: 1798700000,
        transaction: { message: { accountKeys: [], instructions: [{ programId, data, accounts }] } },
        meta: { innerInstructions: [], preTokenBalances: [], postTokenBalances: [] },
      };
    } else result = null;
    return new Response(JSON.stringify({ jsonrpc: "2.0", id: request.id, result }), { status: 200 });
  };
  try {
    const env = { DB: db, SOLANA_RPC_URL: "https://rpc.test" };
    const first = await runDirectPoolDiscovery(env, { limitPerProgram: 1 });
    const second = await runDirectPoolDiscovery(env, { limitPerProgram: 1 });
    const rows = await db.prepare("SELECT protocol,pool_address,mint_a,mint_b FROM pool_creation_events ORDER BY protocol").all();
    const cursors = await db.prepare("SELECT COUNT(*) AS count FROM pool_creation_scan_cursors").first();
    assert.equal(first.eventsInserted, 3);
    assert.equal(first.signaturesScanned, 3);
    assert.equal(second.eventsInserted, 0, "incremental cursor prevents rescanning the same head signatures");
    assert.equal(rows.results.length, 3);
    assert.deepEqual(rows.results.map(row => row.protocol), ["meteora_dlmm", "raydium_clmm", "raydium_cpmm"]);
    assert.equal(cursors.count, 3);
  } finally {
    globalThis.fetch = originalFetch;
  }
});


test("OHLCV collector stores hourly candles idempotently with source and pool identity", async () => {
  const db = createDatabase();
  const originalFetch = globalThis.fetch;
  await insertToken(db, MINT);
  await insertSnapshot(db, MINT, "2026-12-30T06:00:00.000Z", 0.01, 15000, { pairAddress: "So11111111111111111111111111111111111111112" });
  globalThis.fetch = async (input) => {
    assert.match(String(input), /\/ohlcv\/hour\?/);
    return new Response(JSON.stringify({
      data: { attributes: { ohlcv_list: [
        [1798700000, 0.01, 0.02, 0.009, 0.018, 12000],
        [1798703600, 0.018, 0.021, 0.015, 0.02, 18000],
      ] } },
    }), { status: 200 });
  };
  try {
    const env = { DB: db, GECKOTERMINAL_API_URL: "https://gecko.test/api/v2" };
    const first = await collectPoolOhlcv(env, { poolLimit: 1, candleLimit: 10 });
    const second = await collectPoolOhlcv(env, { poolLimit: 1, candleLimit: 10 });
    const rows = await db.prepare("SELECT * FROM pool_ohlcv_candles WHERE mint=? ORDER BY candle_at").bind(MINT).all();
    assert.equal(first.candlesFetched, 2);
    assert.equal(first.candlesInserted, 2);
    assert.equal(second.candlesFetched, 2);
    assert.equal(second.candlesInserted, 0);
    assert.equal(rows.results.length, 2);
    assert.ok(rows.results.every(row => row.provider === "geckoterminal" && row.timeframe === "hour" && row.aggregate === 1));
  } finally {
    globalThis.fetch = originalFetch;
  }
});


test("AI Analyst returns evidence-only context without a key and grounds configured model prompts", async () => {
  const db = createDatabase();
  await insertToken(db, MINT, { symbol: "RADAR" });
  const recorded = await EvidenceLedger.record(db, {
    entityType: "token", entityId: MINT, evidenceFamily: "market",
    evidenceType: "unit_test_market_observation", provider: "test-fixture",
    sourceRecordId: "fixture:market:1", observedAt: "2026-12-30T06:00:00.000Z",
    payload: { priceUsd: 0.0123, liquidityUsd: 15000 },
    schemaVersion: "1", parserVersion: "1", qualityStatus: "observed",
    confidenceClass: "confirmed", confidenceReason: "Deterministic test fixture",
    idempotencyKey: "ai-analyst-fixture-1",
  });
  await KnowledgeBaseService.ingest(db, {
    title: "Evidence interpretation", source: "local-research:evidence-interpretation",
    content: "A shared funder is evidence of a transaction path but does not prove common beneficial ownership. Record uncertainty and corroborating evidence.",
  });
  const baseEnv = { DB: db };
  const notConfigured = await AiAnalystService.answer(baseEnv, {
    question: "Summarise the observed market evidence and what is still unknown.", mint: MINT,
  });
  assert.equal(notConfigured.status, "not_configured");
  assert.equal(notConfigured.context.evidenceCount, 1);
  assert.equal(notConfigured.context.evidence[0].id, recorded.id);
  assert.ok(notConfigured.context.knowledgeMatches.length > 0);

  const originalFetch = globalThis.fetch;
  let modelRequest;
  globalThis.fetch = async (_input, init) => {
    modelRequest = JSON.parse(init.body);
    return new Response(JSON.stringify({ choices: [{ message: { content: "Observed price evidence is [fixture]. Liquidity remains a snapshot, not executable depth." } }] }), { status: 200 });
  };
  try {
    const answer = await AiAnalystService.answer({
      DB: db, AI_BASE_URL: "https://model.test/v1", AI_API_KEY: "test-key", AI_MODEL: "open-model",
    }, { question: "Explain the evidence.", mint: MINT });
    assert.equal(answer.status, "answered");
    assert.match(answer.answer, /Observed price evidence/);
    assert.equal(answer.context.evidenceReferences[0].id, recorded.id);
    assert.ok(answer.context.knowledgeMatches.length > 0);
    assert.equal(modelRequest.model, "open-model");
    assert.match(modelRequest.messages[1].content, new RegExp(recorded.id));
    assert.match(modelRequest.messages[0].content, /total loss\/no exit/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});


test("wallet transfer backfill persists exact SPL deltas and native lamports with partial-history coverage", async () => {
  const db = createDatabase();
  const originalFetch = globalThis.fetch;
  await insertToken(db, MINT);
  const hugeLamports = "9007199254740993123";
  globalThis.fetch = async (_input, init) => {
    const request = JSON.parse(init.body);
    let result;
    if (request.method === "getSignaturesForAddress") {
      result = [{ signature: "wallet-backfill-signature", slot: 321, blockTime: 1798700000, err: null }];
    } else if (request.method === "getTransaction") {
      result = {
        slot: 321, blockTime: 1798700000,
        transaction: { message: { accountKeys: [], instructions: [{
          program: "system", programId: "11111111111111111111111111111111", accounts: [],
          parsed: { type: "transfer", info: { source: WALLET, destination: "11111111111111111111111111111111", lamports: hugeLamports } },
        }] } },
        meta: {
          innerInstructions: [],
          preTokenBalances: [{ accountIndex: 1, mint: MINT, owner: WALLET, uiTokenAmount: { amount: "1000", decimals: 2 } }],
          postTokenBalances: [{ accountIndex: 1, mint: MINT, owner: WALLET, uiTokenAmount: { amount: "750", decimals: 2 } }],
        },
      };
    } else result = null;
    return new Response(JSON.stringify({ jsonrpc: "2.0", id: request.id, result }), { status: 200 });
  };
  try {
    const result = await backfillWalletTransferHistory({ DB: db, SOLANA_RPC_URL: "https://rpc.test" }, WALLET, {
      maxPages: 2, pageSize: 10, maxTransactions: 10,
    });
    assert.equal(result.complete, true);
    assert.equal(result.tokenObservationsInserted, 1);
    assert.equal(result.nativeObservationsInserted, 1);
    assert.equal(result.walletActivitiesInserted, 1);
    const tokenRows = await db.prepare("SELECT raw_delta,decimals,direction FROM wallet_token_transfer_observations WHERE wallet_address=?").bind(WALLET).all();
    assert.deepEqual(tokenRows.results, [{ raw_delta: "-250", decimals: 2, direction: "outflow" }]);
    const nativeRows = await db.prepare("SELECT lamports,direction FROM wallet_native_transfer_observations WHERE wallet_address=?").bind(WALLET).all();
    assert.deepEqual(nativeRows.results, [{ lamports: hugeLamports, direction: "outflow" }]);
    const activity = await db.prepare("SELECT activity_type,amount_tokens FROM wallet_activities WHERE wallet_address=? AND mint=?").bind(WALLET, MINT).first();
    assert.equal(activity.activity_type, "transfer_out");
    assert.equal(activity.amount_tokens, -2.5);
    const walletHistory = await WalletIntelligenceEngine.getWalletCrossTokenHistory(db, WALLET);
    assert.equal(walletHistory.tokenTransfers.length, 1);
    assert.equal(walletHistory.nativeTransfers.length, 1);
    assert.equal(walletHistory.coverage.tokenTransferRows, 1);
    assert.equal(walletHistory.coverage.nativeTransferRows, 1);
    assert.equal(walletHistory.nativeTransfers[0].lamportsExact, true);
  } finally {
    globalThis.fetch = originalFetch;
  }
});


test("knowledge base chunks documents, deduplicates source versions and retrieves relevant passages locally", async () => {
  const db = createDatabase();
  const content = [
    "Creator funding graphs are evidence of transaction paths, not proof of common beneficial ownership.",
    "A shared funder may be an exchange, service provider, market maker or intermediary.",
    "Wallet clusters require multiple independent evidence families and chronological validation.",
    "Liquidity depth and failed exits matter more than headline market capitalization.",
  ].join("\n\n").repeat(18);
  const first = await KnowledgeBaseService.ingest(db, {
    title: "Wallet and creator evidence methodology", source: "local-research:wallet-methods", content,
  });
  const duplicate = await KnowledgeBaseService.ingest(db, {
    title: "Wallet and creator evidence methodology", source: "local-research:wallet-methods", content,
  });
  const results = await KnowledgeBaseService.search(db, "creator funding beneficial ownership wallet cluster", 5);
  assert.equal(first.inserted, true);
  assert.ok(first.chunkCount > 1);
  assert.equal(duplicate.inserted, false);
  assert.equal(duplicate.documentId, first.documentId);
  const otherSource = await KnowledgeBaseService.ingest(db, {
    title: "Same content, different source", source: "local-research:second-source", content,
  });
  assert.equal(otherSource.inserted, true);
  assert.notEqual(otherSource.documentId, first.documentId, "identical content from distinct sources must not collide");
  assert.ok(results.candidatesScanned > 1);
  assert.ok(results.matches.length > 0);
  assert.ok(results.matches[0].content.toLowerCase().includes("creator") || results.matches[0].content.toLowerCase().includes("wallet"));
  assert.equal(results.retrievalMode, "lexical");
});


test("backtest combines OHLCV and snapshot histories per mint without duplicating a token", async () => {
  const db = createDatabase();
  const otherMint = "SnapshotOnlyMint111111111111111111111111111";
  await insertToken(db, MINT, { symbol: "CANDLE" });
  await insertToken(db, otherMint, { symbol: "SNAP" });
  for (let index = 0; index < 2; index++) {
    const at = `2026-12-30T0${index + 1}:00:00.000Z`;
    await db.prepare(
      `INSERT INTO pool_ohlcv_candles
       (id,mint,pool_address,timeframe,aggregate,candle_at,open_usd,high_usd,low_usd,close_usd,volume_usd,provider,raw_json,observed_at)
       VALUES (?,?,?,'hour',1,?,?,?,?,?,?,'geckoterminal','{}',?)`,
    ).bind(`mixed-candle-${index}`, MINT, "PoolAddress1111111111111111111111111111111",
      at, 0.01, 0.012, 0.009, 0.011 + index * 0.001, 1000 + index * 500, "2026-12-30T03:00:00.000Z").run();
  }
  await insertSnapshot(db, MINT, "2026-12-30T02:00:00.000Z", 0.5, 9000, { momentum: 90 });
  await insertSnapshot(db, otherMint, "2026-12-30T01:00:00.000Z", 0.02, 12000, { momentum: 80 });
  await insertSnapshot(db, otherMint, "2026-12-30T02:00:00.000Z", 0.03, 14000, { momentum: 85 });
  await db.prepare(
    "INSERT INTO risk_assessments (id,mint,assessed_at,risk_score,status,flags_json,unknowns_json,evidence_json) VALUES (?,?,?,?,?,?,?,?)",
  ).bind("mixed-risk-candle", MINT, "2026-12-30T00:00:00.000Z", 20, "low", "[]", "[]", "{}").run();
  await db.prepare(
    "INSERT INTO risk_assessments (id,mint,assessed_at,risk_score,status,flags_json,unknowns_json,evidence_json) VALUES (?,?,?,?,?,?,?,?)",
  ).bind("mixed-risk-snapshot", otherMint, "2026-12-30T00:00:00.000Z", 20, "low", "[]", "[]", "{}").run();

  const result = await BacktestService.executeBacktest(db, {
    name: "Mixed replay", minMomentum: 0, maxRiskScore: 50,
    takeProfitPct: 500, stopLossPct: -90, maxHoldingHours: 48,
    tradeSizeUsd: 100, initialCapitalUsd: 1000, slippageBps: 50, feeBps: 10,
  });
  assert.equal(result.summary.datasetSourceIsOhlcv, 1);
  assert.equal(result.summary.datasetSourceIsMixed, 1);
  assert.equal(result.summary.datasetSnapshotCount, 4, "tracked candle mints must not be duplicated from snapshots");
  assert.equal(result.summary.availableDatasetSnapshotCount, 4);
});

test("backtest uses hourly OHLCV candles with past-only derived momentum and point-in-time risk", async () => {
  const db = createDatabase();
  await insertToken(db, MINT, { symbol: "CANDLE" });
  const candleTimes = [
    "2026-12-30T01:00:00.000Z",
    "2026-12-30T02:00:00.000Z",
    "2026-12-30T03:00:00.000Z",
    "2026-12-30T04:00:00.000Z",
  ];
  const closes = [0.01, 0.012, 0.015, 0.018];
  for (let index = 0; index < candleTimes.length; index++) {
    await db.prepare(
      `INSERT INTO pool_ohlcv_candles
       (id,mint,pool_address,timeframe,aggregate,candle_at,open_usd,high_usd,low_usd,close_usd,volume_usd,provider,raw_json,observed_at)
       VALUES (?,?,?,'hour',1,?,?,?,?,?,?,'geckoterminal','{}',?)`,
    ).bind(
      `candle-${index}`, MINT, "PoolAddress1111111111111111111111111111111",
      candleTimes[index], closes[index] * 0.98, closes[index] * 1.02, closes[index] * 0.97,
      closes[index], 1000 * (index + 1), "2026-12-30T05:00:00.000Z",
    ).run();
  }
  await db.prepare(
    "INSERT INTO risk_assessments (id,mint,assessed_at,risk_score,status,flags_json,unknowns_json,evidence_json) VALUES (?,?,?,?,?,?,?,?)",
  ).bind("candle-risk-before", MINT, "2026-12-30T00:30:00.000Z", 20, "low", "[]", "[]", "{}").run();
  await db.prepare(
    "INSERT INTO risk_assessments (id,mint,assessed_at,risk_score,status,flags_json,unknowns_json,evidence_json) VALUES (?,?,?,?,?,?,?,?)",
  ).bind("candle-risk-after", MINT, "2026-12-30T05:00:00.000Z", 95, "high", "[]", "[]", "{}").run();

  const result = await BacktestService.executeBacktest(db, {
    name: "OHLCV replay", minMomentum: 0, maxRiskScore: 50,
    takeProfitPct: 500, stopLossPct: -90, maxHoldingHours: 48,
    tradeSizeUsd: 100, initialCapitalUsd: 1000, slippageBps: 50, feeBps: 10,
  });
  assert.equal(result.summary.datasetSourceIsOhlcv, 1);
  assert.equal(result.summary.momentumUsesDerivedCandleProxy, 1);
  assert.equal(result.summary.datasetSnapshotCount, 4);
  assert.equal(result.summary.snapshotsMissingRequiredSignals, 1, "first candle has no past-only momentum history");
  assert.ok(result.totalTrades > 0);
});


test("OHLCV backfill cursor advances into older candles and marks completion", async () => {
  const db = createDatabase();
  const originalFetch = globalThis.fetch;
  await insertToken(db, MINT);
  await insertSnapshot(db, MINT, "2026-12-30T06:00:00.000Z", 0.01, 15000, { pairAddress: "So11111111111111111111111111111111111111112" });
  const requests = [];
  globalThis.fetch = async input => {
    const url = new URL(String(input));
    requests.push(url);
    const rows = url.searchParams.has("before_timestamp")
      ? [[500, 0.005, 0.006, 0.004, 0.0055, 500]]
      : [[1000, 0.01, 0.011, 0.009, 0.0105, 1000], [2000, 0.0105, 0.012, 0.01, 0.0115, 1200]];
    return new Response(JSON.stringify({ data: { attributes: { ohlcv_list: rows } } }), { status: 200 });
  };
  try {
    const env = { DB: db, GECKOTERMINAL_API_URL: "https://gecko.test/api/v2" };
    const first = await collectPoolOhlcv(env, { poolLimit: 1, candleLimit: 2 });
    const second = await collectPoolOhlcv(env, { poolLimit: 1, candleLimit: 2 });
    const rows = await db.prepare("SELECT candle_at FROM pool_ohlcv_candles WHERE mint=? ORDER BY candle_at").bind(MINT).all();
    const cursor = await db.prepare("SELECT before_timestamp,backfill_complete FROM pool_ohlcv_backfill_cursors WHERE pool_address=?").bind("So11111111111111111111111111111111111111112").first();
    assert.equal(first.historicalPagesFetched, 0);
    assert.equal(second.historicalPagesFetched, 1);
    assert.ok(requests.some(url => url.searchParams.get("before_timestamp") === "999"));
    assert.equal(rows.results.length, 3);
    assert.equal(cursor.backfill_complete, 1);
    assert.equal(cursor.before_timestamp, null);
  } finally {
    globalThis.fetch = originalFetch;
  }
});


test("Solana RPC falls back to the public mainnet endpoint when the primary is rate limited", async () => {
  const originalFetch = globalThis.fetch;
  const requested = [];
  globalThis.fetch = async input => {
    const url = String(input);
    requested.push(url);
    if (url === "https://rpc.primary.invalid") {
      return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, error: { code: -32005, message: "Rate limit exceeded" } }), {
        status: 403,
        headers: { "content-type": "application/json" },
      });
    }
    if (url === "https://api.mainnet-beta.solana.com") {
      return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: 487815123 }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    throw new Error(`Unexpected RPC endpoint: ${url}`);
  };
  try {
    const rpc = new SolanaRpcClient({ SOLANA_RPC_URL: "https://rpc.primary.invalid" });
    const result = await rpc.rpcCallRaw("getSlot", []);
    assert.equal(result.status, 200);
    assert.equal(result.result, 487815123);
    assert.deepEqual(requested, ["https://rpc.primary.invalid", "https://api.mainnet-beta.solana.com"]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});



test("PnL API generates verifiable open-position and closed-trade cards from the paper ledger", async () => {
  const db = createDatabase();
  const testEnv = { ...env, DB: db, ADMIN_SECRET: "test-admin-secret", DASHBOARD_ORIGIN: "*" };
  await insertToken(db, MINT, { symbol: "PNLTEST", name: "PnL Integration Token" });
  await db.prepare("UPDATE tokens SET metadata_json=? WHERE mint=?")
    .bind(JSON.stringify({ image: "https://cdn.example.test/pnl-token.png" }), MINT).run();
  await insertSnapshot(db, MINT, new Date(Date.now() - 5_000).toISOString(), 0.001, 60_000, { marketCap: 25_000 });
  await PaperTradingEngine.createSession(db, testEnv, "pnl-integration-01", 500, "PnL Integration");

  const buy = await PaperTradingEngine.buy(db, testEnv, MINT, 50, 50, "pnl-integration-01", "pnl-integration-test");
  await insertSnapshot(db, MINT, new Date().toISOString(), 0.002, 80_000, { marketCap: 50_000 });

  const worker = (await import("../src/index.ts")).default;
  const requestContext = { waitUntil() {}, passThroughOnException() {} };
  const authHeaders = { "content-type": "application/json", "x-radar-secret": "test-admin-secret" };
  const openResponse = await worker.fetch(new Request("https://radar.test/api/pnl/generate", {
    method: "POST",
    headers: authHeaders,
    body: JSON.stringify({ cardType: "trade", tradeType: "PAPER", positionId: buy.positionId, isPublic: true }),
  }), testEnv, requestContext);
  assert.equal(openResponse.status, 201);
  const openCard = await openResponse.json();
  assert.equal(openCard.positionStatus, "open");
  assert.equal(openCard.isPublic, true);
  assert.ok(openCard.currentPriceUsd > 0);
  assert.ok(openCard.currentValueUsd > 0);
  assert.equal(openCard.marketCapUsd, 50_000);
  assert.equal(openCard.imageUrl, "https://cdn.example.test/pnl-token.png");
  assert.equal(openCard.totalPnlUsd, openCard.realizedPnlUsd + openCard.unrealizedPnlUsd);
  assert.ok(openCard.details.openedAt);
  assert.ok(openCard.details.currentObservedAt);

  const publicOpenResponse = await worker.fetch(new Request(`https://radar.test/api/pnl/card/${openCard.cardId}`), testEnv, requestContext);
  assert.equal(publicOpenResponse.status, 200);
  const publicOpenCard = await publicOpenResponse.json();
  assert.equal(publicOpenCard.details.positionStatus, "open");
  assert.equal(publicOpenCard.verification.status, "verified");
  assert.equal(publicOpenCard.verification.tradeCount, 1);

  const partial = await PaperTradingEngine.sell(db, testEnv, buy.positionId, 50, "pnl-integration-01", 0.25);
  assert.ok(partial.remainingQuantity > 0);
  const partialResponse = await worker.fetch(new Request("https://radar.test/api/pnl/generate", {
    method: "POST",
    headers: authHeaders,
    body: JSON.stringify({ cardType: "trade", tradeType: "PAPER", positionId: buy.positionId, isPublic: true }),
  }), testEnv, requestContext);
  assert.equal(partialResponse.status, 201);
  const partialCard = await partialResponse.json();
  assert.equal(partialCard.positionStatus, "open");
  assert.ok(partialCard.realizedPnlUsd > 0);
  assert.ok(partialCard.unrealizedPnlUsd > 0);
  const publicPartialResponse = await worker.fetch(new Request(`https://radar.test/api/pnl/card/${partialCard.cardId}`), testEnv, requestContext);
  const publicPartialCard = await publicPartialResponse.json();
  assert.equal(publicPartialCard.verification.status, "verified");
  assert.equal(publicPartialCard.verification.tradeCount, 2);

  const closed = await PaperTradingEngine.sell(db, testEnv, buy.positionId, 50, "pnl-integration-01", 1);
  assert.equal(closed.remainingQuantity, 0);
  const closedResponse = await worker.fetch(new Request("https://radar.test/api/pnl/generate", {
    method: "POST",
    headers: authHeaders,
    body: JSON.stringify({ cardType: "trade", tradeType: "PAPER", positionId: buy.positionId, isPublic: true }),
  }), testEnv, requestContext);
  assert.equal(closedResponse.status, 201);
  const closedCard = await closedResponse.json();
  assert.equal(closedCard.positionStatus, "closed");
  assert.equal(closedCard.isPublic, true);
  assert.ok(closedCard.realizedPnlUsd > 0);
  assert.equal(closedCard.unrealizedPnlUsd, 0);
  assert.equal(closedCard.totalPnlUsd, closedCard.realizedPnlUsd);
  assert.ok(closedCard.sellPriceUsd > 0);
  assert.ok(closedCard.details.openedAt);
  assert.ok(closedCard.details.closedAt);

  const publicClosedResponse = await worker.fetch(new Request(`https://radar.test/api/pnl/card/${closedCard.cardId}`), testEnv, requestContext);
  assert.equal(publicClosedResponse.status, 200);
  const publicClosedCard = await publicClosedResponse.json();
  assert.equal(publicClosedCard.details.positionStatus, "closed");
  assert.equal(publicClosedCard.details.source, "paper_trade_ledger");
  assert.equal(publicClosedCard.verification.status, "verified");
  assert.equal(publicClosedCard.verification.tradeCount, 3);

  await db.prepare("UPDATE paper_trades SET quantity=quantity+1 WHERE id=(SELECT id FROM paper_trades WHERE position_id=? AND side='sell' ORDER BY executed_at ASC LIMIT 1)")
    .bind(buy.positionId).run();
  const tamperedResponse = await worker.fetch(new Request(`https://radar.test/api/pnl/card/${closedCard.cardId}`), testEnv, requestContext);
  const tamperedCard = await tamperedResponse.json();
  assert.equal(tamperedCard.verification.status, "mismatch", "public verification detects changed source ledger values");
});




test("token list surfaces PumpPortal SOL market cap and price when USD conversion is unavailable", async () => {
  const db = createDatabase();
  const testEnv = { ...env, DB: db, DASHBOARD_ORIGIN: "*" };
  await insertToken(db, MINT, { symbol: "PUMPSOL", name: "PumpPortal SOL Test" });
  await db.prepare("UPDATE tokens SET metadata_json=? WHERE mint=?")
    .bind(JSON.stringify({ provider: "pumpportal", raw: { marketCapSol: 28.1 } }), MINT).run();
  const observedAt = new Date().toISOString();
  await db.prepare(
    `INSERT INTO token_snapshots
      (id,mint,pair_address,observed_at,price_usd,liquidity_usd,volume_5m_usd,volume_1h_usd,market_cap_usd,market_cap_sol,fdv_usd,momentum_score,txns_5m_json,raw_json)
     VALUES (?,?,?,?,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,'{}',?)`,
  ).bind(
    `snap:pumpportal-sol-fallback:${MINT}`,
    MINT,
    null,
    observedAt,
    JSON.stringify({ source: "pumpportal_bonding_curve", marketCapSol: 28.1, priceSol: 2.81e-8, marketCapUsd: null, priceUsd: null }),
  ).run();

  const worker = (await import("../src/index.ts")).default;
  const response = await worker.fetch(new Request("https://radar.test/api/tokens?limit=10"), testEnv, { waitUntil() {}, passThroughOnException() {} });
  assert.equal(response.status, 200);
  const rows = await response.json();
  const token = rows.find(row => row.mint === MINT);
  assert.ok(token);
  assert.equal(token.market_cap_usd, null);
  assert.equal(token.market_cap_sol, 28.1);
  assert.equal(token.price_sol, 2.81e-8);
  assert.equal(token.market_cap_source, "pumpportal_bonding_curve");

  await db.prepare(
    "INSERT INTO discovery_candidates (mint,first_discovered_at,last_discovered_at,discovery_score,source_count,source_summary_json,status) VALUES (?,?,?,?,?,?,?)",
  ).bind(MINT, observedAt, observedAt, 88, 2, JSON.stringify(["pumpportal", "onchain"]), "candidate").run();
  const discoveryResponse = await worker.fetch(new Request("https://radar.test/api/discovery/candidates?limit=10"), testEnv, { waitUntil() {}, passThroughOnException() {} });
  assert.equal(discoveryResponse.status, 200);
  const candidates = await discoveryResponse.json();
  const candidate = candidates.find(row => row.mint === MINT);
  assert.ok(candidate);
  assert.equal(candidate.market_cap_sol, 28.1);
  assert.equal(candidate.price_sol, 2.81e-8);
  assert.equal(candidate.market_cap_source, "pumpportal_bonding_curve");
  assert.equal(candidate.market_cap_observed_at, observedAt);
});




test("status never advertises live trading while the Worker configuration disables it", async () => {
  const db = createDatabase();
  const testEnv = { ...env, DB: db, LIVE_TRADING_ENABLED: "false" };
  const worker = (await import("../src/index.ts")).default;
  const response = await worker.fetch(new Request("https://radar.test/api/status"), testEnv, { waitUntil() {}, passThroughOnException() {} });
  assert.equal(response.status, 200);
  const status = await response.json();
  assert.equal(status.mode, "simulation");
  assert.equal(status.supportsLiveTrading, false);
  assert.equal(status.liveTradingEnabled, false);
});


test("AI Analyst uses the configured Cloudflare Workers AI binding without an external paid API key", async () => {
  const db = createDatabase();
  let requestedModel = "";
  let requestedMessages = [];
  const AI = {
    async run(model, input) {
      requestedModel = model;
      requestedMessages = input.messages;
      return { response: "The evidence supports a cautious observation, not a trade instruction." };
    },
  };
  const answer = await AiAnalystService.answer({ DB: db, AI, AI_DAILY_REQUEST_LIMIT: "5" }, {
    question: "Summarise the current evidence and unknowns.",
  });
  assert.equal(answer.status, "answered");
  assert.equal(answer.provider, "Cloudflare Workers AI");
  assert.equal(answer.model, "@cf/zai-org/glm-4.7-flash");
  assert.match(answer.answer, /cautious observation/);
  assert.equal(answer.dailyUsage.used, 1);
  assert.equal(answer.dailyUsage.limit, 5);
  assert.equal(requestedModel, "@cf/zai-org/glm-4.7-flash");
  assert.equal(requestedMessages.length, 2);
  assert.match(requestedMessages[0].content, /Do not recommend or execute trades/);
});

test("operational errors are persisted with bounded fields and retrievable metadata", async () => {
  const db = createDatabase();
  await recordOperationalError(db, {
    scope: "api",
    name: "DatabaseError",
    message: "Query failed at https://rpc.example/rpc?api-key=supersecret Authorization: Bearer abc123",
    stack: "DatabaseError: api_key=anothersecret",
    route: "GET /api/status",
    metadata: { requestId: "request-123", stage: "test", token: "hidden-token" },
    occurredAt: "2026-12-30T12:00:00.000Z",
  });
  const rows = await db.prepare(
    "SELECT scope,name,message,stack,route,metadata_json,created_at FROM operational_errors ORDER BY created_at DESC",
  ).all();
  assert.equal(rows.results.length, 1);
  assert.equal(rows.results[0].scope, "api");
  assert.equal(rows.results[0].name, "DatabaseError");
  assert.equal(rows.results[0].route, "GET /api/status");
  assert.doesNotMatch(rows.results[0].message, /supersecret|abc123/);
  assert.doesNotMatch(rows.results[0].stack, /anothersecret/);
  assert.doesNotMatch(rows.results[0].metadata_json, /hidden-token/);
  assert.deepEqual(JSON.parse(rows.results[0].metadata_json), { requestId: "request-123", stage: "test", token: "[redacted]" });
});

test("stale scanner runs are marked failed while recent runs remain active", async () => {
  const db = createDatabase();
  await db.prepare("INSERT INTO scanner_runs (job_name,status,started_at,details_json) VALUES (?,?,?,?)")
    .bind("market-discovery-solana", "running", "2026-12-30T11:00:00.000Z", JSON.stringify({ phase: "started", keep: true })).run();
  await db.prepare("INSERT INTO scanner_runs (job_name,status,started_at,details_json) VALUES (?,?,?,?)")
    .bind("market-discovery-solana", "running", "2026-12-30T11:55:00.000Z", JSON.stringify({ phase: "started" })).run();

  const recovered = await recoverStaleScannerRuns(db, new Date("2026-12-30T12:00:00.000Z"));
  assert.equal(recovered, 1);

  const rows = await db.prepare("SELECT status,finished_at,details_json FROM scanner_runs ORDER BY started_at").all();
  assert.equal(rows.results[0].status, "error");
  assert.equal(rows.results[0].finished_at, "2026-12-30T12:00:00.000Z");
  assert.deepEqual(JSON.parse(rows.results[0].details_json), {
    phase: "stale_recovered",
    keep: true,
    recoveryReason: "run_exceeded_30_minutes",
  });
  assert.equal(rows.results[1].status, "running");
  assert.equal(rows.results[1].finished_at, null);
});

test("scheduled job policy keeps core discovery frequent and staggers expensive work", () => {
  const atFive = getScheduledJobNames(new Date("2026-12-30T12:05:00.000Z"));
  assert.deepEqual(atFive, [
    "pumpportal-stream-start",
    "stale-scanner-run-recovery",
    "market-discovery-solana",
    "social-intelligence-scan",
    "pending-alert-dispatch",
  ]);

  const atFifteen = getScheduledJobNames(new Date("2026-12-30T12:15:00.000Z"));
  assert.ok(atFifteen.includes("multi-source-discovery"));
  assert.ok(atFifteen.includes("direct-pool-discovery"));
  assert.ok(!atFifteen.includes("pool-ohlcv-collection"));

  const atTwenty = getScheduledJobNames(new Date("2026-12-30T12:20:00.000Z"));
  assert.deepEqual(atTwenty, [
    "pumpportal-stream-start",
    "stale-scanner-run-recovery",
    "market-discovery-solana",
    "social-intelligence-scan",
    "pending-alert-dispatch",
    "pool-ohlcv-collection",
  ]);

  const atForty = getScheduledJobNames(new Date("2026-12-30T12:40:00.000Z"));
  assert.ok(atForty.includes("historical-feature-reconstruction"));
  assert.ok(!atForty.includes("pool-ohlcv-collection"));
});
