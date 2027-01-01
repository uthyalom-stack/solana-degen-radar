import test from "node:test";
import assert from "node:assert/strict";
import { filterTransactionsForWallet } from "../src/lib/wallet-scope.ts";

test("wallet history includes only exact records for the selected address", () => {
  const rows = [
    { signature: "a", walletAddress: "WalletA" },
    { signature: "b", walletAddress: "walletb" },
    { signature: "c", walletAddress: "walletA " },
    { signature: "d", walletAddress: null },
  ];
  assert.deepEqual(filterTransactionsForWallet(rows, "walletA").map(row => row.signature), ["a", "c"]);
});

test("wallet history is empty without an active selected account", () => {
  const rows = [{ signature: "a", walletAddress: "WalletA" }];
  assert.deepEqual(filterTransactionsForWallet(rows, null), []);
  assert.deepEqual(filterTransactionsForWallet(rows, ""), []);
});
