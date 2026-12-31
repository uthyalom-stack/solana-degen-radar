-- Phase 3: source-backed meme narrative research.
-- One latest assessment per mint; evidence and URLs remain embedded for auditability.
CREATE TABLE IF NOT EXISTS token_narrative_assessments (
  mint TEXT PRIMARY KEY REFERENCES tokens(mint) ON DELETE CASCADE,
  assessed_at TEXT NOT NULL,
  fresh_until TEXT NOT NULL,
  viral_potential_score INTEGER,
  thesis TEXT NOT NULL DEFAULT '',
  catalysts_json TEXT NOT NULL DEFAULT '[]',
  risks_json TEXT NOT NULL DEFAULT '[]',
  evidence_json TEXT NOT NULL DEFAULT '[]',
  source_count INTEGER NOT NULL DEFAULT 0,
  mention_count INTEGER NOT NULL DEFAULT 0,
  momentum_label TEXT NOT NULL DEFAULT 'insufficient_data',
  confidence TEXT NOT NULL DEFAULT 'low',
  model_provider TEXT,
  model_name TEXT,
  status TEXT NOT NULL DEFAULT 'heuristic',
  coverage_json TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS idx_token_narrative_assessments_fresh
  ON token_narrative_assessments(fresh_until DESC, viral_potential_score DESC);
