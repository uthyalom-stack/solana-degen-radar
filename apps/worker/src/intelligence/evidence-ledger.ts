export type EvidenceQuality =
  | "verified" | "observed" | "inferred" | "partial" | "unavailable" | "rejected";
export type EvidenceConfidence = "confirmed" | "strong" | "moderate" | "weak" | "unknown";

export interface EvidenceInput {
  entityType: string;
  entityId: string;
  evidenceFamily: string;
  evidenceType: string;
  provider: string;
  sourceRecordId?: string | null;
  sourceEventAt?: string | null;
  observedAt: string;
  payload: Record<string, unknown>;
  payloadRef?: string | null;
  schemaVersion: string;
  parserVersion: string;
  qualityStatus: EvidenceQuality;
  confidenceClass: EvidenceConfidence;
  confidenceReason: string;
  idempotencyKey: string;
}

export interface FeatureSnapshotInput {
  entityType: string;
  entityId: string;
  assessmentAt: string;
  sourceCutoffAt: string;
  featureSetVersion: string;
  featureValues: Record<string, unknown>;
  missingness: Record<string, string>;
  coverage: Record<string, unknown>;
  evidenceIds: string[];
}

const isoOrNull = (value: string | null | undefined, field: string): string | null => {
  if (value == null || value === "") return null;
  const time = Date.parse(value);
  if (!Number.isFinite(time)) throw new Error(`Invalid ${field} timestamp`);
  return new Date(time).toISOString();
};

function stableJson(value: unknown): string {
  // Normalize provider payloads to JSON-safe values. Optional fields are omitted,
  // unsupported array entries become null, BigInt becomes a decimal string, and
  // Date/Error objects retain useful scalar evidence instead of aborting a scan.
  if (value === undefined || typeof value === "function" || typeof value === "symbol") return "null";
  if (typeof value === "bigint") return JSON.stringify(value.toString());
  if (value instanceof Date) return JSON.stringify(Number.isFinite(value.getTime()) ? value.toISOString() : null);
  if (value instanceof Error) return stableJson({ name: value.name, message: value.message });
  if (Array.isArray(value)) {
    return `[${value.map(item => stableJson(item)).join(",")}]`;
  }
  if (value && typeof value === "object") {
    const object = value as Record<string, unknown>;
    const entries = Object.keys(object)
      .filter(key => object[key] !== undefined && typeof object[key] !== "function" && typeof object[key] !== "symbol")
      .sort()
      .map(key => `${JSON.stringify(key)}:${stableJson(object[key])}`);
    return `{${entries.join(",")}}`;
  }
  const encoded = JSON.stringify(value);
  return encoded === undefined ? "null" : encoded;
}

export function serializeEvidencePayload(value: unknown): string {
  return stableJson(value);
}

async function sha256(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}

function required(value: string, field: string, max = 256): string {
  const clean = value.trim();
  if (!clean || clean.length > max) throw new Error(`Invalid ${field}`);
  return clean;
}

