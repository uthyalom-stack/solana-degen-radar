import test from "node:test";
import assert from "node:assert/strict";
import { WalletOperationGuard } from "../src/lib/wallet-operation-guard.ts";

test("wallet operation guard invalidates pending reads after account changes", () => {
  const guard = new WalletOperationGuard();
  const generation = guard.generation;
  assert.equal(guard.isCurrent(generation), true);
  guard.invalidate();
  assert.equal(guard.isCurrent(generation), false);
  assert.equal(guard.isCurrent(guard.generation), true);
});

test("wallet signer token is invalidated even if account switches away and back", () => {
  const guard = new WalletOperationGuard();
  const operation = guard.captureSigner("WalletA");
  assert.equal(guard.isSignerCurrent(operation, "WalletA"), true);
  guard.invalidate();
  assert.equal(guard.isSignerCurrent(operation, "WalletA"), false);
  assert.equal(guard.isSignerCurrent(operation, "WalletB"), false);
});

test("wallet signer token rejects mismatched active signer and disconnect", () => {
  const guard = new WalletOperationGuard();
  const operation = guard.captureSigner("WalletA");
  assert.equal(guard.isSignerCurrent(operation, "WalletB"), false);
  assert.equal(guard.isSignerCurrent(operation, null), false);
  assert.throws(() => guard.captureSigner(""), /Invalid wallet signer address/);
});


test("wallet signer lock stays held across account invalidation until signing operation settles", () => {
  const guard = new WalletOperationGuard();
  assert.equal(guard.beginSigning(), true);
  assert.equal(guard.beginSigning(), false);
  guard.invalidate();
  assert.equal(guard.isSigning, true);
  assert.equal(guard.beginSigning(), false);
  guard.endSigning();
  assert.equal(guard.isSigning, false);
  assert.equal(guard.beginSigning(), true);
  guard.endSigning();
});
