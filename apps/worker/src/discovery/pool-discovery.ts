import type { Env } from "../types.ts";
import { SolanaRpcClient } from "./solana-rpc.ts";

/** Persist a bounded batch of direct pool-creation observations without inventing token metadata. */
export async function runDirectPoolDiscovery(env: Env, options: { limitPerProgram?: number } = {}): Promise<{
  signatureScanBudget: number;
  transactionsWithPoolEvents: number;
  eventsInserted: number;
  errors: string[];
}> {
  const rpc = new SolanaRpcClient(env);
  const limit = Math.max(1, Math.min(10, Math.floor(options.limitPerProgram ?? 5)));
  const events = await rpc.getRecentPoolCreationTransactions(limit);
  let eventsInserted = 0;
  const errors: string[] = [];
  for (const item of events) {
    const observedAt = item.blockTime == null
      ? new Date().toISOString()
      : new Date(item.blockTime * 1000).toISOString();
    const event = item.poolCreation;
    try {
      const result = await env.DB.prepare(
        `INSERT OR IGNORE INTO pool_creation_events
          (id,signature,slot,protocol,instruction_name,pool_address,mint_a,mint_b,observed_at,evidence_json)
         VALUES (?,?,?,?,?,?,?,?,?,?)`,
      ).bind(
        `pool-init:${item.signature}:${event.poolAddress}:${event.instruction}`,
        item.signature, item.slot, event.protocol, event.instruction,
        event.poolAddress, event.mintA, event.mintB, observedAt,
        JSON.stringify({ source: "solana_rpc_transaction_instruction", confidence: "instruction_confirmed", poolCreation: event }),
      ).run();
      eventsInserted += Number(result.meta?.changes || 0);
    } catch (error) {
      errors.push(String(error).slice(0, 300));
    }
  }
  return {
    signatureScanBudget: limit * 3,
    transactionsWithPoolEvents: new Set(events.map(item => item.signature)).size,
    eventsInserted,
    errors,
  };
}
