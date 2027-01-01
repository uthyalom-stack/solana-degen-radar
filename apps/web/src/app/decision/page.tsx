"use client";
import { useState } from "react";

const API = process.env.NEXT_PUBLIC_RADAR_API_URL?.replace(/\/$/, "") || "";
type Probe = { status: string; provider?: string; model?: string; message?: string };
type Claim = { claim: string; kind: string; evidenceIds: string[] };
type Result = {
  status: string; modelStatus: string; model?: string | null; deterministicScore: number | null; coverage: number;
  factors: Array<{ key: string; label: string; score: number | null; status: string; explanation: string }>;
  assessment?: { summary?: string; confidence?: string; supportingEvidence?: Claim[]; opposingEvidence?: Claim[]; assumptions?: string[]; unknowns?: string[]; entryConsiderations?: string[]; exitConsiderations?: string[]; invalidationConditions?: string[]; error?: string } | null;
  guardrails?: string[];
};
async function request(path: string, body: unknown) {
  const secret = localStorage.getItem("radar_auth_secret") || "";
  const response = await fetch(API + path, { method: "POST", headers: { "content-type": "application/json", ...(secret ? { "x-radar-secret": secret } : {}) }, credentials: "include", cache: "no-store", body: JSON.stringify(body) });
  const data = await response.json();
  if (!response.ok) throw new Error(data?.error || ("Request failed (HTTP " + response.status + ")"));
  return data;
}
const panel: React.CSSProperties = { background: "#101725", border: "1px solid #273348", borderRadius: 14, padding: 20 };
const muted: React.CSSProperties = { color: "#9aa8bc", lineHeight: 1.65 };
function Items(props: { values?: string[] }) { return props.values?.length ? <ul>{props.values.map((value, index) => <li key={index}>{value}</li>)}</ul> : <p style={muted}>No supported information returned.</p>; }
function Claims(props: { values?: Claim[] }) { return props.values?.length ? <div>{props.values.map((value, index) => <p key={index} style={muted}>{value.kind}: {value.claim} {value.evidenceIds.length ? "[" + value.evidenceIds.join(", ") + "]" : "(no canonical evidence reference)"}</p>)}</div> : <p style={muted}>None returned.</p>; }

