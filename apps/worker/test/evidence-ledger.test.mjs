import test from "node:test";
import assert from "node:assert/strict";
import { EvidenceLedger } from "../src/intelligence/evidence-ledger.ts";

function createEvidenceDb() {
  const rows = new Map();
  return {
    rows,
    prepare(sql) {
      return {
        bind(...values) {
          return {
            async run() {
              if (!sql.includes("INSERT OR IGNORE INTO evidence_events")) {
                throw new Error("Unexpected SQL run: " + sql);
              }
              const [
                id, entity_type, entity_id, evidence_family, evidence_type, provider,
                source_record_id, source_event_at, observed_at, ingested_at, payload_json,
                payload_hash, payload_ref, schema_version, parser_version, quality_status,
                confidence_class, confidence_reason, idempotency_key,
              ] = values;
              const inserted = !rows.has(idempotency_key);
              if (inserted) {
                rows.set(idempotency_key, {
                  id, entity_type, entity_id, evidence_family, evidence_type, provider,
                  source_record_id, source_event_at, observed_at, ingested_at, payload_json,
                  payload_hash, payload_ref, schema_version, parser_version, quality_status,
                  confidence_class, confidence_reason, idempotency_key,
                });
              }
              return { meta: { changes: inserted ? 1 : 0 } };
            },
            async first() {
              if (!sql.includes("FROM evidence_events WHERE idempotency_key=?")) {
                throw new Error("Unexpected SQL first: " + sql);
              }
              return rows.get(values[0]) || null;
            },
          };
        },
      };
    },
  };
}

const evidence = (payload, observedAt = "2026-12-30T10:00:00.000Z") => ({
  entityType: "token",
  entityId: "mint-test",
  evidenceFamily: "market",
  evidenceType: "market_snapshot",
  provider: "dexscreener",
  sourceRecordId: "pair-test",
  sourceEventAt: "2026-12-30T09:59:00.000Z",
  observedAt,
  payload,
  schemaVersion: "1",
  parserVersion: "1",
  qualityStatus: "observed",
  confidenceClass: "strong",
  confidenceReason: "Provider supplied a market snapshot",
  idempotencyKey: "dexscreener:pair-test",
});

test("EvidenceLedger retries identical evidence idempotently even when observedAt changes", async () => {
  const db = createEvidenceDb();
  const first = await EvidenceLedger.record(db, evidence({ priceUsd: 0.000001, marketCapUsd: 5000 }));
  const retry = await EvidenceLedger.record(db, evidence({ marketCapUsd: 5000, priceUsd: 0.000001 }, "2026-12-30T10:05:00.000Z"));

  assert.equal(first.inserted, true);
  assert.equal(retry.inserted, false);
  assert.equal(retry.id, first.id);
  assert.equal(db.rows.size, 1);
});

test("EvidenceLedger appends changed provider evidence instead of failing the discovery scan", async () => {
  const db = createEvidenceDb();
  const first = await EvidenceLedger.record(db, evidence({ priceUsd: 0.000001, marketCapUsd: 5000 }));
  const changed = await EvidenceLedger.record(db, evidence({ priceUsd: 0.0000012, marketCapUsd: 6000 }, "2026-12-30T10:05:00.000Z"));
  const retry = await EvidenceLedger.record(db, evidence({ marketCapUsd: 6000, priceUsd: 0.0000012 }, "2026-12-30T10:06:00.000Z"));

  assert.equal(first.inserted, true);
  assert.equal(changed.inserted, true);
  assert.notEqual(changed.id, first.id);
  assert.equal(retry.inserted, false);
  assert.equal(retry.id, changed.id);
  assert.equal(db.rows.size, 2);
});
