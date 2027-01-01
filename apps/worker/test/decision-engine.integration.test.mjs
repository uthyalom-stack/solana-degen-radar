import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { AiDecisionEngine } from "../src/intelligence/decision-engine.ts";

const MIGRATIONS_DIR = new URL("../../../migrations/", import.meta.url);
const MINT = "7GCihgDB8fe6KNjn2MYtkzZcRjQy3t9GHdC8uHYmW2hr";
const OTHER_MINT = "So11111111111111111111111111111111111111112";
const CREATOR = "9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin";
const OTHER_CREATOR = "8xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin";
const FUNDER = "SharedFunderWallet111111111111111111111111";

function normalize(params) {
  return params.map(value => value === undefined || value === null ? null : typeof value === "boolean" ? (value ? 1 : 0) : value);
}
class Statement {
  constructor(db, sql, params = []) { this.db = db; this.sql = sql; this.params = params; }
  bind(...params) { return new Statement(this.db, this.sql, params); }
  async first() { const row = this.db.prepare(this.sql).get(...normalize(this.params)); return row ? { ...row } : null; }
  async all() { return { results: this.db.prepare(this.sql).all(...normalize(this.params)).map(row => ({ ...row })), success: true, meta: {} }; }
  async run() { const result = this.db.prepare(this.sql).run(...normalize(this.params)); return { success: true, meta: { changes: Number(result.changes || 0) } }; }
}
class TestD1 {
  constructor(db) { this.db = db; }
  prepare(sql) { return new Statement(this.db, sql); }
}
function createDatabase() {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  for (const file of readdirSync(MIGRATIONS_DIR).filter(name => name.endsWith(".sql")).sort()) {
    db.exec(readFileSync(new URL(file, MIGRATIONS_DIR), "utf8"));
  }
  return new TestD1(db);
}
async function insertToken(db, mint, creatorAddress = null) {
  await db.prepare(`INSERT INTO tokens (mint,name,symbol,decimals,first_seen_at,source,launchpad,creator_address,creator_confidence)
    VALUES (?,?,?,?,?,?,?,?,?)`).bind(mint, "Radar Test Token", mint === MINT ? "RADAR" : "OTHER", 6, new Date(Date.now()-3600000).toISOString(), "test_fixture", "pump_fun", creatorAddress, creatorAddress ? "strong" : null).run();
}
async function insertSnapshot(db, mint) {
  await db.prepare(`INSERT INTO token_snapshots (id,mint,pair_address,observed_at,price_usd,liquidity_usd,volume_5m_usd,volume_1h_usd,market_cap_usd,fdv_usd,momentum_score,txns_5m_json,raw_json)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`).bind("snap:"+mint, mint, "pair:"+mint, new Date().toISOString(), 0.00001, 25000, 9000, 45000, 120000, 130000, 78, JSON.stringify({buys:50,sells:20}), "{}").run();
}

test("AI model probe performs a real binding call and only reports connected for the verification phrase", async () => {
  let captured;
  const env = { AI: { run: async (model, input) => { captured = { model, input }; return { choices: [{ message: { content: "RADAR_MODEL_OK" } }] }; } } };
  const result = await AiDecisionEngine.probe(env);
  assert.equal(result.status, "connected");
  assert.equal(result.provider, "Cloudflare Workers AI");
  assert.equal(result.model, "@cf/zai-org/glm-4.7-flash");
  assert.equal(captured.model, "@cf/zai-org/glm-4.7-flash");
  assert.match(captured.input.messages[0].content, /RADAR_MODEL_OK/);
  const failed = await AiDecisionEngine.probe({ AI: { run: async () => ({ response: "some unrelated answer" }) } });
  assert.equal(failed.status, "error");
  assert.match(failed.message, /verification phrase/);
});

