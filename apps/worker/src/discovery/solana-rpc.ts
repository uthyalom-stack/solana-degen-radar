import type { Env } from "../types.ts";
import type { ProviderHealth } from "@radar/shared";
import { fetchJson } from "../lib/http.ts";

export type PoolCreationEvidence = {
  protocol: "raydium_cpmm" | "raydium_clmm" | "meteora_dlmm";
  poolAddress: string;
  mintA: string;
  mintB: string;
  instruction: string;
};
function decodeBase58Prefix(value: string, length = 8): number[] {
  const alphabet = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
  const bytes = [0];
  for (const char of value) {
    const digit = alphabet.indexOf(char);
    if (digit < 0) return [];
    let carry = digit;
    for (let i = 0; i < bytes.length; i++) {
      carry += bytes[i] * 58;
      bytes[i] = carry & 0xff;
      carry >>= 8;
    }
    while (carry > 0) { bytes.push(carry & 0xff); carry >>= 8; }
  }
  let leading = 0;
  while (leading < value.length && value[leading] === "1") leading++;
  const significant = bytes.reverse();
  if (significant.length && significant[0] === 0) significant.shift();
  return [...Array(leading).fill(0), ...significant].slice(0, length);
}
const POOL_INIT_DISCRIMINATORS = new Map<string, { protocol: PoolCreationEvidence["protocol"]; instruction: string; pool: number; mintA: number; mintB: number }>([
  ["233,146,209,142,207,104,64,188", { protocol: "raydium_clmm", instruction: "create_pool", pool: 2, mintA: 3, mintB: 4 }],
  ["175,175,109,31,13,152,155,237", { protocol: "raydium_cpmm", instruction: "initialize", pool: 3, mintA: 4, mintB: 5 }],
  ["67,153,175,39,218,16,38,32", { protocol: "raydium_cpmm", instruction: "initialize_v2", pool: 3, mintA: 4, mintB: 5 }],
  ["45,154,237,210,221,15,166,92", { protocol: "meteora_dlmm", instruction: "initialize_lb_pair", pool: 0, mintA: 2, mintB: 3 }],
  ["73,59,36,120,237,83,108,198", { protocol: "meteora_dlmm", instruction: "initialize_lb_pair2", pool: 0, mintA: 2, mintB: 3 }],
  ["46,39,41,135,111,183,200,64", { protocol: "meteora_dlmm", instruction: "initialize_customizable_permissionless_lb_pair", pool: 0, mintA: 2, mintB: 3 }],
  ["243,73,129,126,51,19,241,107", { protocol: "meteora_dlmm", instruction: "initialize_customizable_permissionless_lb_pair2", pool: 0, mintA: 2, mintB: 3 }],
]);
export function parsePoolCreationInstructions(instructions: any[], accountKeys: string[] = []): PoolCreationEvidence[] {
  const raydiumCpmm = "CPMMoo8L3F4NbTegBCKVNunggL7H1ZpdTHKxQB5qKP1C";
  const raydiumClmm = "CAMMCzo5YL8w4VFF8KVHrK22GGUsp5VTaW7grrKgrWqK";
  const meteora = "LBUZKhRxPF3XUpBCjp4YzTKgLccjZhTSDM9YuVaPwxo";
  const output: PoolCreationEvidence[] = [];
  for (const instruction of instructions || []) {
    const programId = instruction?.programId;
    if (![raydiumCpmm, raydiumClmm, meteora].includes(programId) || typeof instruction?.data !== "string") continue;
    const spec = POOL_INIT_DISCRIMINATORS.get(decodeBase58Prefix(instruction.data).join(","));
    if (!spec ||
      (spec.protocol === "raydium_cpmm" && programId !== raydiumCpmm) ||
      (spec.protocol === "raydium_clmm" && programId !== raydiumClmm) ||
      (spec.protocol === "meteora_dlmm" && programId !== meteora)) continue;
    const accounts = Array.isArray(instruction.accounts) ? instruction.accounts : [];
    const resolve = (index: number) => typeof accounts[index] === "string" ? accounts[index] : typeof accounts[index] === "number" ? accountKeys[accounts[index]] || "" : "";
    const poolAddress = resolve(spec.pool), mintA = resolve(spec.mintA), mintB = resolve(spec.mintB);
    if (!poolAddress || !mintA || !mintB || mintA === mintB) continue;
    output.push({ protocol: spec.protocol, poolAddress, mintA, mintB, instruction: spec.instruction });
  }
  return output;
}

export type TokenBalanceDelta = { owner: string; mint: string; rawDelta: string; decimals: number; uiDelta: number };

/** Reconcile transaction-level SPL/Token-2022 balances by owner and mint.
 * These are net balance changes, not a claim that every individual transfer was decoded.
 */
