"use client";

import { useEffect, useState, use } from "react";
import Link from "next/link";
import { buildPnlCardSvg } from "../../../lib/pnl-card";

function tokenFallbackImageDataUrl(value: string): string {
  const label = value.slice(0, 2).toUpperCase().replace(/[&<>"]/g, "");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96"><rect width="96" height="96" rx="48" fill="#24364c"/><text x="48" y="58" text-anchor="middle" fill="#fff" font-family="Arial,sans-serif" font-size="32" font-weight="700">${label}</text></svg>`;
  return "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
}

interface PnlCard {
  id: string;
  card_type: string;
  trade_type: "PAPER" | "LIVE";
  mint?: string;
  symbol?: string;
  name?: string;
  buy_price_usd?: number;
  sell_price_usd?: number;
  invested_usd?: number;
  quantity?: number;
  realized_pnl_usd?: number;
  unrealized_pnl_usd?: number;
  roi_pct: number;
  duration_seconds?: number;
  tx_signature?: string;
  is_public: number;
  created_at: string;
  details?: { openedAt?: string; closedAt?: string; durationSeconds?: number; feesUsd?: number; quantity?: number; exitTxSignature?: string | null; positionStatus?: "open" | "closed"; currentPriceUsd?: number; currentValueUsd?: number; marketCapUsd?: number; currentObservedAt?: string; totalPnlUsd?: number; imageUrl?: string } | null;
  verification?: { status: "verified" | "mismatch" | "unverified"; source?: string; sourcePositionId?: string; tradeCount?: number; ledgerDigest?: string; verifiedAt?: string; reason?: string; ledger?: Array<{id:string;side:string;executedAt:string;priceUsd:number;quantity:number;notionalUsd:number;feesUsd:number}> };
  portfolioSummary?: any;
}

const formatPrice = (value?: number | null) => {
  if (value == null || !Number.isFinite(Number(value))) return "—";
  return "$" + Number(value).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 12 });
};

export default function VerifyPnlPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const [card, setCard] = useState<PnlCard | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    async function fetchCard() {
      try {
        // Prefer the configured API origin, but keep public verification working
        // through the dashboard's /api rewrite when a build omits the public env var.
        const apiBase = process.env.NEXT_PUBLIC_RADAR_API_URL?.replace(/\/$/, "") || window.location.origin;
        const res = await fetch(`${apiBase}/api/pnl/card/${encodeURIComponent(id)}`, { cache: "no-store" });
        if (!res.ok) {
          throw new Error(`Record verification failed (HTTP ${res.status})`);
        }
        const data = await res.json();
        setCard(data);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Verification record not found");
      } finally {
        setLoading(false);
      }
    }
    fetchCard();
  }, [id]);

  if (loading) {
    return (
      <div style={{ minHeight: "100vh", background: "#06090e", color: "#fff", display: "flex", alignItems: "center", justifyContent: "center" }}>
        <div style={{ textAlign: "center" }}>
          <div style={{ fontSize: 24, marginBottom: 12 }}>🔍</div>
          <div>Loading the saved Radar trade record...</div>
        </div>
      </div>
    );
  }

  if (error || !card) {
    return (
      <div style={{ minHeight: "100vh", background: "#06090e", color: "#fff", padding: 24, display: "flex", alignItems: "center", justifyContent: "center" }}>
        <div style={{ maxWidth: 440, background: "#0d1522", padding: 24, borderRadius: 12, border: "1px solid #1e293b", textAlign: "center" }}>
          <div style={{ fontSize: 32, marginBottom: 12 }}>⚠️</div>
          <h2 style={{ margin: "0 0 10px 0" }}>PnL Card Not Verified</h2>
          <p style={{ color: "#8b99ac", fontSize: 14 }}>
            {error || "The requested PnL card record does not exist in verified database records."}
          </p>
          <Link href="/" style={{ color: "#60a5fa", textDecoration: "none", fontSize: 13, display: "inline-block", marginTop: 12 }}>
            ← Return to Solana Degen Radar Terminal
          </Link>
        </div>
      </div>
    );
  }

  const isLive = card.trade_type === "LIVE";
  const isOpen = card.details?.positionStatus === "open";
  const totalPnlUsd = Number(card.details?.totalPnlUsd ?? (Number(card.realized_pnl_usd || 0) + Number(card.unrealized_pnl_usd || 0)));
  const isPositive = totalPnlUsd >= 0;
  const cardSvg = buildPnlCardSvg({
    cardId: card.id,
    tradeType: card.trade_type,
    symbol: card.symbol,
    name: card.name,
    mint: card.mint,
    investedUsd: Number(card.invested_usd || 0),
    realizedPnlUsd: Number(card.realized_pnl_usd || 0),
    unrealizedPnlUsd: Number(card.unrealized_pnl_usd || 0),
    totalPnlUsd,
    positionStatus: card.details?.positionStatus || "closed",
    currentPriceUsd: card.details?.currentPriceUsd ?? card.sell_price_usd,
    currentValueUsd: card.details?.currentValueUsd,
    marketCapUsd: card.details?.marketCapUsd,
    roiPct: Number(card.roi_pct || 0),
    buyPriceUsd: card.buy_price_usd,
    sellPriceUsd: card.sell_price_usd,
    quantity: card.quantity ?? card.details?.quantity,
    openedAt: card.details?.openedAt,
    closedAt: card.details?.closedAt,
    currentObservedAt: card.details?.currentObservedAt,
    durationSeconds: card.duration_seconds ?? card.details?.durationSeconds,
    verificationUrl: typeof window !== "undefined" ? window.location.href : undefined,
    txSignature: card.tx_signature,
  });
  const cardImageUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(cardSvg)}`;

  return (
    <div style={{ minHeight: "100vh", background: "#06090e", color: "#fff", padding: "40px 20px", display: "flex", flexDirection: "column", alignItems: "center" }}>
      <div style={{ maxWidth: 540, width: "100%" }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 20 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <span style={{ display: "inline-block", width: 8, height: 8, borderRadius: "50%", background: "#4ade80" }} />
            <strong style={{ letterSpacing: "0.05em", color: "#60a5fa" }}>SOLANA DEGEN RADAR</strong>
            <span style={{ fontSize: 11, background: "#1e293b", padding: "2px 6px", borderRadius: 4, color: card.verification?.status === "verified" ? "#86efac" : "#fbbf24" }}>{card.verification?.status === "verified" ? "LEDGER VERIFIED" : "VERIFICATION INCOMPLETE"}</span>
          </div>
          <Link href="/" style={{ color: "#8b99ac", textDecoration: "none", fontSize: 12 }}>
            Open Terminal ↗
          </Link>
        </div>

        <div style={{ borderRadius: 16, padding: 24, background: "linear-gradient(135deg, #0d1522 0%, #060b13 100%)", border: "1px solid #223249" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 12, marginBottom: 16 }}>
            <div style={{display:"flex",alignItems:"center",gap:12,minWidth:0}}>
              {card.details?.imageUrl ? <img src={card.details.imageUrl} alt="" width={52} height={52} referrerPolicy="no-referrer" style={{width:52,height:52,objectFit:"cover",borderRadius:"50%",background:"#1e293b",flexShrink:0}} onError={event => { event.currentTarget.onerror = null; event.currentTarget.src = tokenFallbackImageDataUrl(card.symbol || "T"); }} /> : <div aria-hidden="true" style={{width:52,height:52,borderRadius:"50%",display:"grid",placeItems:"center",background:"#24364c",fontWeight:800,flexShrink:0}}>{(card.symbol || "T").slice(0,2)}</div>}
              <div style={{minWidth:0}}>
                <h2 style={{ margin: 0, fontSize: 22 }}>{card.symbol || card.name || "Portfolio Performance"}</h2>
                <div style={{ color: "#8b99ac", fontSize: 12, fontFamily: "monospace", marginTop: 4 }}>Record ID: {card.id}</div>
              </div>
            </div>
            <span
              style={{
                fontSize: 11,
                fontWeight: 800,
                padding: "4px 8px",
                borderRadius: 4,
                background: isLive ? "rgba(239, 68, 68, 0.2)" : "rgba(100, 116, 139, 0.2)",
                color: isLive ? "#fca5a5" : "#94a3b8",
                border: isLive ? "1px solid rgba(239, 68, 68, 0.4)" : "1px solid rgba(100, 116, 139, 0.4)",
              }}
            >
              {isLive ? "⚡ LIVE ON-CHAIN" : "🧪 PAPER SIMULATION"}
            </span>
            <span style={{fontSize:11,fontWeight:800,padding:"4px 8px",borderRadius:4,background:isOpen?"rgba(34,197,94,0.14)":"rgba(100,116,139,0.2)",color:isOpen?"#86efac":"#94a3b8",border:isOpen?"1px solid rgba(34,197,94,0.35)":"1px solid rgba(100,116,139,0.4)"}}>
              {isOpen ? "OPEN POSITION" : "CLOSED TRADE"}
            </span>
          </div>

          <div style={{ margin: "22px 0", borderRadius: 14, overflow: "hidden", border: "1px solid rgba(255,255,255,0.1)" }}>
            <img src={cardImageUrl} alt="Verified PnL card" style={{ width: "100%", height: "auto", display: "block" }} />
          </div>

          <div style={{ textAlign: "center", margin: "24px 0", padding: "16px 0", background: "rgba(255, 255, 255, 0.02)", borderRadius: 12 }}>
            <div style={{ color: "#8b99ac", fontSize: 12, textTransform: "uppercase", letterSpacing: "0.05em" }}>
              {isOpen ? "Current Position Return" : "Realized Trade Return"}
            </div>
            <div style={{ fontSize: 44, fontWeight: 900, color: isPositive ? "#4ade80" : "#f87171", margin: "6px 0" }}>
              {isPositive ? "+" : ""}{Number(card.roi_pct || 0).toFixed(2)}%
            </div>
            <div style={{ fontSize: 16, fontWeight: 700, color: isPositive ? "#86efac" : "#fca5a5" }}>
              {totalPnlUsd >= 0 ? "+" : "−"}${Math.abs(totalPnlUsd).toFixed(2)} USD
            </div>
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))", gap: 10, fontSize: 13, marginBottom: 16 }}>
            {card.buy_price_usd != null && (
              <div style={{ background: "rgba(255,255,255,0.02)", padding: 10, borderRadius: 8 }}>
                <span style={{ color: "#8b99ac", fontSize: 11 }}>Buy Price</span>
                <div style={{ fontWeight: 700 }}>${card.buy_price_usd.toFixed(6)}</div>
              </div>
            )}
            {card.sell_price_usd != null && (
              <div style={{ background: "rgba(255,255,255,0.02)", padding: 10, borderRadius: 8 }}>
                <span style={{ color: "#8b99ac", fontSize: 11 }}>{isOpen ? "Current Price" : "Exit Price"}</span>
                <div style={{ fontWeight: 700 }}>${card.sell_price_usd.toFixed(6)}</div>
              </div>
            )}
            {card.invested_usd != null && (
              <div style={{ background: "rgba(255,255,255,0.02)", padding: 10, borderRadius: 8 }}>
                <span style={{ color: "#8b99ac", fontSize: 11 }}>Capital Invested</span>
                <div style={{ fontWeight: 700 }}>${card.invested_usd.toFixed(2)}</div>
              </div>
            )}
            {card.quantity != null && (
              <div style={{ background: "rgba(255,255,255,0.02)", padding: 10, borderRadius: 8 }}>
                <span style={{ color: "#8b99ac", fontSize: 11 }}>{isOpen ? "Remaining Quantity" : "Quantity Sold"}</span>
                <div style={{ fontWeight: 700 }}>{Number(card.quantity).toLocaleString("en-US", { maximumFractionDigits: 4 })}</div>
              </div>
            )}
            <div style={{ background: "rgba(255,255,255,0.02)", padding: 10, borderRadius: 8 }}>
              <span style={{ color: "#8b99ac", fontSize: 11 }}>Realized P&amp;L</span>
              <div style={{ fontWeight: 700 }}>{Number(card.realized_pnl_usd || 0) >= 0 ? "+" : "−"}${Math.abs(Number(card.realized_pnl_usd || 0)).toFixed(8)}</div>
            </div>
            <div style={{ background: "rgba(255,255,255,0.02)", padding: 10, borderRadius: 8 }}>
              <span style={{ color: "#8b99ac", fontSize: 11 }}>Unrealized P&amp;L</span>
              <div style={{ fontWeight: 700 }}>{Number(card.unrealized_pnl_usd || 0) >= 0 ? "+" : "−"}${Math.abs(Number(card.unrealized_pnl_usd || 0)).toFixed(8)}</div>
            </div>
            {card.details?.openedAt && (
              <div style={{ background: "rgba(255,255,255,0.02)", padding: 10, borderRadius: 8 }}>
                <span style={{ color: "#8b99ac", fontSize: 11 }}>Entry Time</span>
                <div style={{ fontWeight: 700 }}>{new Date(card.details.openedAt).toLocaleString()}</div>
              </div>
            )}
            {isOpen && card.details?.currentObservedAt && (
              <div style={{ background: "rgba(255,255,255,0.02)", padding: 10, borderRadius: 8 }}>
                <span style={{ color: "#8b99ac", fontSize: 11 }}>Current Price Snapshot</span>
                <div style={{ fontWeight: 700 }}>{new Date(card.details.currentObservedAt).toLocaleString()}</div>
              </div>
            )}
            {!isOpen && card.details?.closedAt && (
              <div style={{ background: "rgba(255,255,255,0.02)", padding: 10, borderRadius: 8 }}>
                <span style={{ color: "#8b99ac", fontSize: 11 }}>Exit Time</span>
                <div style={{ fontWeight: 700 }}>{new Date(card.details.closedAt).toLocaleString()}</div>
              </div>
            )}
            {isOpen && card.details?.currentValueUsd != null && (
              <div style={{ background: "rgba(255,255,255,0.02)", padding: 10, borderRadius: 8 }}>
                <span style={{ color: "#8b99ac", fontSize: 11 }}>Current Value</span>
                <div style={{ fontWeight: 700 }}>${Number(card.details.currentValueUsd).toFixed(2)}</div>
              </div>
            )}
            {card.details?.marketCapUsd != null && (
              <div style={{ background: "rgba(255,255,255,0.02)", padding: 10, borderRadius: 8 }}>
                <span style={{ color: "#8b99ac", fontSize: 11 }}>Current Market Cap</span>
                <div style={{ fontWeight: 700 }}>${Number(card.details.marketCapUsd).toLocaleString("en-US", { maximumFractionDigits: 0 })}</div>
              </div>
            )}
            {card.duration_seconds != null && (
              <div style={{ background: "rgba(255,255,255,0.02)", padding: 10, borderRadius: 8 }}>
                <span style={{ color: "#8b99ac", fontSize: 11 }}>Hold Duration</span>
                <div style={{ fontWeight: 700 }}>{Math.floor(card.duration_seconds / 3600)}h {Math.floor((card.duration_seconds % 3600) / 60)}m</div>
              </div>
            )}
            {card.details?.feesUsd != null && (
              <div style={{ background: "rgba(255,255,255,0.02)", padding: 10, borderRadius: 8 }}>
                <span style={{ color: "#8b99ac", fontSize: 11 }}>Recorded Fees</span>
                <div style={{ fontWeight: 700 }}>${Number(card.details.feesUsd).toFixed(4)}</div>
              </div>
            )}
            <div style={{ background: "rgba(255,255,255,0.02)", padding: 10, borderRadius: 8 }}>
              <span style={{ color: "#8b99ac", fontSize: 11 }}>Generated Timestamp</span>
              <div style={{ fontWeight: 700 }}>{new Date(card.created_at).toLocaleString()}</div>
            </div>
          </div>

          {card.verification && (
            <div style={{marginTop:14,padding:12,borderRadius:8,border:"1px solid rgba(255,255,255,.12)",background:"rgba(255,255,255,.03)"}}>
              <strong style={{color:card.verification.status === "verified" ? "#86efac" : "#fbbf24"}}>Ledger verification: {card.verification.status.toUpperCase()}</strong>
              <div style={{color:"#8b99ac",fontSize:12,marginTop:5}}>{card.verification.status === "verified" ? `${card.verification.tradeCount || 0} paper ledger entries matched the saved card digest.` : (card.verification.reason || "The original source ledger could not be independently matched.")}</div>
              {card.verification.ledger?.length ? <div style={{overflowX:"auto",marginTop:10}}><table style={{width:"100%",fontSize:11,textAlign:"left"}}><thead><tr><th>Side</th><th>Time</th><th>Qty</th><th>Price</th><th>Fees</th></tr></thead><tbody>{card.verification.ledger.map(row => <tr key={row.id}><td>{row.side.toUpperCase()}</td><td>{new Date(row.executedAt).toLocaleString()}</td><td>{Number(row.quantity).toLocaleString()}</td><td>{formatPrice(row.priceUsd)}</td><td>${Number(row.feesUsd).toFixed(4)}</td></tr>)}</tbody></table></div> : null}
            </div>
          )}

          {card.tx_signature && (
            <div style={{ marginTop: 12, padding: "10px 12px", background: "rgba(59, 130, 246, 0.08)", borderRadius: 8, border: "1px solid rgba(59, 130, 246, 0.2)" }}>
              <div style={{ color: "#93c5fd", fontSize: 11, fontWeight: 700 }}>ON-CHAIN SOLANA TRANSACTION</div>
              <a
                href={`https://solscan.io/tx/${card.tx_signature}`}
                target="_blank"
                rel="noopener noreferrer"
                style={{ color: "#60a5fa", fontSize: 12, wordBreak: "break-all", fontFamily: "monospace", display: "inline-block", marginTop: 4 }}
              >
                {card.tx_signature} ↗
              </a>
            </div>
          )}

          {isLive ? (
            <div style={{ marginTop: 12, padding: "8px 12px", background: "rgba(239, 68, 68, 0.08)", borderRadius: 8, fontSize: 12, color: "#fca5a5" }}>
              <strong>Live trade data limitation:</strong> Transaction confirmation is checked, but amounts currently use stored Jupiter quote values. Actual on-chain fills, network fees, rent and multiple partial exits are not fully reconciled; this record is not accounting-grade.
            </div>
          ) : (
            <div style={{ marginTop: 12, padding: "8px 12px", background: "rgba(148, 163, 184, 0.06)", borderRadius: 8, fontSize: 12, color: "#94a3b8" }}>
              <strong>Paper simulation notice:</strong> This result is based on virtual paper-trading records, not a real wallet transaction.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
