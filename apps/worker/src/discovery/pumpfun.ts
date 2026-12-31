import type { Env, Pair } from "../types.ts";
import type { LaunchpadType, ProviderHealth } from "@radar/shared";

export class PumpFunDiscovery {
  static identifyLaunchpad(pair?: Pair | null, tokenSource?: string): LaunchpadType {
    if (!pair && tokenSource === "pumpportal") return "pumpfun";
    if (!pair) return "unknown";

    const dexId = (pair.dexId || "").toLowerCase();
    const url = (pair.url || "").toLowerCase();

    if (dexId.includes("pump") || url.includes("pump.fun") || tokenSource === "pumpportal") {
      return "pumpfun";
    }
    if (dexId.includes("raydium")) {
      return "raydium";
    }
    if (dexId.includes("meteora")) {
      return "meteora";
    }
    if (dexId.includes("orca")) {
      return "orca";
    }
    if (dexId.includes("moonshot") || url.includes("moonshot")) {
      return "moonshot";
    }
    return "unknown";
  }

  static async getRecentPumpPortalLaunches(db: D1Database, limit = 50): Promise<string[]> {
    // observed_at is stored as an ISO-8601 UTC string. Comparing it directly
    // keeps the existing observed_at index usable; wrapping it in julianday()
    // forced a full scan of the high-volume PumpPortal event table.
    const cutoff = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
    const eventLimit = Math.max(200, Math.min(2_000, limit * 20));
    const rows = await db
      .prepare(
        `SELECT e.mint FROM pumpportal_events e
         WHERE e.observed_at >= ?
           AND NOT EXISTS (SELECT 1 FROM tokens t WHERE t.mint=e.mint)
         ORDER BY e.observed_at DESC LIMIT ?`
      )
      .bind(cutoff, eventLimit)
      .all<{ mint: string }>();

    const unique: string[] = [];
    const seen = new Set<string>();
    for (const row of rows.results || []) {
      if (!row.mint || seen.has(row.mint)) continue;
      seen.add(row.mint);
      unique.push(row.mint);
      if (unique.length >= limit) break;
    }
    return unique;
  }

  static async checkPumpPortalHealth(env: Env): Promise<ProviderHealth> {
    try {
      const stub = env.PUMPPORTAL_STREAM.get(env.PUMPPORTAL_STREAM.idFromName("pumpportal-new-token-stream"));
      const res = await stub.fetch("https://pumpportal.internal/status");
      const status: any = await res.json().catch(() => ({}));

      return {
        providerId: "pumpportal",
        name: "PumpPortal WebSocket Stream",
        category: "market",
        status: status.state === "connected" ? "healthy" : status.state === "connecting" ? "degraded" : "unavailable",
        lastCheckedAt: new Date().toISOString(),
        details: { ...status, subscription: "new-token + migration only", pricing: "free feed; no trade stream subscriptions" },
      };
    } catch (e) {
      return {
        providerId: "pumpportal",
        name: "PumpPortal WebSocket Stream",
        category: "market",
        status: "unavailable",
        lastCheckedAt: new Date().toISOString(),
        details: { error: String(e) },
      };
    }
  }
}
