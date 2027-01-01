import { chromium } from "playwright";
import { spawn } from "node:child_process";

const port = Number(process.env.PORT || 3187);
const origin = `http://127.0.0.1:${port}`;
const server = spawn("npm", ["run", "start", "--workspace", "@radar/web", "--", "--hostname", "127.0.0.1", "--port", String(port)], {
  stdio: "ignore",
  env: { ...process.env, PORT: String(port) },
});

let browser;
try {
  let ready = false;
  for (let attempt = 0; attempt < 60; attempt++) {
    try {
      const response = await fetch(origin);
      if (response.ok) { ready = true; break; }
    } catch {}
    await new Promise(resolve => setTimeout(resolve, 1000));
  }
  if (!ready) throw new Error("Next.js server did not become ready");

  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext();
  const page = await context.newPage();
  const walletA = "11111111111111111111111111111111";
  const walletB = "So11111111111111111111111111111111111111112";

  await page.addInitScript(({ initialAddress }) => {
    const handlers = new Map();
    let address = initialAddress;
    let removed = 0;
    const key = value => ({ toString: () => value });
    const provider = {
      isPhantom: true,
      get publicKey() { return key(address); },
      connect: async () => ({ publicKey: key(address) }),
      disconnect: async () => {},
      on: (event, handler) => {
        const list = handlers.get(event) || [];
        list.push(handler);
        handlers.set(event, list);
      },
      off: (event, handler) => {
        const list = handlers.get(event) || [];
        handlers.set(event, list.filter(item => item !== handler));
        removed++;
      },
      removeListener: (event, handler) => {
        const list = handlers.get(event) || [];
        handlers.set(event, list.filter(item => item !== handler));
        removed++;
      },
    };
    window.phantom = { solana: provider };
    const solflareProvider = {
      isSolflare: true,
      get publicKey() { return key(address); },
      connect: async () => ({ publicKey: key(address) }),
      disconnect: async () => {},
      on: provider.on,
      off: provider.off,
      removeListener: provider.removeListener,
    };
    window.solflare = solflareProvider;
    window.__changePhantomAccount = next => {
      address = next;
      for (const handler of handlers.get("accountChanged") || []) handler(key(next));
    };
    window.__phantomListenerRemovals = () => removed;
  }, { initialAddress: walletA });

  await page.route("**/api/**", async route => {
    const url = new URL(route.request().url());
    let body = {};
    if (url.pathname === "/api/status") {
      body = {
        mode: "simulation", supportsLiveTrading: false, walletSupported: "phantom",
        counts: { tokens: 0, narratives: 0, alertsToday: 0, openPositions: 0 },
        portfolio: { cash_balance: 100, starting_balance: 100, total_equity_usd: 100 },
        tokens: [], recentRuns: [], providers: {},
      };
    } else if (url.pathname === "/api/portfolio") {
      body = { cash_balance: 100, starting_balance: 100, total_equity_usd: 100, unrealized_pnl_usd: 0, realized_pnl_usd: 0, win_rate_pct: 0, total_trades: 0, winning_trades: 0, losing_trades: 0, positions: [], trades: [] };
    } else if (url.pathname === "/api/paper/sessions") body = [];
    else if (url.pathname === "/api/activity/record") body = { ok: true };
    else body = [];
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
  });

  await page.route("https://solana-rpc.publicnode.com/**", async route => {
    const request = route.request().postDataJSON();
    let result;
    if (request.method === "getBalance") {
      const address = request.params[0];
      if (address === walletA) await new Promise(resolve => setTimeout(resolve, 350));
      result = { context: { slot: 1 }, value: address === walletA ? 9_000_000_000 : 2_000_000_000 };
    } else if (request.method === "getTokenAccountsByOwner") {
      const owner = request.params[0];
      const tokenProgram = request.params[1].programId;
      const tokenMint = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
      const tokenAccount = tokenProgram === tokenMint ? [{ account: { data: { parsed: { info: {
        mint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
        tokenAmount: { amount: owner === walletA ? "5000000" : "123450000", decimals: 6 },
      } } } } }] : [];
      result = { context: { slot: 1 }, value: tokenAccount };
    } else {
      result = null;
    }
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ jsonrpc: "2.0", id: request.id, result }) });
  });

  await page.goto(origin, { waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: /Live Mode/ }).click();
  await page.getByRole("button", { name: /Wallet & Live Swaps/ }).click();
  await page.getByRole("button", { name: "Connect Phantom" }).first().click();
  await page.getByRole("button", { name: "Disconnect" }).waitFor({ timeout: 10_000 });

  // Change the account while the first wallet's RPC balance request is still pending.
  await page.evaluate(next => window.__changePhantomAccount(next), walletB);
  await page.getByText("2.000 SOL", { exact: true }).waitFor({ timeout: 10_000 });
  await page.getByText(/123\.45/).waitFor({ timeout: 10_000 });
  await page.waitForTimeout(500);
  if (await page.getByText("9.000 SOL", { exact: true }).count()) {
    throw new Error("A stale balance response from the previous Phantom account overwrote the active wallet balance");
  }

  await page.getByRole("button", { name: "Disconnect" }).click();
  await page.getByRole("button", { name: "Connect Phantom" }).first().waitFor({ timeout: 5_000 });
  const removals = await page.evaluate(() => window.__phantomListenerRemovals());
  if (removals < 1) throw new Error("Phantom accountChanged listener was not removed on disconnect");

  await page.getByRole("button", { name: "Connect Solflare" }).first().click();
  await page.getByText(/Solflare · 2\.000 SOL/).waitFor({ timeout: 10_000 });
  await page.getByRole("button", { name: "Disconnect" }).click();

  console.log("PASS: Phantom and Solflare connect, account switching, stale balance rejection and listener cleanup");
} finally {
  if (browser) await browser.close();
  server.kill("SIGTERM");
}
