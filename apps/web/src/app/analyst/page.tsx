"use client";

import { FormEvent, useState } from "react";

const API = process.env.NEXT_PUBLIC_RADAR_API_URL?.replace(/\/$/, "") || "";

type AnalystResult = {
  status: string;
  message?: string;
  answer?: string;
  model?: string;
  provider?: string;
  context?: {
    evidenceCount?: number;
    evidenceCoverage?: string;
    mint?: string | null;
    token?: unknown;
    evidence?: unknown[];
    evidenceReferences?: Array<{ id: string; family: string; type: string; provider: string; observedAt: string; confidence: string }>;
    knowledgeMatches?: Array<{ chunkId: string; title: string; source: string; score: number; content: string }>;
  };
};

export default function AnalystPage() {
  const [question, setQuestion] = useState("");
  const [mint, setMint] = useState("");
  const [result, setResult] = useState<AnalystResult | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setLoading(true);
    setError("");
    setResult(null);
    try {
      const secret = typeof window !== "undefined" ? localStorage.getItem("radar_auth_secret") || "" : "";
      const response = await fetch(`${API}/api/ai/analyst`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...(secret ? { "x-radar-secret": secret } : {}),
        },
        credentials: "include",
        cache: "no-store",
        body: JSON.stringify({ question, mint: mint.trim() || null }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body?.error || `Analyst request failed (HTTP ${response.status})`);
      setResult(body);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Analyst request failed");
    } finally {
      setLoading(false);
    }
  }

  return (
    <main style={{ minHeight: "100vh", background: "#080b12", color: "#e8edf6", padding: "40px 20px", fontFamily: "system-ui, sans-serif" }}>
      <div style={{ maxWidth: 920, margin: "0 auto" }}>
        <a href="/" style={{ color: "#8ca8d8", textDecoration: "none" }}>← Radar dashboard</a>
        <p style={{ color: "#7f96ba", letterSpacing: 2, fontSize: 12, marginTop: 34 }}>SOLANA DEGEN RADAR / RESEARCH</p>
        <h1 style={{ fontSize: 36, margin: "8px 0" }}>AI Analyst</h1>
        <p style={{ color: "#9aa8bc", maxWidth: 680, lineHeight: 1.6 }}>
          Ask questions against the radar's recorded evidence. Answers separate observed facts, inference and unknowns. The analyst does not execute trades or produce guaranteed returns.
        </p>
        <p><a href="/knowledge" style={{ color: "#a9c8ff" }}>Open Knowledge Base →</a> · <a href="/decision" style={{ color: "#a9c8ff" }}>Open AI Decision Engine →</a></p>

        <form onSubmit={submit} style={{ marginTop: 28, padding: 22, border: "1px solid #273348", borderRadius: 14, background: "#101725" }}>
          <label htmlFor="mint" style={{ display: "block", color: "#9aa8bc", fontSize: 13, marginBottom: 8 }}>Token mint (optional)</label>
          <input id="mint" value={mint} onChange={event => setMint(event.target.value)} placeholder="Solana mint address" style={{ width: "100%", padding: 13, background: "#090f1a", color: "white", border: "1px solid #34435b", borderRadius: 8, marginBottom: 18 }} />
          <label htmlFor="question" style={{ display: "block", color: "#9aa8bc", fontSize: 13, marginBottom: 8 }}>Research question</label>
          <textarea id="question" required maxLength={4000} rows={5} value={question} onChange={event => setQuestion(event.target.value)} placeholder="What does the recorded creator history and holder evidence tell us? What are the main unknowns?" style={{ width: "100%", padding: 13, resize: "vertical", background: "#090f1a", color: "white", border: "1px solid #34435b", borderRadius: 8 }} />
          <button disabled={loading || !question.trim()} type="submit" style={{ marginTop: 16, padding: "12px 18px", borderRadius: 8, border: 0, background: loading ? "#53627a" : "#a9c8ff", color: "#0a1220", fontWeight: 700, cursor: loading ? "wait" : "pointer" }}>
            {loading ? "Reviewing evidence…" : "Analyse evidence"}
          </button>
        </form>

        {error && <p role="alert" style={{ color: "#ff9b9b", marginTop: 20 }}>{error}</p>}
        {result && (
          <section aria-live="polite" style={{ marginTop: 24, padding: 24, border: "1px solid #273348", borderRadius: 14, background: "#101725" }}>
            <div style={{ display: "flex", justifyContent: "space-between", gap: 16, flexWrap: "wrap", color: "#9aa8bc", fontSize: 12 }}>
              <span>{result.status.toUpperCase()}</span>
              <span>{result.context?.evidenceCount ?? 0} evidence records · {result.context?.evidenceCoverage || "coverage unavailable"}</span>
            </div>
            {result.message && <p style={{ color: "#e7c58b", lineHeight: 1.6 }}>{result.message}</p>}
            {result.answer && <article style={{ whiteSpace: "pre-wrap", lineHeight: 1.75, marginTop: 18 }}>{result.answer}</article>}
            {result.context?.evidenceReferences?.length ? (
              <div style={{ marginTop: 20, borderTop: "1px solid #273348", paddingTop: 14 }}>
                <strong>Evidence references</strong>
                <div style={{ marginTop: 10, display: "grid", gap: 8 }}>
                  {result.context.evidenceReferences.map(reference => (
                    <div key={reference.id} style={{ color: "#9aa8bc", fontSize: 12 }}>
                      <span style={{ color: "#a9c8ff" }}>{reference.id}</span> · {reference.family}/{reference.type} · {reference.provider} · {reference.confidence} · {reference.observedAt}
                    </div>
                  ))}
                </div>
              </div>
            ) : null}
            {result.context?.knowledgeMatches?.length ? (
              <div style={{ marginTop: 22, borderTop: "1px solid #273348", paddingTop: 16 }}>
                <strong>Retrieved knowledge passages</strong>
                {result.context.knowledgeMatches.map(match => (
                  <div key={match.chunkId} style={{ marginTop: 12 }}>
                    <div style={{ color: "#a9c8ff", fontSize: 13 }}>{match.title} · {match.source} · {match.chunkId}</div>
                    <p style={{ color: "#aebbd0", lineHeight: 1.55, whiteSpace: "pre-wrap" }}>{match.content}</p>
                  </div>
                ))}
              </div>
            ) : null}
            {result.model && <p style={{ color: "#71839f", fontSize: 12, marginTop: 24 }}>Model: {result.model} · Provider: {result.provider}</p>}
            {result.context?.evidence?.length === 0 && <p style={{ color: "#e7c58b" }}>No canonical evidence records were available for this query. Treat the response as ungrounded until evidence is collected.</p>}
          </section>
        )}
      </div>
    </main>
  );
}
