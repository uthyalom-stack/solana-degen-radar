import test from "node:test";
import assert from "node:assert/strict";
import { getInjectedSolanaWallets, getSolanaAddress, removeWalletListener } from "../src/lib/solana-wallet-provider.ts";

const address = "11111111111111111111111111111111";
test("discovers only distinct supported wallets injected in this session", () => {
  const phantom = { isPhantom: true, connect: async () => ({ publicKey: { toString: () => address } }) };
  const solflare = { isSolflare: true, connect: async () => ({ publicKey: { toString: () => address } }) };
  const found = getInjectedSolanaWallets({ phantom: { solana: phantom }, solflare, solana: phantom });
  assert.deepEqual(found.map(wallet => wallet.id), ["phantom", "solflare"]);
});

test("does not expose unknown generic providers or stale stored accounts", () => {
  const unknown = { connect: async () => ({ publicKey: { toString: () => address } }) };
  assert.deepEqual(getInjectedSolanaWallets({ solana: unknown }), []);
  assert.deepEqual(getInjectedSolanaWallets(null), []);
});

test("validates active Solana public keys and ignores missing accounts", () => {
  assert.equal(getSolanaAddress(address), address);
  assert.equal(getSolanaAddress({ toString: () => address }), address);
  assert.equal(getSolanaAddress(null), null);
  assert.equal(getSolanaAddress("not-a-wallet"), null);
});

test("removes a wallet event listener exactly once using the supported API", () => {
  let removed = 0;
  const handler = () => {};
  removeWalletListener({ connect: async () => {}, removeListener: () => removed++, off: () => removed++ }, "accountChanged", handler);
  assert.equal(removed, 1);
});
