export interface PaperPnlLedgerRow {
  id: string;
  side: string;
  executed_at: string;
  simulated_price_usd: number;
  quantity: number;
  notional_usd: number;
  fees_usd: number;
  slippage_bps: number;
}

export function normalizePaperPnlLedger(rows: any[]): PaperPnlLedgerRow[] {
  return rows.map((row: any) => ({
    id: String(row.id),
    side: String(row.side),
    executed_at: String(row.executed_at),
    simulated_price_usd: Number(row.simulated_price_usd),
    quantity: Number(row.quantity),
    notional_usd: Number(row.notional_usd),
    fees_usd: Number(row.fees_usd || 0),
    slippage_bps: Number(row.slippage_bps || 0),
  })).sort((a, b) => a.executed_at.localeCompare(b.executed_at) || a.id.localeCompare(b.id));
}

export async function digestPaperPnlLedger(positionId: string, rows: any[]): Promise<string> {
  const trades = normalizePaperPnlLedger(rows);
  const payload = JSON.stringify({ positionId: String(positionId), trades });
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(payload));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}

export async function verifyPaperPnlLedger(
  positionId: string,
  rows: any[],
  expectedDigest: string,
  expectedTradeIds: string[],
): Promise<{ status: "verified" | "mismatch"; digest: string; trades: PaperPnlLedgerRow[] }> {
  const trades = normalizePaperPnlLedger(rows);
  const digest = await digestPaperPnlLedger(positionId, trades);
  const idsMatch = JSON.stringify(trades.map(row => row.id)) === JSON.stringify(expectedTradeIds || []);
  return { status: digest === expectedDigest && idsMatch ? "verified" : "mismatch", digest, trades };
}
