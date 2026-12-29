-- Migration 0012: canonical append-only evidence and point-in-time feature ledger.
-- Store normalized evidence and references/hashes; do not duplicate unrestricted raw payloads.

CREATE TABLE IF NOT EXISTS evidence_events (
  id TEXT PRIMARY KEY,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  evidence_family TEXT NOT NULL,
  evidence_type TEXT NOT NULL,
  provider TEXT NOT NULL,
  source_record_id TEXT,
  source_event_at TEXT,
  observed_at TEXT NOT NULL,
  ingested_at TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  payload_hash TEXT NOT NULL,
  payload_ref TEXT,
  schema_version TEXT NOT NULL,
  parser_version TEXT NOT NULL,
  quality_status TEXT NOT NULL CHECK (quality_status IN ('verified','observed','inferred','partial','unavailable','rejected')),
  confidence_class TEXT NOT NULL CHECK (confidence_class IN ('confirmed','strong','moderate','weak','unknown')),
  confidence_reason TEXT NOT NULL,
  idempotency_key TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_evidence_entity_time
  ON evidence_events(entity_type, entity_id, observed_at DESC);
CREATE INDEX IF NOT EXISTS idx_evidence_provider_time
  ON evidence_events(provider, observed_at DESC);
CREATE INDEX IF NOT EXISTS idx_evidence_family_time
  ON evidence_events(evidence_family, observed_at DESC);
CREATE INDEX IF NOT EXISTS idx_evidence_source_record
  ON evidence_events(provider, source_record_id);

CREATE TABLE IF NOT EXISTS assessment_evidence (
  assessment_id TEXT NOT NULL,
  evidence_id TEXT NOT NULL REFERENCES evidence_events(id),
  evidence_role TEXT NOT NULL DEFAULT 'supporting',
  linked_at TEXT NOT NULL,
  PRIMARY KEY (assessment_id, evidence_id, evidence_role)
);
CREATE INDEX IF NOT EXISTS idx_assessment_evidence_evidence
  ON assessment_evidence(evidence_id);

CREATE TABLE IF NOT EXISTS point_in_time_feature_snapshots (
  id TEXT PRIMARY KEY,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  assessment_at TEXT NOT NULL,
  source_cutoff_at TEXT NOT NULL,
  feature_set_version TEXT NOT NULL,
  feature_values_json TEXT NOT NULL,
  missingness_json TEXT NOT NULL,
  coverage_json TEXT NOT NULL,
  evidence_ids_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE(entity_type, entity_id, assessment_at, feature_set_version)
);
CREATE INDEX IF NOT EXISTS idx_feature_snapshot_entity_time
  ON point_in_time_feature_snapshots(entity_type, entity_id, assessment_at DESC);
CREATE INDEX IF NOT EXISTS idx_feature_snapshot_version_time
  ON point_in_time_feature_snapshots(feature_set_version, assessment_at DESC);

-- Enforce append-only semantics at the database boundary, not only in application code.
CREATE TRIGGER IF NOT EXISTS trg_evidence_events_no_update
BEFORE UPDATE ON evidence_events BEGIN
  SELECT RAISE(ABORT, 'evidence_events are append-only');
END;
CREATE TRIGGER IF NOT EXISTS trg_evidence_events_no_delete
BEFORE DELETE ON evidence_events BEGIN
  SELECT RAISE(ABORT, 'evidence_events are append-only');
END;
CREATE TRIGGER IF NOT EXISTS trg_feature_snapshots_no_update
BEFORE UPDATE ON point_in_time_feature_snapshots BEGIN
  SELECT RAISE(ABORT, 'point_in_time_feature_snapshots are append-only');
END;
CREATE TRIGGER IF NOT EXISTS trg_feature_snapshots_no_delete
BEFORE DELETE ON point_in_time_feature_snapshots BEGIN
  SELECT RAISE(ABORT, 'point_in_time_feature_snapshots are append-only');
END;
