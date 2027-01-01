import test from "node:test";
import assert from "node:assert/strict";
import { digestPaperPnlLedger, normalizePaperPnlLedger, verifyPaperPnlLedger } from "../src/pnl-verification.ts";

const buy = {
  id: "buy-1", side: "buy", executed_at: "2027-01-01T10:00:00.000Z",
  simulated_price_usd: 0.001, quantity: 100000, notional_usd: 100,
  fees_usd: 0.1, slippage_bps: 50,
};
const partialSell = {
  id: "sell-1", side: "sell", executed_at: "2027-01-01T11:00:00.000Z",
  simulated_price_usd: 0.0012, quantity: 25000, notional_usd: 30,
  fees_usd: 0.03, slippage_bps: 40,
};
const finalSell = {
  id: "sell-2", side: "sell", executed_at: "2027-01-01T12:00:00.000Z",
  simulated_price_usd: 0.0015, quantity: 75000, notional_usd: 112.5,
  fees_usd: 0.1125, slippage_bps: 40,
};

test("paper PnL ledger digest verifies open position with buy only", async () => {
  const rows = [buy];
  const digest = await digestPaperPnlLedger("position-open", rows);
  const result = await verifyPaperPnlLedger("position-open", rows, digest, ["buy-1"]);
  assert.equal(result.status, "verified");
  assert.equal(result.trades.length, 1);
});

test("paper PnL ledger digest verifies a position after partial sell", async () => {
  const rows = [buy, partialSell];
  const digest = await digestPaperPnlLedger("position-partial", rows);
  const result = await verifyPaperPnlLedger("position-partial", rows, digest, ["buy-1", "sell-1"]);
  assert.equal(result.status, "verified");
  assert.deepEqual(result.trades.map(row => row.side), ["buy", "sell"]);
});

test("paper PnL ledger digest verifies a fully closed position with multiple sells", async () => {
  const rows = [buy, partialSell, finalSell];
  const digest = await digestPaperPnlLedger("position-closed", rows);
  const result = await verifyPaperPnlLedger("position-closed", rows, digest, ["buy-1", "sell-1", "sell-2"]);
  assert.equal(result.status, "verified");
  assert.equal(result.trades.length, 3);
});

test("paper PnL ledger verification detects changed, missing and reordered records", async () => {
  const rows = [buy, partialSell, finalSell];
  const digest = await digestPaperPnlLedger("position-closed", rows);
  const reordered = await verifyPaperPnlLedger("position-closed", [...rows].reverse(), digest, ["buy-1", "sell-1", "sell-2"]);
  assert.equal(reordered.status, "verified", "ledger ordering is canonical");
  const changed = await verifyPaperPnlLedger("position-closed", [buy, { ...partialSell, quantity: 25001 }, finalSell], digest, ["buy-1", "sell-1", "sell-2"]);
  assert.equal(changed.status, "mismatch");
  const missing = await verifyPaperPnlLedger("position-closed", [buy, partialSell], digest, ["buy-1", "sell-1", "sell-2"]);
  assert.equal(missing.status, "mismatch");
  const alteredIds = await verifyPaperPnlLedger("position-closed", rows, digest, ["buy-1", "sell-1", "other"]);
  assert.equal(alteredIds.status, "mismatch");
});

test("ledger normalization preserves fee and price precision", () => {
  const rows = normalizePaperPnlLedger([partialSell, buy]);
  assert.equal(rows[0].id, "buy-1");
  assert.equal(rows[1].fees_usd, 0.03);
  assert.equal(rows[1].simulated_price_usd, 0.0012);
});
