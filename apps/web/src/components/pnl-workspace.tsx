"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { buildPnlCardSvg } from "../lib/pnl-card";
import { filterTransactionsForWallet } from "../lib/wallet-scope";

type PaperPosition = {
  id: string; mint: string; symbol?: string; name?: string; status: "open" | "closed";
  quantity: number; entry_price_usd: number; entry_value_usd: number; fees_usd?: number;
  opened_at?: string; closed_at?: string; exit_price_usd?: number; realized_pnl_usd?: number;
  current_price_usd?: number; current_value_usd?: number | null; unrealized_pnl_usd?: number | null; unrealized_pnl_pct?: number | null;
  price_status?: "fresh" | "stale" | "unknown"; price_updated_at?: string;
};
type PaperTrade = { position_id: string; side: "buy" | "sell"; notional_usd: number; quantity: number; executed_at: string };
type Portfolio = { positions?: PaperPosition[]; trades?: PaperTrade[] };
type LiveTransaction = {
  signature: string; walletAddress: string; inputMint: string; outputMint: string;
  inputAmount: number; outputAmount: number; status: "submitted" | "confirming" | "confirmed" | "failed" | "expired";
  submittedAt: string; confirmedAt?: string; errorMessage?: string; networkFeeLamports?: number; priorityFeeLamports?: number;
};
type GeneratedCard = {
  cardId: string; tradeType: "PAPER" | "LIVE"; symbol?: string; name?: string; mint?: string; imageUrl?: string;
  investedUsd: number; realizedPnlUsd: number; unrealizedPnlUsd?: number; totalPnlUsd?: number;
  positionStatus?: "open" | "closed"; currentPriceUsd?: number; currentValueUsd?: number; marketCapUsd?: number;
  roiPct: number; createdAt: string;
  buyPriceUsd?: number; sellPriceUsd?: number; quantity?: number; durationSeconds?: number;
  details?: { openedAt?: string; closedAt?: string; feesUsd?: number; durationSeconds?: number; buyPriceUsd?: number; sellPriceUsd?: number; quantity?: number; exitTxSignature?: string | null; positionStatus?: "open" | "closed"; currentPriceUsd?: number; currentValueUsd?: number; marketCapUsd?: number; currentObservedAt?: string; realizedPnlUsd?: number; unrealizedPnlUsd?: number; totalPnlUsd?: number; imageUrl?: string };
  isPublic?: boolean;
  txSignature?: string; verificationUrl?: string;
};

const API = process.env.NEXT_PUBLIC_RADAR_API_URL?.replace(/\/$/, "") || "";
const SOL_MINT = "So11111111111111111111111111111111111111112";
const money = (value?: number) => {
  const num = Number(value);
  if (!Number.isFinite(num)) return "—";
  return `${num < 0 ? "-" : ""}${Math.abs(num).toFixed(2)}`;
};
const price = (value?: number | null) => {
  const num = Number(value);
  if (value == null || !Number.isFinite(num)) return "—";
  return "$" + num.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 12 });
};

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const secret = typeof window !== "undefined" ? localStorage.getItem("radar_auth_secret") || "" : "";
  const response = await fetch(`${API}${path}`, {
    ...init, credentials: "include", cache: "no-store",
    headers: { "content-type": "application/json", ...(secret ? { "x-radar-secret": secret } : {}), ...(init?.headers || {}) },
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data?.error || `Request failed (${response.status})`);
  return data as T;
}

