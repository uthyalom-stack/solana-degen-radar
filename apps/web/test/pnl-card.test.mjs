import test from "node:test";
import assert from "node:assert/strict";
import { buildPnlCardSvg } from "../src/lib/pnl-card.ts";

test("share card includes token image and all required PnL fields", () => {
  const svg = buildPnlCardSvg({
    cardId: "pnl-test-01",
    tradeType: "PAPER",
    symbol: "DEGEN",
    name: "Degen Token",
    mint: "11111111111111111111111111111111",
    imageDataUrl: "data:image/png;base64,aGVsbG8=",
    investedUsd: 100,
    realizedPnlUsd: 7.25,
    unrealizedPnlUsd: 2.5,
    totalPnlUsd: 9.75,
    positionStatus: "open",
    currentPriceUsd: 0.0012,
    currentValueUsd: 82.5,
    marketCapUsd: 250000,
    roiPct: 9.75,
    buyPriceUsd: 0.001,
    quantity: 68750,
    openedAt: "2027-01-01T10:00:00.000Z",
    currentObservedAt: "2027-01-01T11:00:00.000Z",
  });
  assert.match(svg, /data:image\/png;base64,aGVsbG8=/);
  assert.match(svg, /REALIZED PNL/);
  assert.match(svg, /UNREALIZED PNL/);
  assert.match(svg, /TOTAL PNL/);
  assert.match(svg, /MARKET CAP/);
  assert.match(svg, /ENTRY PRICE/);
  assert.match(svg, /CURRENT PRICE/);
  assert.match(svg, /REMAINING QUANTITY/);
});

test("share card escapes untrusted token names and mint values", () => {
  const svg = buildPnlCardSvg({
    cardId: "pnl-safe",
    tradeType: "PAPER",
    symbol: "<script>",
    name: "Token & Friends",
    mint: "mint<invalid>",
    investedUsd: 10,
    realizedPnlUsd: 0,
    unrealizedPnlUsd: 1,
    totalPnlUsd: 1,
    positionStatus: "closed",
    roiPct: 10,
  });
  assert.doesNotMatch(svg, /<script>/);
  assert.match(svg, /&lt;script&gt;/);
  assert.match(svg, /Token &amp; Friends/);
});
