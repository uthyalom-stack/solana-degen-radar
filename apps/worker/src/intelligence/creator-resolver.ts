import type { Env } from "../types.ts";
import type {
  CreatorDossier,
  CreatorResolution,
  EvidenceConfidence,
  FundingTrace,
  WalletFundingEdge,
} from "@radar/shared";
import { SolanaRpcClient } from "../discovery/solana-rpc.ts";
import { recordDiscoveryEvidence } from "../discovery/multi-source.ts";
import { WalletIntelligenceEngine } from "./wallet-intel.ts";
import { EvidenceLedger } from "./evidence-ledger.ts";

const now = () => new Date().toISOString();
const uid = () => crypto.randomUUID();
const SOL_LAMPORTS = 1_000_000_000;

type ParsedInstruction = {
  program?: string;
  programId?: string;
  parsed?: { type?: string; info?: Record<string, any> };
};

type RawTransaction = {
  slot?: number;
  blockTime?: number | null;
  transaction?: {
    message?: {
      accountKeys?: Array<string | { pubkey?: string; signer?: boolean }>;
      instructions?: ParsedInstruction[];
    };
  };
  meta?: { err?: unknown; innerInstructions?: Array<{ instructions?: ParsedInstruction[] }> };
};

function flattenInstructions(tx: RawTransaction): ParsedInstruction[] {
  return [
    ...(tx.transaction?.message?.instructions || []),
    ...((tx.meta?.innerInstructions || []).flatMap(group => group.instructions || [])),
  ];
}

function accountKeys(tx: RawTransaction): Array<{ pubkey: string; signer: boolean }> {
  return (tx.transaction?.message?.accountKeys || [])
    .map(key => typeof key === "string" ? { pubkey: key, signer: false } : { pubkey: key?.pubkey || "", signer: Boolean(key?.signer) })
    .filter(key => key.pubkey);
}

function feePayerOf(tx: RawTransaction): string | null {
  const keys = accountKeys(tx);
  const signer = keys.find(key => key.signer);
  return signer?.pubkey || keys[0]?.pubkey || null;
}

/**
 * Pure parser for a mint-initialization transaction. It extracts only facts
 * present in the transaction: fee payer, mint authority and embedded metadata.
 */
export function parseMintCreationTransaction(
  mint: string,
  tx: RawTransaction | null,
  signature: string,
  fallback?: { slot?: number | null; blockTime?: string | null },
): CreatorResolution {
  const limitations: string[] = [];
  const base: CreatorResolution = {
    mint,
    creatorAddress: null,
    method: "unknown",
    confidence: "unknown",
    signature,
    slot: tx?.slot ?? fallback?.slot ?? null,
    blockTime: tx?.blockTime != null
      ? new Date(tx.blockTime * 1000).toISOString()
      : fallback?.blockTime ?? null,
    feePayer: null,
    mintAuthority: null,
    metadata: null,
    evidence: {},
    resolvedAt: now(),
    limitations,
  };

  if (!tx) {
    limitations.push("Mint transaction could not be fetched; creator is unknown.");
    return base;
  }

  const instructions = flattenInstructions(tx);
  const init = instructions.find(instruction => {
    const type = String(instruction.parsed?.type || "").toLowerCase();
    return (type === "initializemint" || type === "initializemint2")
      && instruction.parsed?.info?.mint === mint;
  });
  const metadataInstruction = instructions.find(instruction => {
    const type = String(instruction.parsed?.type || "").toLowerCase();
    return ["initializetokenmetadata", "createmetadataaccount", "createmetadataaccountv3"].includes(type)
      && instruction.parsed?.info?.mint === mint;
  });

  const feePayer = feePayerOf(tx);
  const mintAuthority = typeof init?.parsed?.info?.mintAuthority === "string"
    ? init.parsed.info.mintAuthority
    : null;

  if (metadataInstruction?.parsed?.info) {
    const info = metadataInstruction.parsed.info;
    base.metadata = {
      name: typeof info.name === "string" ? info.name : null,
      symbol: typeof info.symbol === "string" ? info.symbol : null,
      uri: typeof info.uri === "string" ? info.uri : null,
      updateAuthority: typeof info.updateAuthority === "string" ? info.updateAuthority : null,
    };
  }

  base.feePayer = feePayer;
  base.mintAuthority = mintAuthority;
  base.evidence = {
    submittedSignature: signature,
    slot: base.slot,
    blockTime: base.blockTime,
    feePayer,
    mintAuthority,
    instructionTypes: instructions.map(instruction => instruction.parsed?.type).filter(Boolean),
    metadata: base.metadata,
  };

  if (!init) {
    limitations.push("No mint-initialization instruction found in this transaction; the creator remains unknown.");
    return base;
  }
  if (!feePayer) {
    limitations.push("Mint initialization found but the fee payer could not be identified.");
    return base;
  }
  if (tx.meta?.err) {
    limitations.push("The inspected transaction has an on-chain error; it is not treated as proof of creation.");
    return base;
  }

  base.creatorAddress = feePayer;
  base.method = "mint_initialization_fee_payer";
  base.confidence = "strong";
  limitations.push("The fee payer is on-chain evidence of who paid to create the mint. It does not prove beneficial ownership or control.");
  if (mintAuthority && mintAuthority !== feePayer) {
    limitations.push("Mint authority differs from the fee payer; both addresses are retained as evidence.");
  }
  return base;
}

