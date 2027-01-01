import type { Env } from "./types.ts";
import type { PaperPortfolio, PaperPosition, PaperTrade } from "@radar/shared";
import { normalizeSessionId } from "./lib/session.ts";
import { calculatePaperBuyExecution, calculatePaperSellExecution } from "./trading/paper-math.ts";

const now = () => new Date().toISOString();
const id = () => crypto.randomUUID();

export interface PaperMarkToMarket {
  currentPriceUsd: number | null;
  currentValueUsd: number;
  unrealizedPnlUsd: number;
  unrealizedPnlPct: number;
  priceStatus: "fresh" | "stale" | "unknown";
}

/** Only fresh, timestamped observations contribute to open-position equity or unrealized PnL. */
export function calculatePaperMarkToMarket(
  position: { status: string; quantity: number; entry_value_usd: number },
  snapshot: { price_usd?: number | null; observed_at?: string | null },
  nowMs = Date.now(),
  maxAgeMs = 30 * 60_000,
): PaperMarkToMarket {
  const price = Number(snapshot.price_usd);
  const observedAtMs = snapshot.observed_at ? Date.parse(snapshot.observed_at) : Number.NaN;
  const hasPrice = Number.isFinite(price) && price > 0;
  const hasValidTimestamp = Number.isFinite(observedAtMs) && observedAtMs <= nowMs;
  const priceStatus: PaperMarkToMarket["priceStatus"] = !hasPrice || !hasValidTimestamp
    ? "unknown"
    : nowMs - observedAtMs > maxAgeMs ? "stale" : "fresh";
  const currentPriceUsd = priceStatus === "fresh" ? price : null;
  const isOpen = position.status === "open";
  const currentValueUsd = isOpen && currentPriceUsd != null
    ? Math.max(0, Number(position.quantity) || 0) * currentPriceUsd
    : 0;
  const unrealizedPnlUsd = isOpen && currentPriceUsd != null
    ? currentValueUsd - (Number(position.entry_value_usd) || 0)
    : 0;
  const costBasis = Number(position.entry_value_usd) || 0;
  const unrealizedPnlPct = costBasis > 0 ? (unrealizedPnlUsd / costBasis) * 100 : 0;
  return {
    currentPriceUsd,
    currentValueUsd,
    unrealizedPnlUsd,
    unrealizedPnlPct: Number(unrealizedPnlPct.toFixed(2)),
    priceStatus,
  };
}

export class PaperTradingEngine {
  static normalizeSessionId(raw: unknown): string {
    const normalized = normalizeSessionId(raw);
    if (!normalized) throw new Error("Invalid session identifier. Use 8-64 letters, digits, hyphens or underscores.");
    return normalized;
  }

  static maxPriceAgeMinutes(env: Env): number {
    const configured = Number(env.PAPER_MAX_PRICE_AGE_MINUTES);
    return Number.isFinite(configured) && configured > 0 ? Math.min(1440, configured) : 30;
  }

  static feeRate(env: Env): number {
    const bps = Number(env.PAPER_FEE_BPS);
    return Math.max(0, Math.min(500, Number.isFinite(bps) ? bps : 10)) / 10_000;
  }

  private static async ensureSession(db: D1Database, env: Env, sessionId: string) {
    const normalized = this.normalizeSessionId(sessionId);
    const portfolioId = normalized === "default" ? "paper-default" : `paper-${normalized}`;
    const existing = await db.prepare("SELECT * FROM paper_sessions WHERE id=?").bind(normalized).first<any>();
    const starting = Math.max(1, Number(env.PAPER_STARTING_BALANCE) || 100);
    if (!existing) {
      await db.prepare(
        `INSERT OR IGNORE INTO paper_sessions (id,name,starting_balance,cash_balance,status,created_at,updated_at)
         VALUES (?,?,?,?, 'active', ?, ?)`,
      ).bind(normalized, normalized === "default" ? "Simulation Session" : `Session ${normalized.slice(0, 12)}`, starting, starting, now(), now()).run();
    }
    let row = await db.prepare("SELECT * FROM paper_portfolios WHERE id = ?").bind(portfolioId).first<any>();
    if (!row) {
      await db
        .prepare(
          "INSERT OR IGNORE INTO paper_portfolios (id,name,quote_currency,starting_balance,cash_balance,created_at,config_json) VALUES (?,?,?,?,?,?,?)"
        )
        .bind(
          portfolioId,
          normalized === "default" ? "Simulation Portfolio" : `Session ${normalized.slice(0, 12).toUpperCase()}`,
          "USD",
          starting,
          starting,
          now(),
          JSON.stringify({ defaultBankroll: starting, sessionId: normalized, slippageBps: 50, feeBps: 10 })
        )
        .run();
      row = await db.prepare("SELECT * FROM paper_portfolios WHERE id = ?").bind(portfolioId).first<any>();
    }
    const session = await db.prepare("SELECT * FROM paper_sessions WHERE id=?").bind(normalized).first<any>();
    return { normalized, portfolioId, row, session };
  }

