-- Phase 4: immutable, versioned explainable decision assessments.
CREATE TABLE IF NOT EXISTS ai_decision_assessments (
  id TEXT PRIMARY KEY,
  mint TEXT NOT NULL REFERENCES tokens(mint) ON DELETE CASCADE,
  assessed_at TEXT NOT NULL,
  engine_version TEXT NOT NULL,
  model_status TEXT NOT NULL,
  model_name TEXT,
  deterministic_score REAL,
  coverage INTEGER NOT NULL,
  status TEXT NOT NULL,
  assessment_json TEXT NOT NULL,
  evidence_ids_json TEXT NOT NULL DEFAULT '[]'
);
CREATE INDEX IF NOT EXISTS idx_ai_decisions_mint_time ON ai_decision_assessments(mint, assessed_at DESC);
CREATE INDEX IF NOT EXISTS idx_ai_decisions_status_time ON ai_decision_assessments(status, assessed_at DESC);
