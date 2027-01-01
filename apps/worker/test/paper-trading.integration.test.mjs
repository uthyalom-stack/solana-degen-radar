import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { PaperTradingEngine } from "../src/paper-trading.ts";
import { LiveSwapService } from "../src/trading/live-swap-service.ts";

const MIGRATIONS_DIR = new URL("../../../migrations/", import.meta.url);
const MINT = "7GCihgDB8fe6KNjn2MYtkzZcRjQy3t9GHdC8uHYmW2hr";

function normalize(params) {
  return params.map(value => value === undefined || value === null ? null : typeof value === "boolean" ? (value ? 1 : 0) : value);
}
class Statement {
  constructor(db, sql, params = []) { this.db = db; this.sql = sql; this.params = params; }
  bind(...params) { return new Statement(this.db, this.sql, params); }
  async first() {
    const row = this.db.prepare(this.sql).get(...normalize(this.params));
    return row ? { ...row } : null;
  }
  async all() {
    return { results: this.db.prepare(this.sql).all(...normalize(this.params)).map(row => ({ ...row })), success: true, meta: {} };
  }
  async run() {
    const result = this.db.prepare(this.sql).run(...normalize(this.params));
    return { success: true, meta: { changes: Number(result.changes || 0) } };
  }
}
class TestD1 {
  constructor(db) { this.db = db; }
  prepare(sql) { return new Statement(this.db, sql); }
  async batch(statements) {
    this.db.exec("BEGIN");
    try {
      const results = [];
      for (const statement of statements) {
        const result = this.db.prepare(statement.sql).run(...normalize(statement.params));
        results.push({ success: true, meta: { changes: Number(result.changes || 0) } });
      }
      this.db.exec("COMMIT");
      return results;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }
}
function createDatabase() {
  const raw = new DatabaseSync(":memory:");
  raw.exec("PRAGMA foreign_keys = ON");
  for (const file of readdirSync(MIGRATIONS_DIR).filter(name => name.endsWith(".sql")).sort()) {
    raw.exec(readFileSync(new URL(file, MIGRATIONS_DIR), "utf8"));
  }
  return new TestD1(raw);
}
async function seedToken(db, price = 0.5, observedAt = new Date().toISOString()) {
  await db.prepare(`INSERT INTO tokens (mint,name,symbol,decimals,first_seen_at,source)
    VALUES (?,?,?,?,?,?)`).bind(MINT, "Paper Test Token", "PTT", 6, new Date().toISOString(), "test").run();
  await db.prepare(`INSERT INTO token_snapshots (id,mint,pair_address,observed_at,price_usd,liquidity_usd,volume_1h_usd,raw_json)
    VALUES (?,?,?,?,?,?,?,?)`).bind("snapshot-"+Date.now(), MINT, "test-pair", observedAt, price, 100_000, 50_000, "{}").run();
}
const env = { PAPER_STARTING_BALANCE: "1000", PAPER_FEE_BPS: "10", PAPER_MAX_PRICE_AGE_MINUTES: "30" };

test("Paper trading buy, repeated partial sells and full close reconcile balances, fees and PnL", async () => {
  const db = createDatabase();
  await seedToken(db, 0.5, new Date(Date.now() - 10_000).toISOString());
  await PaperTradingEngine.createSession(db, env, "phase7-test", 1000, "Phase 7 test");

  const buy = await PaperTradingEngine.buy(db, env, MINT, 100, 50, "phase7-test");
  assert.ok(buy.quantity > 0);
  assert.equal(buy.notionalUsd, 100);
  assert.ok(buy.feeUsd > 0);

  let portfolio = await PaperTradingEngine.getPortfolio(db, env, "phase7-test");
  assert.equal(portfolio.cash_balance, 900);
  assert.equal(portfolio.positions.length, 1);
  assert.equal(portfolio.positions[0].entry_value_usd, 100);
  assert.equal(portfolio.positions[0].quantity, buy.quantity);

  await db.prepare("INSERT INTO token_snapshots (id,mint,pair_address,observed_at,price_usd,liquidity_usd,volume_1h_usd,raw_json) VALUES (?,?,?,?,?,?,?,?)")
    .bind("snapshot-up", MINT, "test-pair", new Date(Date.now()-5_000).toISOString(), 0.75, 100_000, 60_000, "{}").run();
  const first = await PaperTradingEngine.sell(db, env, buy.positionId, 50, "phase7-test", 0.25);
  assert.ok(first.realizedPnlUsd > 0);
  assert.ok(first.remainingQuantity > 0);
  const afterPartial = await PaperTradingEngine.getPortfolio(db, env, "phase7-test");
  assert.equal(afterPartial.positions[0].status, "open");
  assert.equal(afterPartial.win_rate_pct, 0, "partial exits do not count as completed winning positions");

  await db.prepare("INSERT INTO token_snapshots (id,mint,pair_address,observed_at,price_usd,liquidity_usd,volume_1h_usd,raw_json) VALUES (?,?,?,?,?,?,?,?)")
    .bind("snapshot-up-2", MINT, "test-pair", new Date(Date.now()-1_000).toISOString(), 0.6, 100_000, 60_000, "{}").run();
  const second = await PaperTradingEngine.sell(db, env, buy.positionId, 50, "phase7-test", 0.5);
  assert.ok(second.remainingQuantity > 0);
  const final = await PaperTradingEngine.sell(db, env, buy.positionId, 50, "phase7-test", 1);
  assert.equal(final.remainingQuantity, 0);

  portfolio = await PaperTradingEngine.getPortfolio(db, env, "phase7-test");
  const position = portfolio.positions[0];
  assert.equal(position.status, "closed");
  assert.equal(position.quantity, 0);
  assert.equal(position.entry_value_usd, 0);
  assert.equal(portfolio.trades.length, 4);
  assert.equal(portfolio.total_trades, 4);
  assert.ok(position.fees_usd > buy.feeUsd, "position fee ledger includes buy and every sell fee");
  const ledgerRealized = portfolio.trades.filter(trade => trade.side === "sell").reduce((sum, trade) => {
    const matching = trade.position_id === position.id;
    return sum + (matching ? Number(trade.notional_usd) - Number(trade.fees_usd) : 0);
  }, 0);
  assert.ok(Number.isFinite(position.realized_pnl_usd));
  assert.ok(position.realized_pnl_usd < ledgerRealized, "realized PnL subtracts the allocated entry cost basis as well as sell fees");
  await assert.rejects(PaperTradingEngine.sell(db, env, buy.positionId, 50, "phase7-test", 1), /not found or already closed/);
});

test("Paper portfolio marks missing and stale prices unavailable instead of inventing a valuation", async () => {
  const db = createDatabase();
  await seedToken(db, 0.5);
  await PaperTradingEngine.createSession(db, env, "stale-test", 1000, "Stale test");
  const buy = await PaperTradingEngine.buy(db, env, MINT, 100, 50, "stale-test");
  await db.prepare("UPDATE token_snapshots SET observed_at=?, price_usd=? WHERE mint=?")
    .bind(new Date(Date.now() - 60 * 60_000).toISOString(), 0.9, MINT).run();
  const portfolio = await PaperTradingEngine.getPortfolio(db, env, "stale-test");
  assert.equal(portfolio.equity_status, "partial");
  assert.equal(portfolio.data_quality.stalePricePositions, 1);
  assert.equal(portfolio.positions[0].price_status, "stale");
  assert.equal(portfolio.positions[0].current_value_usd, null);
  assert.equal(portfolio.positions[0].unrealized_pnl_usd, null);
  assert.equal(portfolio.positions[0].id, buy.positionId);
});


test("Live transaction records are idempotent, wallet-bound and expire only after blockhash validity ends", async () => {
  const db = createDatabase();
  const signature = "5".repeat(64);
  const walletAddress = "11111111111111111111111111111111";
  const otherWallet = "SysvarRent111111111111111111111111111111111";
  const tx = {
    signature, walletAddress,
    inputMint: "So11111111111111111111111111111111111111112",
    outputMint: MINT,
    inputAmount: 0.1, outputAmount: 250,
    slippageBps: 50, lastValidBlockHeight: 100,
    priorityFeeLamports: 12_000,
  };
  await LiveSwapService.recordSubmittedTransaction(db, tx);
  await LiveSwapService.recordSubmittedTransaction(db, tx);
  await assert.rejects(
    LiveSwapService.recordSubmittedTransaction(db, { ...tx, walletAddress: otherWallet }),
    /different wallet/,
  );
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async (_input, init) => {
    calls += 1;
    const body = JSON.parse(init.body);
    if (body.method === "getSignatureStatuses") {
      return new Response(JSON.stringify({ result: { value: [null] } }), { status: 200 });
    }
    if (body.method === "getBlockHeight") {
      return new Response(JSON.stringify({ result: 101 }), { status: 200 });
    }
    throw new Error("Unexpected RPC method " + body.method);
  };
  try {
    const status = await LiveSwapService.checkTransactionStatus(db, { SOLANA_RPC_URL: "https://rpc.example" }, signature);
    assert.equal(status.status, "expired");
    assert.equal(calls, 2);
    const history = await LiveSwapService.getTransactionHistory(db, walletAddress);
    assert.equal(history.length, 1);
    assert.equal(history[0].status, "expired");
    assert.equal(history[0].priorityFeeLamports, 12_000);
    assert.equal(await LiveSwapService.getTransactionHistory(db, otherWallet).then(rows => rows.length), 0);
  } finally {
    globalThis.fetch = originalFetch;
  }
});


test("Confirmed live transactions persist actual network fee and slot metadata", async () => {
  const db = createDatabase();
  const signature = "6".repeat(64);
  const walletAddress = "11111111111111111111111111111111";
  await LiveSwapService.recordSubmittedTransaction(db, {
    signature, walletAddress,
    inputMint: "So11111111111111111111111111111111111111112",
    outputMint: MINT, inputAmount: 0.2, outputAmount: 500,
    slippageBps: 40, lastValidBlockHeight: 500, priorityFeeLamports: 15_000,
  });
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (_input, init) => {
    const body = JSON.parse(init.body);
    if (body.method === "getSignatureStatuses") {
      return new Response(JSON.stringify({ result: { value: [{ err: null, slot: 480, confirmations: 1, confirmationStatus: "confirmed" }] } }), { status: 200 });
    }
    if (body.method === "getTransaction") {
      return new Response(JSON.stringify({ result: { slot: 480, meta: { fee: 20_000 } } }), { status: 200 });
    }
    throw new Error("Unexpected RPC method " + body.method);
  };
  try {
    const status = await LiveSwapService.checkTransactionStatus(db, { SOLANA_RPC_URL: "https://rpc.example" }, signature);
    assert.equal(status.status, "confirmed");
    const [record] = await LiveSwapService.getTransactionHistory(db, walletAddress);
    assert.equal(record.networkFeeLamports, 20_000);
    assert.equal(record.priorityFeeLamports, 15_000);
    assert.equal(record.confirmedSlot, 480);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