function tokenFallbackImageDataUrl(value: string): string {
  const label = value.slice(0, 2).toUpperCase().replace(/[&<>"]/g, "");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96"><rect width="96" height="96" rx="48" fill="#24364c"/><text x="48" y="58" text-anchor="middle" fill="#fff" font-family="Arial,sans-serif" font-size="32" font-weight="700">${label}</text></svg>`;
  return "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
}

async function fetchTokenImageDataUrl(url: string): Promise<string> {
  const parsed = new URL(url);
  if (parsed.protocol !== "https:") throw new Error("Only HTTPS token images are supported");
  const response = await fetch(parsed.toString(), { mode: "cors", credentials: "omit", cache: "force-cache" });
  if (!response.ok) throw new Error("Token image could not be fetched");
  const blob = await response.blob();
  if (!blob.type.startsWith("image/") || blob.size > 1_000_000) throw new Error("Token image is not a supported small image");
  return await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => typeof reader.result === "string" ? resolve(reader.result) : reject(new Error("Token image conversion failed"));
    reader.onerror = () => reject(new Error("Token image conversion failed"));
    reader.readAsDataURL(blob);
  });
}

export default function PnlWorkspace({ walletAddress, sessionId = "default" }: { walletAddress?: string | null; sessionId?: string }) {
  const [positions, setPositions] = useState<PaperPosition[]>([]);
  const [paperTrades, setPaperTrades] = useState<PaperTrade[]>([]);
  const [liveTransactions, setLiveTransactions] = useState<LiveTransaction[]>([]);
  const [loadedWalletAddress, setLoadedWalletAddress] = useState<string | null>(null);
  const [mode, setMode] = useState<"PAPER" | "LIVE">("PAPER");
  const [selectedId, setSelectedId] = useState("");
  const [isPublic, setIsPublic] = useState(false);
  const [generated, setGenerated] = useState<GeneratedCard | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const loadGeneration = useRef(0);

  const load = useCallback(async () => {
    const generation = ++loadGeneration.current;
    setError("");
    // Clear the previous session and wallet immediately. If the next request fails,
    // stale positions or another account's transactions must never remain visible.
    setPositions([]);
    setPaperTrades([]);
    setLiveTransactions([]);
    setLoadedWalletAddress(null);
    try {
      const portfolio = await request<Portfolio>(`/api/portfolio?sessionId=${encodeURIComponent(sessionId)}`);
      if (generation !== loadGeneration.current) return;
      setPositions(portfolio.positions || []);
      setPaperTrades(portfolio.trades || []);
    } catch (cause) {
      if (generation === loadGeneration.current) setError(cause instanceof Error ? cause.message : "Could not load paper trades.");
    }
    if (walletAddress && generation === loadGeneration.current) {
      try {
        const history = await request<LiveTransaction[]>(`/api/swap/history?wallet=${encodeURIComponent(walletAddress)}`);
        if (generation !== loadGeneration.current) return;
        setLiveTransactions(filterTransactionsForWallet(history, walletAddress));
        setLoadedWalletAddress(walletAddress);
      } catch (cause) {
        if (generation === loadGeneration.current) setError(cause instanceof Error ? cause.message : "Could not load live wallet transactions.");
      }
    }
  }, [walletAddress, sessionId]);

  useEffect(() => {
    setSelectedId("");
    setGenerated(null);
    void load();
    return () => { loadGeneration.current += 1; };
  }, [load]);

  const walletHistoryReady = Boolean(walletAddress && loadedWalletAddress?.toLowerCase() === walletAddress.toLowerCase());
  const liveBuys = (walletHistoryReady ? liveTransactions : []).filter(tx =>
    tx.status === "confirmed" && tx.inputMint === SOL_MINT && tx.outputMint !== SOL_MINT
  );
  const selectedPaper = positions.find(position => position.id === selectedId) || null;
  const selectedLive = liveBuys.find(tx => tx.signature === selectedId) || null;

  async function generate() {
    if (mode === "PAPER" && !selectedPaper) return;
    if (mode === "LIVE") {
      setError("Live PnL cards are not accounting-grade yet. Exact on-chain fills, network fees and historical USD conversion must be reconciled first.");
      return;
    }
    setBusy(true); setError(""); setNotice(""); setGenerated(null);
    try {
      const payload = mode === "PAPER"
        ? { cardType: "trade", tradeType: "PAPER", positionId: selectedPaper!.id, isPublic }
        : { cardType: "trade", tradeType: "LIVE", txSignature: selectedLive!.signature, isPublic };
      const card = await request<GeneratedCard>("/api/pnl/generate", { method: "POST", body: JSON.stringify(payload) });
      setGenerated(card);
      setNotice(`${mode === "PAPER" ? "Paper" : "Live"} PnL card generated from recorded trade data.`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not generate the PnL card.");
    } finally { setBusy(false); }
  }

  async function copyShareLink() {
    if (!generated?.cardId || !generated.isPublic || typeof window === "undefined") return;
    try {
      const path = generated.verificationUrl || `/verify/${generated.cardId}`;
      await navigator.clipboard.writeText(new URL(path, window.location.origin).toString());
      setNotice("Public verification page link copied.");
    } catch { setError("Clipboard access was blocked. Copy the link shown below."); }
  }

  async function sharePnlImage() {
    if (!generated || typeof window === "undefined") return;
    setError("");
    try {
      const svg = buildPnlCardSvg({
        cardId: generated.cardId,
        tradeType: generated.tradeType,
        symbol: generated.symbol,
        name: generated.name,
        mint: generated.mint,
        imageDataUrl: generated.imageUrl ? await fetchTokenImageDataUrl(generated.imageUrl).catch(() => undefined) : undefined,
        investedUsd: generated.investedUsd,
        realizedPnlUsd: generated.realizedPnlUsd,
        unrealizedPnlUsd: generated.unrealizedPnlUsd,
        totalPnlUsd: generated.totalPnlUsd,
        positionStatus: generated.positionStatus || generated.details?.positionStatus,
        currentPriceUsd: generated.currentPriceUsd ?? generated.details?.currentPriceUsd,
        currentValueUsd: generated.currentValueUsd ?? generated.details?.currentValueUsd,
        marketCapUsd: generated.marketCapUsd ?? generated.details?.marketCapUsd,
        roiPct: generated.roiPct,
        buyPriceUsd: generated.buyPriceUsd ?? generated.details?.buyPriceUsd,
        sellPriceUsd: generated.sellPriceUsd ?? generated.details?.sellPriceUsd,
        quantity: generated.quantity ?? generated.details?.quantity,
        openedAt: generated.details?.openedAt,
        closedAt: generated.details?.closedAt,
        currentObservedAt: generated.details?.currentObservedAt,
        durationSeconds: generated.durationSeconds ?? generated.details?.durationSeconds,
        verificationUrl: generated.isPublic && generated.verificationUrl ? new URL(generated.verificationUrl, window.location.origin).toString() : undefined,
        txSignature: generated.txSignature,
      });
      const svgUrl = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml;charset=utf-8" }));
      try {
        const image = new Image();
        image.src = svgUrl;
        await image.decode();
        const canvas = document.createElement("canvas");
        canvas.width = 1200;
        canvas.height = 675;
        const context = canvas.getContext("2d");
        if (!context) throw new Error("Could not create the PnL image canvas");
        context.drawImage(image, 0, 0, canvas.width, canvas.height);
        const png = await new Promise<Blob>((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error("PNG image export failed")), "image/png"));
        const file = new File([png], `solana-degen-pnl-${generated.cardId}.png`, { type: "image/png" });
        if (navigator.share && navigator.canShare?.({ files: [file] })) {
          await navigator.share({ files: [file], title: `${generated.symbol || "Token"} PnL result` });
          setNotice("PnL image shared.");
        } else {
          const pngUrl = URL.createObjectURL(png);
          const link = document.createElement("a");
          link.href = pngUrl;
          link.download = file.name;
          link.click();
          URL.revokeObjectURL(pngUrl);
          setNotice("PnL image downloaded as PNG.");
        }
      } finally {
        URL.revokeObjectURL(svgUrl);
      }
    } catch (cause) {
      if (cause instanceof Error && cause.name === "AbortError") return;
      setError(cause instanceof Error ? cause.message : "Could not create the PnL image.");
    }
  }

  const selectedPaperBuy = selectedPaper ? paperTrades.find(trade => trade.position_id === selectedPaper.id && trade.side === "buy") : undefined;
  const paperInvested = Number(selectedPaperBuy?.notional_usd || 0);
  const paperRealizedPnl = Number(selectedPaper?.realized_pnl_usd || 0);
  const paperMarkAvailable = selectedPaper?.status === "closed" || selectedPaper?.price_status === "fresh";
  const paperUnrealizedPnl = selectedPaper?.status === "closed" ? 0 : selectedPaper?.unrealized_pnl_usd ?? null;
  const paperPnl = paperMarkAvailable && paperUnrealizedPnl != null ? paperRealizedPnl + paperUnrealizedPnl : null;
  const paperRoi = paperInvested > 0 && paperPnl != null ? paperPnl / paperInvested * 100 : null;
  const generatedPositionStatus = generated?.positionStatus || generated?.details?.positionStatus || "closed";
  const generatedTotalPnl = generated
    ? Number(generated.totalPnlUsd ?? (Number(generated.realizedPnlUsd || 0) + Number(generated.unrealizedPnlUsd || 0)))
    : 0;

  return (
    <section className="pnl-workspace">
      <div className="workspace-heading" style={{display:"flex",justifyContent:"space-between",alignItems:"center",gap:12,flexWrap:"wrap"}}>
        <div><div className="muted small">TRADE RECORDS / SHAREABLE RESULTS</div><h2 style={{margin:"6px 0"}}>PnL Card Generator</h2>
          <p className="muted small">Generate verifiable result cards from your paper positions or confirmed wallet trades.</p></div>
        <button className="button outline" onClick={() => void load()} disabled={busy}>Refresh trades</button>
      </div>
      {error && <div className="alert-row" role="alert">{error}</div>}
      {notice && <div className="alert-row" style={{color:"#86efac"}} role="status">{notice}</div>}

      <div style={{display:"flex",gap:8,marginTop:16}}>
        <button className={mode === "PAPER" ? "button primary" : "button outline"} onClick={() => {setMode("PAPER");setSelectedId("");setGenerated(null);}}>Paper Trading</button>
        <button className={mode === "LIVE" ? "button primary" : "button outline"} onClick={() => {setMode("LIVE");setSelectedId("");setGenerated(null);}}>Live Trading</button>
      </div>

      <div className="panel" style={{marginTop:12}}>
        {mode === "PAPER" ? <>
          <label htmlFor="pnl-trade-select" className="muted small">SELECT A PAPER POSITION</label>
          <select id="pnl-trade-select" value={selectedId} onChange={event => {setSelectedId(event.target.value);setGenerated(null);}} style={{display:"block",width:"100%",marginTop:8,padding:12,borderRadius:10,background:"var(--panel, #111827)",color:"inherit",border:"1px solid var(--border, #334155)"}}>
            <option value=""> {positions.length ? "Choose a paper position" : "No paper positions yet"} </option>
            {positions.map(position => {
              const total = position.status === "closed" || position.price_status === "fresh"
                ? Number(position.realized_pnl_usd || 0) + Number(position.unrealized_pnl_usd || 0)
                : null;
              return <option key={position.id} value={position.id}>{position.symbol || position.mint.slice(0,8)} · {position.status.toUpperCase()} · {new Date(position.opened_at || position.closed_at || "").toLocaleString()} · {total == null ? "PnL unavailable" : money(total)}</option>;
            })}
          </select>
          {selectedPaper && <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(140px,1fr))",gap:12,marginTop:16}}>
            <div><div className="muted tiny">TOKEN</div><strong>{selectedPaper.symbol || selectedPaper.mint.slice(0,8)}</strong><div className="muted tiny">{selectedPaper.mint.slice(0,18)}…</div></div>
            <div><div className="muted tiny">STATUS</div><strong>{selectedPaper.status.toUpperCase()}</strong></div>
            <div><div className="muted tiny">INITIAL INVESTED</div><strong>{paperInvested > 0 ? money(paperInvested) : "Ledger unavailable"}</strong></div>
            <div><div className="muted tiny">REALIZED PNL</div><strong style={{color:paperRealizedPnl >= 0 ? "#4ade80" : "#f87171"}}>{paperRealizedPnl >= 0 ? "+" : ""}{money(paperRealizedPnl)}</strong></div>
            {selectedPaper.status === "open" && <div><div className="muted tiny">UNREALIZED PNL</div><strong style={{color:paperUnrealizedPnl == null ? "var(--muted)" : paperUnrealizedPnl >= 0 ? "#4ade80" : "#f87171"}}>{paperUnrealizedPnl == null ? "Unavailable · stale / missing price" : `${paperUnrealizedPnl >= 0 ? "+" : ""}${money(paperUnrealizedPnl)}`}</strong></div>}
            <div><div className="muted tiny">TOTAL PNL</div><strong style={{color:paperPnl == null ? "var(--muted)" : paperPnl >= 0 ? "#4ade80" : "#f87171"}}>{paperPnl == null ? "Unavailable" : `${paperPnl >= 0 ? "+" : ""}${money(paperPnl)}`}</strong></div>
            <div><div className="muted tiny">ROI</div><strong style={{color:paperRoi == null ? "var(--muted)" : paperRoi >= 0 ? "#4ade80" : "#f87171"}}>{paperRoi == null ? "Unavailable" : `${paperRoi >= 0 ? "+" : ""}${paperRoi.toFixed(2)}%`}</strong></div>
            {selectedPaper.status === "open" && <div><div className="muted tiny">CURRENT PRICE</div><strong>{price(selectedPaper.current_price_usd)}</strong><div className="muted tiny">Price: {selectedPaper.price_status || "unknown"}</div></div>}
          </div>}
          <div style={{marginTop:18}}><h3>Paper positions ({positions.length})</h3>
            {positions.length === 0 ? <div className="muted small">Open and closed paper positions will appear here.</div> :
              <div className="table-wrap"><table><thead><tr><th>Token</th><th>Status</th><th>Entry / Exit</th><th>Initial Invested</th><th>Total PnL</th><th>Action</th></tr></thead><tbody>
                {positions.map(position => {
                  const buy = paperTrades.find(trade => trade.position_id === position.id && trade.side === "buy");
                  const invested = Number(buy?.notional_usd || 0);
                  const total = position.status === "closed" || position.price_status === "fresh"
                    ? Number(position.realized_pnl_usd || 0) + Number(position.unrealized_pnl_usd || 0)
                    : null;
                  return <tr key={position.id}><td><strong>{position.symbol || position.mint.slice(0,8)}</strong><div className="muted tiny">{position.mint.slice(0,14)}…</div></td><td>{position.status.toUpperCase()}</td><td>{position.status === "open" ? (position.opened_at ? new Date(position.opened_at).toLocaleString() : "—") : (position.closed_at ? new Date(position.closed_at).toLocaleString() : "—")}</td><td>{invested > 0 ? money(invested) : "—"}</td><td style={{color:total == null ? "var(--muted)" : total >= 0 ? "#4ade80" : "#f87171"}}>{total == null ? "Unavailable · stale price" : `${total >= 0 ? "+" : ""}${money(total)}`}</td><td><button className="button outline" style={{padding:"6px 10px",fontSize:11}} onClick={() => {setSelectedId(position.id);setGenerated(null);window.scrollTo({top:0,behavior:"smooth"});}}>Select position</button></td></tr>;
                })}
              </tbody></table></div>}
          </div>
        </> : <>
          <div className="muted small">CONNECTED PHANTOM WALLET</div>
          <strong style={{wordBreak:"break-all"}}>{walletAddress || "Connect Phantom in Live Trading to view its transactions."}</strong>
          {walletAddress && <div className="muted tiny" style={{marginTop:6}}>Only confirmed swaps recorded for this connected wallet are listed. A buy alone is not realized PnL. Live PnL cards remain disabled until actual token fills, network fees, rent changes and historical USD conversion are reconciled.</div>}
          <label htmlFor="pnl-live-select" className="muted small" style={{display:"block",marginTop:16}}>SELECT A CONFIRMED LIVE BUY</label>
          <select id="pnl-live-select" value={selectedId} onChange={event => {setSelectedId(event.target.value);setGenerated(null);}} style={{display:"block",width:"100%",marginTop:8,padding:12,borderRadius:10,background:"var(--panel, #111827)",color:"inherit",border:"1px solid var(--border, #334155)"}}>
            <option value="">{liveBuys.length ? "Choose a confirmed live buy" : "No confirmed live buys recorded for this wallet"}</option>
            {liveBuys.map(tx => <option key={tx.signature} value={tx.signature}>{tx.outputMint.slice(0,8)}… · {new Date(tx.confirmedAt || tx.submittedAt).toLocaleString()} · {tx.signature.slice(0,10)}</option>)}
          </select>
          {selectedLive && <div className="muted small" style={{marginTop:14,display:"grid",gap:6}}>
            <div>Token mint: <strong>{selectedLive.outputMint}</strong></div>
            <div>Recorded input: <strong>{selectedLive.inputAmount} SOL</strong></div>
            <div>Confirmed network fee: <strong>{selectedLive.networkFeeLamports == null ? "Not available" : `${selectedLive.networkFeeLamports.toLocaleString()} lamports`}</strong></div>
            <div>Priority fee estimate: <strong>{selectedLive.priorityFeeLamports == null ? "Not available" : `${selectedLive.priorityFeeLamports.toLocaleString()} lamports`}</strong></div>
            <div>Transaction: <a href={`https://solscan.io/tx/${selectedLive.signature}`} target="_blank" rel="noreferrer">View on Solscan</a></div>
            <div>Generation checks for a matching confirmed sell. If there is no recorded sell, no realized PnL card should be issued.</div>
          </div>}
          <div style={{marginTop:18}}><h3>Confirmed live transactions ({liveTransactions.filter(tx => tx.status === "confirmed").length})</h3>
            {!walletAddress ? <div className="muted small">Connect Phantom to load wallet history.</div> :
              liveTransactions.length === 0 ? <div className="muted small">No recorded swaps found for this wallet.</div> :
              <div className="table-wrap"><table><thead><tr><th>Direction</th><th>Token</th><th>Status</th><th>Time</th><th>Signature</th></tr></thead><tbody>
                {liveTransactions.map(tx => <tr key={tx.signature}><td>{tx.inputMint === SOL_MINT ? "Buy" : tx.outputMint === SOL_MINT ? "Sell" : "Swap"}</td><td>{tx.inputMint === SOL_MINT ? tx.outputMint.slice(0,8) : tx.inputMint.slice(0,8)}</td><td>{tx.status}</td><td>{new Date(tx.confirmedAt || tx.submittedAt).toLocaleString()}</td><td><a href={`https://solscan.io/tx/${tx.signature}`} target="_blank" rel="noreferrer">{tx.signature.slice(0,10)}…</a></td></tr>)}
              </tbody></table></div>}
          </div>
        </>}
        <label style={{display:"flex",alignItems:"center",gap:9,marginTop:18,fontSize:13}}>
          <input type="checkbox" checked={isPublic} onChange={event => { setIsPublic(event.target.checked); setGenerated(null); }} /> Make the generated card publicly verifiable (anyone with the link can view its record)
        </label>
        <button className="button primary" style={{marginTop:16}} disabled={busy || (mode === "PAPER" ? !selectedPaper : true)} onClick={() => void generate()}>{busy ? "Generating…" : mode === "PAPER" ? "Generate PnL card" : "Live PnL not verified"}</button>
      </div>

      {generated && <div className="panel" style={{marginTop:18,maxWidth:820}}>
        <div className="muted tiny">SOLANA DEGEN RADAR · {generated.cardId}</div>
        <div style={{display:"flex",alignItems:"center",gap:12,margin:"10px 0 4px"}}>
          {generated.imageUrl ? <img src={generated.imageUrl} alt="" width={48} height={48} style={{width:48,height:48,objectFit:"cover",borderRadius:"50%",background:"#1e293b"}} referrerPolicy="no-referrer" onError={event => { event.currentTarget.onerror = null; event.currentTarget.src = tokenFallbackImageDataUrl(generated.symbol || "T"); }} /> : <div aria-hidden="true" style={{width:48,height:48,borderRadius:"50%",display:"grid",placeItems:"center",background:"#24364c",fontWeight:800}}>{(generated.symbol || "T").slice(0,2)}</div>}
          <div><h3 style={{margin:"0 0 4px"}}>{generated.symbol || "Trade"} result</h3><div className="muted tiny">{generated.name || generated.mint}</div></div>
        </div>
        <div className="muted tiny">{generatedPositionStatus === "open" ? "OPEN POSITION · TOTAL PNL" : "CLOSED TRADE · REALIZED PNL"}</div>
        <div style={{fontSize:34,fontWeight:800,letterSpacing:"-1px",color:generatedTotalPnl >= 0 ? "#4ade80" : "#f87171"}}>{generatedTotalPnl >= 0 ? "+" : ""}{money(generatedTotalPnl)}</div>
        <div className="muted small">{generated.roiPct >= 0 ? "+" : ""}{Number(generated.roiPct).toFixed(2)}% ROI · {generated.tradeType} {generatedPositionStatus.toUpperCase()}</div>
        <div className="muted tiny" style={{marginTop:14}}>Invested {money(generated.investedUsd)} · Entry {generated.details?.openedAt ? new Date(generated.details.openedAt).toLocaleString() : "—"} · {generatedPositionStatus === "open" ? "As of" : "Exit"} {generatedPositionStatus === "open" ? (generated.details?.currentObservedAt ? new Date(generated.details.currentObservedAt).toLocaleString() : "—") : (generated.details?.closedAt ? new Date(generated.details.closedAt).toLocaleString() : "—")} · Hold {Math.floor((generated.durationSeconds || generated.details?.durationSeconds || 0) / 60)} min</div>
        <img alt={`${generated.symbol || "Token"} PnL share card`} src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(buildPnlCardSvg({ cardId: generated.cardId, tradeType: generated.tradeType, symbol: generated.symbol, name: generated.name, mint: generated.mint, investedUsd: generated.investedUsd, realizedPnlUsd: generated.realizedPnlUsd, unrealizedPnlUsd: generated.unrealizedPnlUsd, totalPnlUsd: generated.totalPnlUsd, positionStatus: generated.positionStatus || generated.details?.positionStatus, currentPriceUsd: generated.currentPriceUsd ?? generated.details?.currentPriceUsd, currentValueUsd: generated.currentValueUsd ?? generated.details?.currentValueUsd, marketCapUsd: generated.marketCapUsd ?? generated.details?.marketCapUsd, roiPct: generated.roiPct, buyPriceUsd: generated.buyPriceUsd ?? generated.details?.buyPriceUsd, sellPriceUsd: generated.sellPriceUsd ?? generated.details?.sellPriceUsd, quantity: generated.quantity ?? generated.details?.quantity, openedAt: generated.details?.openedAt, closedAt: generated.details?.closedAt, currentObservedAt: generated.details?.currentObservedAt, durationSeconds: generated.durationSeconds ?? generated.details?.durationSeconds, verificationUrl: generated.isPublic ? generated.verificationUrl : undefined, txSignature: generated.txSignature }))}`} style={{display:"block",width:"100%",height:"auto",borderRadius:14,marginTop:18,border:"1px solid var(--border, #334155)"}} />
        <div style={{display:"flex",gap:10,flexWrap:"wrap",marginTop:16}}>
          <button className="button primary" onClick={() => void sharePnlImage()}>Share / Download PNG</button>
          <button className="button outline" onClick={() => void copyShareLink()} disabled={!generated.isPublic}>Copy verification link</button>
          {!generated.isPublic && <span className="muted tiny" style={{alignSelf:"center"}}>Private card · verification link is not public</span>}
        </div>
        {generated.isPublic && <p className="muted tiny" style={{marginTop:10,wordBreak:"break-all"}}>{typeof window !== "undefined" ? new URL(generated.verificationUrl || `/verify/${generated.cardId}`, window.location.origin).toString() : generated.verificationUrl}</p>}
      </div>}
    </section>
  );
}
