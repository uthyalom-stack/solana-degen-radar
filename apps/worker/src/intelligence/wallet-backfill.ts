import type { Env } from "../types.ts";
import { SolanaRpcClient } from "../discovery/solana-rpc.ts";
import { WalletIntelligenceEngine } from "./wallet-intel.ts";

/** Bounded, on-demand wallet history backfill. Partial scans always report their continuation cursor. */
export async function backfillWalletTransferHistory(
  env: Env,
  walletAddress: string,
  options: { maxPages?: number; pageSize?: number; maxTransactions?: number } = {},
): Promise<Record<string, unknown>> {
  if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(walletAddress)) throw new Error("Valid Solana wallet address required");
  const maxPages = Math.max(1, Math.min(5, Math.floor(options.maxPages ?? 2)));
  const pageSize = Math.max(1, Math.min(50, Math.floor(options.pageSize ?? 25)));
  const maxTransactions = Math.max(1, Math.min(150, Math.floor(options.maxTransactions ?? 50)));
  const rpc = new SolanaRpcClient(env);
  const history = await rpc.getAddressTransactionHistory(walletAddress, { maxPages, pageSize, maxTransactions });
  const now = new Date().toISOString();
  const earliest = history.transactions.reduce<string | null>((value, tx) => {
    const at = tx.blockTime == null ? null : new Date(tx.blockTime * 1000).toISOString();
    return at && (!value || at < value) ? at : value;
  }, null) || now;
  const latest = history.transactions.reduce<string | null>((value, tx) => {
    const at = tx.blockTime == null ? null : new Date(tx.blockTime * 1000).toISOString();
    return at && (!value || at > value) ? at : value;
  }, null) || now;
  await env.DB.prepare(
    `INSERT INTO wallets (address,first_seen_at,last_active_at,reputation_category,reputation_score)
     VALUES (?,?,?,'unknown',50)
     ON CONFLICT(address) DO UPDATE SET
       first_seen_at=CASE WHEN excluded.first_seen_at<wallets.first_seen_at THEN excluded.first_seen_at ELSE wallets.first_seen_at END,
       last_active_at=CASE WHEN excluded.last_active_at>wallets.last_active_at THEN excluded.last_active_at ELSE wallets.last_active_at END`,
  ).bind(walletAddress, earliest, latest).run();

  let tokenObservationsInserted = 0;
  let nativeObservationsInserted = 0;
  let walletActivitiesInserted = 0;
  const errors: string[] = [];
  for (const tx of history.transactions) {
    const observedAt = tx.blockTime == null ? now : new Date(tx.blockTime * 1000).toISOString();
    for (const delta of tx.tokenBalanceChanges.filter(change => change.owner === walletAddress && change.rawDelta !== "0")) {
      const direction = delta.rawDelta.startsWith("-") ? "outflow" : "inflow";
      try {
        const result = await env.DB.prepare(
          `INSERT OR IGNORE INTO wallet_token_transfer_observations
            (id,wallet_address,mint,tx_signature,slot,block_time,raw_delta,decimals,ui_delta,direction,observed_at,provider,evidence_json)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,'solana_rpc',?)`,
        ).bind(
          `wtt:${walletAddress}:${delta.mint}:${tx.signature}`, walletAddress, delta.mint,
          tx.signature, tx.slot, tx.blockTime, delta.rawDelta, delta.decimals, delta.uiDelta,
          direction, observedAt, JSON.stringify({ source: "transaction_meta_token_balance_delta", confidence: "observed_net_delta" }),
        ).run();
        tokenObservationsInserted += Number(result.meta?.changes || 0);
        const tracked = await env.DB.prepare("SELECT mint FROM tokens WHERE mint=?").bind(delta.mint).first<{ mint: string }>();
        if (tracked) {
          const inserted = await WalletIntelligenceEngine.recordWalletActivity(env.DB, {
            walletAddress, mint: delta.mint,
            activityType: direction === "inflow" ? "transfer_in" : "transfer_out",
            signature: tx.signature, observedAt, amountTokens: delta.uiDelta,
          });
          if (inserted) walletActivitiesInserted++;
        }
      } catch (error) { errors.push(`token:${delta.mint}:${String(error).slice(0,180)}`); }
    }

    for (const transfer of tx.transfers) {
      if (transfer.from !== walletAddress && transfer.to !== walletAddress) continue;
      const direction = transfer.to === walletAddress ? "inflow" : "outflow";
      const counterparty = direction === "inflow" ? transfer.from : transfer.to;
      try {
        const result = await env.DB.prepare(
          `INSERT OR IGNORE INTO wallet_native_transfer_observations
            (id,wallet_address,tx_signature,slot,block_time,counterparty,lamports,direction,observed_at,provider,evidence_json)
           VALUES (?,?,?,?,?,?,?,?,?,'solana_rpc',?)`,
        ).bind(
          `wnt:${walletAddress}:${tx.signature}:${counterparty}:${direction}`,
          walletAddress, tx.signature, tx.slot, tx.blockTime, counterparty,
          transfer.lamports, direction, observedAt,
          JSON.stringify({ source: "parsed_system_transfer_instruction", confidence: "instruction_observed", lamportsExact: transfer.lamportsExact }),
        ).run();
        nativeObservationsInserted += Number(result.meta?.changes || 0);
      } catch (error) { errors.push(`native:${tx.signature}:${String(error).slice(0,180)}`); }
    }
  }

  return {
    walletAddress,
    signaturesScanned: history.signaturesScanned,
    transactionsParsed: history.transactionsParsed,
    failedTransactions: history.failedTransactions,
    tokenObservationsInserted,
    nativeObservationsInserted,
    walletActivitiesInserted,
    pagesFetched: history.pagesFetched,
    complete: history.complete && errors.length === 0,
    nextBefore: history.nextBefore,
    providerError: history.error,
    errors,
    limitations: [
      "SPL values are net owner+mint balance changes per transaction, not individually decoded transfer instructions.",
      "Only transactions returned by the configured RPC are visible; provider retention and archival coverage vary.",
      "Wallet activity rows are written only for mints already tracked by the radar.",
      "No wallet ownership or profitability is inferred from a net balance change.",
    ],
  };
}