  static async getPortfolio(db: D1Database, env: Env, sessionId = "default"): Promise<PaperPortfolio> {
    const { normalized, portfolioId, row, session } = await this.ensureSession(db, env, sessionId);
    if (!row) throw new Error("Paper session could not be created");

    const [positionsResult, tradesResult, tradeCountResult] = await Promise.all([
      db
        .prepare(
          `SELECT p.*, t.symbol, t.name, s.price_usd, s.observed_at as price_observed_at
           FROM paper_positions p
           LEFT JOIN tokens t ON t.mint = p.mint
           LEFT JOIN token_snapshots s ON s.id = (
             SELECT id FROM token_snapshots x WHERE x.mint = p.mint ORDER BY observed_at DESC LIMIT 1
           )
           WHERE p.portfolio_id = ?
           ORDER BY p.opened_at DESC`
        )
        .bind(portfolioId)
        .all<any>(),
      db
        .prepare(
          `SELECT pt.*, t.symbol
           FROM paper_trades pt
           LEFT JOIN tokens t ON t.mint = pt.mint
           WHERE pt.portfolio_id = ?
           ORDER BY pt.executed_at DESC LIMIT 500`
        )
        .bind(portfolioId)
        .all<any>(),
      db.prepare("SELECT COUNT(*) AS total FROM paper_trades WHERE portfolio_id = ?").bind(portfolioId).first<any>(),
    ]);

    const positions: PaperPosition[] = [];
    let unrealizedPnlUsd = 0;
    let openPositionsValue = 0;
    const nowMs = Date.now();

    let stalePricePositions = 0;
    let unknownPricePositions = 0;
    const maxAgeMs = this.maxPriceAgeMinutes(env) * 60 * 1000;

    for (const p of positionsResult.results || []) {
      const mark = calculatePaperMarkToMarket(
        p,
        { price_usd: p.price_usd, observed_at: p.price_observed_at },
        nowMs,
        maxAgeMs,
      );
      const currentPrice = mark.currentPriceUsd;
      const currentValue = mark.currentValueUsd;
      const unrealizedPnl = mark.unrealizedPnlUsd;
      const unrealizedPnlPct = mark.unrealizedPnlPct;
      const priceStatus = mark.priceStatus;

      if (p.status === "open") {
        if (priceStatus === "stale") stalePricePositions++;
        if (priceStatus === "unknown") unknownPricePositions++;
        openPositionsValue += currentValue;
        unrealizedPnlUsd += unrealizedPnl;
      }

      positions.push({
        id: p.id,
        portfolio_id: p.portfolio_id,
        session_id: p.session_id || normalized,
        mint: p.mint,
        symbol: p.symbol || "UNKNOWN",
        name: p.name || "Unknown Token",
        status: p.status,
        quantity: p.quantity,
        entry_price_usd: p.entry_price_usd,
        entry_value_usd: p.entry_value_usd,
        fees_usd: p.fees_usd || 0,
        opened_at: p.opened_at,
        closed_at: p.closed_at,
        exit_price_usd: p.exit_price_usd,
        realized_pnl_usd: p.realized_pnl_usd,
        current_price_usd: currentPrice ?? undefined,
        current_value_usd: priceStatus === "fresh" ? currentValue : null,
        unrealized_pnl_usd: priceStatus === "fresh" ? unrealizedPnl : null,
        unrealized_pnl_pct: priceStatus === "fresh" ? Number(unrealizedPnlPct.toFixed(2)) : null,
        total_pnl_usd: priceStatus === "fresh" ? Number(p.realized_pnl_usd || 0) + unrealizedPnl : null,
        price_updated_at: p.price_observed_at || undefined,
        price_status: priceStatus,
        is_stale_price: priceStatus !== "fresh",
      });
    }

    const trades: PaperTrade[] = (tradesResult.results || []).map((t: any) => ({
      id: t.id,
      portfolio_id: t.portfolio_id,
      position_id: t.position_id,
      mint: t.mint,
      symbol: t.symbol,
      side: t.side,
      executed_at: t.executed_at,
      reference_price_usd: t.reference_price_usd,
      simulated_price_usd: t.simulated_price_usd,
      quantity: t.quantity,
      notional_usd: t.notional_usd,
      fees_usd: t.fees_usd,
      slippage_bps: t.slippage_bps,
    }));

    // Aggregate realized P/L across ALL positions (both closed and open with partial exits)
    const positionsWithRealized = positions.filter(p => p.status === "closed" && (p.realized_pnl_usd || 0) !== 0);
    const winningTrades = positionsWithRealized.filter(p => (p.realized_pnl_usd || 0) > 0).length;
    const losingTrades = positionsWithRealized.filter(p => (p.realized_pnl_usd || 0) < 0).length;
    const realizedPnlUsd = positions.reduce((acc, curr) => acc + (curr.realized_pnl_usd || 0), 0);
    const winRatePct = positionsWithRealized.length > 0
      ? Number(((winningTrades / positionsWithRealized.length) * 100).toFixed(1))
      : 0;

    const totalEquityUsd = Number((row.cash_balance + openPositionsValue).toFixed(8));

    return {
      id: row.id,
      name: row.name,
      quote_currency: row.quote_currency || "USD",
      starting_balance: row.starting_balance,
      cash_balance: row.cash_balance,
      total_equity_usd: totalEquityUsd,
      unrealized_pnl_usd: Number(unrealizedPnlUsd.toFixed(8)),
      realized_pnl_usd: Number(realizedPnlUsd.toFixed(8)),
      win_rate_pct: winRatePct,
      total_trades: Number(tradeCountResult?.total || 0),
      winning_trades: winningTrades,
      losing_trades: losingTrades,
      created_at: row.created_at,
      positions,
      trades,
      session: session
        ? { id: normalized, name: session.name, status: session.status, startingBalance: Number(session.starting_balance) }
        : { id: normalized, name: normalized, status: "active", startingBalance: Number(row.starting_balance) },
      equity_status: stalePricePositions + unknownPricePositions > 0 ? "partial" : "complete",
      data_quality: {
        stalePricePositions,
        unknownPricePositions,
        maxPriceAgeMinutes: this.maxPriceAgeMinutes(env),
      },
    };
  }