async function collectAddressHistory(
  rpc: SolanaRpcClient,
  address: string,
  maxPages: number,
): Promise<{
  history: Awaited<ReturnType<SolanaRpcClient["getAddressSignatures"]>>;
  complete: boolean;
  pages: number;
  truncatedReason: string | null;
}> {
  const collected: Awaited<ReturnType<SolanaRpcClient["getAddressSignatures"]>> = [];
  let before: string | null = null;
  let complete = false;
  let pages = 0;
  for (let page = 0; page < maxPages; page++) {
    const batch = await rpc.getAddressSignatures(address, { limit: 1000, before });
    pages++;
    if (!batch.length) {
      complete = true;
      break;
    }
    collected.push(...batch);
    if (batch.length < 1000) {
      complete = true;
      break;
    }
    before = batch[batch.length - 1]?.signature || null;
    if (!before) break;
  }
  return {
    history: collected,
    complete,
    pages,
    truncatedReason: complete ? null : `Only the most recent ${collected.length} signatures were inspected across ${pages} pages.`,
  };
}

/**
 * Resolve a mint's deployer using the mint account's first initialization
 * transaction. Bounded by configuration; incomplete history is reported.
 */
export async function resolveMintCreation(
  env: Env,
  mint: string,
  options: { maxPages?: number; transactionsToInspect?: number; rpcClient?: SolanaRpcClient } = {},
): Promise<CreatorResolution> {
  const rpc = options.rpcClient ?? new SolanaRpcClient(env);
  const maxPages = Math.max(1, Math.min(10, Number(env.CREATOR_HISTORY_PAGES) || options.maxPages || 2));
  const inspect = Math.max(1, Math.min(10, options.transactionsToInspect || 4));
  const firstPage = await rpc.getAddressSignaturesWithStatus(mint, { limit: 1000 });
  if (firstPage.error) {
    return {
      mint,
      creatorAddress: null,
      method: "unknown",
      confidence: "unknown",
      evidence: { reason: "rpc_unavailable", error: firstPage.error },
      resolvedAt: now(),
      limitations: ["The Solana RPC provider could not be queried; creator attribution remains unknown rather than empty."],
    };
  }

  const { history, complete, truncatedReason } = await collectAddressHistory(rpc, mint, maxPages);

  if (!history.length) {
    return {
      mint,
      creatorAddress: null,
      method: "unknown",
      confidence: "unknown",
      evidence: { reason: "no_signatures_for_mint" },
      resolvedAt: now(),
      limitations: ["The mint account has no indexed signatures in the inspected RPC window."],
    };
  }

  // History is newest-first. Only an old-enough window can prove genesis.
  const candidates = history.slice(-inspect).reverse();
  let last: CreatorResolution | null = null;
  for (const entry of candidates) {
    if (entry.err) continue;
    const tx = await rpc.getRawParsedTransaction(entry.signature) as RawTransaction | null;
    const resolution = parseMintCreationTransaction(mint, tx, entry.signature, {
      slot: entry.slot,
      blockTime: entry.blockTime != null ? new Date(entry.blockTime * 1000).toISOString() : null,
    });
    if (resolution.creatorAddress) {
      resolution.evidence.historyComplete = complete;
      resolution.evidence.signaturesInspected = candidates.length;
      resolution.evidence.totalSignaturesObserved = history.length;
      if (!complete) {
        resolution.limitations.push(truncatedReason || "History was truncated before genesis.");
        resolution.confidence = "weak";
      }
      return resolution;
    }
    last = resolution;
  }

  if (last) {
    last.evidence.historyComplete = complete;
    if (!complete) last.limitations.push(truncatedReason || "History was truncated before genesis.");
    return last;
  }

  return {
    mint,
    creatorAddress: null,
    method: "unknown",
    confidence: "unknown",
    evidence: { reason: "no_successful_initialization_transaction", historyComplete: complete },
    resolvedAt: now(),
    limitations: ["No successful initialization transaction was found in the inspected history.", ...(complete ? [] : [truncatedReason || "History was truncated."])],
  };
}