export default function DecisionPage() {
  const [mint, setMint] = useState("");
  const [probe, setProbe] = useState<Probe | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  async function verify() { setBusy("probe"); setError(""); setProbe(null); try { setProbe(await request("/api/ai/model-status", {})); } catch (e) { setError(e instanceof Error ? e.message : "Model verification failed"); } finally { setBusy(""); } }
  async function analyse() { setBusy("analysis"); setError(""); setResult(null); try { setResult(await request("/api/ai/decision", { mint: mint.trim() })); } catch (e) { setError(e instanceof Error ? e.message : "Analysis failed"); } finally { setBusy(""); } }
  return <main style={{ minHeight: "100vh", background: "#080b12", color: "#e8edf6", padding: "36px 18px", fontFamily: "system-ui, sans-serif" }}>
    <div style={{ maxWidth: 960, margin: "0 auto" }}>
      <a href="/" style={{ color: "#8ca8d8", textDecoration: "none" }}>← Radar dashboard</a>
      <p style={{ color: "#7f96ba", letterSpacing: 2, fontSize: 12, marginTop: 30 }}>SOLANA DEGEN RADAR / PHASE 4</p>
      <h1 style={{ fontSize: 34, margin: "8px 0" }}>AI Decision Engine</h1>
      <p style={{ ...muted, maxWidth: 760 }}>Evidence-backed token investigation. Scores show observed factors and data coverage, not probabilities or guaranteed outcomes. This tool never signs or executes transactions.</p>
      <section style={{ ...panel, marginTop: 24 }}>
        <h2 style={{ fontSize: 18, marginTop: 0 }}>Verify the actual AI connection</h2>
        <p style={muted}>This sends a small live request to the configured model. A configured binding by itself is not treated as proof that the model works.</p>
        <button onClick={verify} disabled={!!busy} style={{ padding: "11px 16px", border: 0, borderRadius: 8, background: "#a9c8ff", color: "#0a1220", fontWeight: 700 }}>{busy === "probe" ? "Checking model…" : "Verify AI connection"}</button>
        {probe && <p aria-live="polite" style={{ color: probe.status === "connected" ? "#8fdbb0" : "#e7c58b", lineHeight: 1.6 }}><strong>{probe.status.toUpperCase()}</strong> · {probe.provider || "No provider"} · {probe.model || "No model"}<br />{probe.message}</p>}
      </section>
      <section style={{ ...panel, marginTop: 16 }}>
        <h2 style={{ fontSize: 18, marginTop: 0 }}>Analyse a token</h2>
        <label htmlFor="mint" style={{ display: "block", ...muted, marginBottom: 8 }}>Solana token mint</label>
        <input id="mint" value={mint} onChange={e => setMint(e.target.value)} placeholder="Paste token mint address" style={{ width: "100%", boxSizing: "border-box", padding: 13, background: "#090f1a", color: "white", border: "1px solid #34435b", borderRadius: 8 }} />
        <button onClick={analyse} disabled={!!busy || !mint.trim()} style={{ marginTop: 14, padding: "12px 18px", border: 0, borderRadius: 8, background: "#a9c8ff", color: "#0a1220", fontWeight: 700 }}>{busy === "analysis" ? "Analysing evidence…" : "Generate decision assessment"}</button>
      </section>
      {error && <p role="alert" style={{ color: "#ff9b9b", marginTop: 18 }}>{error}</p>}
      {result && <section aria-live="polite" style={{ marginTop: 18, display: "grid", gap: 14 }}>
        <div style={panel}>
          <div style={{ display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}><strong style={{ fontSize: 20 }}>{result.status.replaceAll("_", " ").toUpperCase()}</strong><span style={muted}>{result.modelStatus} · {result.model || "No model"}</span></div>
          <div style={{ display: "flex", gap: 28, flexWrap: "wrap", marginTop: 18 }}><div><div style={muted}>Deterministic score</div><strong style={{ fontSize: 30 }}>{result.deterministicScore ?? "—"}<small style={{ fontSize: 13 }}> / 100</small></strong></div><div><div style={muted}>Evidence coverage</div><strong style={{ fontSize: 30 }}>{result.coverage}%</strong></div></div>
          <p style={muted}>Low coverage means the radar lacks current information. It does not mean a token is low-risk.</p>
          {result.assessment?.summary && <p style={{ lineHeight: 1.75 }}>{result.assessment.summary}</p>}
          {result.assessment?.confidence && <p style={muted}>Model confidence: {result.assessment.confidence}</p>}
          {result.assessment?.error && <p style={{ color: "#e7c58b" }}>Model response unavailable: {result.assessment.error}</p>}
        </div>
        <div style={panel}><h2 style={{ marginTop: 0, fontSize: 18 }}>Factor breakdown</h2>{result.factors.map(f => <div key={f.key} style={{ borderTop: "1px solid #273348", paddingTop: 10 }}><div style={{ display: "flex", justifyContent: "space-between", gap: 10 }}><strong>{f.label}</strong><span>{f.score ?? "Unknown"} · {f.status}</span></div><p style={muted}>{f.explanation}</p></div>)}</div>
        <div style={{ ...panel, display: "grid", gap: 12 }}><h2 style={{ margin: 0, fontSize: 18 }}>Evidence and interpretation</h2><div><strong>Supporting evidence</strong><Claims values={result.assessment?.supportingEvidence} /></div><div><strong>Counter-evidence</strong><Claims values={result.assessment?.opposingEvidence} /></div></div>
        <div style={{ ...panel, display: "grid", gap: 12 }}><div><strong>Assumptions</strong><Items values={result.assessment?.assumptions} /></div><div><strong>Unknowns and data gaps</strong><Items values={result.assessment?.unknowns} /></div><div><strong>Entry considerations</strong><Items values={result.assessment?.entryConsiderations} /></div><div><strong>Exit considerations</strong><Items values={result.assessment?.exitConsiderations} /></div><div><strong>Thesis invalidation conditions</strong><Items values={result.assessment?.invalidationConditions} /></div></div>
        <div style={panel}><strong>Guardrails</strong><Items values={result.guardrails} /></div>
      </section>}
    </div>
  </main>;
}