  static async resetPortfolio(db: D1Database, env: Env, bankroll?: number, sessionId = "default"): Promise<PaperPortfolio> {
    const start = Math.max(1, Math.min(100000, Number(bankroll) || Number(env.PAPER_STARTING_BALANCE) || 100));
    const normalized = this.normalizeSessionId(sessionId);
    const portfolio = await this.getPortfolio(db, env, normalized);

    await db.batch([
      db.prepare("DELETE FROM paper_trades WHERE portfolio_id = ?").bind(portfolio.id),
      db.prepare("DELETE FROM paper_positions WHERE portfolio_id = ?").bind(portfolio.id),
      db.prepare(
        "UPDATE paper_portfolios SET starting_balance = ?, cash_balance = ?, last_operation_id = ?, config_json = ? WHERE id = ?"
      ).bind(start, start, id(), JSON.stringify({ defaultBankroll: start, sessionId: normalized, resetAt: now() }), portfolio.id),
      db.prepare(
        "UPDATE paper_sessions SET starting_balance=?, cash_balance=?, status='active', updated_at=? WHERE id=?",
      ).bind(start, start, now(), normalized),
    ]);

    return await this.getPortfolio(db, env, normalized);
  }

  static async createSession(
    db: D1Database,
    env: Env,
    sessionId: string,
    startingBalance?: number,
    name?: string,
  ): Promise<PaperPortfolio> {
    const normalized = this.normalizeSessionId(sessionId);
    const start = Math.max(1, Math.min(100000, Number(startingBalance) || Number(env.PAPER_STARTING_BALANCE) || 100));
    await db.prepare(
      `INSERT INTO paper_sessions (id,name,starting_balance,cash_balance,status,created_at,updated_at)
       VALUES (?,?,?,?, 'active', ?, ?)
       ON CONFLICT(id) DO NOTHING`,
    ).bind(normalized, String(name || (normalized === "default" ? "Simulation Session" : `Session ${normalized.slice(0, 12)}`)).slice(0, 80), start, start, now(), now()).run();
    await db.prepare(
      `INSERT INTO paper_portfolios (id,name,quote_currency,starting_balance,cash_balance,created_at,config_json)
       VALUES (?,?,?,?,?,?,?)
       ON CONFLICT(id) DO NOTHING`,
    ).bind(
      normalized === "default" ? "paper-default" : `paper-${normalized}`,
      String(name || `Session ${normalized.slice(0, 12)}`).slice(0, 80),
      "USD", start, start, now(),
      JSON.stringify({ defaultBankroll: start, sessionId: normalized, slippageBps: 50, feeBps: 10 }),
    ).run();
    return await this.getPortfolio(db, env, normalized);
  }