export async function getAddressLabel(
  db: D1Database,
  address: string,
): Promise<{ label: string; labelType: string; source: string } | null> {
  const row = await db.prepare(
    "SELECT label,label_type,source FROM address_labels WHERE address=?",
  ).bind(address).first<any>();
  return row ? { label: row.label, labelType: row.label_type, source: row.source } : null;
}

export async function storeFundingEdges(db: D1Database, edges: WalletFundingEdge[]): Promise<void> {
  for (const edge of edges) {
    await db.prepare(
      `INSERT OR IGNORE INTO wallet_funding_edges
        (id,from_wallet,to_wallet,signature,slot,block_time,lamports,sol_amount,relationship,confidence,evidence_json,observed_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
    ).bind(
      edge.id,
      edge.fromWallet,
      edge.toWallet,
      edge.signature,
      edge.slot,
      edge.blockTime,
      edge.lamports,
      edge.solAmount,
      edge.relationship,
      edge.confidence,
      JSON.stringify(edge.evidence),
      edge.observedAt,
    ).run();
    await EvidenceLedger.record(db, {
      entityType: "wallet",
      entityId: edge.toWallet,
      evidenceFamily: "funding",
      evidenceType: "direct_sol_funding_edge",
      provider: "solana_rpc",
      sourceRecordId: edge.signature,
      sourceEventAt: edge.blockTime,
      observedAt: edge.observedAt,
      payload: {
        fromWallet: edge.fromWallet,
        toWallet: edge.toWallet,
        signature: edge.signature,
        slot: edge.slot,
        lamports: edge.lamports,
        solAmount: edge.solAmount,
        relationship: edge.relationship,
        confidence: edge.confidence,
        evidence: edge.evidence,
        ownershipCaveat: "A direct transfer confirms funding, not common beneficial ownership or coordinated control.",
      },
      schemaVersion: "1",
      parserVersion: "funding-trace-v1",
      qualityStatus: "observed",
      confidenceClass: edge.confidence === "confirmed" ? "confirmed" : "weak",
      confidenceReason: "Parsed System Program transfer directly funded the traced wallet; this does not establish common ownership.",
      idempotencyKey: `funding:${edge.signature}:${edge.fromWallet}:${edge.toWallet}`,
    });
  }
}

export interface FundingTraceOptions {
  maxDepth?: number;
  maxWallets?: number;
  maxTransactionsPerWallet?: number;
  maxPagesPerWallet?: number;
}

/**
 * Trace SOL funding backwards from a wallet. A direct transfer is confirmed
 * evidence of funding, not proof that wallets share an owner.
 */
export async function traceWalletFunding(
  env: Env,
  wallet: string,
  options: FundingTraceOptions = {},
): Promise<FundingTrace> {
  const rpc = new SolanaRpcClient(env);
  const maxDepth = Math.max(0, Math.min(5, Number(env.FUNDING_TRACE_MAX_DEPTH) || options.maxDepth || 2));
  const maxWallets = Math.max(1, Math.min(20, Number(env.FUNDING_TRACE_MAX_WALLETS) || options.maxWallets || 4));
  const maxTransactions = Math.max(1, Math.min(50, Number(env.FUNDING_TRACE_MAX_TRANSACTIONS) || options.maxTransactionsPerWallet || 12));
  const maxPages = Math.max(1, Math.min(10, Number(env.FUNDING_TRACE_MAX_PAGES) || options.maxPagesPerWallet || 2));

  const edges: WalletFundingEdge[] = [];
  const funders: FundingTrace["funders"] = [];
  const unknowns: string[] = [];
  const queue: Array<{ wallet: string; depth: number }> = [{ wallet, depth: 0 }];
  const seen = new Set<string>([wallet]);
  let allComplete = true;
  let depthReached = 0;
  const reasons: string[] = [];

  while (queue.length && seen.size <= maxWallets) {
    const current = queue.shift()!;
    depthReached = Math.max(depthReached, current.depth);
    const { history, complete, truncatedReason } = await collectAddressHistory(rpc, current.wallet, maxPages);
    if (!complete) {
      allComplete = false;
      if (truncatedReason) reasons.push(`${current.wallet}: ${truncatedReason}`);
    }
    if (!history.length) {
      unknowns.push(`${current.wallet}: no indexed signatures available`);
      continue;
    }

    const oldestWindow = history.slice(-maxTransactions).reverse();
    let fundingEdge: WalletFundingEdge | null = null;
    for (const entry of oldestWindow) {
      if (entry.err) continue;
      const tx = await rpc.getRawParsedTransaction(entry.signature) as RawTransaction | null;
      if (!tx) continue;
      const instructions = flattenInstructions(tx);
      const inbound = instructions
        .filter(instruction => instruction.program === "system" && String(instruction.parsed?.type || "").toLowerCase() === "transfer")
        .map(instruction => instruction.parsed?.info || {})
        .find(info => info.destination === current.wallet && info.source && info.source !== current.wallet);
      if (!inbound) continue;
      const lamports = Number(inbound.lamports) || 0;
      if (lamports <= 0) continue;
      fundingEdge = {
        id: uid(),
        fromWallet: String(inbound.source),
        toWallet: current.wallet,
        signature: entry.signature,
        slot: entry.slot ?? (tx.slot ?? null),
        blockTime: tx.blockTime != null ? new Date(tx.blockTime * 1000).toISOString() : (entry.blockTime != null ? new Date(entry.blockTime * 1000).toISOString() : null),
        lamports,
        solAmount: Number((lamports / SOL_LAMPORTS).toFixed(9)),
        relationship: "direct_funding",
        confidence: "confirmed",
        evidence: {
          source: "solana_rpc_system_transfer",
          signature: entry.signature,
          slot: entry.slot,
          inspectedWindowSize: oldestWindow.length,
          historyComplete: complete,
          note: "Direct SOL transfer is confirmed funding evidence, not proof of common ownership.",
        },
        observedAt: now(),
      };
      break;
    }

    if (!fundingEdge) {
      if (complete) {
        unknowns.push(`${current.wallet}: no inbound SOL transfer found in the complete indexed history`);
      } else {
        unknowns.push(`${current.wallet}: funding history truncated before its first inbound transfer`);
      }
      continue;
    }

    edges.push(fundingEdge);
    const label = await getAddressLabel(env.DB, fundingEdge.fromWallet);
    const stopAtLabel = label && ["exchange", "protocol", "launchpad", "burn"].includes(label.labelType);
    funders.push({
      wallet: fundingEdge.fromWallet,
      depth: current.depth + 1,
      solAmount: fundingEdge.solAmount,
      signature: fundingEdge.signature,
      blockTime: fundingEdge.blockTime,
      label: label?.label || "unlabeled",
      labelBasis: label ? "configured" : "unlabeled",
    });

    if (current.depth + 1 < maxDepth && !stopAtLabel && seen.size < maxWallets && !seen.has(fundingEdge.fromWallet)) {
      seen.add(fundingEdge.fromWallet);
      queue.push({ wallet: fundingEdge.fromWallet, depth: current.depth + 1 });
    }
  }

  if (queue.length) {
    allComplete = false;
    reasons.push(`Traversal stopped after ${seen.size} wallets (configured maximum ${maxWallets}).`);
  }
  await storeFundingEdges(env.DB, edges);

  return {
    wallet,
    edges,
    funders,
    complete: allComplete && unknowns.length === 0,
    depthReached,
    maxDepth,
    truncatedReason: reasons.length ? reasons.join(" ") : null,
    unknowns,
    observedAt: now(),
  };
}

export async function getFundingEdgesForWallet(db: D1Database, wallet: string, limit = 50): Promise<WalletFundingEdge[]> {
  const rows = await db.prepare(
    `SELECT * FROM wallet_funding_edges
     WHERE from_wallet=? OR to_wallet=?
     ORDER BY COALESCE(block_time, observed_at) DESC LIMIT ?`,
  ).bind(wallet, wallet, Math.max(1, Math.min(200, limit))).all<any>();
  return (rows.results || []).map(row => {
    let evidence: Record<string, unknown> = {};
    try { evidence = JSON.parse(row.evidence_json || "{}"); } catch { evidence = {}; }
    return {
      id: row.id,
      fromWallet: row.from_wallet,
      toWallet: row.to_wallet,
      signature: row.signature,
      slot: row.slot,
      blockTime: row.block_time,
      lamports: row.lamports,
      solAmount: row.sol_amount,
      relationship: "direct_funding" as const,
      confidence: row.confidence as EvidenceConfidence,
      evidence,
      observedAt: row.observed_at,
    };
  });
}

export async function recordCreatorAttribution(
  db: D1Database,
  mint: string,
  resolution: CreatorResolution,
): Promise<void> {
  let token = await db.prepare(
    "SELECT name,symbol,metadata_json FROM tokens WHERE mint=?",
  ).bind(mint).first<any>();
  if (!token) {
    await db.prepare(
      `INSERT OR IGNORE INTO tokens (mint,name,symbol,first_seen_at,source,metadata_json)
       VALUES (?,?,?,?,?,?)`,
    ).bind(
      mint,
      resolution.metadata?.name || null,
      resolution.metadata?.symbol || null,
      resolution.resolvedAt,
      "onchain_creator",
      JSON.stringify({ creatorResolution: { method: resolution.method, confidence: resolution.confidence } }),
    ).run();
    token = await db.prepare("SELECT name,symbol,metadata_json FROM tokens WHERE mint=?").bind(mint).first<any>();
    if (!token) return;
  }

  let existingMetadata: Record<string, unknown> = {};
  try { existingMetadata = JSON.parse(token.metadata_json || "{}"); } catch { existingMetadata = {}; }
  const mergedMetadata = {
    ...existingMetadata,
    ...(resolution.metadata
      ? {
          name: resolution.metadata.name ?? (existingMetadata as any).name ?? null,
          symbol: resolution.metadata.symbol ?? (existingMetadata as any).symbol ?? null,
          uri: resolution.metadata.uri ?? (existingMetadata as any).uri ?? null,
          updateAuthority: resolution.metadata.updateAuthority ?? (existingMetadata as any).updateAuthority ?? null,
        }
      : {}),
    creatorResolution: {
      method: resolution.method,
      confidence: resolution.confidence,
      signature: resolution.signature ?? null,
      resolvedAt: resolution.resolvedAt,
      limitations: resolution.limitations,
    },
  };

  await db.prepare(
    `UPDATE tokens SET
       creator_address=COALESCE(?, creator_address),
       creator_resolution_json=?,
       creator_confidence=?,
       creator_resolved_at=?,
       name=COALESCE(name, ?),
       symbol=COALESCE(symbol, ?),
       metadata_json=?
     WHERE mint=?`,
  ).bind(
    resolution.creatorAddress,
    JSON.stringify(resolution),
    resolution.confidence,
    resolution.resolvedAt,
    resolution.metadata?.name || null,
    resolution.metadata?.symbol || null,
    JSON.stringify(mergedMetadata),
    mint,
  ).run();

  const resolutionFingerprintPayload = {
    creatorAddress: resolution.creatorAddress,
    method: resolution.method,
    confidence: resolution.confidence,
    signature: resolution.signature ?? null,
    slot: resolution.slot ?? null,
    feePayer: resolution.feePayer ?? null,
    mintAuthority: resolution.mintAuthority ?? null,
    evidence: resolution.evidence,
    limitations: resolution.limitations,
  };
  const fingerprintDigest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(JSON.stringify(resolutionFingerprintPayload)),
  );
  const resolutionFingerprint = Array.from(new Uint8Array(fingerprintDigest), byte => byte.toString(16).padStart(2, "0")).join("").slice(0, 20);

  await EvidenceLedger.record(db, {
    entityType: "token",
    entityId: mint,
    evidenceFamily: "creator",
    evidenceType: "creator_attribution_resolution",
    provider: "solana_rpc",
    sourceRecordId: resolution.signature || resolution.method,
    sourceEventAt: resolution.blockTime,
    observedAt: resolution.resolvedAt,
    payload: {
      creatorAddress: resolution.creatorAddress,
      method: resolution.method,
      confidence: resolution.confidence,
      signature: resolution.signature ?? null,
      slot: resolution.slot ?? null,
      feePayer: resolution.feePayer ?? null,
      mintAuthority: resolution.mintAuthority ?? null,
      evidence: resolution.evidence,
      limitations: resolution.limitations,
      beneficialOwnershipEstablished: false,
    },
    schemaVersion: "1",
    parserVersion: "creator-resolver-v1",
    qualityStatus: resolution.creatorAddress ? "observed" : "unavailable",
    confidenceClass: resolution.confidence,
    confidenceReason: resolution.creatorAddress
      ? "Creator attribution is derived from the recorded mint initialization evidence; fee payer or mint authority does not independently prove beneficial ownership."
      : "Creator could not be resolved from the inspected RPC history; absence of evidence is not evidence of absence.",
    idempotencyKey: `creator-resolution:${mint}:${resolution.signature || resolution.method}:${resolution.confidence}:${resolutionFingerprint}`,
  });

  if (resolution.creatorAddress) {
    await recordDiscoveryEvidence(
      db,
      mint,
      "onchain_creator",
      `${resolution.method}:${resolution.signature || "unknown"}`,
      "creator_attribution",
      resolution.confidence === "strong" ? "strong" : resolution.confidence === "confirmed" ? "confirmed" : "weak",
      {
        creatorAddress: resolution.creatorAddress,
        method: resolution.method,
        confidence: resolution.confidence,
        feePayer: resolution.feePayer,
        mintAuthority: resolution.mintAuthority,
        signature: resolution.signature,
        limitations: resolution.limitations,
      },
      resolution.blockTime || resolution.resolvedAt,
    );
    await WalletIntelligenceEngine.recordCreatorLaunch(db, resolution.creatorAddress, mint);
  }
}

/**
 * Resolve and store a creator only from on-chain evidence. Returns the
 * resolution even when the creator remains unknown.
 */
export async function resolveAndRecordCreator(env: Env, mint: string): Promise<CreatorResolution> {
  const resolution = await resolveMintCreation(env, mint);
  await recordCreatorAttribution(env.DB, mint, resolution);
  return resolution;
}

export async function buildCreatorDossier(
  db: D1Database,
  address: string,
  options: { funding?: FundingTrace | null } = {},
): Promise<CreatorDossier | null> {
  const profile = await WalletIntelligenceEngine.getCreatorProfile(db, address);
  if (!profile) return null;
  const funding = options.funding ?? null;
  const related: CreatorDossier["relatedWallets"] = [];

  const relations = await db.prepare(
    `SELECT * FROM wallet_relationships WHERE wallet_a=? OR wallet_b=? ORDER BY confidence_score DESC LIMIT 20`,
  ).bind(address, address).all<any>();
  for (const relation of relations.results || []) {
    const other = relation.wallet_a === address ? relation.wallet_b : relation.wallet_a;
    related.push({
      wallet: other,
      relationship: relation.relationship_type === "shared_funding" ? "shared_funder" : relation.relationship_type === "coordinated_buy" ? "co_holding" : "unknown",
      confidence: Number(relation.confidence_score) >= 85 ? "confirmed" : Number(relation.confidence_score) >= 60 ? "strong" : "weak",
      evidence: (() => { try { return JSON.parse(relation.evidence_json || "{}"); } catch { return {}; } })(),
    });
  }

  return {
    address,
    resolved: true,
    confidence: profile.resolution?.confidence ?? "unknown",
    resolution: profile.resolution ?? null,
    firstSeenAt: profile.firstSeenAt,
    reputationScore: profile.reputationScore,
    reputationStatus: profile.reputationStatus,
    totalTokensCreated: profile.totalTokensCreated,
    rugCount: profile.rugCount,
    successfulTokens: profile.successfulTokens,
    launches: (profile.evidence as any).launchOutcomes || [],
    funding,
    relatedWallets: related,
    limitations: [
      "Creator attribution proves which fee payer submitted the mint initialization, not beneficial ownership.",
      "Funding traces are bounded by RPC history limits; truncated histories remain unknown.",
      "A shared funder or co-holding pattern is not proof of common control.",
    ],
  };
}