export class EvidenceLedger {
  /** Idempotently append one normalized evidence event. Existing evidence is never rewritten. */
  static async record(db: D1Database, input: EvidenceInput): Promise<{ id: string; inserted: boolean; payloadHash: string }> {
    const entityType = required(input.entityType, "entityType");
    const entityId = required(input.entityId, "entityId", 512);
    const family = required(input.evidenceFamily, "evidenceFamily");
    const type = required(input.evidenceType, "evidenceType");
    const provider = required(input.provider, "provider");
    const schemaVersion = required(input.schemaVersion, "schemaVersion", 64);
    const parserVersion = required(input.parserVersion, "parserVersion", 64);
    const reason = required(input.confidenceReason, "confidenceReason", 2000);
    const baseIdempotencyKey = required(input.idempotencyKey, "idempotencyKey", 512);
    const observedAt = isoOrNull(input.observedAt, "observedAt");
    if (!observedAt) throw new Error("observedAt is required");
    const sourceEventAt = isoOrNull(input.sourceEventAt, "sourceEventAt");
    const sourceRecordId = input.sourceRecordId ? required(input.sourceRecordId, "sourceRecordId", 1024) : null;
    const payloadRef = input.payloadRef ? required(input.payloadRef, "payloadRef", 2048) : null;
    const payloadJson = stableJson(input.payload);
    const payloadHash = await sha256(payloadJson);
    // A source key identifies the provider record, but providers may enrich or correct
    // that record between scans. Version the stored key by its normalized identity and
    // payload so changed evidence is appended as a new observation instead of aborting
    // the entire discovery scan.
    const identity = {
      baseIdempotencyKey, entityType, entityId, family, type, provider, sourceRecordId,
      sourceEventAt, payloadRef, schemaVersion, parserVersion,
      qualityStatus: input.qualityStatus, confidenceClass: input.confidenceClass,
      confidenceReason: reason, payloadHash,
    };
    const versionedIdempotencyKey = `ev2:${await sha256(stableJson(identity))}`;
    const matchesIdentity = (existing: any) =>
      existing.entity_type === entityType &&
      existing.entity_id === entityId &&
      existing.evidence_family === family &&
      existing.evidence_type === type &&
      existing.provider === provider &&
      existing.source_record_id === sourceRecordId &&
      existing.source_event_at === sourceEventAt &&
      existing.payload_ref === payloadRef &&
      existing.schema_version === schemaVersion &&
      existing.parser_version === parserVersion &&
      existing.quality_status === input.qualityStatus &&
      existing.confidence_class === input.confidenceClass &&
      existing.confidence_reason === reason;

    // Keep the original source key for first-seen evidence. If a provider later
    // corrects/enriches the same source record, append a deterministic v2 version
    // rather than throwing and aborting the entire discovery scan.
    const legacy = await db.prepare(
      "SELECT id,payload_hash,entity_type,entity_id,evidence_family,evidence_type,provider,source_record_id,source_event_at,observed_at,payload_ref,schema_version,parser_version,quality_status,confidence_class,confidence_reason FROM evidence_events WHERE idempotency_key=?",
    ).bind(baseIdempotencyKey).first<any>();
    if (legacy && matchesIdentity(legacy) && legacy.payload_hash === payloadHash) {
      return { id: legacy.id, inserted: false, payloadHash };
    }
    const idempotencyKey = legacy ? versionedIdempotencyKey : baseIdempotencyKey;

    const id = `ev_${crypto.randomUUID()}`;
    const ingestedAt = new Date().toISOString();

    const result = await db.prepare(
      `INSERT OR IGNORE INTO evidence_events
       (id,entity_type,entity_id,evidence_family,evidence_type,provider,source_record_id,
        source_event_at,observed_at,ingested_at,payload_json,payload_hash,payload_ref,
        schema_version,parser_version,quality_status,confidence_class,confidence_reason,
        idempotency_key,created_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    ).bind(
      id, entityType, entityId, family, type, provider, sourceRecordId, sourceEventAt,
      observedAt, ingestedAt, payloadJson, payloadHash, payloadRef, schemaVersion,
      parserVersion, input.qualityStatus, input.confidenceClass, reason, idempotencyKey, ingestedAt,
    ).run();

    const existing = await db.prepare(
      "SELECT id,payload_hash,entity_type,entity_id,evidence_family,evidence_type,provider,source_record_id,source_event_at,observed_at,payload_ref,schema_version,parser_version,quality_status,confidence_class,confidence_reason FROM evidence_events WHERE idempotency_key=?",
    ).bind(idempotencyKey).first<any>();
    if (!existing) throw new Error("Evidence write did not produce a readable record");
    // observedAt is first-seen system time, not source identity; retries may arrive later.
    if (!matchesIdentity(existing) || existing.payload_hash !== payloadHash) {
      throw new Error("Evidence idempotency conflict: key already exists with different evidence content or metadata");
    }
    return {
      id: existing.id,
      inserted: Number(result.meta?.changes || 0) > 0,
      payloadHash: existing.payload_hash,
    };
  }

  /** Persist a reproducible feature vector pinned to a source-time cutoff and evidence IDs. */
  static async snapshotFeatures(db: D1Database, input: FeatureSnapshotInput): Promise<{ id: string; inserted: boolean }> {
    const entityType = required(input.entityType, "entityType");
    const entityId = required(input.entityId, "entityId", 512);
    const assessmentAt = isoOrNull(input.assessmentAt, "assessmentAt");
    const sourceCutoffAt = isoOrNull(input.sourceCutoffAt, "sourceCutoffAt");
    if (!assessmentAt || !sourceCutoffAt) throw new Error("Assessment and source cutoff timestamps are required");
    if (Date.parse(sourceCutoffAt) > Date.parse(assessmentAt)) {
      throw new Error("Feature source cutoff cannot be later than assessment time");
    }
    const version = required(input.featureSetVersion, "featureSetVersion", 128);
    const evidenceIds = Array.from(new Set(input.evidenceIds.map(id => required(id, "evidenceId", 256))));
    if (evidenceIds.length) {
      const placeholders = evidenceIds.map(() => "?").join(",");
      const linkedEvidence = await db.prepare(
        `SELECT id,entity_type,entity_id,observed_at,source_event_at FROM evidence_events WHERE id IN (${placeholders})`,
      ).bind(...evidenceIds).all<{ id: string; entity_type: string; entity_id: string; observed_at: string; source_event_at: string | null }>();
      const rows = linkedEvidence.results || [];
      if (rows.length !== evidenceIds.length) {
        throw new Error("Feature snapshot references evidence that does not exist");
      }
      for (const row of rows) {
        if (row.entity_type !== entityType || row.entity_id !== entityId) {
          throw new Error("Feature snapshot evidence entity does not match snapshot entity");
        }
        if (Date.parse(row.observed_at) > Date.parse(sourceCutoffAt)) {
          throw new Error("Feature snapshot cannot reference evidence observed after its source cutoff");
        }
        if (row.source_event_at && Date.parse(row.source_event_at) > Date.parse(sourceCutoffAt)) {
          throw new Error("Feature snapshot cannot reference evidence whose source event is after its source cutoff");
        }
      }
    }
    const featureValuesJson = stableJson(input.featureValues);
    const missingnessJson = stableJson(input.missingness);
    const coverageJson = stableJson(input.coverage);
    const evidenceIdsJson = JSON.stringify(evidenceIds);
    const id = `fs_${crypto.randomUUID()}`;
    const createdAt = new Date().toISOString();
    const result = await db.prepare(
      `INSERT OR IGNORE INTO point_in_time_feature_snapshots
       (id,entity_type,entity_id,assessment_at,source_cutoff_at,feature_set_version,
        feature_values_json,missingness_json,coverage_json,evidence_ids_json,created_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
    ).bind(
      id, entityType, entityId, assessmentAt, sourceCutoffAt, version,
      featureValuesJson, missingnessJson, coverageJson, evidenceIdsJson, createdAt,
    ).run();
    const existing = await db.prepare(
      `SELECT id,source_cutoff_at,feature_values_json,missingness_json,coverage_json,evidence_ids_json
       FROM point_in_time_feature_snapshots
       WHERE entity_type=? AND entity_id=? AND assessment_at=? AND feature_set_version=?`,
    ).bind(entityType, entityId, assessmentAt, version).first<any>();
    if (!existing) throw new Error("Feature snapshot write did not produce a readable record");
    const sameSnapshot =
      existing.source_cutoff_at === sourceCutoffAt &&
      existing.feature_values_json === featureValuesJson &&
      existing.missingness_json === missingnessJson &&
      existing.coverage_json === coverageJson &&
      existing.evidence_ids_json === evidenceIdsJson;
    if (!sameSnapshot) {
      throw new Error("Feature snapshot idempotency conflict: key already exists with different feature content or evidence");
    }
    return { id: existing.id, inserted: Number(result.meta?.changes || 0) > 0 };
  }

  static async linkAssessmentEvidence(
    db: D1Database,
    assessmentId: string,
    evidenceIds: string[],
    role = "supporting",
  ): Promise<number> {
    const assessment = required(assessmentId, "assessmentId", 256);
    const evidenceRole = required(role, "evidenceRole", 64);
    let inserted = 0;
    for (const evidenceId of Array.from(new Set(evidenceIds))) {
      const result = await db.prepare(
        "INSERT OR IGNORE INTO assessment_evidence (assessment_id,evidence_id,evidence_role,linked_at) VALUES (?,?,?,?)",
      ).bind(assessment, required(evidenceId, "evidenceId", 256), evidenceRole, new Date().toISOString()).run();
      inserted += Number(result.meta?.changes || 0);
    }
    return inserted;
  }
}
