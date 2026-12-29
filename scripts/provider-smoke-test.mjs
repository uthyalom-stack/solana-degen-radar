const timeoutMs = 12_000;
const results = [];

async function probe(name, url, validate, options = {}) {
  const started = Date.now();
  try {
    const response = await fetch(url, {
      method: options.method || "GET",
      headers: { "accept": "application/json", "user-agent": "SolanaDegenRadar-provider-smoke/1.0", ...(options.headers || {}) },
      body: options.body,
      signal: AbortSignal.timeout(timeoutMs),
    });
    const text = await response.text();
    let payload = null;
    try { payload = text ? JSON.parse(text) : null; } catch {}
    const valid = response.ok && validate(payload, text);
    results.push({
      provider: name,
      status: valid ? "healthy" : response.status === 429 ? "rate_limited" : response.status === 401 || response.status === 403 ? "auth_required_or_denied" : "unavailable",
      httpStatus: response.status,
      latencyMs: Date.now() - started,
      shapeValid: Boolean(valid),
      detail: valid ? "Expected response shape received." : String(payload?.error || payload?.message || text.slice(0, 160) || "Unexpected response."),
    });
  } catch (error) {
    results.push({ provider: name, status: "unavailable", httpStatus: null, latencyMs: Date.now() - started, shapeValid: false, detail: String(error).slice(0, 180) });
  }
}

const usdc = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const sol = "So11111111111111111111111111111111111111112";
const amount = "10000000";

await Promise.all([
  probe("dexscreener", "https://api.dexscreener.com/token-profiles/latest/v1",
    data => Array.isArray(data) && data.some(item => item?.chainId === "solana" && item?.tokenAddress)),
  probe("geckoterminal", "https://api.geckoterminal.com/api/v2/networks/solana/new_pools?page=1",
    data => Array.isArray(data?.data) && data.data.length > 0),
  probe("rugcheck", `https://api.rugcheck.xyz/v1/tokens/${usdc}/report`,
    data => data?.mint === usdc && typeof data === "object"),
  probe("solana_rpc", process.env.HELIUS_API_KEY
    ? `https://mainnet.helius-rpc.com/?api-key=${process.env.HELIUS_API_KEY}`
    : "https://solana-rpc.publicnode.com",
    data => data?.result === "ok",
    { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getHealth" }) }),
  probe("jupiter_quote", `https://api.jup.ag/swap/v1/quote?inputMint=${sol}&outputMint=${usdc}&amount=${amount}&slippageBps=50`,
    data => typeof data?.outAmount === "string" && Number(data.outAmount) > 0,
    { headers: process.env.JUPITER_API_KEY ? { "x-api-key": process.env.JUPITER_API_KEY } : {} }),
  probe("reddit", "https://www.reddit.com/r/solana/new.json?limit=1",
    data => Array.isArray(data?.data?.children)),
  probe("rss_decrypt", "https://decrypt.co/feed",
    (_data, body) => /<rss|<feed/i.test(body)),
]);

if (process.env.TELEGRAM_BOT_TOKEN) {
  await probe("telegram_bot_auth", `https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN}/getMe`,
    data => data?.ok === true && Boolean(data?.result?.id));
} else {
  results.push({ provider: "telegram_bot_auth", status: "disabled", detail: "TELEGRAM_BOT_TOKEN is not available to this smoke-test environment." });
}

if (process.env.PUMPPORTAL_API_KEY && typeof WebSocket !== "undefined") {
  const wsResult = await new Promise(resolve => {
    const started = Date.now();
    let settled = false;
    const finish = value => {
      if (settled) return;
      settled = true;
      try { socket?.close(); } catch {}
      resolve(value);
    };
    let socket;
    const timer = setTimeout(() => finish({
      provider: "pumpportal_websocket",
      status: "timeout",
      latencyMs: Date.now() - started,
      detail: "WebSocket handshake did not complete within 8 seconds.",
    }), 8_000);
    try {
      socket = new WebSocket(`wss://pumpportal.fun/api/data?api-key=${process.env.PUMPPORTAL_API_KEY}`);
      socket.addEventListener("open", () => {
        clearTimeout(timer);
        socket.send(JSON.stringify({ method: "subscribeNewToken" }));
        finish({ provider: "pumpportal_websocket", status: "healthy", latencyMs: Date.now() - started, detail: "Authenticated WebSocket handshake and free new-token subscription accepted." });
      });
      socket.addEventListener("error", () => { clearTimeout(timer); finish({ provider: "pumpportal_websocket", status: "unavailable", latencyMs: Date.now() - started, detail: "WebSocket handshake failed; key validity or provider availability could not be established." }); });
    } catch (error) {
      clearTimeout(timer);
      finish({ provider: "pumpportal_websocket", status: "unavailable", latencyMs: Date.now() - started, detail: String(error).slice(0, 160) });
    }
  });
  results.push(wsResult);
} else {
  results.push({ provider: "pumpportal_websocket", status: "disabled", detail: "PUMPPORTAL_API_KEY is not available to this smoke-test environment." });
}

if (process.env.X_BEARER_TOKEN) {
  results.push({ provider: "x_api", status: "credential_present_not_tested", detail: "X_BEARER_TOKEN is present, but no paid/restricted X API request is made by this smoke test." });
} else {
  results.push({ provider: "x_api", status: "disabled", detail: "X_BEARER_TOKEN is not available to this smoke-test environment." });
}

const report = {
  generatedAt: new Date().toISOString(),
  environment: "GitHub Actions provider smoke test; not the deployed Worker runtime",
  results,
  summary: {
    healthy: results.filter(item => item.status === "healthy").length,
    degraded: results.filter(item => ["rate_limited", "auth_required_or_denied", "timeout"].includes(item.status)).length,
    unavailableOrDisabled: results.filter(item => ["unavailable", "disabled"].includes(item.status)).length,
  },
  caveat: "Public endpoint responses do not prove that the Worker is deployed, D1 is migrated, or Cloudflare Worker secrets are configured. Credentialed X/TikTok and webhook ingestion require separate runtime verification.",
};
console.log(JSON.stringify(report, null, 2));
if (process.env.GITHUB_STEP_SUMMARY) {
  const lines = [
    "## Provider smoke test",
    "",
    "| Provider | Status | HTTP | Latency |",
    "|---|---|---:|---:|",
    ...results.map(item => `| ${item.provider} | ${item.status} | ${item.httpStatus ?? "—"} | ${item.latencyMs ?? "—"} ms |`),
    "",
    report.caveat,
  ];
  await (await import("node:fs/promises")).appendFile(process.env.GITHUB_STEP_SUMMARY, lines.join("\n") + "\n");
}
