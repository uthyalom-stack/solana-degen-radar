import type { D1Database } from "@cloudflare/workers-types";

const STOP_WORDS = new Set(["the","and","for","with","from","that","this","are","was","were","into","when","what","where","how","why","you","your","can","could","should","would","will","not","but","has","have","had","its","their","they","them","then","than","about","over","under","all","any","each","per","via","use","using"]);

function terms(value: string): string[] {
  return Array.from(new Set((value.toLowerCase().match(/[a-z0-9]{2,}/g) || []).filter(term => !STOP_WORDS.has(term))));
}
async function hash(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}
function chunkText(content: string, size = 1200, overlap = 160): string[] {
  const chunks: string[] = [];
  let start = 0;
  while (start < content.length) {
    let end = Math.min(content.length, start + size);
    if (end < content.length) {
      const boundary = content.lastIndexOf(" ", end);
      if (boundary > start + Math.floor(size * 0.65)) end = boundary;
    }
    const chunk = content.slice(start, end).trim();
    if (chunk) chunks.push(chunk);
    if (end >= content.length) break;
    start = Math.max(start + 1, end - overlap);
  }
  return chunks;
}

export class KnowledgeBaseService {
  static async ingest(db: D1Database, input: { title: string; source: string; content: string }): Promise<{
    documentId: string; inserted: boolean; chunkCount: number; contentHash: string;
  }> {
    const title = String(input.title || "").trim().slice(0, 200);
    const source = String(input.source || "").trim().slice(0, 256);
    const content = String(input.content || "").trim();
    if (!title || !source || content.length < 40 || content.length > 200_000) {
      throw new Error("Knowledge document requires title, source and 40–200,000 characters of content");
    }
    const contentHash = await hash(content);
    const documentKey = await hash(`${source}\\n${contentHash}`);
    const documentId = `kb_doc_${documentKey.slice(0, 40)}`;
    const chunks = chunkText(content);
    const createdAt = new Date().toISOString();
    const existing = await db.prepare("SELECT id,chunk_count FROM knowledge_documents WHERE source=? AND content_hash=?").bind(source, contentHash).first<any>();
    if (existing) return { documentId: existing.id, inserted: false, chunkCount: Number(existing.chunk_count), contentHash };
    await db.prepare(
      "INSERT INTO knowledge_documents (id,title,source,content_hash,character_count,chunk_count,created_at) VALUES (?,?,?,?,?,?,?)",
    ).bind(documentId, title, source, contentHash, content.length, chunks.length, createdAt).run();
    const statements = chunks.map((chunk, index) => {
      const chunkId = `kb_chunk_${documentKey.slice(0, 32)}_${index}`;
      return db.prepare(
        "INSERT OR IGNORE INTO knowledge_chunks (id,document_id,chunk_index,content,terms_json,created_at) VALUES (?,?,?,?,?,?)",
      ).bind(chunkId, documentId, index, chunk, JSON.stringify(terms(chunk)), createdAt);
    });
    for (let offset = 0; offset < statements.length; offset += 50) {
      await db.batch(statements.slice(offset, offset + 50));
    }
    return { documentId, inserted: true, chunkCount: chunks.length, contentHash };
  }

  /** Transparent lexical retrieval (no embedding API, no external request). */
  static async search(db: D1Database, query: string, limit = 5): Promise<{
    matches: Array<{ chunkId: string; documentId: string; title: string; source: string; chunkIndex: number; score: number; content: string }>;
    candidatesScanned: number;
    retrievalMode: "lexical";
  }> {
    const queryTerms = terms(String(query || "").slice(0, 2000));
    if (!queryTerms.length) return { matches: [], candidatesScanned: 0, retrievalMode: "lexical" };
    const rows = await db.prepare(
      `SELECT c.id AS chunk_id,c.document_id,c.chunk_index,c.content,c.terms_json,d.title,d.source
       FROM knowledge_chunks c JOIN knowledge_documents d ON d.id=c.document_id
       ORDER BY c.created_at DESC,c.document_id DESC,c.chunk_index ASC LIMIT 2000`,
    ).all<any>();
    const candidates = rows.results || [];
    const scored = candidates.map(row => {
      let stored: string[] = [];
      try { stored = JSON.parse(row.terms_json || "[]"); } catch { stored = []; }
      const counts = new Map<string, number>();
      for (const term of stored) counts.set(term, (counts.get(term) || 0) + 1);
      let score = 0;
      for (const term of queryTerms) {
        const frequency = counts.get(term) || 0;
        if (frequency) score += 1 + Math.log(1 + frequency);
      }
      if (String(row.content).toLowerCase().includes(String(query).toLowerCase())) score += 3;
      if (String(row.title).toLowerCase().includes(String(query).toLowerCase())) score += 2;
      return { row, score };
    }).filter(item => item.score > 0).sort((a, b) => b.score - a.score || String(a.row.chunk_id).localeCompare(String(b.row.chunk_id)));
    return {
      matches: scored.slice(0, Math.max(1, Math.min(10, Math.floor(limit)))).map(({ row, score }) => ({
        chunkId: row.chunk_id, documentId: row.document_id, title: row.title,
        source: row.source, chunkIndex: row.chunk_index, score: Number(score.toFixed(3)),
        content: String(row.content).slice(0, 1800),
      })),
      candidatesScanned: candidates.length,
      retrievalMode: "lexical",
    };
  }
}
