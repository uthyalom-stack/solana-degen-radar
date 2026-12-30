import type { Env } from "../types.ts";
import { SolanaRpcClient } from "./solana-rpc.ts";

const PROGRAMS = [
  "CPMMoo8L3F4NbTegBCKVNunggL7H1ZpdTHKxQB5qKP1C",
  "LBUZKhRxPF3XUpBCjp4YzTKgLccjZhTSDM9YuVaPwxo",
  "CAMMCzo5YL8w4VFF8KVHrK22GGUsp5VTaW7grrKgrWqK",
];

async function recordPoolScanFailure(
  env: Env, programId: string, signature: string, error: unknown, observedAt: string,
): Promise<number> {
  await env.DB.prepare(
    `INSERT INTO pool_creation_scan_failures
      (program_id,signature,attempt_count,status,first_seen_at,last_seen_at,last_error)
     VALUES (?,?,1,'pending',?,?,?)
     ON CONFLICT(program_id,signature) DO UPDATE SET
       attempt_count=pool_creation_scan_failures.attempt_count+1,
       last_seen_at=excluded.last_seen_at,
       last_error=excluded.last_error`,
  ).bind(programId, signature, observedAt, observedAt, String(error).slice(0, 500)).run();
  const row = await env.DB.prepare(
    "SELECT attempt_count FROM pool_creation_scan_failures WHERE program_id=? AND signature=?",
  ).bind(programId, signature).first<any>();
  const attempts = Number(row?.attempt_count || 1);
  if (attempts >= 3) {
    await env.DB.prepare(
      "UPDATE pool_creation_scan_failures SET status='skipped_unavailable' WHERE program_id=? AND signature=?",
    ).bind(programId, signature).run();
  }
  return attempts;
}

/**
 * Incremental, bounded pool-program scan. The first run establishes a recent baseline;
 * later runs catch up between signatures with explicit pending cursors.
 */
export async function runDirectPoolDiscovery(env: Env, options: { limitPerProgram?: number } = {}): Promise<{
  signaturesScanned: number;
  transactionsParsed: number;
  transactionsWithPoolEvents: number;
  eventsInserted: number;
  programsWithPendingCatchup: number;
  errors: string[];
}> {
  const limit = Math.max(1, Math.min(100, Math.floor(options.limitPerProgram ?? 10)));
  const rpc = new SolanaRpcClient(env);
  const errors: string[] = [];
  let signaturesScanned = 0;
  let transactionsParsed = 0;
  let eventsInserted = 0;
  const eventSignatures = new Set<string>();
  let programsWithPendingCatchup = 0;
  const observedAt = new Date().toISOString();

  for (const programId of PROGRAMS) {
    try {
      const cursor = await env.DB.prepare(
        "SELECT latest_signature,pending_before,pending_until FROM pool_creation_scan_cursors WHERE program_id=?",
      ).bind(programId).first<any>();
      const isCatchup = Boolean(cursor?.pending_before);
      const page = await rpc.getAddressSignaturesWithStatus(programId, isCatchup
        ? { limit, before: cursor.pending_before, until: cursor.pending_until || undefined }
        : { limit, until: cursor?.latest_signature || undefined });
      if (page.error) {
        errors.push(`${programId}:${page.error}`);
        programsWithPendingCatchup++;
        continue;
      }
      const signatures = page.signatures;
      signaturesScanned += signatures.length;
      let latestSignature = cursor?.latest_signature || null;
      let pendingBefore: string | null = null;
      let pendingUntil: string | null = null;

      if (isCatchup) {
        const reachedUntil = Boolean(cursor.pending_until && signatures.some(item => item.signature === cursor.pending_until));
        if (signatures.length >= limit && !reachedUntil) {
          pendingBefore = signatures[signatures.length - 1]?.signature || null;
          pendingUntil = cursor.pending_until || null;
        }
      } else if (!cursor) {
        // Establish the initial head. We deliberately do not claim to backfill the
        // entire historical program ledger from a public RPC on first deployment.
        latestSignature = signatures[0]?.signature || null;
      } else if (signatures.length >= limit) {
        pendingBefore = signatures[signatures.length - 1]?.signature || null;
        pendingUntil = cursor.latest_signature || null;
        latestSignature = signatures[0]?.signature || latestSignature;
      } else if (signatures.length) {
        latestSignature = signatures[0].signature;
      }

      let pageHadRetryableFailure = false;
      for (const signature of signatures) {
        if (signature.err) continue;
        try {
          const transaction = await rpc.getParsedTransaction(signature.signature);
          if (!transaction) {
            const attempts = await recordPoolScanFailure(env, programId, signature.signature, "Transaction unavailable from RPC", observedAt);
            if (attempts < 3) pageHadRetryableFailure = true;
            errors.push(`${signature.signature}: transaction unavailable (attempt ${attempts}/3)`);
            continue;
          }
          await env.DB.prepare(
            "UPDATE pool_creation_scan_failures SET status='resolved',last_seen_at=? WHERE program_id=? AND signature=?",
          ).bind(observedAt, programId, signature.signature).run();
          transactionsParsed++;
          for (const event of transaction.poolCreations || []) {
            const expectedProgram = event.protocol === "raydium_cpmm" ? PROGRAMS[0]
              : event.protocol === "meteora_dlmm" ? PROGRAMS[1] : PROGRAMS[2];
            if (expectedProgram !== programId) continue;
            const observedAtEvent = transaction.blockTime == null
              ? observedAt
              : new Date(transaction.blockTime * 1000).toISOString();
            const result = await env.DB.prepare(
              `INSERT OR IGNORE INTO pool_creation_events
                (id,signature,slot,protocol,instruction_name,pool_address,mint_a,mint_b,observed_at,evidence_json)
               VALUES (?,?,?,?,?,?,?,?,?,?)`,
            ).bind(
              `pool-init:${signature.signature}:${event.poolAddress}:${event.instruction}`,
              signature.signature, transaction.slot ?? signature.slot, event.protocol, event.instruction,
              event.poolAddress, event.mintA, event.mintB, observedAtEvent,
              JSON.stringify({ source: "solana_rpc_transaction_instruction", confidence: "instruction_confirmed", poolCreation: event }),
            ).run();
            eventsInserted += Number(result.meta?.changes || 0);
            eventSignatures.add(signature.signature);
          }
        } catch (error) {
          const attempts = await recordPoolScanFailure(env, programId, signature.signature, error, observedAt);
          if (attempts < 3) pageHadRetryableFailure = true;
          errors.push(`${signature.signature}: ${String(error).slice(0, 180)} (attempt ${attempts}/3)`);
        }
      }

      if (pageHadRetryableFailure) {
        programsWithPendingCatchup++;
        continue;
      }

      await env.DB.prepare(
        `INSERT INTO pool_creation_scan_cursors (program_id,latest_signature,pending_before,pending_until,updated_at)
         VALUES (?,?,?,?,?)
         ON CONFLICT(program_id) DO UPDATE SET
           latest_signature=excluded.latest_signature,
           pending_before=excluded.pending_before,
           pending_until=excluded.pending_until,
           updated_at=excluded.updated_at`,
      ).bind(programId, latestSignature, pendingBefore, pendingUntil, observedAt).run();
      if (pendingBefore) programsWithPendingCatchup++;
    } catch (error) {
      errors.push(`${programId}:${String(error).slice(0, 240)}`);
    }
  }

  return {
    signaturesScanned,
    transactionsParsed,
    transactionsWithPoolEvents: eventSignatures.size,
    eventsInserted,
    programsWithPendingCatchup,
    errors,
  };
}