export function parseTokenBalanceChanges(preRows: any[] = [], postRows: any[] = []): TokenBalanceDelta[] {
  const read = (rows: any[]) => {
    const balances = new Map<string, { owner: string; mint: string; amount: bigint; decimals: number }>();
    for (const row of rows || []) {
      if (!row?.owner || !row?.mint || !/^\d+$/.test(String(row?.uiTokenAmount?.amount ?? ""))) continue;
      const key = `${row.owner}:${row.mint}`;
      const amount = BigInt(row.uiTokenAmount.amount);
      const decimals = Number(row.uiTokenAmount.decimals) || 0;
      const existing = balances.get(key);
      balances.set(key, {
        owner: row.owner,
        mint: row.mint,
        amount: (existing?.amount ?? 0n) + amount,
        decimals: existing?.decimals ?? decimals,
      });
    }
    return balances;
  };
  const pre = read(preRows);
  const post = read(postRows);
  return Array.from(new Set([...pre.keys(), ...post.keys()])).flatMap(key => {
    const before = pre.get(key);
    const after = post.get(key);
    const row = after || before!;
    const delta = (after?.amount ?? 0n) - (before?.amount ?? 0n);
    if (delta === 0n) return [];
    const decimals = after?.decimals ?? before?.decimals ?? 0;
    const rawDelta = delta.toString();
    return [{ owner: row.owner, mint: row.mint, rawDelta, decimals, uiDelta: Number(rawDelta) / (10 ** decimals) }];
  });
}

export class SolanaRpcClient {
  private endpoint: string;
  private fallbackEndpoint: string;
  private quoteBase: string;
  private primaryRateLimitedUntil = 0;
  private fallbackRateLimitedUntil = 0;
  private readonly errors: string[] = [];

  getErrors(): string[] {
    return Array.from(new Set(this.errors));
  }

  constructor(env: Env) {
    this.endpoint = env.HELIUS_API_KEY
      ? `https://mainnet.helius-rpc.com/?api-key=${env.HELIUS_API_KEY}`
      : (env.SOLANA_RPC_URL || "https://solana-rpc.publicnode.com");
    this.fallbackEndpoint = env.SOLANA_RPC_FALLBACK_URL || "https://api.mainnet-beta.solana.com";
    this.quoteBase = (env.JUPITER_QUOTE_URL || "https://api.jup.ag/swap/v1").replace(/\/$/, "");
  }

