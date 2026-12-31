interface PumpPortalEnv {
  DB: D1Database;
  PUMPPORTAL_API_KEY?: string;
}

const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json; charset=utf-8" } });

export function getPumpPortalEventId(event: {
  mint: string;
  txType?: unknown;
  type?: unknown;
  signature?: unknown;
  txHash?: unknown;
}): string {
  const eventType = String(event.txType || event.type || "unknown").slice(0, 40);
  const sourceId = event.signature || event.txHash;
  return String(sourceId || `pumpportal:${event.mint}:${eventType}`).slice(0, 200);
}

type StreamStatus = {
  state: "connected" | "connecting" | "disconnected" | "error";
  connectedAt?: string;
  lastMessageAt?: string;
  receivedEvents?: number;
  lastError?: string;
};

/**
 * PumpPortal stream bridge. New-token and migration subscriptions are free and
 * work without an API key. This Worker deliberately never subscribes to metered
 * token/account trade streams or trading endpoints.
 */
export class PumpPortalStream {
  private socket?: WebSocket;

  private readonly state: DurableObjectState;
  private readonly env: PumpPortalEnv;

  constructor(state: DurableObjectState, env: PumpPortalEnv) {
    this.state = state;
    this.env = env;
  }

  async fetch(request: Request): Promise<Response> {
    const path = new URL(request.url).pathname;
    if (path === "/status") return json(await this.state.storage.get<StreamStatus>("status") ?? { state: "disconnected", lastError: "Waiting for the scheduled Worker to start the free launch feed" });
    if (path !== "/start" || request.method !== "POST") return new Response("Not found", { status: 404 });
    await this.connect();
    return json({ state: this.socket?.readyState === WebSocket.OPEN ? "connected" : "connecting" });
  }

  async alarm(): Promise<void> {
    try {
      await this.connect();
    } catch (error) {
      await this.state.storage.put("status", { state: "error", lastError: String(error) } satisfies StreamStatus);
      await this.state.storage.setAlarm(Date.now() + 60_000);
    }
  }

  private async connect(): Promise<void> {
    if (this.socket && (this.socket.readyState === WebSocket.OPEN || this.socket.readyState === WebSocket.CONNECTING)) {
      await this.state.storage.setAlarm(Date.now() + 10 * 60_000);
      return;
    }

    await this.state.storage.put("status", { state: "connecting" } satisfies StreamStatus);
    const url = this.env.PUMPPORTAL_API_KEY
      ? `wss://pumpportal.fun/api/data?api-key=${encodeURIComponent(this.env.PUMPPORTAL_API_KEY)}`
      : "wss://pumpportal.fun/api/data";
    const socket = new WebSocket(url);
    this.socket = socket;

    socket.addEventListener("open", () => {
      // Only new-token and migration events are subscribed. No trade stream is enabled.
      socket.send(JSON.stringify({ method: "subscribeNewToken" }));
      socket.send(JSON.stringify({ method: "subscribeMigration" }));
      this.state.waitUntil(this.state.storage.put("status", { state: "connected", connectedAt: new Date().toISOString(), receivedEvents: 0 } satisfies StreamStatus));
      this.state.waitUntil(this.state.storage.setAlarm(Date.now() + 10 * 60_000));
    });

    socket.addEventListener("message", event => {
      this.state.waitUntil(this.handleMessage(event.data));
    });

    socket.addEventListener("close", event => {
      this.socket = undefined;
      this.state.waitUntil(this.state.storage.put("status", { state: "disconnected", lastError: `WebSocket closed (${event.code})` } satisfies StreamStatus));
      this.state.waitUntil(this.state.storage.setAlarm(Date.now() + 30_000));
    });

    socket.addEventListener("error", () => {
      this.socket = undefined;
      try { socket.close(); } catch { /* The socket may already be closed. */ }
      this.state.waitUntil(this.state.storage.put("status", { state: "error", lastError: "PumpPortal WebSocket error" } satisfies StreamStatus));
      this.state.waitUntil(this.state.storage.setAlarm(Date.now() + 30_000));
    });
    await this.state.storage.setAlarm(Date.now() + 10 * 60_000);
  }

  private async handleMessage(data: unknown): Promise<void> {
    try {
      const raw = typeof data === "string" ? data : "";
      if (!raw || raw.length > 25_000) return;
      const event: any = JSON.parse(raw);
      const mint = typeof event.mint === "string" ? event.mint : "";
      if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(mint)) return;
      const observedAt = new Date().toISOString();
      const eventType = String(event.txType || event.type || "unknown").slice(0, 40);
      const eventId = getPumpPortalEventId({ mint, txType: event.txType, type: event.type, signature: event.signature, txHash: event.txHash });
      const metadata = JSON.stringify({ provider: "pumpportal", eventType, uri: event.uri ?? null, raw: event });
      await this.env.DB.batch([
        this.env.DB.prepare(`INSERT INTO tokens (mint,name,symbol,first_seen_at,source,metadata_json,launchpad) VALUES (?,?,?,?,?,?,?)
          ON CONFLICT(mint) DO UPDATE SET
            name=COALESCE(tokens.name,excluded.name),
            symbol=COALESCE(tokens.symbol,excluded.symbol),
            launchpad=COALESCE(tokens.launchpad,excluded.launchpad),
            metadata_json=CASE WHEN tokens.metadata_json IS NULL OR tokens.metadata_json='{}' THEN excluded.metadata_json ELSE tokens.metadata_json END
          WHERE (tokens.name IS NULL AND excluded.name IS NOT NULL)
             OR (tokens.symbol IS NULL AND excluded.symbol IS NOT NULL)
             OR (tokens.launchpad IS NULL AND excluded.launchpad IS NOT NULL)
             OR tokens.metadata_json IS NULL OR tokens.metadata_json='{}'`)
          .bind(mint, typeof event.name === "string" ? event.name.slice(0, 160) : null, typeof event.symbol === "string" ? event.symbol.slice(0, 40) : null, observedAt, "pumpportal", metadata, String(event.pool || "pumpfun").toLowerCase().includes("pump") ? "pumpfun" : null),
        this.env.DB.prepare("INSERT OR IGNORE INTO pumpportal_events (id,mint,event_type,observed_at,raw_json) VALUES (?,?,?,?,?)")
          .bind(eventId, mint, eventType, observedAt, metadata),
      ]);
      const status = await this.state.storage.get<StreamStatus>("status") ?? { state: "connected" as const };
      await this.state.storage.put("status", { ...status, state: "connected", lastMessageAt: observedAt, receivedEvents: (status.receivedEvents ?? 0) + 1 });
    } catch (error) {
      await this.state.storage.put("status", { state: "error", lastError: `Could not store stream event: ${String(error)}` } satisfies StreamStatus);
    }
  }
}
