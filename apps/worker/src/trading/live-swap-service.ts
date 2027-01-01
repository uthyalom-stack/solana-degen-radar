import type { Env } from "../types.ts";
import type { LiveTransactionRecord } from "@radar/shared";

export class LiveSwapService {
  /** Simulate the exact unsigned Jupiter transaction through Solana RPC before wallet approval. */
  static async simulateSwapTransaction(env: Env, swapTransaction: string): Promise<{
    ok: boolean;
    error: unknown | null;
    logs: string[];
    unitsConsumed: number | null;
  }> {
    if (typeof swapTransaction !== "string" || swapTransaction.length < 100 || swapTransaction.length > 100_000 ||
        !/^[A-Za-z0-9+/]+={0,2}$/.test(swapTransaction)) {
      throw new Error("A valid serialized base64 swap transaction is required for simulation");
    }
    const rpcUrl = env.HELIUS_API_KEY
      ? `https://mainnet.helius-rpc.com/?api-key=${env.HELIUS_API_KEY}`
      : (env.SOLANA_RPC_URL || "https://solana-rpc.publicnode.com");
    const res = await fetch(rpcUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "simulateTransaction",
        params: [swapTransaction, {
          encoding: "base64",
          sigVerify: false,
          replaceRecentBlockhash: true,
          commitment: "confirmed",
        }],
      }),
    });
    if (!res.ok) throw new Error(`Solana transaction simulation failed (HTTP ${res.status})`);
    const data: any = await res.json();
    if (data?.error) throw new Error(`Solana simulation RPC error: ${JSON.stringify(data.error)}`);
    const value = data?.result?.value;
    if (!value) throw new Error("Solana RPC returned no transaction simulation result");
    return {
      ok: value.err == null,
      error: value.err ?? null,
      logs: Array.isArray(value.logs) ? value.logs.slice(-30) : [],
      unitsConsumed: Number.isFinite(Number(value.unitsConsumed)) ? Number(value.unitsConsumed) : null,
    };
  }

  /**
   * Get dynamic decimals for token mint via RPC.
   * Removes silent 6-decimal fallback; throws on error or unknown state.
   */
  static async getMintDecimals(env: Env, mint: string): Promise<number> {
    if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(mint)) throw new Error("Valid Solana mint address required");
    if (mint === "So11111111111111111111111111111111111111112") return 9; // SOL has 9 decimals
    const rpcUrl = env.HELIUS_API_KEY
      ? `https://mainnet.helius-rpc.com/?api-key=${env.HELIUS_API_KEY}`
      : (env.SOLANA_RPC_URL || "https://solana-rpc.publicnode.com");

    const res = await fetch(rpcUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "getTokenSupply",
        params: [mint, { commitment: "confirmed" }],
      }),
    });
    if (!res.ok) {
      throw new Error(`Failed to lookup decimals for mint ${mint} (HTTP ${res.status})`);
    }
    const data: any = await res.json();
    const decimals = data?.result?.value?.decimals;
    if (typeof decimals !== "number" || decimals < 0 || decimals > 18) {
      throw new Error(`Unable to resolve valid decimals for mint ${mint}`);
    }
    return decimals;
  }

  /**
   * Fetch SPL token balances (both Tokenkeg and Token-2022) for a wallet
   */
  static async getWalletSplBalances(env: Env, walletAddress: string): Promise<Array<{ mint: string; amount: string; decimals: number; uiAmount: number; program: string }>> {
    if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(walletAddress)) throw new Error("Valid Solana wallet address required");
    const rpcUrl = env.HELIUS_API_KEY
      ? `https://mainnet.helius-rpc.com/?api-key=${env.HELIUS_API_KEY}`
      : (env.SOLANA_RPC_URL || "https://solana-rpc.publicnode.com");

    const programs = [
      { name: "Tokenkeg", id: "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA" },
      { name: "Token-2022", id: "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb" },
    ];

    const allBalances: Array<{ mint: string; amount: string; decimals: number; uiAmount: number; program: string }> = [];

    for (const prog of programs) {
      try {
        const res = await fetch(rpcUrl, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            method: "getTokenAccountsByOwner",
            params: [
              walletAddress,
              { programId: prog.id },
              { encoding: "jsonParsed", commitment: "confirmed" },
            ],
          }),
        });
        const data: any = await res.json();
        const accounts = data?.result?.value || [];
        for (const a of accounts) {
          const info = a.account?.data?.parsed?.info;
          const decimals = info?.tokenAmount?.decimals;
          const amount = info?.tokenAmount?.amount;
          if (typeof info?.mint !== "string" || !Number.isInteger(decimals) || decimals < 0 || decimals > 18 ||
              typeof amount !== "string" || !/^\d+$/.test(amount)) continue;
          const parsedUiAmount = info?.tokenAmount?.uiAmountString != null
            ? Number(info.tokenAmount.uiAmountString)
            : Number(amount) / (10 ** decimals);
          allBalances.push({
            mint: info.mint,
            amount,
            decimals,
            uiAmount: Number.isFinite(parsedUiAmount) ? parsedUiAmount : 0,
            program: prog.name,
          });
        }
      } catch {
        // Fallback gracefully on program query failure
      }
    }

    return allBalances;
  }

  /**
   * Request live Jupiter quote with dynamic decimal support
   */
  static async getQuote(
    inputMint: string,
    outputMint: string,
    amountLamports: string,
    slippageBps = 50
  ): Promise<any> {
    if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(inputMint) || !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(outputMint)) {
      throw new Error("Valid input and output Solana mint addresses are required");
    }
    if (!/^\d{1,20}$/.test(amountLamports) || BigInt(amountLamports) <= 0n) {
      throw new Error("Quote amount must be a positive integer string in base units");
    }
    if (!Number.isInteger(slippageBps) || slippageBps < 1 || slippageBps > 100) {
      throw new Error("Live quote slippage must be between 1 and 100 basis points");
    }
    const url = `https://api.jup.ag/swap/v1/quote?inputMint=${encodeURIComponent(
      inputMint
    )}&outputMint=${encodeURIComponent(
      outputMint
    )}&amount=${encodeURIComponent(amountLamports)}&slippageBps=${slippageBps}`;

    const res = await fetch(url, {
      headers: { Accept: "application/json", "User-Agent": "SolanaDegenRadar/1.0" },
    });
    if (!res.ok) {
      const err = await res.text();
      throw new Error(`Jupiter quote error (${res.status}): ${err}`);
    }
    return await res.json();
  }

  /**
   * Build serialized VersionedTransaction for Phantom signing
   */
  static async buildSwapTransaction(
    quoteResponse: any,
    userPublicKey: string,
    prioritizationFeeLamports: number | "auto" = "auto"
  ): Promise<{
    swapTransaction: string;
    lastValidBlockHeight: number;
    feePayer: string;
    prioritizationFeeLamports: number | null;
    computeUnitLimit: number | null;
  }> {
    if (!userPublicKey || !quoteResponse) {
      throw new Error("Missing userPublicKey or quoteResponse");
    }
    if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(userPublicKey) ||
        !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(String(quoteResponse.inputMint || "")) ||
        !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(String(quoteResponse.outputMint || "")) ||
        !/^\d{1,20}$/.test(String(quoteResponse.inAmount || "")) ||
        !/^\d{1,20}$/.test(String(quoteResponse.outAmount || "")) ||
        BigInt(String(quoteResponse.inAmount)) <= 0n || BigInt(String(quoteResponse.outAmount)) <= 0n ||
        !Number.isInteger(Number(quoteResponse.slippageBps)) || Number(quoteResponse.slippageBps) < 1 ||
        Number(quoteResponse.slippageBps) > 100) {
      throw new Error("Jupiter quote is incomplete or contains invalid amounts, mints or slippage");
    }
    if (prioritizationFeeLamports !== "auto" &&
        (!Number.isSafeInteger(prioritizationFeeLamports) || prioritizationFeeLamports < 0 || prioritizationFeeLamports > 1_000_000_000)) {
      throw new Error("Priority fee must be auto or a valid lamport amount");
    }

    const res = await fetch("https://api.jup.ag/swap/v1/swap", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        "User-Agent": "SolanaDegenRadar/1.0",
      },
      body: JSON.stringify({
        quoteResponse,
        userPublicKey,
        wrapAndUnwrapSol: true,
        dynamicComputeUnitLimit: true,
        prioritizationFeeLamports,
      }),
    });

    if (!res.ok) {
      const err = await res.text();
      throw new Error(`Jupiter swap transaction build failed (${res.status}): ${err}`);
    }

    const data: any = await res.json();
    if (typeof data?.swapTransaction !== "string" || !data.swapTransaction ||
        !Number.isSafeInteger(data?.lastValidBlockHeight) || data.lastValidBlockHeight <= 0) {
      throw new Error("Jupiter did not return a complete transaction and blockhash expiry");
    }
    return {
      swapTransaction: data.swapTransaction,
      lastValidBlockHeight: data.lastValidBlockHeight,
      feePayer: userPublicKey,
      prioritizationFeeLamports: data.prioritizationFeeLamports != null && Number.isFinite(Number(data.prioritizationFeeLamports)) ? Number(data.prioritizationFeeLamports) : null,
      computeUnitLimit: data.computeUnitLimit != null && Number.isFinite(Number(data.computeUnitLimit)) ? Number(data.computeUnitLimit) : null,
    };
  }

  /**
   * Record submitted transaction in database
   */
  static async recordSubmittedTransaction(
    db: D1Database,
    tx: {
      signature: string;
      walletAddress: string;
      inputMint: string;
      outputMint: string;
      inputAmount: number;
      outputAmount: number;
      slippageBps: number;
      priceImpactPct?: number;
      routePlan?: unknown;
      lastValidBlockHeight?: number;
      priorityFeeLamports?: number | null;
    }
  ): Promise<void> {
    if (!/^[1-9A-HJ-NP-Za-km-z]{64,100}$/.test(tx.signature) ||
        !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(tx.walletAddress) ||
        !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(tx.inputMint) ||
        !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(tx.outputMint) ||
        !Number.isFinite(tx.inputAmount) || tx.inputAmount <= 0 ||
        !Number.isFinite(tx.outputAmount) || tx.outputAmount <= 0 ||
        !Number.isInteger(tx.slippageBps) || tx.slippageBps < 1 || tx.slippageBps > 100) {
      throw new Error("Submitted swap record contains invalid wallet, mint, amount, signature or slippage data");
    }
    await db.prepare(
      `INSERT INTO live_transactions (
         signature, wallet_address, input_mint, output_mint, input_amount, output_amount,
         slippage_bps, price_impact_pct, status, submitted_at, route_plan_json,
         last_valid_block_height, priority_fee_lamports
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'submitted', ?, ?, ?, ?)
       ON CONFLICT(signature) DO NOTHING`,
    ).bind(
      tx.signature, tx.walletAddress, tx.inputMint, tx.outputMint, tx.inputAmount, tx.outputAmount,
      tx.slippageBps, Number.isFinite(tx.priceImpactPct) ? tx.priceImpactPct : 0,
      new Date().toISOString(), JSON.stringify(tx.routePlan || {}),
      Number.isSafeInteger(tx.lastValidBlockHeight) ? tx.lastValidBlockHeight : null,
      Number.isSafeInteger(tx.priorityFeeLamports) ? tx.priorityFeeLamports : null,
    ).run();
    const existing = await db.prepare("SELECT wallet_address FROM live_transactions WHERE signature=?")
      .bind(tx.signature).first<any>();
    if (!existing || existing.wallet_address !== tx.walletAddress) {
      throw new Error("Transaction signature is already associated with a different wallet");
    }
  }

  /** Poll chain status and mark expiry only after the transaction's blockhash validity window closes. */
  static async checkTransactionStatus(
    db: D1Database,
    env: Env,
    signature: string
  ): Promise<{
    signature: string;
    status: "submitted" | "confirming" | "confirmed" | "failed" | "expired";
    confirmations?: number;
    err?: any;
  }> {
    if (!/^[1-9A-HJ-NP-Za-km-z]{64,100}$/.test(signature)) {
      throw new Error("Valid Solana transaction signature required");
    }
    const tracked = await db.prepare(
      "SELECT status,last_valid_block_height,network_fee_lamports FROM live_transactions WHERE signature=?",
    ).bind(signature).first<any>();
    if (!tracked) throw new Error("Transaction is not present in this wallet's tracked history");
    if (["failed", "expired"].includes(String(tracked.status)) ||
        (tracked.status === "confirmed" && tracked.network_fee_lamports != null)) {
      return { signature, status: tracked.status as "confirmed" | "failed" | "expired" };
    }

    const rpcUrl = env.HELIUS_API_KEY
      ? `https://mainnet.helius-rpc.com/?api-key=${env.HELIUS_API_KEY}`
      : (env.SOLANA_RPC_URL || "https://solana-rpc.publicnode.com");
    try {
      const res = await fetch(rpcUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0", id: 1, method: "getSignatureStatuses",
          params: [[signature], { searchTransactionHistory: true }],
        }),
      });
      if (!res.ok) throw new Error(`Solana status RPC returned HTTP ${res.status}`);
      const data: any = await res.json();
      if (data?.error) throw new Error("Solana status RPC returned an error");
      const statusObj = data?.result?.value?.[0];
      if (statusObj?.err) {
        await db.prepare("UPDATE live_transactions SET status='failed',error_message=? WHERE signature=?")
          .bind(JSON.stringify(statusObj.err), signature).run();
        return { signature, status: "failed", err: statusObj.err };
      }
      if (statusObj?.confirmationStatus === "finalized" || statusObj?.confirmationStatus === "confirmed") {
        let networkFeeLamports: number | null = null;
        let confirmedSlot: number | null = Number.isSafeInteger(statusObj.slot) ? statusObj.slot : null;
        try {
          const txRes = await fetch(rpcUrl, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              jsonrpc: "2.0", id: 3, method: "getTransaction",
              params: [signature, { encoding: "json", commitment: "confirmed", maxSupportedTransactionVersion: 0 }],
            }),
          });
          if (txRes.ok) {
            const txData: any = await txRes.json();
            const fee = Number(txData?.result?.meta?.fee);
            if (Number.isSafeInteger(fee) && fee >= 0) networkFeeLamports = fee;
            const slot = Number(txData?.result?.slot);
            if (Number.isSafeInteger(slot) && slot >= 0) confirmedSlot = slot;
          }
        } catch { /* Confirmation is still authoritative if fee enrichment is temporarily unavailable. */ }
        await db.prepare(
          "UPDATE live_transactions SET status='confirmed',confirmed_at=COALESCE(confirmed_at,?),network_fee_lamports=COALESCE(?,network_fee_lamports),confirmed_slot=COALESCE(?,confirmed_slot) WHERE signature=?",
        ).bind(new Date().toISOString(), networkFeeLamports, confirmedSlot, signature).run();
        return { signature, status: "confirmed", confirmations: statusObj.confirmations };
      }
      if (statusObj) {
        await db.prepare("UPDATE live_transactions SET status='confirming' WHERE signature=? AND status NOT IN ('confirmed','failed','expired')")
          .bind(signature).run();
        return { signature, status: "confirming", confirmations: statusObj.confirmations };
      }

      if (Number.isSafeInteger(tracked.last_valid_block_height)) {
        const heightRes = await fetch(rpcUrl, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "getBlockHeight", params: [{ commitment: "confirmed" }] }),
        });
        if (heightRes.ok) {
          const heightData: any = await heightRes.json();
          const currentHeight = Number(heightData?.result);
          if (Number.isSafeInteger(currentHeight) && currentHeight > Number(tracked.last_valid_block_height)) {
            await db.prepare("UPDATE live_transactions SET status='expired',error_message='Blockhash validity window expired before confirmation' WHERE signature=? AND status NOT IN ('confirmed','failed')")
              .bind(signature).run();
            return { signature, status: "expired" };
          }
        }
      }
      return { signature, status: tracked.status === "confirming" ? "confirming" : "submitted" };
    } catch {
      return { signature, status: tracked.status === "confirming" ? "confirming" : "submitted" };
    }
  }

  /**
   * Get user's live transaction history
   */
  static async getTransactionHistory(db: D1Database, walletAddress: string): Promise<LiveTransactionRecord[]> {
    if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(walletAddress)) throw new Error("Valid wallet address required");
    const query = db.prepare("SELECT * FROM live_transactions WHERE wallet_address = ? ORDER BY submitted_at DESC LIMIT 100").bind(walletAddress);

    const rows = await query.all<any>();
    return (rows.results || []).map(r => ({
      signature: r.signature,
      walletAddress: r.wallet_address,
      inputMint: r.input_mint,
      outputMint: r.output_mint,
      inputAmount: r.input_amount,
      outputAmount: r.output_amount,
      slippageBps: r.slippage_bps,
      priceImpactPct: r.price_impact_pct,
      status: r.status,
      errorMessage: r.error_message,
      submittedAt: r.submitted_at,
      confirmedAt: r.confirmed_at,
      routePlan: JSON.parse(r.route_plan_json || "{}"),
      lastValidBlockHeight: r.last_valid_block_height ?? undefined,
      priorityFeeLamports: r.priority_fee_lamports ?? undefined,
      networkFeeLamports: r.network_fee_lamports ?? undefined,
      confirmedSlot: r.confirmed_slot ?? undefined,
    }));
  }
}