  static async listSessions(db: D1Database): Promise<any[]> {
    const rows = await db.prepare(
      `SELECT s.id,s.name,s.starting_balance,s.cash_balance,s.status,s.created_at,s.updated_at,
        (SELECT COUNT(*) FROM paper_positions p WHERE p.session_id=s.id AND p.status='open') AS open_positions,
        (SELECT COUNT(*) FROM paper_positions p WHERE p.session_id=s.id) AS total_positions
       FROM paper_sessions s ORDER BY s.updated_at DESC LIMIT 50`,
    ).all<any>();
    return (rows.results || []).map(row => ({
      id: row.id,
      name: row.name,
      startingBalance: row.starting_balance,
      cashBalance: row.cash_balance,
      status: row.status,
      openPositions: row.open_positions,
      totalPositions: row.total_positions,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    }));
  }

  static async archiveSession(db: D1Database, sessionId: string): Promise<{ archived: boolean; sessionId: string }> {
    const normalized = this.normalizeSessionId(sessionId);
    if (normalized === "default") throw new Error("The default session cannot be archived");
    const result = await db.prepare(
      "UPDATE paper_sessions SET status='archived', updated_at=? WHERE id=?",
    ).bind(now(), normalized).run();
    if (!result.meta.changes) throw new Error("Session not found");
    return { archived: true, sessionId: normalized };
  }

  private static async latestPrice(db: D1Database, mint: string): Promise<{ price: number | null; observedAt: string | null; liquidityUsd: number | null }> {
    const snap = await db.prepare(
      "SELECT price_usd, observed_at, liquidity_usd FROM token_snapshots WHERE mint=? ORDER BY observed_at DESC LIMIT 1",
    ).bind(mint).first<any>();
    const price = Number(snap?.price_usd);
    const liquidity = Number(snap?.liquidity_usd);
    return {
      price: Number.isFinite(price) && price > 0 ? price : null,
      observedAt: snap?.observed_at || null,
      liquidityUsd: Number.isFinite(liquidity) && liquidity > 0 ? liquidity : null,
    };
  }

  private static assertFreshPrice(env: Env, observedAt: string | null, action: string): void {
    if (!observedAt) throw new Error(`No market observation is available to simulate ${action}`);
    const ageMinutes = (Date.now() - Date.parse(observedAt)) / 60_000;
    const maxAge = this.maxPriceAgeMinutes(env);
    if (!Number.isFinite(ageMinutes) || ageMinutes < 0) throw new Error(`Market observation timestamp is invalid or in the future; ${action} blocked`);
    if (ageMinutes > maxAge) {
      throw new Error(`Latest market observation is ${ageMinutes.toFixed(0)} minutes old (maximum ${maxAge}); ${action} blocked until a fresh scan is available`);
    }
  }

  static async buy(
    db: D1Database,
    env: Env,
    mint: string,
    usdAmount: number,
    slippageBps = 50,
    sessionId = "default",
    triggerSignal?: string
  ): Promise<{
    positionId: string;
    mint: string;
    quantity: number;
    referencePrice: number;
    simulatedFill: number;
    notionalUsd: number;
    feeUsd: number;
    slippageBps: number;
  }> {
    if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(mint)) {
      throw new Error("Valid Solana mint address required");
    }
    if (!Number.isFinite(usdAmount) || usdAmount < 0.01) {
      throw new Error("USD amount must be at least $0.01");
    }

    const normalizedSession = this.normalizeSessionId(sessionId);
    const portfolio = await this.getPortfolio(db, env, normalizedSession);
    if (portfolio.session?.status === "archived") {
      throw new Error("This paper session is archived; create or activate another session first");
    }
    if (portfolio.cash_balance < usdAmount) {
      throw new Error(`Insufficient virtual cash: available $${portfolio.cash_balance.toFixed(2)}, required $${usdAmount.toFixed(2)}`);
    }

