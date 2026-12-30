"use client";

import { FormEvent, useState } from "react";

const API = process.env.NEXT_PUBLIC_RADAR_API_URL?.replace(/\/$/, "") || "";

type SearchResult = { matches: Array<{ chunkId: string; documentId: string; title: string; source: string; chunkIndex: number; score: number; content: string }>; candidatesScanned: number; retrievalMode: string };

function authHeaders(): Record<string, string> {
  const secret = typeof window !== "undefined" ? localStorage.getItem("radar_auth_secret") || "" : "";
  return { "content-type": "application/json", ...(secret ? { "x-radar-secret": secret } : {}) };
}

export default function KnowledgePage() {
  const [title, setTitle] = useState("");
  const [source, setSource] = useState("");
  const [content, setContent] = useState("");
  const [query, setQuery] = useState("");
  const [result, setResult] = useState<SearchResult | null>(null);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function ingest(event: FormEvent) {
    event.preventDefault();
    setBusy(true); setError(""); setNotice("");
    try {
      const response = await fetch(`${API}/api/knowledge`, {
        method: "POST", headers: authHeaders(), credentials: "include",
        body: JSON.stringify({ title, source, content }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data?.error || `Ingestion failed (HTTP ${response.status})`);
      setNotice(`${data.inserted ? "Stored" : "Already indexed"} · ${data.chunkCount} chunks · ${data.documentId}`);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Ingestion failed"); }
    finally { setBusy(false); }
  }

  async function search(event: FormEvent) {
    event.preventDefault();
    setBusy(true); setError(""); setNotice("");
    try {
      const response = await fetch(`${API}/api/knowledge/search?q=${encodeURIComponent(query)}&limit=8`, {
        headers: authHeaders(), credentials: "include", cache: "no-store",
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data?.error || `Search failed (HTTP ${response.status})`);
      setResult(data);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Search failed"); }
    finally { setBusy(false); }
  }

  return (
    <main style={{ minHeight: "100vh", background: "#080b12", color: "#e8edf6", padding: "36px 20px", fontFamily: "system-ui, sans-serif" }}>
      <div style={{ maxWidth: 980, margin: "0 auto" }}>
        <a href="/analyst" style={{ color: "#8ca8d8", textDecoration: "none" }}>← AI Analyst</a>
        <p style={{ color: "#7f96ba", letterSpacing: 2, fontSize: 12, marginTop: 34 }}>SOLANA DEGEN RADAR / KNOWLEDGE</p>
        <h1 style={{ fontSize: 34, margin: "8px 0" }}>Knowledge Base</h1>
        <p style={{ color: "#9aa8bc", lineHeight: 1.6 }}>Index research notes, methodology, strategy explanations and source material. Retrieval is local lexical search; no embedding provider is required.</p>

        <form onSubmit={ingest} style={{ marginTop: 24, padding: 22, border: "1px solid #273348", borderRadius: 14, background: "#101725" }}>
          <h2 style={{ fontSize: 18, marginTop: 0 }}>Add research document</h2>
          <input required value={title} onChange={e => setTitle(e.target.value)} placeholder="Document title" style={{ width: "100%", padding: 12, marginBottom: 10, background: "#090f1a", color: "white", border: "1px solid #34435b", borderRadius: 8 }} />
          <input required value={source} onChange={e => setSource(e.target.value)} placeholder="Source label or URL" style={{ width: "100%", padding: 12, marginBottom: 10, background: "#090f1a", color: "white", border: "1px solid #34435b", borderRadius: 8 }} />
          <textarea required minLength={40} maxLength={200000} rows={9} value={content} onChange={e => setContent(e.target.value)} placeholder="Paste source text or research notes (40–200,000 characters)" style={{ width: "100%", padding: 12, resize: "vertical", background: "#090f1a", color: "white", border: "1px solid #34435b", borderRadius: 8 }} />
          <button disabled={busy} style={{ marginTop: 12, padding: "11px 16px", border: 0, borderRadius: 8, background: "#a9c8ff", color: "#0a1220", fontWeight: 700 }}>{busy ? "Working…" : "Index document"}</button>
        </form>

        <form onSubmit={search} style={{ marginTop: 18, padding: 22, border: "1px solid #273348", borderRadius: 14, background: "#101725" }}>
          <h2 style={{ fontSize: 18, marginTop: 0 }}>Search indexed research</h2>
          <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
            <input required value={query} onChange={e => setQuery(e.target.value)} placeholder="creator funding graph, failed exits, liquidity…" style={{ flex: 1, minWidth: 220, padding: 12, background: "#090f1a", color: "white", border: "1px solid #34435b", borderRadius: 8 }} />
            <button disabled={busy} style={{ padding: "11px 16px", border: 0, borderRadius: 8, background: "#a9c8ff", color: "#0a1220", fontWeight: 700 }}>Search</button>
          </div>
        </form>

        {notice && <p role="status" style={{ color: "#a9d9b4" }}>{notice}</p>}
        {error && <p role="alert" style={{ color: "#ff9b9b" }}>{error}</p>}
        {result && <section style={{ marginTop: 20 }}>
          <p style={{ color: "#9aa8bc", fontSize: 13 }}>{result.matches.length} matches · scanned {result.candidatesScanned} chunks · {result.retrievalMode} retrieval</p>
          {result.matches.map(match => <article key={match.chunkId} style={{ padding: 18, marginBottom: 10, border: "1px solid #273348", borderRadius: 12, background: "#101725" }}>
            <div style={{ display: "flex", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
              <strong>{match.title}</strong><span style={{ color: "#9aa8bc", fontSize: 12 }}>score {match.score.toFixed(2)}</span>
            </div>
            <p style={{ color: "#8ca8d8", fontSize: 12 }}>{match.source} · chunk {match.chunkIndex} · {match.chunkId}</p>
            <p style={{ whiteSpace: "pre-wrap", lineHeight: 1.65 }}>{match.content}</p>
          </article>)}
        </section>}
      </div>
    </main>
  );
}