  async rpcCallRaw<T>(method: string, params: unknown[]): Promise<{ result: T | null; error: unknown; status: number }> {
    const nowMs = Date.now();
    const endpoints = [
      ...(nowMs >= this.primaryRateLimitedUntil ? [{ url: this.endpoint, primary: true }] : []),
      ...(this.fallbackEndpoint !== this.endpoint && nowMs >= this.fallbackRateLimitedUntil
        ? [{ url: this.fallbackEndpoint, primary: false }]
        : []),
    ];
    if (!endpoints.length) {
      const message = `Solana RPC ${method} skipped because all configured endpoints are in their rate-limit cooldown.`;
      if (!this.errors.includes(message)) this.errors.push(message);
      return { result: null, error: { message: "rpc_rate_limit_circuit_open" }, status: 429 };
    }

    let last: { result: T | null; error: unknown; status: number } = {
      result: null,
      error: { message: "rpc_unavailable" },
      status: 503,
    };
    for (const endpoint of endpoints) {
      try {
        const { data, response, errorText } = await fetchJson<{ result?: T; error?: unknown }>(
          endpoint.url,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              jsonrpc: "2.0",
              id: Math.floor(Math.random() * 100000),
              method,
              params,
            }),
          },
          { provider: endpoint.primary ? "solana-rpc" : "solana-rpc-fallback", timeoutMs: 6_000, retries: 0 },
        );
        const rpcError = data?.error ?? (errorText ? { message: errorText } : null);
        const rateLimited = response.status === 429 || response.status === 403 ||
          /rate limit|too many requests|indexed requests require/i.test(JSON.stringify(rpcError || ""));
        last = {
          result: (data?.result ?? null) as T | null,
          error: rpcError,
          status: response.status,
        };
        if (rateLimited) {
          if (endpoint.primary) this.primaryRateLimitedUntil = Date.now() + 60_000;
          else this.fallbackRateLimitedUntil = Date.now() + 60_000;
          continue;
        }
        if (response.status >= 500 && endpoint.primary && this.fallbackEndpoint !== this.endpoint) continue;
        if (last.error || response.status >= 400) {
          const detail = typeof last.error === "string" ? last.error : JSON.stringify(last.error || {});
          const message = `Solana RPC ${method} failed on ${endpoint.primary ? "primary" : "fallback"} endpoint (HTTP/status ${last.status}): ${detail.slice(0, 300)}`;
          if (!this.errors.includes(message)) this.errors.push(message);
        }
        return last;
      } catch (error) {
        last = { result: null, error, status: 0 };
        if (endpoint.primary) continue;
        const detail = error instanceof Error ? error.message : String(error);
        const message = `Solana RPC ${method} failed on fallback endpoint: ${detail.slice(0, 300)}`;
        if (!this.errors.includes(message)) this.errors.push(message);
        return last;
      }
    }
    if (last.error || last.status === 0 || last.status >= 400) {
      const detail = typeof last.error === "string" ? last.error : JSON.stringify(last.error || {});
      const message = `Solana RPC ${method} failed across available endpoints (HTTP/status ${last.status}): ${detail.slice(0, 300)}`;
      if (!this.errors.includes(message)) this.errors.push(message);
    }
    return last;
  }

  private async rpcCall<T>(method: string, params: unknown[]): Promise<T | null> {
    const { result } = await this.rpcCallRaw<T>(method, params);
    return result;
  }

  /**
   * Inspect SPL Mint account: mint authority, freeze authority, decimals, initialization, Token-2022 extensions
   */
  async getMintSecurity(mint: string): Promise<{
    mintAuthority: boolean | null;
    freezeAuthority: boolean | null;
    initialized: boolean | null;
    decimals: number | null;
    tokenProgram: string;
    transferFeePercent: number | null;
    hasTransferHook: boolean;
    hasPermanentDelegate?: boolean;
    hasNonTransferable?: boolean;
    defaultAccountState?: string | null;
    detectedExtensions?: string[];
    unknownExtensions?: number[];
  }> {
    try {
      const accountInfo = await this.rpcCall<{ value: { data: [string, string]; owner: string } | null }>("getAccountInfo", [
        mint,
        { encoding: "base64", commitment: "confirmed" },
      ]);

      const encoded = accountInfo?.value?.data?.[0];
      const owner = accountInfo?.value?.owner || "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
      const isToken2022 = owner === "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";

      if (typeof encoded !== "string") {
        return { mintAuthority: null, freezeAuthority: null, initialized: null, decimals: null, tokenProgram: owner, transferFeePercent: null, hasTransferHook: false };
      }

      const bytes = Uint8Array.from(atob(encoded), c => c.charCodeAt(0));
      if (bytes.length < 82) {
        return { mintAuthority: null, freezeAuthority: null, initialized: null, decimals: null, tokenProgram: owner, transferFeePercent: null, hasTransferHook: false };
      }

      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      const mintOption = view.getUint32(0, true);
      const freezeOption = view.getUint32(46, true);
      const decimals = bytes[44];
      const isInitialized = bytes[45] === 1;

      let transferFeePercent: number | null = null;
      let hasTransferHook = false;
      let hasPermanentDelegate = false;
      let hasNonTransferable = false;
      let defaultAccountState: string | null = null;
      const detectedExtensions: string[] = [];
      const unknownExtensions: number[] = [];

      // Official SPL Token-2022 Mint binary layout:
      // Base mint struct: 82 bytes (offset 0..81)
      // Padded to base account size: bytes 0..164 (165 bytes total account size in Tokenkeg)
      // Account type tag: 1 byte at byte 165 (value 1 for Mint)
      // Extension TLV entries begin strictly at byte 166.
      if (isToken2022 && bytes.length >= 170) {
        let offset = 166;
        while (offset + 4 <= bytes.length) {
          const extType = view.getUint16(offset, true);
          const extLen = view.getUint16(offset + 2, true);
          const dataStart = offset + 4;

          if (dataStart + extLen > bytes.length) break;

          // Official SPL Token-2022 extension type identifiers:
          // TransferFeeConfig = 1
          // DefaultAccountState = 6
          // NonTransferable = 9
          // PermanentDelegate = 12
          // TransferHook = 14
          switch (extType) {
            case 1: { // TransferFeeConfig
              detectedExtensions.push("TransferFeeConfig");
              if (extLen >= 108) {
                const feeBps = view.getUint16(dataStart + 106, true);
                transferFeePercent = feeBps / 100;
              } else if (extLen >= 90) {
                const feeBps = view.getUint16(dataStart + 88, true);
                transferFeePercent = feeBps / 100;
              }
              break;
            }
            case 6: { // DefaultAccountState (Official Type 6)
              detectedExtensions.push("DefaultAccountState");
              // SPL Token AccountState enum: 0 = Uninitialized, 1 = Initialized, 2 = Frozen
              const stateByte = bytes[dataStart];
              defaultAccountState = stateByte === 0 ? "uninitialized" : stateByte === 1 ? "initialized" : stateByte === 2 ? "frozen" : "unknown";
              break;
            }
            case 9: { // NonTransferable (Official Type 9)
              detectedExtensions.push("NonTransferable");
              hasNonTransferable = true;
              break;
            }
            case 12: { // PermanentDelegate (Official Type 12)
              detectedExtensions.push("PermanentDelegate");
              hasPermanentDelegate = true;
              break;
            }
            case 14: { // TransferHook (Official Type 14)
              detectedExtensions.push("TransferHook");
              if (extLen >= 64) {
                hasTransferHook = true;
              }
              break;
            }
            default: {
              detectedExtensions.push(`UnknownExtension(${extType})`);
              unknownExtensions.push(extType);
              break;
            }
          }

          offset = dataStart + extLen;
        }
      }

      return {
        mintAuthority: mintOption === 0 ? false : mintOption === 1 ? true : null,
        freezeAuthority: freezeOption === 0 ? false : freezeOption === 1 ? true : null,
        initialized: isInitialized,
        decimals,
        tokenProgram: isToken2022 ? "Token-2022" : "Tokenkeg",
        transferFeePercent,
        hasTransferHook,
        hasPermanentDelegate,
        hasNonTransferable,
        defaultAccountState,
        detectedExtensions,
        unknownExtensions,
      };
    } catch {
      return { mintAuthority: null, freezeAuthority: null, initialized: null, decimals: null, tokenProgram: "unknown", transferFeePercent: null, hasTransferHook: false };
    }
  }

  /**
   * Verify LP Burn by resolving token account owners and checking token supply owned by burn addresses
   */
  async verifyLpBurn(lpMint: string): Promise<number | null> {
    try {
      // Verified Solana burn addresses:
      // 1. Solana System Program (tokens transferred to an account owned by System Program cannot be transferred out)
      // 2. Solana Incinerator
      const BURN_ADDRESSES = new Set([
        "11111111111111111111111111111111",
        "1nc1nerator11111111111111111111111111111111",
      ]);

      const [largest, supply] = await Promise.all([
        this.rpcCall<{ value: Array<{ address: string; amount: string }> }>("getTokenLargestAccounts", [
          lpMint,
          { commitment: "confirmed" },
        ]),
        this.rpcCall<{ value: { amount: string } }>("getTokenSupply", [
          lpMint,
          { commitment: "confirmed" },
        ]),
      ]);

      const totalSupply = Number(supply?.value?.amount) || 0;
      if (totalSupply <= 0 || !largest?.value || !largest.value.length) return null;

      // Resolve true owners of the top LP accounts
      const accountAddresses = largest.value.map(a => a.address);
      const ownerMap = await this.resolveTokenAccountOwners(accountAddresses);

      let burnedAmount = 0;
      for (const account of largest.value) {
        const owner = ownerMap.get(account.address) || account.address;
        if (BURN_ADDRESSES.has(owner)) {
          burnedAmount += Number(account.amount) || 0;
        }
      }

      return Math.min(100, Number(((burnedAmount / totalSupply) * 100).toFixed(2)));
    } catch {
      return null;
    }
  }

  /**
   * Check sellability using Jupiter quote simulation (attempting to swap 1 unit back to SOL)
   */
  async testSellability(mint: string): Promise<{
    isSellable: boolean;
    status: "route_available" | "no_route" | "insufficient_liquidity" | "unverified";
    detail: string;
  }> {
    const SOL_MINT = "So11111111111111111111111111111111111111112";
    const quoteUrl = `${this.quoteBase}/quote?inputMint=${encodeURIComponent(mint)}&outputMint=${SOL_MINT}&amount=1000000&slippageBps=500`;
    try {
      const { data, response, errorText } = await fetchJson<any>(
        quoteUrl,
        { headers: { Accept: "application/json", "User-Agent": "SolanaDegenRadar/1.0" } },
        { provider: "jupiter-quote", timeoutMs: 5_000, retries: 0 },
      );
      if (response.ok && data?.outAmount && Number(data.outAmount) > 0) {
        return {
          isSellable: true,
          status: "route_available",
          detail: "A sell quote route exists. Quote availability is not execution proof.",
        };
      }
      const message = String(data?.error || data?.message || errorText || "").toLowerCase();
      if (message.includes("insufficient") || message.includes("liquidity")) {
        return { isSellable: false, status: "insufficient_liquidity", detail: message.slice(0, 300) };
      }
      if (response.status === 400 || response.status === 404 || message.includes("no route") || message.includes("could not find")) {
        return { isSellable: false, status: "no_route", detail: message.slice(0, 300) || `HTTP ${response.status}` };
      }
      return { isSellable: false, status: "unverified", detail: `Jupiter HTTP ${response.status}: ${message.slice(0, 200)}` };
    } catch (error) {
      return { isSellable: false, status: "unverified", detail: String(error).slice(0, 300) };
    }
  }

  /**
   * Calculate top 10 holder concentration via getTokenLargestAccounts and return full holder records
   */
  async getHolderConcentration(mint: string): Promise<{
    top10HolderPercent: number | null;
    holderCount: null;
    observedTopAccounts: number;
    accounts: Array<{ address: string; amount: string; uiAmount: number }>;
    totalSupply: number;
  }> {
    try {
      const [largestAccounts, supplyInfo] = await Promise.all([
        this.rpcCall<{ value: Array<{ address: string; amount: string; uiAmount: number }> }>("getTokenLargestAccounts", [
          mint,
          { commitment: "confirmed" },
        ]),
        this.rpcCall<{ value: { amount: string; uiAmount: number } }>("getTokenSupply", [
          mint,
          { commitment: "confirmed" },
        ]),
      ]);

      const accounts = largestAccounts?.value || [];
      const totalSupply = Number(supplyInfo?.value?.amount) || 0;

      if (!accounts.length || totalSupply <= 0) {
        return { top10HolderPercent: null, holderCount: null, observedTopAccounts: 0, accounts: [], totalSupply: 0 };
      }

      const top10Sum = accounts.slice(0, 10).reduce((acc, curr) => acc + (Number(curr.amount) || 0), 0);
      const top10Pct = Math.min(100, Math.max(0, (top10Sum / totalSupply) * 100));

      return {
        top10HolderPercent: Number(top10Pct.toFixed(2)),
        // getTokenLargestAccounts returns a bounded top-20 list, not a true holder count.
        holderCount: null,
        observedTopAccounts: accounts.length,
        accounts,
        totalSupply,
      };
    } catch {
      return { top10HolderPercent: null, holderCount: null, observedTopAccounts: 0, accounts: [], totalSupply: 0 };
    }
  }

  /** Sum a wallet's raw token balance for one mint; null means the balance could not be read. */
  async getOwnerTokenBalance(owner: string, mint: string): Promise<{ rawAmount: number; uiAmount: number } | null> {
    const result = await this.rpcCall<{ value: Array<{ account?: { data?: { parsed?: { info?: { tokenAmount?: { amount?: string; uiAmount?: number } } } } } }> }>(
      "getTokenAccountsByOwner",
      [owner, { mint }, { encoding: "jsonParsed", commitment: "confirmed" }],
    );
    if (!result?.value) return null;
    let rawAmount = 0;
    let uiAmount = 0;
    for (const entry of result.value) {
      const amount = entry?.account?.data?.parsed?.info?.tokenAmount;
      rawAmount += Number(amount?.amount) || 0;
      uiAmount += Number(amount?.uiAmount) || 0;
    }
    return { rawAmount, uiAmount };
  }

  /**
   * Resolve true wallet owners for SPL token accounts (reading owner at bytes 32..64)
   */
  async resolveTokenAccountOwners(tokenAccounts: string[]): Promise<Map<string, string>> {
    const ownerMap = new Map<string, string>();
    if (!tokenAccounts.length) return ownerMap;

    try {
      const accountsInfo = await this.rpcCall<{ value: Array<{ data: [string, string] } | null> }>("getMultipleAccounts", [
        tokenAccounts.slice(0, 20),
        { encoding: "base64", commitment: "confirmed" },
      ]);

      const base58Chars = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
      const toBase58 = (bytes: Uint8Array): string => {
        const digits = [0];
        for (let i = 0; i < bytes.length; i++) {
          let carry = bytes[i];
          for (let j = 0; j < digits.length; j++) {
            carry += digits[j] << 8;
            digits[j] = carry % 58;
            carry = (carry / 58) | 0;
          }
          while (carry > 0) {
            digits.push(carry % 58);
            carry = (carry / 58) | 0;
          }
        }
        let str = "";
        for (let i = 0; i < bytes.length && bytes[i] === 0; i++) str += "1";
        for (let i = digits.length - 1; i >= 0; i--) str += base58Chars[digits[i]];
        return str;
      };

      const values = accountsInfo?.value || [];
      for (let i = 0; i < values.length; i++) {
        const info = values[i];
        const accountAddress = tokenAccounts[i];
        if (!info || !info.data?.[0]) {
          ownerMap.set(accountAddress, accountAddress);
          continue;
        }

        const bytes = Uint8Array.from(atob(info.data[0]), c => c.charCodeAt(0));
        if (bytes.length >= 64) {
          const ownerBytes = bytes.slice(32, 64);
          const ownerPubkey = toBase58(ownerBytes);
          ownerMap.set(accountAddress, ownerPubkey);
        } else {
          ownerMap.set(accountAddress, accountAddress);
        }
      }
      return ownerMap;
    } catch {
      return ownerMap;
    }
  }

  /**
   * Fetch and parse actual transaction details for shared funding analysis
   */
  async getRawParsedTransaction(signature: string): Promise<any | null> {
    return this.rpcCall<any>("getTransaction", [
      signature,
      { encoding: "jsonParsed", maxSupportedTransactionVersion: 1 },
    ]);
  }

  async getParsedTransaction(signature: string): Promise<{
    signature: string;
    blockTime: number | null;
    slot: number | null;
    transfers: Array<{ from: string; to: string; lamports: string; lamportsExact: boolean }>;
    tokenBalanceChanges: Array<{ owner: string; mint: string; rawDelta: string; decimals: number; uiDelta: number }>;
    programIds: string[];
    accountKeys: string[];
    poolCreations: PoolCreationEvidence[];
  } | null> {
    try {
      const tx = await this.rpcCall<any>("getTransaction", [
        signature,
        { encoding: "jsonParsed", maxSupportedTransactionVersion: 1 },
      ]);

      if (!tx) return null;
      const transfers: Array<{ from: string; to: string; lamports: string; lamportsExact: boolean }> = [];
      const tokenBalanceChanges = parseTokenBalanceChanges(tx.meta?.preTokenBalances || [], tx.meta?.postTokenBalances || []);
      const message = tx.transaction?.message || {};
      const topLevel = message.instructions || [];
      const inner = (tx.meta?.innerInstructions || []).flatMap((group: any) => group.instructions || []);
      const instructions = [...topLevel, ...inner];
      const programIds = Array.from(new Set(instructions.map((ix: any) => ix.programId).filter((v: any): v is string => typeof v === "string")));
      const accountKeys = (message.accountKeys || []).map((key: any) => typeof key === "string" ? key : key?.pubkey).filter((v: any): v is string => typeof v === "string");
      const poolCreations = parsePoolCreationInstructions(instructions, accountKeys);
      for (const ix of instructions) {
        if (ix.program === "system" && ix.parsed?.type === "transfer") {
          const info = ix.parsed.info;
          transfers.push({
            from: info.source,
            to: info.destination,
            lamports: typeof info.lamports === "string" && /^\d+$/.test(info.lamports)
              ? info.lamports
              : Number.isFinite(info.lamports) && info.lamports >= 0 ? String(Math.trunc(info.lamports)) : "0",
            lamportsExact: (typeof info.lamports === "string" && /^\d+$/.test(info.lamports)) ||
              (Number.isSafeInteger(info.lamports) && info.lamports >= 0),
          });
        }
      }

      return {
        signature,
        blockTime: tx.blockTime,
        slot: Number.isFinite(Number(tx.slot)) ? Number(tx.slot) : null,
        transfers,
        tokenBalanceChanges,
        programIds,
        accountKeys,
        poolCreations,
      };
    } catch {
      return null;
    }
  }

  /**
   * Fetch address signatures with optional backward pagination. Returns newest first,
   * exactly as the RPC does.
   */
  async getAddressSignaturesWithStatus(
    address: string,
    options: { limit?: number; before?: string | null; until?: string | null } = {},
  ): Promise<{
    signatures: Array<{ signature: string; slot: number | null; blockTime: number | null; err: unknown; memo: string | null }>;
    error: string | null;
  }> {
    const config: Record<string, unknown> = {
      limit: Math.max(1, Math.min(1000, options.limit ?? 1000)),
      commitment: "confirmed",
    };
    if (options.before) config.before = options.before;
    if (options.until) config.until = options.until;
    const { result: raw, error, status } = await this.rpcCallRaw<Array<{
      signature: string;
      slot?: number;
      blockTime?: number | null;
      err?: unknown;
      memo?: string | null;
    }>>("getSignaturesForAddress", [address, config]);
    if (error || status === 0) {
      return { signatures: [], error: error ? String(error) : "RPC request failed" };
    }
    return { error: null, signatures: (raw || []).map(item => ({
      signature: item.signature,
      slot: Number.isFinite(Number(item.slot)) ? Number(item.slot) : null,
      blockTime: item.blockTime ?? null,
      err: item.err ?? null,
      memo: item.memo ?? null,
    })) };
  }

  async getAddressSignatures(
    address: string,
    options: { limit?: number; before?: string | null; until?: string | null } = {},
  ): Promise<Array<{ signature: string; slot: number | null; blockTime: number | null; err: unknown; memo: string | null }>> {
    const { signatures } = await this.getAddressSignaturesWithStatus(address, options);
    return signatures;
  }

  /**
   * Bounded backward pagination. A failed page stops the scan and is returned explicitly;
   * callers must never interpret a partial scan as complete history.
   */
  async getAddressSignaturePages(
    address: string,
    options: { maxPages?: number; pageSize?: number; before?: string | null; until?: string | null } = {},
  ): Promise<{
    signatures: Array<{ signature: string; slot: number | null; blockTime: number | null; err: unknown; memo: string | null }>;
    pagesFetched: number;
    hasMore: boolean;
    complete: boolean;
    nextBefore: string | null;
    error: string | null;
  }> {
    const maxPages = Math.max(1, Math.min(10, Math.floor(options.maxPages ?? 3)));
    const pageSize = Math.max(1, Math.min(1000, Math.floor(options.pageSize ?? 1000)));
    const signatures: Array<{ signature: string; slot: number | null; blockTime: number | null; err: unknown; memo: string | null }> = [];
    let before = options.before ?? null;
    let pagesFetched = 0;
    let hasMore = false;
    let error: string | null = null;
    for (let page = 0; page < maxPages; page++) {
      const result = await this.getAddressSignaturesWithStatus(address, { limit: pageSize, before, until: options.until });
      pagesFetched++;
      if (result.error) { error = result.error; break; }
      signatures.push(...result.signatures);
      if (result.signatures.length < pageSize || result.signatures.length === 0) { hasMore = false; break; }
      before = result.signatures[result.signatures.length - 1].signature;
      hasMore = true;
      if (options.until && result.signatures.some(item => item.signature === options.until)) { hasMore = false; break; }
    }
    return {
      signatures,
      pagesFetched,
      hasMore,
      complete: !error && !hasMore,
      nextBefore: hasMore ? before : null,
      error,
    };
  }

  /**
   * Fetch recent signatures for an address and extract transaction activity
   */
  async getRecentSignaturesForAddress(address: string, limit = 10): Promise<Array<{ signature: string; blockTime: number | null }>> {
    const sigs = await this.getAddressSignatures(address, { limit });
    return sigs.map(item => ({ signature: item.signature, blockTime: item.blockTime }));
  }

  /**
   * Fetch a bounded address history with parsed native transfers and SPL/Token-2022
   * net balance deltas. This is an RPC reconstruction result, not a persisted full ledger.
   */
  async getAddressTransactionHistory(
    address: string,
    options: { maxPages?: number; pageSize?: number; before?: string | null; until?: string | null; maxTransactions?: number } = {},
  ): Promise<{
    transactions: Array<NonNullable<Awaited<ReturnType<SolanaRpcClient["getParsedTransaction"]>>>>;
    signaturesScanned: number;
    transactionsParsed: number;
    failedTransactions: number;
    pagesFetched: number;
    complete: boolean;
    nextBefore: string | null;
    error: string | null;
  }> {
    const maxTransactions = Math.max(1, Math.min(200, Math.floor(options.maxTransactions ?? 100)));
    const pages = await this.getAddressSignaturePages(address, {
      maxPages: options.maxPages ?? 2,
      pageSize: Math.min(options.pageSize ?? 50, maxTransactions),
      before: options.before,
      until: options.until,
    });
    const signatures = pages.signatures.slice(0, maxTransactions).filter(item => !item.err);
    const transactions: Array<NonNullable<Awaited<ReturnType<SolanaRpcClient["getParsedTransaction"]>>>> = [];
    let failedTransactions = pages.signatures.filter(item => Boolean(item.err)).length;
    for (let offset = 0; offset < signatures.length; offset += 5) {
      const batch = signatures.slice(offset, offset + 5);
      const results = await Promise.all(batch.map(item => this.getParsedTransaction(item.signature)));
      for (const result of results) {
        if (result) transactions.push(result);
        else failedTransactions++;
      }
    }
    const hitTransactionCap = pages.signatures.length > maxTransactions;
    return {
      transactions,
      signaturesScanned: pages.signatures.length,
      transactionsParsed: transactions.length,
      failedTransactions,
      pagesFetched: pages.pagesFetched,
      complete: pages.complete && !hitTransactionCap && failedTransactions === 0,
      nextBefore: hitTransactionCap ? pages.signatures[maxTransactions - 1]?.signature ?? pages.nextBefore : pages.nextBefore,
      error: pages.error,
    };
  }

  /**
   * Discover fresh SPL Token / Token-2022 mint initializations directly from program history.
   * This is a bounded recent-signature poll, not a substitute for a paid streaming/indexing feed.
   */
  async discoverRecentMintInitializations(limit = 8): Promise<Array<{
    mint: string; signature: string; slot: number | null; blockTime: number | null;
    decimals: number | null; mintAuthority: string | null; tokenProgram: string;
  }>> {
    const programs = [
      { id: "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA", name: "Tokenkeg" },
      { id: "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb", name: "Token-2022" },
    ];
    const found = new Map<string, {
      mint: string; signature: string; slot: number | null; blockTime: number | null;
      decimals: number | null; mintAuthority: string | null; tokenProgram: string;
    }>();
    for (const program of programs) {
      const signatures = await this.rpcCall<Array<{ signature: string; slot: number; blockTime: number | null }>>(
        "getSignaturesForAddress", [program.id, { limit: Math.max(1, Math.min(limit, 20)), commitment: "confirmed" }]
      );
      for (const entry of signatures || []) {
        const tx = await this.rpcCall<any>("getTransaction", [
          entry.signature, { encoding: "jsonParsed", maxSupportedTransactionVersion: 0, commitment: "confirmed" }
        ]);
        const instructions: any[] = [
          ...(tx?.transaction?.message?.instructions || []),
          ...((tx?.meta?.innerInstructions || []).flatMap((group: any) => group.instructions || [])),
        ];
        for (const instruction of instructions) {
          const parsed = instruction?.parsed;
          const type = String(parsed?.type || "").toLowerCase();
          if (!["initializemint", "initializemint2"].includes(type)) continue;
          const info = parsed?.info || {};
          const mint = typeof info.mint === "string" ? info.mint : "";
          if (!mint || mint.length < 32 || mint.length > 64) continue;
          found.set(mint, {
            mint,
            signature: entry.signature,
            slot: Number.isFinite(Number(entry.slot)) ? Number(entry.slot) : null,
            blockTime: entry.blockTime ?? null,
            decimals: Number.isInteger(Number(info.decimals)) ? Number(info.decimals) : null,
            mintAuthority: typeof info.mintAuthority === "string" ? info.mintAuthority : null,
            tokenProgram: program.name,
          });
        }
      }
    }
    return Array.from(found.values());
  }

  /** Poll configured launchpad/AMM program accounts for recent transactions involving tracked mints. */
  async getRecentProgramTransactions(programIds: string[], limit = 5): Promise<Array<{
    programId: string; signature: string; slot: number | null; blockTime: number | null; accountKeys: string[];
  }>> {
    const output: Array<{programId:string;signature:string;slot:number|null;blockTime:number|null;accountKeys:string[]}> = [];
    for (const programId of programIds.slice(0, 12)) {
      const signatures = await this.rpcCall<Array<{signature:string;slot:number;blockTime:number|null}>>(
        "getSignaturesForAddress",[programId,{limit:Math.max(1,Math.min(limit,10)),commitment:"confirmed"}]
      );
      for (const item of signatures || []) {
        const tx = await this.rpcCall<any>("getTransaction",[
          item.signature,{encoding:"jsonParsed",maxSupportedTransactionVersion:0,commitment:"confirmed"}
        ]);
        const keys = (tx?.transaction?.message?.accountKeys || [])
          .map((key:any)=>typeof key==="string"?key:key?.pubkey)
          .filter((value:any):value is string=>typeof value==="string");
        output.push({programId,signature:item.signature,slot:Number.isFinite(Number(item.slot))?Number(item.slot):null,
          blockTime:item.blockTime??null,accountKeys:keys});
      }
    }
    return output;
  }

  async checkHealth(): Promise<ProviderHealth> {
    const startTime = Date.now();
    try {
      const [{ result: slot, error, status }, supply] = await Promise.all([
        this.rpcCallRaw<number>("getSlot", []),
        this.rpcCallRaw<{ value?: { amount?: string } }>("getTokenSupply", ["EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v"]),
      ]);
      const latencyMs = Date.now() - startTime;
      const supplyError = JSON.stringify(supply.error || "");
      const rateLimited = supply.status === 429 || /rate limit|too many requests/i.test(supplyError);

      return {
        providerId: "solana-rpc",
        name: "Solana RPC / On-Chain Inspector",
        category: "rpc",
        status: rateLimited ? "rate_limited" : slot !== null && supply.result ? "healthy" : "degraded",
        latencyMs,
        lastCheckedAt: new Date().toISOString(),
        details: {
          currentSlot: slot,
          tokenSupplyCheck: supply.result ? "ok" : "failed",
          endpoint: this.endpoint.split("?")[0],
          ...(slot === null || !supply.result ? { httpStatus: supply.status || status, error: error ? (typeof error === "string" ? error : JSON.stringify(error)) : supplyError || "empty_result" } : {}),
        },
      };
    } catch (e) {
      return {
        providerId: "solana-rpc",
        name: "Solana RPC / On-Chain Inspector",
        category: "rpc",
        status: "unavailable",
        latencyMs: Date.now() - startTime,
        lastCheckedAt: new Date().toISOString(),
        details: { error: String(e) },
      };
    }
  }
}