    const token = await db.prepare("SELECT mint, symbol, name FROM tokens WHERE mint = ?").bind(mint).first<any>();
    if (!token) {
      throw new Error("Token not tracked in Radar yet; discover it first");
    }

    const latest = await this.latestPrice(db, mint);
    this.assertFreshPrice(env, latest.observedAt, "paper buy");
    if (!latest.price) {
      throw new Error("No recent market price available for simulation");
    }
    if (!latest.liquidityUsd) {
      throw new Error("No verified market-pair liquidity is available yet. Wait for a DEX pool observation before simulating an entry.");
    }
    const price = latest.price;

    const execution = calculatePaperBuyExecution({
      notionalUsd: usdAmount,
      referencePriceUsd: price,
      liquidityUsd: latest.liquidityUsd,
      slippageBps,
      feeBps: this.feeRate(env) * 10_000,
    });
    const feeUsd = execution.feeUsd;
    const effectiveSlippage = execution.slippageBps;
    const simulatedFill = execution.fillPriceUsd;
    const quantity = execution.quantity;

    const positionId = id();
    const operationId = id();
    const tradeTime = now();

    const results = await db.batch([
      db.prepare(
        "UPDATE paper_portfolios SET cash_balance = cash_balance - ?, last_operation_id = ? WHERE id = ? AND cash_balance >= ?"
      ).bind(usdAmount, operationId, portfolio.id, usdAmount),
      db.prepare(
        `INSERT INTO paper_positions (id, portfolio_id, session_id, mint, status, quantity, entry_price_usd, entry_value_usd, fees_usd, opened_at)
         SELECT ?, ?, ?, ?, 'open', ?, ?, ?, ?, ?
         WHERE EXISTS (SELECT 1 FROM paper_portfolios WHERE id = ? AND last_operation_id = ?)`
      ).bind(positionId, portfolio.id, normalizedSession, mint, quantity, simulatedFill, usdAmount, feeUsd, tradeTime, portfolio.id, operationId),
      db.prepare(
        `INSERT INTO paper_trades (id, portfolio_id, session_id, position_id, trigger_signal, operation_id, mint, side, executed_at, reference_price_usd, simulated_price_usd, quantity, notional_usd, fees_usd, slippage_bps)
         SELECT ?, ?, ?, ?, ?, ?, ?, 'buy', ?, ?, ?, ?, ?, ?, ?
         WHERE EXISTS (SELECT 1 FROM paper_portfolios WHERE id = ? AND last_operation_id = ?)`
      ).bind(id(), portfolio.id, normalizedSession, positionId, triggerSignal || null, operationId, mint, tradeTime, price, simulatedFill, quantity, usdAmount, feeUsd, effectiveSlippage, portfolio.id, operationId),
      db.prepare(
        "UPDATE paper_sessions SET cash_balance=cash_balance-?, updated_at=? WHERE id=? AND cash_balance>=? AND EXISTS (SELECT 1 FROM paper_portfolios WHERE id=? AND last_operation_id=?)",
      ).bind(usdAmount, tradeTime, normalizedSession, usdAmount, portfolio.id, operationId),
    ]);

    if (!results[0]?.meta.changes) {
      throw new Error("Atomic cash deduction failed (concurrent trade or balance change)");
    }