test("decision engine joins live schema, analyses creator and common-funder patterns, and persists cited AI output", async () => {
  const db = createDatabase();
  await insertToken(db, MINT, CREATOR);
  await insertToken(db, OTHER_MINT, OTHER_CREATOR);
  await insertSnapshot(db, MINT);
  await db.prepare(`INSERT INTO creators (address,first_seen_at,total_tokens_created,rug_count,successful_tokens,reputation_status,reputation_score,evidence_json)
    VALUES (?,?,?,?,?,?,?,?)`).bind(CREATOR, new Date(Date.now()-86400000).toISOString(), 3, 1, 2, "established", 72, "{}").run();
  await db.prepare(`INSERT INTO wallets (address,first_seen_at,last_active_at) VALUES (?,?,?)`).bind(CREATOR, new Date().toISOString(), new Date().toISOString()).run();
  await db.prepare(`INSERT INTO wallet_activities (id,wallet_address,mint,activity_type,amount_usd,tx_signature,observed_at)
    VALUES (?,?,?,?,?,?,?)`).bind("activity-1", CREATOR, MINT, "buy", 1200, "signature-activity", new Date().toISOString()).run();
  await db.prepare(`INSERT INTO creator_launch_outcomes (id,creator_address,mint,status,status_basis,current_liquidity_usd,peak_liquidity_usd,computed_at)
    VALUES (?,?,?,?,?,?,?,?)`).bind("outcome-1", CREATOR, MINT, "successful", "observed_liquidity", 25000, 50000, new Date().toISOString()).run();
  const now = Date.now();
  await db.prepare(`INSERT INTO wallet_funding_edges (id,from_wallet,to_wallet,signature,block_time,sol_amount,observed_at)
    VALUES (?,?,?,?,?,?,?)`).bind("fund-1", FUNDER, CREATOR, "signature-fund-1", new Date(now-5*60000).toISOString(), 1.2, new Date().toISOString()).run();
  await db.prepare(`INSERT INTO wallet_funding_edges (id,from_wallet,to_wallet,signature,block_time,sol_amount,observed_at)
    VALUES (?,?,?,?,?,?,?)`).bind("fund-2", FUNDER, OTHER_CREATOR, "signature-fund-2", new Date(now-2*60000).toISOString(), 1.1, new Date().toISOString()).run();
  await db.prepare(`INSERT INTO token_narrative_assessments (mint,assessed_at,fresh_until,viral_potential_score,thesis,status,confidence)
    VALUES (?,?,?,?,?,?,?)`).bind(MINT, new Date().toISOString(), new Date(Date.now()+3600000).toISOString(), 64, "Recent meme discussion has a clear cultural hook.", "ai_assessed", "medium").run();
  const evidenceId = "evidence-phase4-test";
  await db.prepare(`INSERT INTO evidence_events (id,entity_type,entity_id,evidence_family,evidence_type,provider,observed_at,ingested_at,payload_json,payload_hash,schema_version,parser_version,quality_status,confidence_class,confidence_reason,idempotency_key,created_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).bind(evidenceId,"token",MINT,"market","market_snapshot","test_fixture",new Date().toISOString(),new Date().toISOString(),"{}", "hash", "1", "1", "observed", "moderate", "Fixture snapshot", "idempotency-"+evidenceId, new Date().toISOString()).run();

  let modelContext;
  const env = { DB: db, AI_DAILY_REQUEST_LIMIT: "5", AI: { run: async (_model, input) => {
    modelContext = JSON.parse(input.messages[1].content);
    return { choices: [{ message: { content: JSON.stringify({
      summary: "Evidence supports further investigation, but shared funding is not proof of control.",
      status: "candidate",
      supportingEvidence: [{ claim: "A current market snapshot is recorded.", kind: "fact", evidenceIds: [evidenceId] }],
      opposingEvidence: [{ claim: "Common funding does not establish common ownership.", kind: "hypothesis", evidenceIds: [] }],
      assumptions: ["Creator attribution may be incomplete."],
      unknowns: ["Full holder concentration history is not available in this fixture."],
      entryConsiderations: ["Recheck liquidity and price freshness before any decision."],
      exitConsiderations: ["Reassess if liquidity deteriorates or sell pressure accelerates."],
      invalidationConditions: ["The observed creator link is disproved."],
      confidence: "medium"
    }) } }] };
  } } };
  const result = await AiDecisionEngine.assess(env, MINT);
  assert.equal(result.modelStatus, "answered");
  assert.equal(result.status, "candidate");
  assert.ok(result.deterministicScore !== null);
  assert.ok(result.coverage > 0);
  assert.equal(result.assessment.supportingEvidence[0].evidenceIds[0], evidenceId);
  assert.equal(result.factors.find(item => item.key === "wallet_network").score, 25);
  assert.equal(result.factors.find(item => item.key === "wallet_network").status, "partial");
  assert.equal(modelContext.context.creator.profile.totalLaunches, 3);
  assert.equal(modelContext.context.creator.observedWalletActivities.length, 1);
  assert.equal(modelContext.context.creator.launchOutcomes.length, 1);
  assert.equal(modelContext.context.creator.possibleCoordinationPatterns.length, 1);
  assert.equal(modelContext.context.creator.possibleCoordinationPatterns[0].classification, "weak_possible_coordinated_launch_pattern");
  const saved = await db.prepare("SELECT count(*) AS count FROM ai_decision_assessments WHERE mint=?").bind(MINT).first();
  assert.equal(saved.count, 1);
});

test("missing market, creator, risk and narrative evidence stays unknown instead of becoming a positive score", async () => {
  const db = createDatabase();
  await insertToken(db, MINT, null);
  const result = await AiDecisionEngine.assess({ DB: db }, MINT);
  assert.equal(result.modelStatus, "not_configured");
  assert.equal(result.deterministicScore, null);
  assert.equal(result.coverage, 0);
  assert.equal(result.status, "insufficient_evidence");
  assert.ok(result.factors.every(item => item.score === null));
  assert.equal(result.assessment, null);
});