    return {
      positionId,
      mint,
      quantity,
      referencePrice: price,
      simulatedFill,
      notionalUsd: usdAmount,
      feeUsd,
      slippageBps: effectiveSlippage,
    };
  }

  static async sell(
    db: D1Database,
    env: Env,
    positionId: string,
    slippageBps = 50,
    sessionId = "default",
    portion = 1.0 // 1.0 = full sell, 0.5 = 50% partial exit, 0.25 = 25% partial exit
  ): Promise<{
    positionId: string;
    mint: string;
    proceedsUsd: number;
    realizedPnlUsd: number;
    simulatedFill: number;
    remainingQuantity: number;
  }> {
    const normalizedSession = this.normalizeSessionId(sessionId);
    const portfolio = await this.getPortfolio(db, env, normalizedSession);
    if (portfolio.session?.status === "archived") {
      throw new Error("This paper session is archived; create or activate another session first");
    }
    const position = await db
      .prepare("SELECT * FROM paper_positions WHERE id = ? AND portfolio_id = ? AND status = 'open'")
      .bind(positionId, portfolio.id)
      .first<any>();

    if (!position) {
      throw new Error("Open paper position not found or already closed");
    }

    const latest = await this.latestPrice(db, position.mint);
    this.assertFreshPrice(env, latest.observedAt, "paper sell");
    if (!latest.price) {
      throw new Error("No recent market price available to simulate sell fill");
    }
    if (!latest.liquidityUsd) {
      throw new Error("No verified market-pair liquidity is available for this position. A sell simulation is blocked until a fresh pool observation arrives.");
    }
    const price = latest.price;

    const execution = calculatePaperSellExecution({
      quantity: Number(position.quantity),
      entryValueUsd: Number(position.entry_value_usd),
      referencePriceUsd: price,
      liquidityUsd: latest.liquidityUsd,
      slippageBps,
      feeBps: this.feeRate(env) * 10_000,
      portion,
    });
    const sellQuantity = execution.soldQuantity;
    const remainingQuantity = execution.remainingQuantity;
    const proportionalEntryValue = execution.allocatedCostBasisUsd;
    const grossProceeds = execution.grossProceedsUsd;
    const feeUsd = execution.feeUsd;
    const netProceeds = execution.netProceedsUsd;
    const realizedPnl = execution.realizedPnlUsd;
    const effectiveSlippage = execution.slippageBps;
    const simulatedFill = execution.fillPriceUsd;
    const isFullExit = execution.isFullExit;

    const operationId = id();
    const tradeTime = now();

    let positionUpdateQuery;
    if (isFullExit) {
      positionUpdateQuery = db.prepare(
        "UPDATE paper_positions SET status = 'closed', closed_at = ?, exit_price_usd = ?, realized_pnl_usd = COALESCE(realized_pnl_usd, 0) + ?, fees_usd = fees_usd + ?, quantity = 0, entry_value_usd = 0, close_operation_id = ? WHERE id = ? AND portfolio_id = ? AND status = 'open'"
      ).bind(tradeTime, simulatedFill, realizedPnl, feeUsd, operationId, positionId, portfolio.id);
    } else {
      positionUpdateQuery = db.prepare(
        "UPDATE paper_positions SET quantity = ?, entry_value_usd = MAX(0, entry_value_usd - ?), fees_usd = fees_usd + ?, realized_pnl_usd = COALESCE(realized_pnl_usd, 0) + ?, close_operation_id = ? WHERE id = ? AND portfolio_id = ? AND status = 'open'"
      ).bind(remainingQuantity, proportionalEntryValue, feeUsd, realizedPnl, operationId, positionId, portfolio.id);
    }

    const results = await db.batch([
      positionUpdateQuery,
      db.prepare(
        `UPDATE paper_portfolios SET cash_balance = cash_balance + ?, last_operation_id = ?
         WHERE id = ? AND EXISTS (SELECT 1 FROM paper_positions WHERE id = ? AND close_operation_id = ?)`
      ).bind(netProceeds, operationId, portfolio.id, positionId, operationId),
      db.prepare(
        `INSERT INTO paper_trades (id, portfolio_id, session_id, position_id, operation_id, mint, side, executed_at, reference_price_usd, simulated_price_usd, quantity, notional_usd, fees_usd, slippage_bps)
         SELECT ?, ?, ?, ?, ?, ?, 'sell', ?, ?, ?, ?, ?, ?, ?
         WHERE EXISTS (SELECT 1 FROM paper_positions WHERE id = ? AND close_operation_id = ?)`
      ).bind(id(), portfolio.id, normalizedSession, positionId, operationId, position.mint, tradeTime, price, simulatedFill, sellQuantity, grossProceeds, feeUsd, effectiveSlippage, positionId, operationId),
      db.prepare(
        "UPDATE paper_sessions SET cash_balance=cash_balance+?, updated_at=? WHERE id=? AND EXISTS (SELECT 1 FROM paper_positions WHERE id=? AND close_operation_id=?)",
      ).bind(netProceeds, tradeTime, normalizedSession, positionId, operationId),
    ]);

    if (!results[0]?.meta.changes) {
      throw new Error("Position closing failed (it may have been closed concurrently)");
    }

    return {
      positionId,
      mint: position.mint,
      proceedsUsd: netProceeds,
      realizedPnlUsd: realizedPnl,
      simulatedFill,
      remainingQuantity: isFullExit ? 0 : remainingQuantity,
    };
  }
}
