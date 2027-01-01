import {
  alertFingerprint,
  assessTokenRisk,
  clamp,
  detectAttentionSpike,
  extractSocialEntities,
  scoreMomentum,
  scoreNarrative,
  type AlertSeverity,
  type ProviderHealth,
} from "@radar/shared";
import { RedditAdapter } from "./adapters/reddit.ts";
import { RssNewsAdapter } from "./adapters/rss.ts";
import { TelegramAdapter } from "./adapters/telegram.ts";
import { TikTokAdapter } from "./adapters/tiktok.ts";
import { XAdapter } from "./adapters/x.ts";
import { getProviderConfigurationStatus } from "./provider-configuration.ts";
import { DexScreenerClient } from "./discovery/dexscreener.ts";
import { buildPumpPortalSourceEvidence, derivePumpPortalMarketEstimate } from "./discovery/pumpportal-market.ts";
import { rankDiscoveryPairs } from "./discovery/ranking.ts";
import { researchTokenNarratives } from "./discovery/narrative-research.ts";
import { GeckoTerminalClient, type GeckoPoolCandidate } from "./discovery/geckoterminal.ts";
import { PumpFunDiscovery } from "./discovery/pumpfun.ts";
import { RugCheckClient } from "./discovery/rugcheck.ts";
import type { RugCheckReport } from "./discovery/rugcheck.ts";
import { SolanaRpcClient } from "./discovery/solana-rpc.ts";
import { recordDiscoveryEvidence, runMultiSourceDiscovery } from "./discovery/multi-source.ts";
import { runDirectPoolDiscovery } from "./discovery/pool-discovery.ts";
import { collectPoolOhlcv } from "./discovery/market-history.ts";
import { PaperTradingEngine } from "./paper-trading.ts";
import { WalletIntelligenceEngine } from "./intelligence/wallet-intel.ts";
import { buildCreatorDossier, getFundingEdgesForWallet, recordCreatorAttribution, resolveAndRecordCreator, traceWalletFunding } from "./intelligence/creator-resolver.ts";
import type { CreatorResolution } from "@radar/shared";
import { OpportunityService } from "./intelligence/opportunity-service.ts";
import { OutcomeService } from "./intelligence/outcome-service.ts";
import { BreakoutEngine } from "./intelligence/breakout.ts";
import { BacktestService } from "./intelligence/backtest-service.ts";
import { PerformanceService } from "./intelligence/performance-service.ts";
import { EvidenceLedger } from "./intelligence/evidence-ledger.ts";
import { HistoricalFeatureReconstructionService } from "./intelligence/historical-feature-reconstruction.ts";
import { AiAnalystService } from "./intelligence/ai-analyst.ts";
import { AiDecisionEngine } from "./intelligence/decision-engine.ts";
import { KnowledgeBaseService } from "./intelligence/knowledge-base.ts";
import { backfillWalletTransferHistory } from "./intelligence/wallet-backfill.ts";
import { LiveSwapService } from "./trading/live-swap-service.ts";
import type { Env, Pair, SocialAdapter } from "./types.ts";
import { normalizeSessionId } from "./lib/session.ts";
import { recordOperationalError } from "./observability.ts";
import { getScheduledJobNames, recoverStaleScannerRuns } from "./schedule-policy.ts";

export { PumpPortalStream } from "./pumpportal.ts";

// Provider health probes call public upstream APIs. Cache their result per
// Worker isolate so dashboard polling/refreshes do not consume rate limits.
let providerHealthCache: { checkedAt: number; providers: ProviderHealth[] } | null = null;
const PROVIDER_HEALTH_CACHE_MS = 10 * 60_000;

class ApiError extends Error {
  readonly status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

async function parseJson<T = any>(request: Request): Promise<T> {
  try {
    return (await request.json()) as T;
  } catch {
    throw new ApiError("Invalid JSON body", 400);
  }
}

const now = () => new Date().toISOString();
const id = () => crypto.randomUUID();
const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
    },
  });

const num = (v: unknown): number | null => {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

// Registered social adapters
function getSocialAdapters(): SocialAdapter[] {
  return [new RedditAdapter(), new RssNewsAdapter(), new TelegramAdapter(), new XAdapter(), new TikTokAdapter()];
}

async function createAlert(
  db: D1Database,
  env: Env | undefined,
  kind: string,
  subject: string,
  severity: AlertSeverity,
  payload: Record<string, unknown>
) {
  const fingerprint = alertFingerprint(kind, subject, new Date().toISOString().slice(0, 13));
  const res = await db
    .prepare(
      "INSERT OR IGNORE INTO alerts (id,fingerprint,kind,subject_id,severity,payload_json,created_at) VALUES (?,?,?,?,?,?,?)"
    )
    .bind(id(), fingerprint, kind, subject, severity, JSON.stringify(payload), now())
    .run();

  if (res.meta.changes && env && env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHAT_ID) {
    const title = String(payload.symbol || payload.title || payload.name || subject);
    const detail =
      payload.narrativeScore != null
        ? `Narrative Score: ${payload.narrativeScore}`
        : `Momentum: ${payload.momentumScore ?? "—"} · Risk: ${payload.riskScore ?? "unknown"}`;
    const text = `🚨 DEGEN RADAR · ${severity.toUpperCase()}\n${title}\n${detail}\n${payload.url || payload.pairUrl || subject}\nMode: Simulation/Radar`;

    try {
      const sent = await TelegramAdapter.sendAlert(env, text);
      if (sent) {
        await db.prepare("UPDATE alerts SET delivered_at=? WHERE fingerprint=?").bind(now(), fingerprint).run();
      }
    } catch {
      // Retain alert locally even if Telegram fails
    }
  }
}

async function dispatchPendingAlerts(env: Env) {
  if (!env.TELEGRAM_BOT_TOKEN || !env.TELEGRAM_CHAT_ID) return { attempted: 0, delivered: 0 };
  const pending = await env.DB.prepare(
    "SELECT id,kind,subject_id,severity,payload_json FROM alerts WHERE delivered_at IS NULL ORDER BY created_at ASC LIMIT 20"
  ).all<any>();

  let delivered = 0;
  for (const alert of pending.results || []) {
    let payload: any = {};
    try {
      payload = JSON.parse(alert.payload_json || "{}");
    } catch {
      payload = {};
    }
    const label = payload.symbol || payload.name || payload.title || alert.subject_id;
    const detail =
      payload.narrativeScore != null
        ? `Narrative: ${payload.narrativeScore}`
        : `Momentum: ${payload.momentumScore ?? "—"} · Risk: ${payload.riskScore ?? "—"}`;
    const msg = `🚨 DEGEN RADAR · ${String(alert.severity).toUpperCase()}\n${label}\n${detail}\nMode: Radar`;

    try {
      const ok = await TelegramAdapter.sendAlert(env, msg);
      if (ok) {
        await env.DB.prepare("UPDATE alerts SET delivered_at=? WHERE id=?").bind(now(), alert.id).run();
        delivered++;
      }
    } catch {
      break;
    }
  }
  return { attempted: pending.results?.length ?? 0, delivered };
}

// Market scan implementation
async function runMarketScan(env: Env) {
  const started = now();
  let saved = 0;
  let runId: number | null = null;
  const errors: string[] = [];

  try {
    // Reserve the scan in one atomic statement. A SELECT followed by INSERT
    // allowed two simultaneous manual/cron triggers to both pass the lock check.
    const runInsert = await env.DB.prepare(
      `INSERT INTO scanner_runs (job_name,status,started_at,details_json)
       SELECT ?,?,?,?
       WHERE NOT EXISTS (
         SELECT 1 FROM scanner_runs
         WHERE job_name=? AND status='running'
           AND started_at>=?
       )`,
    ).bind(
      "market-discovery-solana", "running", started, JSON.stringify({ phase: "started" }),
      "market-discovery-solana", new Date(Date.parse(started) - 10 * 60 * 1000).toISOString(),
    ).run();
    if (Number(runInsert.meta?.changes || 0) === 0) {
      return { status: "skipped", candidateCount: 0, saved: 0, errors: [], reason: "A recent market-discovery scan is already running. Wait for it to finish before starting another." };
    }
    runId = Number(runInsert.meta?.last_row_id) || null;
    const dexClient = new DexScreenerClient(env);
    const rpcClient = new SolanaRpcClient(env);

    // Discover mint initialization directly from Tokenkeg and Token-2022 program history.
    const rawRpcMints = await rpcClient.discoverRecentMintInitializations(6).catch(error => {
      errors.push(`Solana RPC mint discovery failed: ${error instanceof Error ? error.message : String(error)}`);
      return [];
    });
    errors.push(...rpcClient.getErrors().filter(message => !errors.includes(message)));
    for (const item of rawRpcMints) {
      const observedAt = item.blockTime ? new Date(item.blockTime * 1000).toISOString() : now();
      await env.DB.prepare(
        `INSERT OR IGNORE INTO tokens (mint,name,symbol,decimals,first_seen_at,source,metadata_json)
         VALUES (?,NULL,NULL,?,?,?,?)`
      ).bind(item.mint,item.decimals,observedAt,"solana_rpc",JSON.stringify({
        signature:item.signature,slot:item.slot,tokenProgram:item.tokenProgram,mintAuthority:item.mintAuthority,
        discoveryMethod:"raw_rpc_mint_initialization"
      })).run();
      await recordDiscoveryEvidence(env.DB,item.mint,"raw_rpc",item.signature,"mint_initialization","confirmed",{
        signature:item.signature,slot:item.slot,tokenProgram:item.tokenProgram,decimals:item.decimals,mintAuthority:item.mintAuthority
      },observedAt);
      await EvidenceLedger.record(env.DB, {
        entityType: "token",
        entityId: item.mint,
        evidenceFamily: "creator",
        evidenceType: "mint_initialization_observation",
        provider: "solana_rpc",
        sourceRecordId: item.signature,
        sourceEventAt: item.blockTime ? new Date(item.blockTime * 1000).toISOString() : null,
        observedAt: now(),
        payload: {
          signature: item.signature,
          slot: item.slot,
          tokenProgram: item.tokenProgram,
          decimals: item.decimals,
          mintAuthority: item.mintAuthority,
          discoveryMethod: "bounded_recent_mint_initialization_scan",
          historyCompleteness: "bounded_recent_window",
        },
        schemaVersion: "1",
        parserVersion: "solana-mint-init-v1",
        qualityStatus: "observed",
        confidenceClass: "confirmed",
        confidenceReason: "A successful mint-initialization observation was returned by the configured Solana RPC; the bounded scan is not a complete historical index.",
        idempotencyKey: `mint-init:solana-rpc:${item.signature}`,
      });
    }

    const [profileMints, boostMints, launchMints, xSocialMints] = await Promise.all([
      dexClient.getLatestProfiles().catch(() => []),
      dexClient.getBoostedTokens().catch(() => []),
      PumpFunDiscovery.getRecentPumpPortalLaunches(env.DB, 100).catch(error => {
        errors.push(`PumpPortal event-store query failed: ${error instanceof Error ? error.message : String(error)}`);
        return [];
      }),
      env.DB.prepare("SELECT mint FROM tokens WHERE source='x_social' ORDER BY first_seen_at DESC LIMIT 20")
        .all<{ mint: string }>().then(result => (result.results || []).map(row => row.mint)).catch(error => {
          errors.push(`Social candidate query failed: ${error instanceof Error ? error.message : String(error)}`);
          return [];
        }),
    ]);
    // GeckoTerminal's free discovery endpoints are currently rate-limited; do not
    // let that optional provider block the core DEX Screener + PumpPortal scan.
    const geckoNew: GeckoPoolCandidate[] = [];
    const geckoTrending: GeckoPoolCandidate[] = [];


    const geckoByMint = new Map<string, GeckoPoolCandidate>();
    for (const pool of [...geckoNew, ...geckoTrending]) {
      if (!geckoByMint.has(pool.mint)) geckoByMint.set(pool.mint, pool);
    }

    const candidates = Array.from(new Set([
      ...rawRpcMints.map(item => item.mint),
      ...launchMints.slice(0, 60),
      ...profileMints.slice(0, 30),
      ...boostMints.slice(0, 20),
      ...xSocialMints.slice(0, 10),
    ])).slice(0, 120);
    errors.push(...dexClient.getErrors().filter(message => !errors.includes(message)));

    if (candidates.length === 0) {
      errors.push("No token candidates were discovered from PumpPortal, DEX Screener, Solana RPC, or social observations during this scan.");
    }

    if (candidates.length > 0) {
      const [pairs, solUsdPrice] = await Promise.all([
        dexClient.getPairsForMints(candidates),
        dexClient.getSolPriceUsd(),
      ]);
      errors.push(...dexClient.getErrors().filter(message => !errors.includes(message)));
      const bestPairs = new Map<string, Pair>();

      for (const pair of pairs) {
        const mint = pair.baseToken?.address;
        if (!mint) continue;
        const existing = bestPairs.get(mint);
        if (!existing || (num(pair.liquidity?.usd) ?? 0) > (num(existing.liquidity?.usd) ?? 0)) {
          bestPairs.set(mint, pair);
        }
      }

      // GeckoTerminal supplies new/trending pools that DEX Screener may not return yet.
      for (const [mint, pool] of geckoByMint) {
        if (bestPairs.has(mint)) continue;
        bestPairs.set(mint, {
          chainId: "solana",
          dexId: pool.dexId,
          url: pool.pairAddress ? `https://www.geckoterminal.com/solana/pools/${pool.pairAddress}` : undefined,
          pairAddress: pool.pairAddress,
          baseToken: { address: mint, name: pool.name || pool.symbol || "Unknown", symbol: pool.symbol || "UNKNOWN" },
          quoteToken: { address: "So11111111111111111111111111111111111111112", name: "Solana", symbol: "SOL" },
          priceUsd: pool.priceUsd != null ? String(pool.priceUsd) : undefined,
          priceChange: { m5: pool.priceChange5m ?? undefined, h1: pool.priceChange1h ?? undefined, h24: pool.priceChange24h ?? undefined },
          liquidity: { usd: pool.liquidityUsd ?? undefined },
          volume: { m5: pool.volume5mUsd ?? undefined, h1: pool.volume1hUsd ?? undefined, h24: pool.volume24hUsd ?? undefined },
          fdv: pool.fdvUsd ?? undefined,
          marketCap: pool.marketCapUsd ?? undefined,
          pairCreatedAt: pool.pairCreatedAt ? Date.parse(pool.pairCreatedAt) : undefined,
          txns: {
            m5: { buys: pool.buys5m ?? undefined, sells: pool.sells5m ?? undefined },
            h1: { buys: pool.buys1h ?? undefined, sells: pool.sells1h ?? undefined },
          },
          info: { openGraph: undefined },
        });
      }

      // Bound expensive per-token RPC/security work so scheduled discovery finishes
      // within its five-minute cadence. New PumpPortal launches are preserved by
      // the lightweight bonding-curve observation path below.
      // Pull previously observed source-type convergence in one bounded
      // query so narrative/market corroboration contributes without N+1 reads.
      const pairMints = Array.from(bestPairs.keys());
      const sourceCounts = new Map<string, number>();
      const narrativeScores = new Map<string, number>();
      if (pairMints.length) {
        const sourceRows = await env.DB.prepare(
          `SELECT dc.mint,dc.source_count,na.viral_potential_score
           FROM discovery_candidates dc
           LEFT JOIN token_narrative_assessments na ON na.mint=dc.mint
           WHERE dc.mint IN (${pairMints.map(() => "?").join(",")})`
        ).bind(...pairMints).all<{ mint: string; source_count: number; viral_potential_score: number | null }>();
        for (const row of sourceRows.results || []) {
          sourceCounts.set(row.mint, Number(row.source_count) || 0);
          if (row.viral_potential_score != null) narrativeScores.set(row.mint, Number(row.viral_potential_score));
        }
      }

      // No market-cap floor: every positive reported value remains eligible.
      // Narrative potential contributes only as an explainable, evidence-backed
      // factor; it is not a probability and missing research reduces coverage.
      const sortedPairs = rankDiscoveryPairs(Array.from(bestPairs.values()), 30, Date.now(), sourceCounts, narrativeScores);
      const dexObservedMints = new Set(sortedPairs.map(pair => pair.baseToken?.address).filter(Boolean));

      // Preserve Pump.fun launch candidates before a DEX indexer has created a
      // searchable pool. This reserve-ratio price is indicative only; virtual
      // reserves are not actual liquidity, so no-trade safeguards remain active.
      const launchMintsToPersist = launchMints.slice(0, 60);
      const launchEventRows = launchMintsToPersist.length
        ? await env.DB.prepare(
            `SELECT mint,observed_at,raw_json FROM pumpportal_events
             WHERE mint IN (${launchMints.map(() => "?").join(",")})
               AND (lower(event_type) LIKE '%create%' OR lower(event_type) LIKE '%migration%')
             ORDER BY observed_at DESC`,
          ).bind(...launchMintsToPersist).all<any>()
        : { results: [] as any[] };
      const fallbackSeen = new Set<string>();
      for (const row of launchEventRows.results || []) {
        const mint = String(row.mint || "");
        if (!mint || fallbackSeen.has(mint) || bestPairs.has(mint)) continue;
        fallbackSeen.add(mint);
        let envelope: any = {};
        try { envelope = JSON.parse(String(row.raw_json || "{}")); } catch { envelope = {}; }
        const event = envelope?.raw || envelope;
        const estimate = derivePumpPortalMarketEstimate(event || {}, solUsdPrice);
        // Materialize this launch candidate only when the bounded scanner takes
        // it from the unprocessed PumpPortal queue. The raw event remains in
        // pumpportal_events even when no safe market estimate is available.
        await env.DB.prepare(
          `INSERT INTO tokens (mint,name,symbol,first_seen_at,source,metadata_json,launchpad)
           VALUES (?,?,?,?,?,?,?)
           ON CONFLICT(mint) DO UPDATE SET
             name=COALESCE(tokens.name,excluded.name),
             symbol=COALESCE(tokens.symbol,excluded.symbol),
             launchpad=COALESCE(tokens.launchpad,excluded.launchpad),
             metadata_json=CASE WHEN tokens.metadata_json IS NULL OR tokens.metadata_json='{}' THEN excluded.metadata_json ELSE tokens.metadata_json END
           WHERE (tokens.name IS NULL AND excluded.name IS NOT NULL)
              OR (tokens.symbol IS NULL AND excluded.symbol IS NOT NULL)
              OR (tokens.launchpad IS NULL AND excluded.launchpad IS NOT NULL)
              OR tokens.metadata_json IS NULL OR tokens.metadata_json='{}'`,
        ).bind(
          mint,
          typeof event?.name === "string" ? event.name.slice(0, 160) : null,
          typeof event?.symbol === "string" ? event.symbol.slice(0, 40) : null,
          row.observed_at,
          "pumpportal",
          String(row.raw_json || "{}"),
          "pumpfun",
        ).run();
        if (estimate.marketCapSol == null || estimate.priceSol == null) {
          // Keep the launch visible even when the provider has not supplied
          // enough reserve data to calculate a market estimate. Missing is not
          // a zero valuation and must not make the token disappear.
          await recordDiscoveryEvidence(
            env.DB,
            mint,
            "pumpportal",
            typeof event?.signature === "string" ? event.signature : mint,
            "bonding_curve_launch_observation",
            "weak",
            {
              marketDataSource: "pumpportal_bonding_curve",
              marketCapStatus: "missing",
              priceStatus: "missing",
              launchEventObservedAt: row.observed_at,
              missingFields: [
                ...(estimate.marketCapSol == null ? ["marketCapSol"] : []),
                ...(estimate.priceSol == null ? ["priceSol"] : []),
              ],
            },
            row.observed_at,
          );
          errors.push(`PumpPortal candidate ${mint} was retained, but no valid bonding-curve price estimate was available.`);
          continue;
        }
        const payload = {
          marketDataSource: "pumpportal_bonding_curve",
          source: "pumpportal_bonding_curve",
          launchEventObservedAt: row.observed_at,
          ...estimate,
          bondingCurveKey: event?.bondingCurveKey || null,
          signature: event?.signature || null,
          note: "Indicative spot estimate from PumpPortal virtual bonding-curve reserves. Virtual reserves are not withdrawable liquidity; no DEX pool, real liquidity, volume, or executable route is implied.",
        };
        // Keep the evidence for a source event immutable. USD conversion changes
        // as the SOL/USD quote changes and belongs in the time-stamped snapshot.
        const sourceEvidencePayload = buildPumpPortalSourceEvidence(event || {}, estimate);
        await env.DB.prepare(
          `INSERT INTO token_snapshots
            (id,mint,pair_address,observed_at,price_usd,liquidity_usd,volume_5m_usd,volume_1h_usd,market_cap_usd,market_cap_sol,fdv_usd,momentum_score,txns_5m_json,raw_json)
           VALUES (?,?,NULL,?,?,NULL,NULL,NULL,?,?,?,NULL,'{}',?)
           ON CONFLICT(id) DO UPDATE SET price_usd=COALESCE(excluded.price_usd,token_snapshots.price_usd),market_cap_usd=COALESCE(excluded.market_cap_usd,token_snapshots.market_cap_usd),market_cap_sol=COALESCE(excluded.market_cap_sol,token_snapshots.market_cap_sol),fdv_usd=COALESCE(excluded.fdv_usd,token_snapshots.fdv_usd),raw_json=excluded.raw_json`,
        ).bind(
          `snap:pumpportal:${mint}:${row.observed_at}`,
          mint,
          row.observed_at,
          estimate.priceUsd,
          estimate.marketCapUsd,
          estimate.marketCapSol,
          estimate.marketCapUsd,
          JSON.stringify(payload),
        ).run();
        await EvidenceLedger.record(env.DB, {
          entityType: "token",
          entityId: mint,
          evidenceFamily: "market",
          evidenceType: "pumpportal_bonding_curve_observation",
          provider: "pumpportal",
          sourceRecordId: typeof event?.signature === "string" ? event.signature : null,
          sourceEventAt: null,
          observedAt: row.observed_at,
          payload: sourceEvidencePayload,
          schemaVersion: "1",
          parserVersion: "pumpportal-bonding-curve-v1",
          qualityStatus: "observed",
          confidenceClass: "moderate",
          confidenceReason: "PumpPortal reported virtual bonding-curve reserves at launch. This is an indicative price observation only and does not establish real liquidity or an executable trade route.",
          idempotencyKey: `pumpportal-bonding-curve:${mint}:${row.observed_at}`,
        });
        await recordDiscoveryEvidence(
          env.DB,
          mint,
          "pumpportal",
          typeof event?.signature === "string" ? event.signature : mint,
          "bonding_curve_launch_observation",
          "strong",
          sourceEvidencePayload,
          row.observed_at,
        );
        saved++;
      }

      const rugClient = new RugCheckClient(env);
      const rugReports = new Map<string, RugCheckReport>();
      await Promise.all(sortedPairs.slice(0, 10).map(async pair => {
        const mint = pair.baseToken?.address;
        if (!mint) return;
        const report = await rugClient.getReport(mint).catch(() => null);
        if (report) rugReports.set(mint, report);
      }));
      for (const [idx, pair] of sortedPairs.entries()) {
        const mint = pair.baseToken?.address;
        if (!mint) continue;

        const token = pair.baseToken!;
        const observed = now();
        const launchpad = PumpFunDiscovery.identifyLaunchpad(pair);
        const momentum = scoreMomentum({
          priceChange1h: num(pair.priceChange?.h1),
          volume1h: num(pair.volume?.h1),
          liquidity: num(pair.liquidity?.usd),
          buys1h: num(pair.txns?.h1?.buys),
          sells1h: num(pair.txns?.h1?.sells),
        });
        const marketProvider = pair.url?.includes("geckoterminal.com") ? "geckoterminal" : "dexscreener";
        const marketSourceEventAt = pair.pairCreatedAt != null && Number.isFinite(Number(pair.pairCreatedAt))
          ? new Date(Number(pair.pairCreatedAt)).toISOString()
          : null;

        // Persist the basic token and market snapshot before optional, slower
        // security/creator enrichment. A slow upstream must not leave the UI
        // without the market cap and price already returned by DEX Screener.
        await env.DB.prepare(
          `INSERT OR IGNORE INTO tokens (mint,name,symbol,first_seen_at,source,launchpad,metadata_json)
           VALUES (?,?,?,?,?,?,?)`,
        ).bind(
          mint, token.name || null, token.symbol || null, observed,
          geckoByMint.has(mint) && !dexObservedMints.has(mint) ? "geckoterminal" : "dexscreener",
          launchpad,
          JSON.stringify({ dexId: pair.dexId, url: pair.url, pairAddress: pair.pairAddress, marketDataSource: "dexscreener_pair" }),
        ).run();
        await env.DB.prepare(
          `INSERT OR IGNORE INTO token_snapshots
             (id,mint,pair_address,observed_at,price_usd,liquidity_usd,volume_5m_usd,volume_1h_usd,market_cap_usd,market_cap_sol,fdv_usd,momentum_score,txns_5m_json,raw_json)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        ).bind(
          `snap:${mint}:${pair.pairAddress || "unknown"}:${observed}`,
          mint,
          pair.pairAddress || "unknown",
          observed,
          num(pair.priceUsd),
          num(pair.liquidity?.usd),
          num(pair.volume?.m5),
          num(pair.volume?.h1),
          num(pair.marketCap),
          num(pair.marketCap) != null && solUsdPrice != null && solUsdPrice > 0 ? num(pair.marketCap)! / solUsdPrice : null,
          num(pair.fdv),
          momentum,
          JSON.stringify(pair.txns?.m5 || {}),
          JSON.stringify({
            ...pair,
            marketDataSource: marketProvider === "geckoterminal" ? "geckoterminal_pool" : "dexscreener_pair",
            discoveryRank: pair.discoveryRank,
            marketCapStatus: num(pair.marketCap) == null ? "missing" : "observed",
            marketCapUsd: num(pair.marketCap),
            marketCapSol: num(pair.marketCap) != null && solUsdPrice != null && solUsdPrice > 0 ? num(pair.marketCap)! / solUsdPrice : null,
          }),
        ).run();
        await EvidenceLedger.record(env.DB, {
          entityType: "token",
          entityId: mint,
          evidenceFamily: "market",
          evidenceType: "token_market_snapshot",
          provider: marketProvider,
          sourceRecordId: pair.pairAddress || null,
          sourceEventAt: marketSourceEventAt,
          observedAt: observed,
          payload: {
            pairAddress: pair.pairAddress || null,
            dexId: pair.dexId || null,
            priceUsd: num(pair.priceUsd),
            liquidityUsd: num(pair.liquidity?.usd),
            volume5mUsd: num(pair.volume?.m5),
            volume1hUsd: num(pair.volume?.h1),
            marketCapUsd: num(pair.marketCap),
            marketCapSol: num(pair.marketCap) != null && solUsdPrice != null && solUsdPrice > 0 ? num(pair.marketCap)! / solUsdPrice : null,
            marketCapStatus: num(pair.marketCap) == null ? "missing" : "observed",
            discoveryRank: pair.discoveryRank,
            fdvUsd: num(pair.fdv),
            priceChange: pair.priceChange || null,
            transactions: pair.txns || null,
            pairCreatedAt: marketSourceEventAt,
          },
          schemaVersion: "1",
          parserVersion: marketProvider === "geckoterminal" ? "geckoterminal-pair-v1" : "dexscreener-pair-v1",
          qualityStatus: "observed",
          confidenceClass: "moderate",
          confidenceReason: "Provider market-pair observation persisted by the scheduled market scanner; provider response is observed data, not independently verified execution liquidity.",
          idempotencyKey: `market:${marketProvider}:${mint}:${pair.pairAddress || "unknown"}:${observed}`,
        });

        // Fetch on-chain security metrics for top candidates
        let mintSecurity: { mintAuthority: boolean | null; freezeAuthority: boolean | null; initialized: boolean | null; tokenProgram?: string; transferFeePercent?: number | null; hasTransferHook?: boolean } | null = null;
        let holderInfo: { top10HolderPercent: number | null; holderCount: number | null; accounts?: Array<{ address: string; amount: string; uiAmount: number }>; totalSupply?: number } = { top10HolderPercent: null, holderCount: null };
        let lpBurnedPercent: number | null = null;
        let sellability: { isSellable: boolean; status: "route_available" | "no_route" | "insufficient_liquidity" | "unverified"; detail?: string } = { isSellable: false, status: "unverified" };

        // Creator and holder intelligence recording
        let creatorAddress: string | undefined = undefined;
        let creatorProfile: any = null;
        let creatorHolderPercent: number | null = null;
        let creatorConfidence: CreatorResolution["confidence"] | null = null;
        let lpLockedPercent: number | null = null;

        if (idx < 10) {
          try {
            const rug = rugReports.get(mint);
            if (rug) {
              const supply = Number(rug.token?.supply) || 0;
              const decimals = Number(rug.token?.decimals) || 0;
              const divisor = 10 ** Math.min(18, Math.max(0, decimals));
              const topHolders = rug.topHolders || [];
              const accounts = topHolders.map(h => ({
                address: h.owner || h.address,
                amount: String(h.amount || "0"),
                uiAmount: Number(h.amount || 0) / divisor,
              }));
              const top10Raw = topHolders.slice(0, 10).reduce((sum, h) => sum + (Number(h.amount) || 0), 0);
              mintSecurity = {
                mintAuthority: rug.token?.mintAuthority ? true : rug.token?.mintAuthority === null ? false : null,
                freezeAuthority: rug.token?.freezeAuthority ? true : rug.token?.freezeAuthority === null ? false : null,
                initialized: rug.token?.isInitialized ?? null,
                tokenProgram: rug.tokenProgram,
                transferFeePercent: rug.token_extensions?.transferFeeConfig?.transferFeeBasisPoints != null
                  ? rug.token_extensions.transferFeeConfig.transferFeeBasisPoints / 100
                  : null,
                hasTransferHook: Boolean(rug.token_extensions?.transferHook),
              };
              holderInfo = {
                top10HolderPercent: supply > 0 ? Number(((top10Raw / supply) * 100).toFixed(2)) : null,
                holderCount: rug.totalHolders ?? null,
                accounts,
                totalSupply: supply,
              };
              lpLockedPercent = rug.markets?.find(market => market.lp)?.lp?.lpLockedPct ?? null;
            } else if (idx < 5) {
              const [sec, holders] = await Promise.all([
                rpcClient.getMintSecurity(mint),
                rpcClient.getHolderConcentration(mint),
              ]);
              mintSecurity = sec;
              holderInfo = holders;
            }

            if (idx < 5) sellability = await rpcClient.testSellability(mint);

            if (!rug && holderInfo.accounts?.length && holderInfo.totalSupply) {
              const accountAddrs = holderInfo.accounts.map(a => a.address);
              const ownerMap = await rpcClient.resolveTokenAccountOwners(accountAddrs);
              holderInfo = {
                ...holderInfo,
                accounts: holderInfo.accounts.map(a => ({
                  address: ownerMap.get(a.address) || a.address,
                  amount: a.amount,
                  uiAmount: a.uiAmount,
                })),
              };
            }

            const creatorLimit = Math.max(1, Math.min(5, Number(env.CREATOR_RESOLUTION_LIMIT) || 5));
            if (idx < creatorLimit) {
              try {
                let resolution: CreatorResolution;
                if (rug?.creator) {
                  resolution = {
                    mint,
                    creatorAddress: rug.creator,
                    method: "rugcheck_creator_field",
                    confidence: "strong",
                    evidence: {
                      source: "rugcheck",
                      creatorBalanceRaw: rug.creatorBalance ?? null,
                      detectedAt: rug.detectedAt ?? null,
                    },
                    resolvedAt: observed,
                    limitations: [
                      "RugCheck creator attribution is an indexed third-party observation, not a signed transaction proof.",
                      "Creator attribution does not prove beneficial ownership of the wallet.",
                    ],
                  };
                  await recordCreatorAttribution(env.DB, mint, resolution);
                } else {
                  resolution = await resolveAndRecordCreator(env, mint);
                }
                const resolvedCreator = resolution.creatorAddress;
                if (resolvedCreator) {
                  creatorAddress = resolvedCreator;
                  creatorConfidence = resolution.confidence;
                  creatorProfile = await WalletIntelligenceEngine.recordCreatorLaunch(
                    env.DB,
                    resolvedCreator,
                    mint,
                    num(pair.liquidity?.usd) || 0,
                    num(pair.marketCap) || 0,
                  );
                  for (const previous of (rug?.creatorTokens || []).slice(0, 20)) {
                    if (!previous.mint || previous.mint === mint) continue;
                    await env.DB.prepare(
                      `INSERT OR IGNORE INTO tokens (mint,name,symbol,first_seen_at,source,metadata_json)
                       VALUES (?,NULL,NULL,?,?,?)`,
                    ).bind(
                      previous.mint,
                      previous.createdAt || observed,
                      "rugcheck_creator_history",
                      JSON.stringify({ creatorHistorySource: "rugcheck", creator: resolvedCreator, marketCapUsd: previous.marketCap ?? null }),
                    ).run();
                    await WalletIntelligenceEngine.recordCreatorLaunch(
                      env.DB,
                      resolvedCreator,
                      previous.mint,
                      0,
                      Number(previous.marketCap) || 0,
                    );
                  }
                  creatorProfile = await WalletIntelligenceEngine.getCreatorProfile(env.DB, resolvedCreator) ?? creatorProfile;
                  const totalSupply = holderInfo.totalSupply ?? 0;
                  if (rug?.creatorBalance != null && totalSupply > 0) {
                    creatorHolderPercent = Number(((Number(rug.creatorBalance) / totalSupply) * 100).toFixed(2));
                  } else if (!rug && totalSupply > 0) {
                    const balance = await rpcClient.getOwnerTokenBalance(resolvedCreator, mint).catch(() => null);
                    if (balance) {
                      creatorHolderPercent = Number(((balance.rawAmount / totalSupply) * 100).toFixed(2));
                    }
                  }
                  if (idx < 1 && env.TRACE_CREATOR_FUNDING !== "false") {
                    await traceWalletFunding(env, resolvedCreator, {
                      maxDepth: 1,
                      maxWallets: 6,
                      maxTransactionsPerWallet: 8,
                      maxPagesPerWallet: 1,
                    }).catch(error => {
                      errors.push(`Funding trace ${resolvedCreator.slice(0, 8)}: ${String(error)}`);
                    });
                  }
                }
              } catch (error) {
                errors.push(`Creator resolution ${mint.slice(0, 8)}: ${String(error)}`);
              }
            }

            if (holderInfo.accounts?.length && holderInfo.totalSupply) {
              await WalletIntelligenceEngine.recordHolderSnapshot(
                env.DB,
                mint,
                holderInfo.accounts,
                holderInfo.totalSupply,
                creatorAddress,
              );

              await WalletIntelligenceEngine.detectWalletClusters(env.DB, mint);

              // Transfer history is supplemental; skip it when the indexed
              // RugCheck report already supplied holder ownership.
              if (!rug) {
                for (const holder of holderInfo.accounts.slice(0, 2)) {
                  try {
                    const sigs = await rpcClient.getRecentSignaturesForAddress(holder.address, 2);
                    for (const sig of sigs) {
                      const parsedTx = await rpcClient.getParsedTransaction(sig.signature);
                      const fundingTransfer = parsedTx?.transfers.find(t => t.to === holder.address);
                      await WalletIntelligenceEngine.recordWalletActivity(env.DB, {
                        walletAddress: holder.address,
                        mint,
                        activityType: fundingTransfer ? `funded_by:${fundingTransfer.from}` : "transfer",
                        signature: sig.signature,
                        observedAt: sig.blockTime ? new Date(sig.blockTime * 1000).toISOString() : observed,
                      });
                    }
                  } catch {
                    // Supplemental history is allowed to remain unknown.
                  }
                }
              }
            }
          } catch {
            // A failed enrichment leaves security fields unknown rather than passing.
          }
        }

        if (idx < 10) {
          const securityProvider = rugReports.has(mint) ? "rugcheck" : "solana_rpc";
          await EvidenceLedger.record(env.DB, {
            entityType: "token",
            entityId: mint,
            evidenceFamily: "security",
            evidenceType: "token_security_holder_snapshot",
            provider: securityProvider,
            sourceRecordId: rugReports.has(mint) ? `rugcheck:${mint}` : `mint-security:${mint}`,
            sourceEventAt: null,
            observedAt: observed,
            payload: {
              mintSecurity,
              holderCount: holderInfo.holderCount,
              top10HolderPercent: holderInfo.top10HolderPercent,
              totalSupply: holderInfo.totalSupply ?? null,
              lpLockedPercent,
              creatorHolderPercent,
              creatorAddress,
              creatorConfidence,
              coverage: {
                mintSecurity: mintSecurity !== null,
                holderConcentration: holderInfo.top10HolderPercent !== null || holderInfo.holderCount !== null,
                lpLock: lpLockedPercent !== null,
                creatorBalance: creatorHolderPercent !== null,
              },
              caveat: "Third-party indexed security and holder data can be incomplete or delayed; missing values remain unknown and are not interpreted as safe.",
            },
            schemaVersion: "1",
            parserVersion: securityProvider === "rugcheck" ? "rugcheck-token-report-v1" : "solana-rpc-token-security-v1",
            qualityStatus: "observed",
            confidenceClass: "moderate",
            confidenceReason: "Point-in-time security and holder fields were collected from the named provider; coverage and provider limitations are retained separately.",
            idempotencyKey: `security:${securityProvider}:${mint}:${observed}`,
          });
          await EvidenceLedger.record(env.DB, {
            entityType: "token",
            entityId: mint,
            evidenceFamily: "execution_route",
            evidenceType: "sellability_probe",
            provider: "jupiter",
            sourceRecordId: `sellability:${mint}:${observed}`,
            sourceEventAt: null,
            observedAt: observed,
            payload: {
              isSellable: sellability.isSellable,
              status: sellability.status,
              detail: sellability.detail ?? null,
              caveat: "This is a bounded quote/probe observation at one size and time, not a guarantee of executable fills or future sellability.",
            },
            schemaVersion: "1",
            parserVersion: "sellability-probe-v1",
            qualityStatus: sellability.status === "unverified" ? "unavailable" : "observed",
            confidenceClass: sellability.status === "route_available" ? "moderate" : "unknown",
            confidenceReason: "A point-in-time sellability probe was run; unverified and unavailable results are not treated as proof of a honeypot or safe exit.",
            idempotencyKey: `sellability:jupiter:${mint}:${observed}`,
          });
        }

        const ageHours = pair.pairCreatedAt ? (Date.now() - pair.pairCreatedAt) / 3600000 : null;
        const risk = assessTokenRisk(
          mint,
          {
            liquidityUsd: num(pair.liquidity?.usd),
            fdvUsd: num(pair.fdv ?? pair.marketCap),
            pairAgeHours: ageHours,
            volume1hUsd: num(pair.volume?.h1),
            buys1h: num(pair.txns?.h1?.buys),
            sells1h: num(pair.txns?.h1?.sells),
            mintAuthority: mintSecurity?.mintAuthority,
            freezeAuthority: mintSecurity?.freezeAuthority,
            initialized: mintSecurity?.initialized,
            tokenProgram: mintSecurity?.tokenProgram,
            transferFeePercent: mintSecurity?.transferFeePercent,
            hasTransferHook: mintSecurity?.hasTransferHook,
            lpBurnedPercent,
            top10HolderPercent: holderInfo.top10HolderPercent,
            creatorHolderPercent,
            lpLockedPercent,
            isSellable: sellability.isSellable,
            sellabilityStatus: sellability.status,
            creatorAddress,
            creatorConfidence,
            creatorTokensLaunched: creatorProfile?.totalTokensCreated ?? null,
            creatorRugRatePct: creatorProfile ? (creatorProfile.rugCount / Math.max(1, creatorProfile.totalTokensCreated)) * 100 : null,
          },
          observed
        );

        // Insert or update token record
        await env.DB.prepare(
          `INSERT INTO tokens (mint, name, symbol, first_seen_at, source, launchpad, holder_count, top10_holder_percent, creator_holder_percent, lp_locked_percent, metadata_json)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(mint) DO UPDATE SET
             name = COALESCE(excluded.name, tokens.name),
             symbol = COALESCE(excluded.symbol, tokens.symbol),
             launchpad = COALESCE(excluded.launchpad, tokens.launchpad),
             source = CASE WHEN tokens.source='onchain_creator' THEN excluded.source ELSE tokens.source END,
             holder_count = COALESCE(excluded.holder_count, tokens.holder_count),
             top10_holder_percent = COALESCE(excluded.top10_holder_percent, tokens.top10_holder_percent),
             creator_holder_percent = COALESCE(excluded.creator_holder_percent, tokens.creator_holder_percent),
             lp_locked_percent = COALESCE(excluded.lp_locked_percent, tokens.lp_locked_percent),
             metadata_json = json_patch(COALESCE(tokens.metadata_json,'{}'), excluded.metadata_json)`
        )
          .bind(
            mint,
            token.name || null,
            token.symbol || null,
            observed,
            geckoByMint.has(mint) && !dexObservedMints.has(mint) ? "geckoterminal" : "dexscreener",
            launchpad,
            holderInfo.holderCount,
            holderInfo.top10HolderPercent,
            creatorHolderPercent,
            lpLockedPercent,
            JSON.stringify({ dexId: pair.dexId, url: pair.url, pairAddress: pair.pairAddress, info: pair.info || null, baseToken: token, quoteToken: pair.quoteToken || null, riskSources: rugReports.has(mint) ? ["rugcheck"] : [] })
          )
          .run();

        // Detect Pump.fun graduation once the same mint appears in a downstream DEX pool.
        const dexLabel = String(pair.dexId || "").toLowerCase();
        const downstreamDex = dexLabel.includes("raydium") ? "raydium" : dexLabel.includes("meteora") ? "meteora" : null;
        if (downstreamDex) {
          const pumpLaunch = await env.DB.prepare(
            "SELECT 1 AS found FROM pumpportal_events WHERE mint=? AND lower(event_type) LIKE '%create%' LIMIT 1"
          ).bind(mint).first<any>();
          if (pumpLaunch) {
            await env.DB.prepare("UPDATE tokens SET is_migrated=1,migration_target=? WHERE mint=?")
              .bind(downstreamDex,mint).run();
            await env.DB.prepare(
              `INSERT OR IGNORE INTO launchpad_observations (id,mint,launchpad,event_type,observed_at,migration_target,signature,evidence_json)
               VALUES (?,?,?,?,?,?,?,?)`
            ).bind(id(),mint,"pumpfun","graduated_migration",observed,downstreamDex,pair.pairAddress || null,
              JSON.stringify({downstreamDex,pairAddress:pair.pairAddress,dexId:pair.dexId,source:"DEX Screener pool plus PumpPortal create event"})).run();
            await recordDiscoveryEvidence(env.DB,mint,"launchpad_migration",pair.pairAddress || downstreamDex,
              "pumpfun_graduation","strong",{from:"pumpfun",to:downstreamDex,pairAddress:pair.pairAddress,dexId:pair.dexId},observed);
          }
        }

        // Preserve independent discovery evidence for DEX profile/boost and newly observed pool liquidity.
        if ((profileMints as string[]).includes(mint)) {
          await recordDiscoveryEvidence(env.DB,mint,"dexscreener","latest_token_profile","token_profile","confirmed",{source:"DEX Screener latest token profile"},observed);
        }
        if ((boostMints as string[]).includes(mint)) {
          await recordDiscoveryEvidence(env.DB,mint,"dexscreener","token_boost","token_boost","confirmed",{source:"DEX Screener token boosts"},observed);
        }
        await recordDiscoveryEvidence(env.DB,mint,"liquidity_pool",pair.pairAddress || pair.dexId || "unknown-pool",
          "pool_market_pair","strong",{dexId:pair.dexId,pairAddress:pair.pairAddress,liquidityUsd:num(pair.liquidity?.usd),volume5mUsd:num(pair.volume?.m5),volume1hUsd:num(pair.volume?.h1),buys5m:num(pair.txns?.m5?.buys),sells5m:num(pair.txns?.m5?.sells)},observed);
        if (geckoByMint.has(mint)) {
          await recordDiscoveryEvidence(env.DB,mint,"geckoterminal",pair.pairAddress || "unknown-pool","new_or_trending_pool","strong",{
            dexId:pair.dexId,pairAddress:pair.pairAddress,liquidityUsd:num(pair.liquidity?.usd),volume1hUsd:num(pair.volume?.h1),
          },observed);
        }

        const geckoPool = geckoByMint.get(mint);
        const uniqueTraders1h = geckoPool?.uniqueTraders1h ?? null;
        await env.DB.prepare(
          `INSERT OR REPLACE INTO liquidity_observations
             (id,mint,pair_address,dex_id,observed_at,liquidity_usd,volume_5m_usd,volume_1h_usd,buys_5m,sells_5m,unique_buyer_count,raw_json)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
        ).bind(
          `liq:${mint}:${pair.pairAddress || "unknown"}:${observed}`,
          mint,
          pair.pairAddress || null,
          pair.dexId || null,
          observed,
          num(pair.liquidity?.usd),
          num(pair.volume?.m5),
          num(pair.volume?.h1),
          num(pair.txns?.m5?.buys),
          num(pair.txns?.m5?.sells),
          uniqueTraders1h,
          JSON.stringify({ source: geckoPool ? "geckoterminal" : "dexscreener", txns: pair.txns || null, priceChange: pair.priceChange || null }),
        ).run();

        // Save token price snapshot
        await env.DB.prepare(
          `INSERT OR IGNORE INTO token_snapshots (
             id, mint, pair_address, observed_at, price_usd, liquidity_usd, volume_5m_usd, volume_1h_usd, market_cap_usd, fdv_usd, momentum_score, txns_5m_json, raw_json
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
          .bind(
            `snap:${mint}:${pair.pairAddress || "unknown"}:${observed}`,
            mint,
            pair.pairAddress || "unknown",
            observed,
            num(pair.priceUsd),
            num(pair.liquidity?.usd),
            num(pair.volume?.m5),
            num(pair.volume?.h1),
            num(pair.marketCap),
            num(pair.fdv),
            momentum,
            JSON.stringify(pair.txns?.m5 || {}),
            JSON.stringify({ ...pair, marketDataSource: "dexscreener_pair" })
          )
          .run();

        // Capture the provider-level market observation separately from the
        // aggregate token snapshot so historical features can trace their source.
        await EvidenceLedger.record(env.DB, {
          entityType: "token",
          entityId: mint,
          evidenceFamily: "market",
          evidenceType: "token_market_snapshot",
          provider: marketProvider,
          sourceRecordId: pair.pairAddress || null,
          sourceEventAt: marketSourceEventAt,
          observedAt: observed,
          payload: {
            pairAddress: pair.pairAddress || null,
            dexId: pair.dexId || null,
            priceUsd: num(pair.priceUsd),
            liquidityUsd: num(pair.liquidity?.usd),
            volume5mUsd: num(pair.volume?.m5),
            volume1hUsd: num(pair.volume?.h1),
            marketCapUsd: num(pair.marketCap),
            fdvUsd: num(pair.fdv),
            priceChange: pair.priceChange || null,
            transactions: pair.txns || null,
            pairCreatedAt: marketSourceEventAt,
          },
          schemaVersion: "1",
          parserVersion: marketProvider === "geckoterminal" ? "geckoterminal-pair-v1" : "dexscreener-pair-v1",
          qualityStatus: "observed",
          confidenceClass: "moderate",
          confidenceReason: "Provider market-pair observation persisted by the scheduled market scanner; provider response is observed data, not independently verified execution liquidity.",
          idempotencyKey: `market:${marketProvider}:${mint}:${pair.pairAddress || "unknown"}:${observed}`,
        });

        if (lpBurnedPercent != null || holderInfo.top10HolderPercent != null) {
          await env.DB.prepare(
            "UPDATE tokens SET lp_burned_percent=COALESCE(?,lp_burned_percent), top10_holder_percent=COALESCE(?,top10_holder_percent) WHERE mint=?",
          ).bind(lpBurnedPercent, holderInfo.top10HolderPercent, mint).run();
        }

        // Save risk assessment
        await env.DB.prepare(
          `INSERT OR REPLACE INTO risk_assessments
             (id, mint, assessed_at, risk_score, status, flags_json, unknowns_json, evidence_json, factors_json, coverage_json)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
          .bind(
            `risk:${mint}:${observed}`,
            mint,
            observed,
            risk.score,
            risk.status,
            JSON.stringify(risk.flags),
            JSON.stringify(risk.unknowns),
            JSON.stringify(risk.evidence),
            JSON.stringify(risk.factors),
            JSON.stringify(risk.coverage)
          )
          .run();

        saved++;

        // Trigger alert if high momentum or extreme risk
        if (momentum >= 75 && risk.score >= 75) {
          await createAlert(env.DB, env, "high-momentum-high-risk", mint, "warning", {
            mint,
            symbol: token.symbol,
            name: token.name,
            momentumScore: momentum,
            riskScore: risk.score,
            flags: risk.flags,
            pairUrl: pair.url,
          });
        }
      }
    }

    let narrativeResearchSummary: unknown = null;
    try {
      // A bounded hourly refresh researches newly discovered candidates against
      // public web/social sources. It is isolated from market ingestion failures.
      narrativeResearchSummary = await researchTokenNarratives(env, 5);
    } catch (error) {
      errors.push(`Narrative research: ${error instanceof Error ? error.message : String(error)}`);
    }

    let outcomeSummary: unknown = null;
    let opportunitySummary: unknown = null;
    try {
      outcomeSummary = await OutcomeService.computeOutcomeLabels(env.DB, {
        limitTokens: Math.max(1, Math.min(50, Number(env.OUTCOME_LABEL_LIMIT) || 15)),
      });
    } catch (error) {
      errors.push(`Outcome labels: ${String(error)}`);
    }
    try {
      opportunitySummary = await OpportunityService.runOpportunityScan(
        env.DB,
        env,
        Math.max(1, Math.min(20, Number(env.OPPORTUNITY_SCAN_LIMIT) || 20)),
      );
    } catch (error) {
      errors.push(`Opportunity scan: ${String(error)}`);
    }

    errors.push(...rpcClient.getErrors().filter(message => !errors.includes(message)));
    if (candidates.length > 0 && saved === 0 && errors.length === 0) {
      errors.push("Candidates were discovered, but no token snapshots or market observations could be persisted. Check provider pair coverage and database writes.");
    }
    const status = errors.length ? (saved > 0 ? "partial" : "error") : "success";
    const scanMessage = status === "success"
      ? `Scan completed: discovered ${candidates.length} candidate(s) and saved ${saved} token observation(s).`
      : status === "partial"
        ? `Scan partially completed: saved ${saved} observation(s), but one or more data sources or enrichment steps failed.`
        : `Scan failed: ${errors[0] || "No usable token candidates or market observations were returned."}`;
    const finishedAt = now();
    const details = JSON.stringify({ candidateCount: candidates.length, saved, errors, scanMessage, narrativeResearchSummary, outcomeSummary, opportunitySummary });
    if (runId != null) {
      await env.DB.prepare("UPDATE scanner_runs SET status=?,finished_at=?,details_json=? WHERE id=?")
        .bind(status, finishedAt, details, runId).run();
    } else {
      await env.DB.prepare(
        "INSERT INTO scanner_runs (job_name,status,started_at,finished_at,details_json) VALUES (?,?,?,?,?)",
      ).bind("market-discovery-solana", status, started, finishedAt, details).run();
    }

    return { status, candidateCount: candidates.length, saved, errors, message: scanMessage, narrativeResearchSummary, outcomeSummary, opportunitySummary };
  } catch (err) {
    errors.push(String(err));
    const finishedAt = now();
    const details = JSON.stringify({ errors });
    if (runId != null) {
      await env.DB.prepare("UPDATE scanner_runs SET status='error',finished_at=?,details_json=? WHERE id=?")
        .bind(finishedAt, details, runId).run();
    } else {
      await env.DB.prepare(
        "INSERT INTO scanner_runs (job_name,status,started_at,finished_at,details_json) VALUES (?,?,?,?,?)",
      ).bind("market-discovery-solana", "error", started, finishedAt, details).run();
    }
    return { status: "error", saved: 0, errors };
  }
}

// Ingest social observations and calculate narrative clusters
const DYNAMIC_THEMES: Record<string, string[]> = {
  ai_agents: ["ai agent", "ai agents", "autonomous", "agentic", "swarm", "virtual", "terminal", "eliza"],
  dogs: ["dog", "shiba", "wif", "bonk", "puppy", "doge", "woof", "canine"],
  cats: ["cat", "kitten", "popcat", "mew", "feline", "meow", "purr"],
  frogs: ["pepe", "frog", "ribbit", "pond", "toad"],
  surreal_memes: ["chill", "guy", "cult", "based", "retardio", "moodeng", "degen", "meme"],
  defi_utility: ["yield", "staking", "bridge", "amm", "liquidity", "perps", "dex", "depin"],
  political: ["trump", "kamala", "election", "president", "patriot", "fed", "tariff"],
};

async function ingestSocialObservations(
  db: D1Database,
  observations: Array<{
    source: string;
    sourceId: string;
    text: string;
    url?: string;
    observedAt?: string;
    metrics?: Record<string, unknown>;
  }>,
  env?: Env
) {
  let inserted = 0;
  let matches = 0;

  for (const obs of observations) {
    if (!obs.source || !obs.sourceId || !obs.text) continue;
    const observed = obs.observedAt && !Number.isNaN(Date.parse(obs.observedAt)) ? new Date(obs.observedAt).toISOString() : now();

    const insertRes = await db
      .prepare(
        "INSERT OR IGNORE INTO social_events (id, source, source_id, observed_at, url, text_content, metrics_json) VALUES (?, ?, ?, ?, ?, ?, ?)"
      )
      .bind(
        id(),
        obs.source.slice(0, 40),
        obs.sourceId.slice(0, 300),
        observed,
        obs.url || null,
        obs.text.slice(0, 5000),
        JSON.stringify(obs.metrics || {})
      )
      .run();

    // Record repeated X metrics snapshots even when the tweet itself was already ingested.
    // This enables observed engagement acceleration instead of treating one-time likes as velocity.
    if (obs.source.startsWith("x:")) {
      const likes = num(obs.metrics?.likes) || 0;
      const reposts = num(obs.metrics?.retweets) || 0;
      const replies = num(obs.metrics?.replies) || 0;
      const quotes = num(obs.metrics?.quotes) || 0;
      const engagement = num(obs.metrics?.engagement) || 0;
      await db.prepare(
        "INSERT OR IGNORE INTO x_engagement_snapshots (id,tweet_id,captured_at,post_created_at,likes,reposts,replies,quotes,engagement) VALUES (?,?,?,?,?,?,?,?,?)"
      ).bind(id(), obs.sourceId, now(), observed, likes, reposts, replies, quotes, engagement).run();
    }

    const lower = obs.text.toLowerCase();
    const { mints, tickers } = extractSocialEntities(obs.text);
    const socialCapturedAt = now();
    const socialProvider = obs.source.split(":")[0].slice(0, 100);
    const socialRecordId = obs.sourceId.slice(0, 300);
    await EvidenceLedger.record(db, {
      entityType: "social_post",
      entityId: socialRecordId,
      evidenceFamily: "social",
      evidenceType: "public_post_observation",
      provider: socialProvider,
      sourceRecordId: socialRecordId,
      sourceEventAt: observed,
      observedAt: socialCapturedAt,
      payload: {
        source: obs.source,
        sourceId: socialRecordId,
        text: obs.text.slice(0, 2000),
        url: obs.url || null,
        metrics: obs.metrics || {},
        exactMintMatches: mints,
        tickerMatches: tickers,
        associationCaveat: "A public post or ticker mention is not proof of token endorsement, creator ownership, or independent corroboration.",
      },
      schemaVersion: "1",
      parserVersion: "social-post-v1",
      qualityStatus: "observed",
      confidenceClass: "moderate",
      confidenceReason: "A provider returned a public post observation; post authenticity, authorship and token association are separately assessed.",
      idempotencyKey: `social-post:${obs.source.slice(0, 80)}:${socialRecordId}:${socialCapturedAt}`,
    });
    const recordExactMintSocialEvidence = async (mint: string) => {
      const known = await db.prepare("SELECT mint FROM tokens WHERE mint=?").bind(mint).first<any>();
      if (!known) return;
      const capturedAt = now();
      await EvidenceLedger.record(db, {
        entityType: "token",
        entityId: mint,
        evidenceFamily: "social",
        evidenceType: "exact_mint_social_observation",
        provider: obs.source.slice(0, 100),
        sourceRecordId: obs.sourceId,
        sourceEventAt: observed,
        observedAt: capturedAt,
        payload: {
          source: obs.source,
          sourceId: obs.sourceId,
          text: obs.text.slice(0, 1000),
          url: obs.url || null,
          metrics: obs.metrics || {},
          exactMintMatched: true,
          associationCaveat: "The post contains the exact mint address; this does not establish creator ownership, endorsement, or independent corroboration.",
        },
        schemaVersion: "1",
        parserVersion: "social-observation-v1",
        qualityStatus: "observed",
        confidenceClass: "moderate",
        confidenceReason: "A captured public social observation contains an exact token mint; authorship and the meaning of the mention remain separate questions.",
        idempotencyKey: `social:${obs.source}:${obs.sourceId}:${mint}:${capturedAt}`,
      });
    };

    // Existing posts can still produce new engagement observations on later polls.
    if (!insertRes.meta.changes) {
      for (const mint of mints) await recordExactMintSocialEvidence(mint);
      continue;
    }
    inserted++;

    // Persist X author + exact-mint mention evidence for first-caller and convergence analysis.
    if (obs.source.startsWith("x:")) {
      const authorId = String(obs.metrics?.authorId || "").trim();
      const username = String(obs.metrics?.username || "").trim().replace(/^@/, "").slice(0, 64);
      const followers = num(obs.metrics?.followers);
      const verified = Number(obs.metrics?.verified) === 1 ? 1 : 0;
      const accountCreatedRaw = String(obs.metrics?.accountCreatedAt || "");
      const accountCreatedAt = accountCreatedRaw && !Number.isNaN(Date.parse(accountCreatedRaw))
        ? new Date(accountCreatedRaw).toISOString()
        : null;
      const likes = num(obs.metrics?.likes) || 0;
      const reposts = num(obs.metrics?.retweets) || 0;
      const replies = num(obs.metrics?.replies) || 0;
      const engagement = num(obs.metrics?.engagement) || 0;
      const queryType = String(obs.metrics?.queryType || "x_recent_search").slice(0, 80);

      if (authorId) {
        await db.prepare(
          "INSERT INTO x_social_accounts (author_id,username,account_created_at,followers,verified,first_seen_at,last_seen_at,tweets_seen) VALUES (?,?,?,?,?,?,?,1) ON CONFLICT(author_id) DO UPDATE SET username=COALESCE(excluded.username,x_social_accounts.username),account_created_at=COALESCE(x_social_accounts.account_created_at,excluded.account_created_at),followers=COALESCE(excluded.followers,x_social_accounts.followers),verified=MAX(x_social_accounts.verified,excluded.verified),last_seen_at=MAX(x_social_accounts.last_seen_at,excluded.last_seen_at),tweets_seen=x_social_accounts.tweets_seen+1"
        ).bind(authorId, username || null, accountCreatedAt, followers, verified, observed, observed).run();
      }

      for (const mint of mints) {
        await db.prepare(
          "INSERT OR IGNORE INTO x_mint_mentions (id,mint,tweet_id,author_id,username,observed_at,url,engagement,likes,reposts,replies,followers,account_created_at,verified,query_type,text_snippet) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)"
        ).bind(
          id(), mint, obs.sourceId, authorId || null, username || null, observed, obs.url || null,
          engagement, likes, reposts, replies, followers, accountCreatedAt, verified, queryType, obs.text.slice(0, 500)
        ).run();

        // Promote an X contract mention into the shared discovery candidate pipeline.
        // The mint is only a social lead here: DEX/on-chain checks must validate it before
        // it is treated as a real token or considered tradable.
        await db.prepare(
          "INSERT OR IGNORE INTO tokens (mint,name,symbol,decimals,first_seen_at,source,metadata_json) VALUES (?,NULL,NULL,NULL,?,?,?)"
        ).bind(
          mint,
          observed,
          "x_social",
          JSON.stringify({
            discoveryMethod: "x_contract_mention",
            verificationStatus: "unverified",
            tweetId: obs.sourceId,
            authorId: authorId || null,
            username: username || null,
            postUrl: obs.url || null,
            queryType,
          })
        ).run();

        await recordDiscoveryEvidence(
          db,
          mint,
          "x_social",
          obs.sourceId,
          "contract_mention",
          "weak",
          {
            verificationStatus: "unverified",
            authorId: authorId || null,
            username: username || null,
            followers,
            engagement,
            url: obs.url || null,
            queryType,
          },
          observed
        );
      }
    }

    // Link exact-mint social evidence only after any X-discovered token row exists.
    for (const mint of mints) await recordExactMintSocialEvidence(mint);

    for (const [themeKey, keywords] of Object.entries(DYNAMIC_THEMES)) {
      const hits = keywords.filter(k => lower.includes(k));
      if (!hits.length) continue;

      matches++;
      const title = themeKey.replace(/_/g, " ").replace(/\b\w/g, c => c.toUpperCase());
      const narrativeId = `narrative-${themeKey}`;

      await db
        .prepare(
          `INSERT INTO narratives (id, title, normalized_key, keywords_json, narrative_score, status, first_seen_at, last_seen_at)
           VALUES (?, ?, ?, ?, 0, 'watch', ?, ?)
           ON CONFLICT(normalized_key) DO UPDATE SET last_seen_at = excluded.last_seen_at`
        )
        .bind(narrativeId, title, themeKey, JSON.stringify(keywords), observed, observed)
        .run();

      await db
        .prepare(
          "INSERT INTO narrative_signals (id, narrative_id, captured_at, source, mention_count, independent_source_count, engagement_total, score) VALUES (?, ?, ?, ?, 1, 1, ?, 0)"
        )
        .bind(id(), narrativeId, observed, obs.source, num(obs.metrics?.engagement) || 1)
        .run();

      // Associate explicit mint matches
      for (const mint of mints) {
        const known = await db.prepare("SELECT mint FROM tokens WHERE mint = ?").bind(mint).first<any>();
        if (known) {
          await db
            .prepare(
              `INSERT INTO token_narratives (mint, narrative_id, match_score, evidence_json)
               VALUES (?, ?, 100, ?)
               ON CONFLICT(mint, narrative_id) DO UPDATE SET
                 match_score = MAX(match_score, excluded.match_score),
                 evidence_json = excluded.evidence_json`
            )
            .bind(
              mint,
              narrativeId,
              JSON.stringify({ type: "explicit-mint-address", source: obs.source, observedAt: observed })
            )
            .run();
        }
      }
    }
  }

  // Recalculate narrative scores & attention velocity
  const activeNarratives = await db
    .prepare(
      `SELECT n.id, n.title, n.first_seen_at,
         SUM(CASE WHEN julianday(s.captured_at) >= julianday('now','-24 hours') THEN 1 ELSE 0 END) mentions_24h,
         SUM(CASE WHEN julianday(s.captured_at) >= julianday('now','-1 hour') THEN 1 ELSE 0 END) mentions_1h,
         COUNT(DISTINCT CASE WHEN julianday(s.captured_at) >= julianday('now','-24 hours') THEN s.source END) sources_24h,
         COUNT(DISTINCT CASE WHEN julianday(s.captured_at) >= julianday('now','-24 hours') THEN
           CASE WHEN instr(s.source, ':') > 0 THEN substr(s.source, 1, instr(s.source, ':') - 1) ELSE s.source END
         END) platforms_24h,
         COUNT(DISTINCT date(s.captured_at)) active_days,
         COALESCE(SUM(CASE WHEN julianday(s.captured_at) >= julianday('now','-24 hours') THEN s.engagement_total ELSE 0 END), 0) engagement_24h
       FROM narratives n
       LEFT JOIN narrative_signals s ON s.narrative_id = n.id AND julianday(s.captured_at) >= julianday('now','-7 days')
       GROUP BY n.id`
    )
    .all<any>();

  for (const n of activeNarratives.results || []) {
    const mentions24h = Number(n.mentions_24h) || 0;
    const mentions1h = Number(n.mentions_1h) || 0;
    const sources24h = Number(n.sources_24h) || 0;
    const platforms24h = Number(n.platforms_24h) || 0;
    const ageHours = Math.max(0, (Date.now() - Date.parse(n.first_seen_at)) / 3600000);
    const engagement = Math.max(0, Number(n.engagement_24h) || 0);

    const score = scoreNarrative({
      mentionGrowth: Math.min(100, mentions24h * 8),
      sourceCoverage: Math.min(100, sources24h * 25),
      engagementAcceleration: Math.min(100, Math.log10(1 + engagement) * 25),
      novelty: ageHours <= 24 ? 100 : ageHours <= 72 ? 50 : 0,
      crossPlatformSpread: Math.min(100, platforms24h * 35),
      persistence: Math.min(100, ((Number(n.active_days) || 0) / 7) * 100),
    });

    const status = score >= 70 ? "trending" : score >= 35 ? "watch" : "early";
    await db.prepare("UPDATE narratives SET narrative_score = ?, status = ? WHERE id = ?").bind(score, status, n.id).run();

    // Check for sudden attention spikes (surge in 1h mentions vs 24h average)
    const hourlyAverage = mentions24h / 24;
    if (detectAttentionSpike(mentions1h, hourlyAverage, 2.5)) {
      await createAlert(db, env, "attention-spike", n.id, "info", {
        title: n.title,
        narrativeScore: score,
        mentions1h,
        mentions24h,
        sources: sources24h,
      });
    }
  }

  return { inserted, matches };
}

async function runSocialScan(env: Env) {
  const started = now();
  const adapters = getSocialAdapters();
  let totalObservations = 0;
  const errors: string[] = [];

  const allObservations: any[] = [];
  for (const adapter of adapters) {
    try {
      const items = await adapter.fetchObservations(env);
      allObservations.push(...items);
    } catch (err) {
      errors.push(`${adapter.id}: ${String(err)}`);
    }
  }

  totalObservations = allObservations.length;
  const ingestResult = await ingestSocialObservations(env.DB, allObservations, env);

  const status = errors.length ? (ingestResult.inserted > 0 ? "partial" : "error") : "success";
  await env.DB.prepare(
    "INSERT INTO scanner_runs (job_name, status, started_at, finished_at, details_json) VALUES (?, ?, ?, ?, ?)"
  )
    .bind(
      "social-intelligence-scan",
      status,
      started,
      now(),
      JSON.stringify({ totalObservations, inserted: ingestResult.inserted, matches: ingestResult.matches, errors })
    )
    .run();

  return { status, totalObservations, ...ingestResult, errors };
}

// System overview / Status endpoint
async function recordProviderHealth(db: D1Database, providers: ProviderHealth[]): Promise<void> {
  for (const provider of providers) {
    await db.prepare(
      "INSERT INTO provider_health_history (id,provider_id,status,latency_ms,checked_at,details_json) VALUES (?,?,?,?,?,?)",
    ).bind(
      id(), provider.providerId, provider.status, provider.latencyMs ?? null,
      provider.lastCheckedAt || now(), JSON.stringify(provider.details || {}),
    ).run().catch(() => undefined);
  }
}

async function getSystemOverview(db: D1Database, env: Env) {
  const [tokensCount, narrativesCount, alertsCount, creatorsCount, opportunityCount, outcomeCount, freshData, portfolio, latestTokens, recentRuns, pumpPortal] =
    await Promise.all([
      db.prepare("SELECT COUNT(*) count FROM tokens").first<any>(),
      db.prepare("SELECT COUNT(*) count FROM narratives").first<any>(),
      db.prepare("SELECT COUNT(*) count FROM alerts WHERE created_at >= date('now')").first<any>(),
      db.prepare("SELECT COUNT(*) count FROM creators").first<any>(),
      db.prepare("SELECT COUNT(*) count FROM opportunity_assessments").first<any>(),
      db.prepare("SELECT COUNT(*) count FROM outcome_labels").first<any>(),
      db.prepare(
        `SELECT MAX(observed_at) AS latest,
           SUM(CASE WHEN julianday('now') - julianday(observed_at) > (30.0/1440.0) THEN 1 ELSE 0 END) AS stale_tokens,
           COUNT(DISTINCT mint) AS observed_tokens
         FROM token_snapshots`,
      ).first<any>(),
      PaperTradingEngine.getPortfolio(db, env),
      db
        .prepare(
          `SELECT t.mint, t.name, t.symbol, t.launchpad, t.top10_holder_percent,
             s.price_usd, s.liquidity_usd, s.volume_1h_usd, s.volume_5m_usd, s.market_cap_usd, s.momentum_score, s.observed_at,
             r.risk_score, r.status risk_status, r.flags_json,
             (SELECT GROUP_CONCAT(n.title, ', ') FROM token_narratives tn JOIN narratives n ON n.id = tn.narrative_id WHERE tn.mint = t.mint) matched_narratives
           FROM tokens t
           LEFT JOIN token_snapshots s ON s.id = (SELECT id FROM token_snapshots x WHERE x.mint = t.mint ORDER BY observed_at DESC LIMIT 1)
           LEFT JOIN risk_assessments r ON r.id = (SELECT id FROM risk_assessments y WHERE y.mint = t.mint ORDER BY assessed_at DESC LIMIT 1)
           ORDER BY s.volume_1h_usd DESC LIMIT 20`
        )
        .all<any>(),
      db.prepare("SELECT * FROM scanner_runs ORDER BY id DESC LIMIT 6").all<any>(),
      PumpFunDiscovery.checkPumpPortalHealth(env),
    ]);

  return {
    mode: "simulation",
    supportsLiveTrading: env.LIVE_TRADING_ENABLED === "true",
    liveTradingEnabled: env.LIVE_TRADING_ENABLED === "true",
    walletSupported: "Phantom",
    counts: {
      tokens: tokensCount?.count ?? 0,
      narratives: narrativesCount?.count ?? 0,
      alertsToday: alertsCount?.count ?? 0,
      openPositions: portfolio.positions?.filter(p => p.status === "open").length ?? 0,
      creators: creatorsCount?.count ?? 0,
      opportunityAssessments: opportunityCount?.count ?? 0,
      outcomeLabels: outcomeCount?.count ?? 0,
    },
    portfolio,
    tokens: latestTokens.results || [],
    recentRuns: recentRuns.results || [],
    providers: {
      dexscreener: "checked-via-/api/providers",
      geckoterminal: "new-and-trending-pools",
      solanaRpc: env.HELIUS_API_KEY ? "helius" : "public-rpc",
      pumpPortal: pumpPortal.status,
      reddit: "checked-via-/api/providers",
      rss: "checked-via-/api/providers",
      telegramAlerts: env.TELEGRAM_BOT_TOKEN ? "configured" : "disabled",
      jupiterSwapApi: "quote-route-check-only",
    },
    dataQuality: {
      lastMarketObservationAt: freshData?.latest ?? null,
      staleTokens: Number(freshData?.stale_tokens || 0),
      observedTokens: Number(freshData?.observed_tokens || 0),
      paperPriceMaxAgeMinutes: PaperTradingEngine.maxPriceAgeMinutes(env),
      staleOrUnknownPaperPrices: portfolio.data_quality
        ? portfolio.data_quality.stalePricePositions + portfolio.data_quality.unknownPricePositions
        : null,
      liveTradingAuthorized: env.LIVE_TRADING_ENABLED === "true",
      simulationOnly: env.LIVE_TRADING_ENABLED !== "true",
    },
  };
}

// Request Routing
async function routeRequest(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname;
  const method = request.method;

  if (method === "OPTIONS") {
    const origin = getSafeAllowedOrigin(request, env);
    return new Response(null, {
      status: 204,
      headers: {
        ...(origin ? { "access-control-allow-origin": origin } : {}),
        "access-control-allow-methods": "GET,POST,OPTIONS",
        "access-control-allow-headers": "content-type,x-radar-secret,x-radar-internal-secret,x-idempotency-key,x-telegram-bot-api-secret-token",
        "access-control-allow-credentials": "true",
      },
    });
  }

  const isStateChanging = method === "POST" || method === "PUT" || method === "DELETE";

  // Persistent D1 Rate limiting check (fail-closed on mutations if D1 unavailable)
  const isAllowed = await checkD1RateLimit(env.DB, request, isStateChanging);
  if (!isAllowed) {
    return json({ error: "Rate limit exceeded or rate service unavailable" }, 429);
  }

  if (path === "/health") {
    return json({ ok: true, name: "solana-degen-radar", timestamp: now() });
  }

  // Dashboard credential check: proves the browser-saved ADMIN_SECRET matches the Worker.
  if (path === "/api/operator/verify") {
    if (method !== "GET") return json({ error: "Method not allowed" }, 405);
    if (!authenticateAdminRequest(request, env)) {
      return json({ error: "Unauthorized: Missing or invalid radar credentials" }, 401);
    }
    return json({ ok: true, role: "operator", capabilities: ["manual_scans", "paper_trading", "operator_settings"] });
  }

  // Recent operational failures are available only to an authenticated operator.
  if (path === "/api/operator/errors") {
    if (method !== "GET") return json({ error: "Method not allowed" }, 405);
    if (!authenticateAdminRequest(request, env)) {
      return json({ error: "Unauthorized: Admin authorization required" }, 401);
    }
    const requestedLimit = Number(url.searchParams.get("limit"));
    const limit = Number.isFinite(requestedLimit)
      ? Math.min(100, Math.max(1, Math.floor(requestedLimit)))
      : 30;
    const rows = await env.DB.prepare(
      "SELECT id,scope,name,message,route,job_name,metadata_json,created_at FROM operational_errors ORDER BY created_at DESC LIMIT ?",
    ).bind(limit).all<any>();
    return json({ errors: rows.results || [], retentionDays: 30 });
  }

  if (path === "/api/operator/verify-internal") {
    if (method !== "GET") return json({ error: "Method not allowed" }, 405);
    if (!authenticateInternalRequest(request, env)) {
      return json({ error: "Unauthorized: Missing or invalid INTERNAL_WORKER_SECRET" }, 401);
    }
    return json({ ok: true, role: "internal_operator", capabilities: ["manual_scans"] });
  }

  // Route-specific credential separation:
  if (path === "/api/social/ingest") {
    if (method !== "POST") return json({ error: "Method not allowed" }, 405);
    if (!authenticateSocialIngestRequest(request, env)) {
      return json({ error: "Unauthorized: Invalid social ingest credentials" }, 401);
    }
  } else if (path === "/api/telegram/webhook") {
    if (method !== "POST") return json({ error: "Method not allowed" }, 405);
    if (
      !env.TELEGRAM_WEBHOOK_SECRET ||
      request.headers.get("x-telegram-bot-api-secret-token") !== env.TELEGRAM_WEBHOOK_SECRET
    ) {
      return json({ error: "Unauthorized Telegram webhook" }, 401);
    }
  } else if (path === "/api/scan" || path === "/api/social/scan" || path === "/api/breakouts/scan" || path === "/api/research/features/reconstruct" || path === "/api/discovery/narrative-research") {
    if (!authenticateInternalRequest(request, env) && !authenticateAdminRequest(request, env)) {
      return json({ error: "Unauthorized: Internal or admin authorization required for scanner triggers" }, 401);
    }
  } else if (path === "/api/telegram/test") {
    if (!authenticateAdminRequest(request, env)) {
      return json({ error: "Unauthorized: Admin authorization required" }, 401);
    }
  } else if (isStateChanging) {
    if (!authenticateAdminRequest(request, env)) {
      return json({ error: "Unauthorized: Missing or invalid radar credentials" }, 401);
    }
  }

  // Concurrency-safe D1 Idempotency Reservation for critical mutations
  const idempotencyKey = request.headers.get("x-idempotency-key");
  let idempotencyPayloadHash = "";
  if (idempotencyKey && isStateChanging) {
    const cloned = request.clone();
    const rawBody = await cloned.text().catch(() => "");
    idempotencyPayloadHash = await computePayloadHash(rawBody);

    const callerIdentity = extractBearerOrSecret(request) || request.headers.get("cf-connecting-ip") || "anonymous";
    const reservation = await reserveIdempotencyKey(
      env.DB,
      idempotencyKey,
      callerIdentity,
      path,
      idempotencyPayloadHash
    );

    if (reservation.state === "completed") {
      return new Response(reservation.responseBody, {
        status: reservation.status,
        headers: {
          "content-type": "application/json; charset=utf-8",
          "x-idempotency-replayed": "true",
        },
      });
    }

    if (reservation.state === "conflict") {
      return json({ error: reservation.message }, 409);
    }

    if (reservation.state === "in_progress") {
      return json({ error: "Concurrent request in progress for this idempotency key" }, 409);
    }

    if (reservation.state === "unavailable") {
      return json({ error: "Idempotency protection is unavailable; mutation was not processed" }, 503);
    }
  }

  try {
    // 1. System status
    if (path === "/api/status" && method === "GET") {
      return json(await getSystemOverview(env.DB, env));
    }

    // 2. Tokens list with rich filtering
    if (path === "/api/tokens" && method === "GET") {
      const q = url.searchParams.get("q")?.toLowerCase();
      const launchpad = url.searchParams.get("launchpad");
      const minLiquidity = num(url.searchParams.get("minLiquidity")) ?? 0;
      const maxRisk = num(url.searchParams.get("maxRisk")) ?? 100;
      const limit = Math.min(100, Math.max(1, Number(url.searchParams.get("limit")) || 100));

      const rows = await env.DB.prepare(
        `SELECT t.*,
           COALESCE(s.price_usd, json_extract(s.raw_json,'$.priceUsd')) AS price_usd,
           json_extract(s.raw_json,'$.priceSol') AS price_sol,
           s.liquidity_usd, s.volume_5m_usd, s.volume_1h_usd,
           COALESCE(s.market_cap_usd,(SELECT x.market_cap_usd FROM token_snapshots x WHERE x.mint=t.mint AND x.market_cap_usd IS NOT NULL AND julianday(x.observed_at)>=julianday('now','-30 minutes') ORDER BY x.observed_at DESC LIMIT 1),json_extract(s.raw_json,'$.marketCapUsd'),json_extract(t.metadata_json,'$.raw.marketCapUsd')) AS market_cap_usd,
           COALESCE(s.market_cap_sol,(SELECT x.market_cap_sol FROM token_snapshots x WHERE x.mint=t.mint AND x.market_cap_sol IS NOT NULL AND julianday(x.observed_at)>=julianday('now','-30 minutes') ORDER BY x.observed_at DESC LIMIT 1),json_extract(s.raw_json,'$.marketCapSol'),json_extract(t.metadata_json,'$.raw.marketCapSol')) AS market_cap_sol,
           COALESCE(s.fdv_usd,(SELECT x.fdv_usd FROM token_snapshots x WHERE x.mint=t.mint AND x.fdv_usd IS NOT NULL AND julianday(x.observed_at)>=julianday('now','-30 minutes') ORDER BY x.observed_at DESC LIMIT 1)) AS fdv_usd,
           s.momentum_score, s.observed_at, s.raw_json,
           COALESCE(
             CASE WHEN s.market_cap_usd IS NOT NULL OR s.market_cap_sol IS NOT NULL OR json_extract(s.raw_json,'$.marketCapSol') IS NOT NULL THEN COALESCE(json_extract(s.raw_json,'$.marketDataSource'),json_extract(s.raw_json,'$.source')) END,
             (SELECT json_extract(x.raw_json,'$.marketDataSource') FROM token_snapshots x WHERE x.mint=t.mint AND x.market_cap_usd IS NOT NULL AND julianday(x.observed_at)>=julianday('now','-30 minutes') ORDER BY x.observed_at DESC LIMIT 1),
             (SELECT json_extract(x.raw_json,'$.marketDataSource') FROM token_snapshots x WHERE x.mint=t.mint AND x.market_cap_sol IS NOT NULL AND julianday(x.observed_at)>=julianday('now','-30 minutes') ORDER BY x.observed_at DESC LIMIT 1),
             'market_pair_observation'
           ) AS market_cap_source,
           COALESCE(
             CASE WHEN s.market_cap_usd IS NOT NULL OR s.market_cap_sol IS NOT NULL OR json_extract(s.raw_json,'$.marketCapSol') IS NOT NULL THEN s.observed_at END,
             (SELECT x.observed_at FROM token_snapshots x WHERE x.mint=t.mint AND x.market_cap_usd IS NOT NULL AND julianday(x.observed_at)>=julianday('now','-30 minutes') ORDER BY x.observed_at DESC LIMIT 1),
             (SELECT x.observed_at FROM token_snapshots x WHERE x.mint=t.mint AND x.market_cap_sol IS NOT NULL AND julianday(x.observed_at)>=julianday('now','-30 minutes') ORDER BY x.observed_at DESC LIMIT 1)
           ) AS market_cap_observed_at,
           json_extract(s.raw_json,'$.pairCreatedAt') AS pair_created_at,
           r.risk_score, r.status risk_status, r.flags_json, r.unknowns_json, r.evidence_json,
           (SELECT GROUP_CONCAT(n.title, ', ') FROM token_narratives tn JOIN narratives n ON n.id = tn.narrative_id WHERE tn.mint = t.mint) matched_narratives
         FROM tokens t
         LEFT JOIN token_snapshots s ON s.id = (SELECT id FROM token_snapshots x WHERE x.mint = t.mint ORDER BY observed_at DESC LIMIT 1)
         LEFT JOIN risk_assessments r ON r.id = (SELECT id FROM risk_assessments y WHERE y.mint = t.mint ORDER BY assessed_at DESC LIMIT 1)
         WHERE (s.liquidity_usd >= ? OR s.liquidity_usd IS NULL)
           AND (r.risk_score <= ? OR r.risk_score IS NULL)
           AND (? IS NULL OR t.launchpad = ?)
           AND (? IS NULL OR lower(t.name) LIKE '%' || ? || '%' OR lower(t.symbol) LIKE '%' || ? || '%' OR lower(t.mint) LIKE '%' || ? || '%')
         ORDER BY COALESCE(s.observed_at,t.first_seen_at) DESC LIMIT ?`
      )
        .bind(
          minLiquidity,
          maxRisk,
          launchpad || null,
          launchpad || null,
          q || null,
          q || null,
          q || null,
          q || null,
          limit
        )
        .all<any>();

      return json(rows.results || []);
    }

    // 3. Single token deep-dive
    if (path.startsWith("/api/tokens/") && path.split("/").length === 4 && method === "GET") {
      const mint = path.split("/")[3]?.trim();
      if (!mint) throw new ApiError("Mint address required");

      const [token, snapshots, risk, narratives] = await Promise.all([
        env.DB.prepare("SELECT * FROM tokens WHERE mint = ?").bind(mint).first<any>(),
        env.DB.prepare("SELECT * FROM token_snapshots WHERE mint = ? ORDER BY observed_at DESC LIMIT 50").bind(mint).all<any>(),
        env.DB.prepare("SELECT * FROM risk_assessments WHERE mint = ? ORDER BY assessed_at DESC LIMIT 1").bind(mint).first<any>(),
        env.DB.prepare("SELECT n.*, tn.match_score FROM token_narratives tn JOIN narratives n ON n.id = tn.narrative_id WHERE tn.mint = ?").bind(mint).all<any>(),
      ]);

      if (!token) throw new ApiError("Token not found", 404);

      return json({
        token,
        latestSnapshot: snapshots.results?.[0] || null,
        history: (snapshots.results || []).reverse(),
        risk: risk
          ? {
              ...risk,
              flags: JSON.parse(risk.flags_json || "[]"),
              unknowns: JSON.parse(risk.unknowns_json || "[]"),
              factors: JSON.parse(risk.factors_json || "[]"),
              coverage: JSON.parse(risk.coverage_json || "null"),
              evidence: JSON.parse(risk.evidence_json || "{}"),
            }
          : null,
        narratives: narratives.results || [],
      });
    }

    // Emerging social terms surfaced before a matching token is known.
    if (path === "/api/discovery/narratives" && method === "GET") {
      const rows = await env.DB.prepare(
        "SELECT normalized_term,display_term,term_type,first_seen_at,last_seen_at,mention_count,independent_source_count,engagement_total,evidence_json FROM emerging_narratives ORDER BY independent_source_count DESC,mention_count DESC,last_seen_at DESC LIMIT 100"
      ).all<any>();
      return json(rows.results || []);
    }

    // Multi-source discovery registry and transparent source health.
    if (path === "/api/discovery/candidates" && method === "GET") {
      const limit = Math.min(200, Math.max(1, Number(url.searchParams.get("limit")) || 60));
      const rows = await env.DB.prepare(
        `SELECT dc.mint,dc.first_discovered_at,dc.last_discovered_at,dc.discovery_score,dc.source_count,
          dc.source_summary_json,t.name,t.symbol,t.launchpad,t.creator_address,
          (SELECT COALESCE(ts.price_usd,json_extract(ts.raw_json,'$.priceUsd')) FROM token_snapshots ts WHERE ts.mint=dc.mint ORDER BY ts.observed_at DESC LIMIT 1) AS price_usd,
          (SELECT json_extract(ts.raw_json,'$.priceSol') FROM token_snapshots ts WHERE ts.mint=dc.mint ORDER BY ts.observed_at DESC LIMIT 1) AS price_sol,
          (SELECT ts.liquidity_usd FROM token_snapshots ts WHERE ts.mint=dc.mint ORDER BY ts.observed_at DESC LIMIT 1) AS liquidity_usd,
          (SELECT ts.volume_5m_usd FROM token_snapshots ts WHERE ts.mint=dc.mint ORDER BY ts.observed_at DESC LIMIT 1) AS volume_5m_usd,
          (SELECT ts.volume_1h_usd FROM token_snapshots ts WHERE ts.mint=dc.mint ORDER BY ts.observed_at DESC LIMIT 1) AS volume_1h_usd,
          (SELECT json_extract(ts.raw_json,'$.discoveryRank.score') FROM token_snapshots ts WHERE ts.mint=dc.mint AND json_extract(ts.raw_json,'$.discoveryRank.score') IS NOT NULL ORDER BY ts.observed_at DESC LIMIT 1) AS market_rank_score,
          (SELECT json_extract(ts.raw_json,'$.discoveryRank.coverage') FROM token_snapshots ts WHERE ts.mint=dc.mint AND json_extract(ts.raw_json,'$.discoveryRank.coverage') IS NOT NULL ORDER BY ts.observed_at DESC LIMIT 1) AS market_rank_coverage,
          COALESCE(
            (SELECT ts.market_cap_usd FROM token_snapshots ts WHERE ts.mint=dc.mint AND ts.market_cap_usd IS NOT NULL AND julianday(ts.observed_at)>=julianday('now','-30 minutes') ORDER BY ts.observed_at DESC LIMIT 1),
            (SELECT json_extract(ts.raw_json,'$.marketCapUsd') FROM token_snapshots ts WHERE ts.mint=dc.mint ORDER BY ts.observed_at DESC LIMIT 1),
            json_extract(t.metadata_json,'$.raw.marketCapUsd')
          ) AS market_cap_usd,
          COALESCE(
            (SELECT ts.market_cap_sol FROM token_snapshots ts WHERE ts.mint=dc.mint AND ts.market_cap_sol IS NOT NULL AND julianday(ts.observed_at)>=julianday('now','-30 minutes') ORDER BY ts.observed_at DESC LIMIT 1),
            (SELECT json_extract(ts.raw_json,'$.marketCapSol') FROM token_snapshots ts WHERE ts.mint=dc.mint ORDER BY ts.observed_at DESC LIMIT 1),
            json_extract(t.metadata_json,'$.raw.marketCapSol')
          ) AS market_cap_sol,
          COALESCE(
            (SELECT COALESCE(json_extract(ts.raw_json,'$.marketDataSource'),json_extract(ts.raw_json,'$.source')) FROM token_snapshots ts WHERE ts.mint=dc.mint
              AND (ts.market_cap_usd IS NOT NULL OR ts.market_cap_sol IS NOT NULL OR json_extract(ts.raw_json,'$.marketCapUsd') IS NOT NULL OR json_extract(ts.raw_json,'$.marketCapSol') IS NOT NULL)
              ORDER BY ts.observed_at DESC LIMIT 1),
            CASE WHEN json_extract(t.metadata_json,'$.raw.marketCapSol') IS NOT NULL THEN 'pumpportal_bonding_curve' END,
            'market_pair_observation'
          ) AS market_cap_source,
          (SELECT ts.observed_at FROM token_snapshots ts WHERE ts.mint=dc.mint
            AND (ts.market_cap_usd IS NOT NULL OR ts.market_cap_sol IS NOT NULL OR json_extract(ts.raw_json,'$.marketCapUsd') IS NOT NULL OR json_extract(ts.raw_json,'$.marketCapSol') IS NOT NULL)
            ORDER BY ts.observed_at DESC LIMIT 1) AS market_cap_observed_at,
          (SELECT risk_score FROM risk_assessments ra WHERE ra.mint=dc.mint ORDER BY assessed_at DESC LIMIT 1) AS risk_score
         FROM discovery_candidates dc JOIN tokens t ON t.mint=dc.mint
         WHERE dc.last_discovered_at >= ?
         ORDER BY dc.discovery_score DESC,dc.last_discovered_at DESC LIMIT ?`
      ).bind(new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString(), limit).all<any>();
      return json(rows.results || []);
    }

    if (path === "/api/discovery/narrative-research" && method === "POST") {
      return json(await researchTokenNarratives(env, 8));
    }

    if (path === "/api/discovery/narrative-assessments" && method === "GET") {
      const limit = Math.min(100, Math.max(1, Number(url.searchParams.get("limit")) || 60));
      const rows = await env.DB.prepare(
        `SELECT na.mint,t.name,t.symbol,na.assessed_at,na.fresh_until,na.viral_potential_score,
          na.thesis,na.catalysts_json,na.risks_json,na.evidence_json,na.source_count,na.mention_count,
          na.momentum_label,na.confidence,na.model_provider,na.model_name,na.status,na.coverage_json
         FROM token_narrative_assessments na JOIN tokens t ON t.mint=na.mint
         ORDER BY na.viral_potential_score DESC,na.assessed_at DESC LIMIT ?`
      ).bind(limit).all<any>();
      return json(rows.results || []);
    }

    if (path === "/api/discovery/sources" && method === "GET") {
      const rows = await env.DB.prepare(
        "SELECT source_type,status,last_attempt_at,last_success_at,items_seen,error_message,details_json FROM discovery_source_status ORDER BY source_type"
      ).all<any>();
      return json(rows.results || []);
    }

    if (path === "/api/discovery/evidence" && method === "GET") {
      const mint = String(url.searchParams.get("mint") || "").trim();
      if (!mint) throw new ApiError("mint query parameter is required", 400);
      const rows = await env.DB.prepare(
        "SELECT source_type,source_id,evidence_type,confidence,observed_at,evidence_json FROM discovery_evidence WHERE mint=? ORDER BY observed_at DESC LIMIT 200"
      ).bind(mint).all<any>();
      return json(rows.results || []);
    }

    // 4. Narratives
    if (path === "/api/narratives" && method === "GET") {
      const rows = await env.DB.prepare(
        `SELECT n.*,
           (SELECT COUNT(*) FROM narrative_signals s WHERE s.narrative_id = n.id AND julianday(s.captured_at) >= julianday('now','-24 hours')) mentions_24h,
           (SELECT COUNT(DISTINCT s.source) FROM narrative_signals s WHERE s.narrative_id = n.id AND julianday(s.captured_at) >= julianday('now','-24 hours')) sources_24h
         FROM narratives n ORDER BY n.narrative_score DESC, n.last_seen_at DESC LIMIT 100`
      ).all<any>();

      return json(rows.results || []);
    }

    // 5. Alerts
    if (path === "/api/alerts" && method === "GET") {
      const rows = await env.DB.prepare("SELECT * FROM alerts ORDER BY created_at DESC LIMIT 100").all<any>();
      return json(rows.results || []);
    }

    // X early discovery: first observed callers and independent-account convergence.
    if (path === "/api/social/x/early-signals" && method === "GET") {
      const mint = String(url.searchParams.get("mint") || "").trim();
      if (mint) {
        const mentions = await env.DB.prepare(
          "SELECT m.tweet_id,m.author_id,m.username,m.observed_at,m.url,m.engagement,m.likes,m.reposts,m.replies,m.followers,m.account_created_at,m.verified,m.query_type,m.text_snippet,(SELECT MIN(captured_at) FROM x_engagement_snapshots e WHERE e.tweet_id=m.tweet_id) AS first_metrics_capture,(SELECT MAX(captured_at) FROM x_engagement_snapshots e WHERE e.tweet_id=m.tweet_id) AS latest_metrics_capture,(SELECT engagement FROM x_engagement_snapshots e WHERE e.tweet_id=m.tweet_id ORDER BY captured_at ASC LIMIT 1) AS initial_engagement,(SELECT engagement FROM x_engagement_snapshots e WHERE e.tweet_id=m.tweet_id ORDER BY captured_at DESC LIMIT 1) AS latest_engagement FROM x_mint_mentions m WHERE m.mint=? ORDER BY m.observed_at ASC LIMIT 200"
        ).bind(mint).all<any>();
        const summary = await env.DB.prepare(
          "SELECT COUNT(*) AS mentions,COUNT(DISTINCT author_id) AS unique_callers,MIN(observed_at) AS first_observed_at,MAX(observed_at) AS last_observed_at,COALESCE(SUM(engagement),0) AS engagement FROM x_mint_mentions WHERE mint=?"
        ).bind(mint).first<any>();
        return json({ mint, summary, firstCallers: mentions.results || [], caveat: "Earliest post timestamp in this radar’s captured recent-search sample, not necessarily the first post on X. Recent search is window-limited; historical caller skill is not inferred from mention order." });
      }
      const rows = await env.DB.prepare(
        "SELECT mint,COUNT(*) AS mentions,COUNT(DISTINCT author_id) AS unique_callers,MIN(observed_at) AS first_observed_at,MAX(observed_at) AS last_observed_at,COALESCE(SUM(engagement),0) AS engagement FROM x_mint_mentions WHERE julianday(observed_at)>=julianday('now','-24 hours') GROUP BY mint ORDER BY unique_callers DESC,first_observed_at ASC LIMIT 100"
      ).all<any>();
      return json({ candidates: rows.results || [], window: "24h", caveat: "Convergence counts distinct observed X authors; it does not prove organic coordination or predict profitability." });
    }

    if (path === "/api/social/x/callers" && method === "GET") {
      const rows = await env.DB.prepare(
        "SELECT a.author_id,a.username,a.account_created_at,a.followers,a.verified,a.first_seen_at,a.last_seen_at,a.tweets_seen,COUNT(DISTINCT m.mint) AS distinct_mints,COUNT(m.tweet_id) AS mint_mentions,MIN(m.observed_at) AS earliest_mint_mention FROM x_social_accounts a LEFT JOIN x_mint_mentions m ON m.author_id=a.author_id GROUP BY a.author_id ORDER BY distinct_mints DESC,mint_mentions DESC,a.last_seen_at DESC LIMIT 100"
      ).all<any>();
      return json({ callers: rows.results || [], caveat: "This is observed activity coverage, not a caller win-rate or reputation score. Outcome-labelled token history is required before ranking caller skill." });
    }

    // 6. Social Feed
    if (path === "/api/social/feed" && method === "GET") {
      const limit = Math.min(100, Math.max(1, Number(url.searchParams.get("limit")) || 30));
      const rows = await env.DB.prepare(
        "SELECT * FROM social_events ORDER BY observed_at DESC LIMIT ?"
      ).bind(limit).all<any>();
      return json(rows.results || []);
    }

    // 7. Portfolio management (Paper-trading with multi-session support)
    if ((path === "/api/portfolio" || path === "/api/paper/portfolio") && method === "GET") {
      const sessionId = normalizeSessionId(url.searchParams.get("sessionId"));
      if (!sessionId) throw new ApiError("Invalid session identifier. Use 8-64 letters, digits, hyphens or underscores.", 400);
      return json(await PaperTradingEngine.getPortfolio(env.DB, env, sessionId));
    }

    if (path === "/api/paper/sessions" && method === "GET") {
      return json(await PaperTradingEngine.listSessions(env.DB));
    }

    if (path === "/api/paper/sessions" && method === "POST") {
      const body: any = await parseJson(request);
      const sessionId = normalizeSessionId(body.sessionId, { allowDefault: false });
      if (!sessionId) throw new ApiError("A valid sessionId (8-64 letters, digits, hyphens or underscores) is required", 400);
      return json(await PaperTradingEngine.createSession(env.DB, env, sessionId, num(body.startingBalance) ?? undefined, body.name), 201);
    }

    if (path.startsWith("/api/paper/sessions/") && path.endsWith("/archive") && method === "POST") {
      const sessionId = path.split("/")[4];
      return json(await PaperTradingEngine.archiveSession(env.DB, sessionId));
    }

    if (path === "/api/portfolio/reset" && method === "POST") {
      const body: any = await parseJson(request).catch(() => ({}));
      const sessionId = normalizeSessionId(body.sessionId);
      if (!sessionId) throw new ApiError("Invalid session identifier", 400);
      return json(await PaperTradingEngine.resetPortfolio(env.DB, env, num(body.startingBalance) ?? undefined, sessionId));
    }

    if (path === "/api/paper/buy" && method === "POST") {
      const body: any = await parseJson(request);
      const sessionId = normalizeSessionId(body.sessionId);
      if (!sessionId) throw new ApiError("Invalid session identifier", 400);
      try {
        const riskCheck = await PerformanceService.checkPaperBuyRisk(env.DB, sessionId, Number(body.usd));
        if (!riskCheck.allowed) throw new ApiError((riskCheck.violations || []).join("; "), 429);
        const buyResult = await PaperTradingEngine.buy(
          env.DB,
          env,
          String(body.mint || "").trim(),
          Number(body.usd),
          num(body.slippageBps) ?? 50,
          sessionId,
          body.triggerSignal
        );
        await PerformanceService.recordActivity(env.DB, String(sessionId), "paper_trade", buyResult.positionId);
        if (idempotencyKey) {
          await completeIdempotencyReservation(env.DB, idempotencyKey, JSON.stringify(buyResult), 201);
        }
        return json(buyResult, 201);
      } catch (err) {
        if (idempotencyKey) {
          await markIdempotencyFailed(env.DB, idempotencyKey);
        }
        throw err;
      }
    }

    if (path === "/api/paper/sell" && method === "POST") {
      const body: any = await parseJson(request);
      const sessionId = normalizeSessionId(body.sessionId);
      if (!sessionId) throw new ApiError("Invalid session identifier", 400);
      try {
        const sellResult = await PaperTradingEngine.sell(
          env.DB,
          env,
          String(body.positionId || "").trim(),
          num(body.slippageBps) ?? 50,
          sessionId,
          num(body.portion) ?? 1.0
        );
        await PerformanceService.recordActivity(env.DB, String(sessionId), "paper_trade", String(body.positionId));
        if (idempotencyKey) {
          await completeIdempotencyReservation(env.DB, idempotencyKey, JSON.stringify(sellResult), 200);
        }
        return json(sellResult);
      } catch (err) {
        if (idempotencyKey) {
          await markIdempotencyFailed(env.DB, idempotencyKey);
        }
        throw err;
      }
    }

    // 8. Trigger Scans
    if (path === "/api/scan" && method === "POST") {
      const market = await runMarketScan(env);
      if (market.status === "skipped") return json(market);

      const advanced = await runMultiSourceDiscovery(env).catch(error => ({ error: String(error) }));
      const poolDiscovery = await runDirectPoolDiscovery(env).catch(error => ({ error: String(error) }));
      const marketHistory = await collectPoolOhlcv(env).catch(error => ({ error: String(error) }));
      const scanErrors = [...(market.errors || [])];
      const collectStepErrors = (step: any, label: string) => {
        if (step?.error) scanErrors.push(`${label}: ${String(step.error)}`);
        if (Array.isArray(step?.errors)) {
          for (const item of step.errors) scanErrors.push(`${label}: ${typeof item === "string" ? item : JSON.stringify(item)}`);
        }
      };
      collectStepErrors(advanced, "Advanced discovery");
      collectStepErrors(poolDiscovery, "Direct pool discovery");
      collectStepErrors(marketHistory, "Market history");
      const advancedResult = advanced as Record<string, unknown>;
      const poolDiscoveryResult = poolDiscovery as Record<string, unknown>;
      const marketHistoryResult = marketHistory as Record<string, unknown>;
      const extraWork = Number(advancedResult.evidence_written || 0) +
        Number(poolDiscoveryResult.eventsInserted || 0) + Number(marketHistoryResult.candlesInserted || 0);
      const status = scanErrors.length
        ? ((Number(market.saved || 0) > 0 || extraWork > 0) ? "partial" : "error")
        : market.status;
      const message = scanErrors.length
        ? `Manual scan ${status}: ${Number(market.saved || 0) + extraWork} observation(s) saved; ${scanErrors.length} issue(s) reported.`
        : market.message || `Manual scan completed: ${Number(market.saved || 0)} token observation(s) saved.`;
      await PerformanceService.recordActivity(env.DB, "default", "market_scan");
      return json({
        ...market,
        status,
        errors: scanErrors,
        message,
        advancedDiscovery: advanced,
        directPoolDiscovery: poolDiscovery,
        marketHistory,
      });
    }

    if (path === "/api/social/scan" && method === "POST") {
      return json(await runSocialScan(env));
    }

    if (path === "/api/research/features/reconstruct" && method === "POST") {
      const body: any = await parseJson(request).catch(() => ({}));
      const limit = Math.min(250, Math.max(1, Number(body.limit) || 25));
      return json(await HistoricalFeatureReconstructionService.reconstruct(env.DB, { limit }));
    }

    if (path === "/api/research/features/summary" && method === "GET") {
      return json(await HistoricalFeatureReconstructionService.summary(env.DB));
    }

    if (path === "/api/knowledge" && method === "POST") {
      if (!authenticateAdminRequest(request, env)) return json({ error: "Unauthorized: Admin authorization required" }, 401);
      const body = await parseJson<{ title?: string; source?: string; content?: string }>(request);
      return json(await KnowledgeBaseService.ingest(env.DB, {
        title: String(body.title || ""), source: String(body.source || ""), content: String(body.content || ""),
      }), 201);
    }

    if (path === "/api/knowledge/search" && method === "GET") {
      if (!authenticateAdminRequest(request, env)) return json({ error: "Unauthorized: Admin authorization required" }, 401);
      const query = url.searchParams.get("q") || "";
      const limit = Math.max(1, Math.min(10, Number(url.searchParams.get("limit")) || 5));
      return json(await KnowledgeBaseService.search(env.DB, query, limit));
    }

    if (path === "/api/ai/model-status" && method === "POST") {
      if (!authenticateAdminRequest(request, env)) {
        return json({ error: "Unauthorized: Admin authorization required" }, 401);
      }
      return json(await AiDecisionEngine.probe(env));
    }

    if (path === "/api/ai/decision" && method === "POST") {
      if (!authenticateAdminRequest(request, env)) {
        return json({ error: "Unauthorized: Admin authorization required" }, 401);
      }
      const body = await parseJson<{ mint?: string }>(request);
      const mint = String(body.mint || "").trim();
      if (!mint) throw new ApiError("Token mint is required", 400);
      return json(await AiDecisionEngine.assess(env, mint));
    }

    if (path === "/api/ai/analyst" && method === "POST") {
      if (!authenticateAdminRequest(request, env)) {
        return json({ error: "Unauthorized: Admin authorization required" }, 401);
      }
      const body = await parseJson<{ question?: string; mint?: string | null }>(request);
      return json(await AiAnalystService.answer(env, { question: String(body.question || ""), mint: body.mint || null }));
    }

    if (path === "/api/research/pool-creations" && method === "GET") {
      const limit = Math.max(1, Math.min(100, Number(url.searchParams.get("limit")) || 25));
      const rows = await env.DB.prepare(
        "SELECT signature,slot,protocol,instruction_name,pool_address,mint_a,mint_b,observed_at,evidence_json FROM pool_creation_events ORDER BY observed_at DESC LIMIT ?",
      ).bind(limit).all<any>();
      return json(rows.results || []);
    }

    if (path.startsWith("/api/research/ohlcv/") && method === "GET") {
      const mint = path.split("/")[4]?.trim();
      if (!mint || !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(mint)) throw new ApiError("Valid Solana mint required", 400);
      const limit = Math.max(1, Math.min(1000, Number(url.searchParams.get("limit")) || 250));
      const rows = await env.DB.prepare(
        "SELECT mint,pool_address,timeframe,aggregate,candle_at,open_usd,high_usd,low_usd,close_usd,volume_usd,provider,observed_at FROM pool_ohlcv_candles WHERE mint=? ORDER BY candle_at DESC LIMIT ?",
      ).bind(mint, limit).all<any>();
      return json(rows.results || []);
    }

    // 9. Protected social ingest
    if (path === "/api/social/ingest" && method === "POST") {
      const body: any = await parseJson(request);
      const events = Array.isArray(body.events) ? body.events : [];
      return json(await ingestSocialObservations(env.DB, events, env), 201);
    }

    // 10. Provider health matrix
    if (path === "/api/providers" && method === "GET") {
      if (providerHealthCache && Date.now() - providerHealthCache.checkedAt < PROVIDER_HEALTH_CACHE_MS) {
        return json(providerHealthCache.providers);
      }
      const dexClient = new DexScreenerClient(env);
      const geckoClient = new GeckoTerminalClient(env);
      const rpcClient = new SolanaRpcClient(env);
      const rugClient = new RugCheckClient(env);
      const adapters = getSocialAdapters();

      const [dexHealth, geckoHealth, rpcHealth, rugHealth, pumpHealth, ...socialHealth] = await Promise.all([
        dexClient.checkHealth(),
        geckoClient.checkHealth(),
        rpcClient.checkHealth(),
        rugClient.checkHealth(),
        PumpFunDiscovery.checkPumpPortalHealth(env),
        ...adapters.map(a => a.checkHealth(env)),
      ]);

      const providers: ProviderHealth[] = [dexHealth, geckoHealth, rpcHealth, rugHealth, pumpHealth, ...socialHealth];
      await recordProviderHealth(env.DB, providers);
      providerHealthCache = { checkedAt: Date.now(), providers };
      return json(providers);
    }

    // 11. Wallet & Creator Intelligence
    if (path === "/api/creators" && method === "GET") {
      const limit = Math.max(1, Math.min(100, Number(url.searchParams.get("limit")) || 25));
      const rows = await env.DB.prepare(
        `SELECT c.address, c.first_seen_at, c.total_tokens_created, c.rug_count,
                c.successful_tokens, c.reputation_status, c.reputation_score, c.updated_at,
                (SELECT COUNT(*) FROM creator_tokens ct WHERE ct.creator_address = c.address) AS observed_tokens
         FROM creators c
         ORDER BY c.updated_at DESC
         LIMIT ?`,
      ).bind(limit).all<any>();
      return json(rows.results || []);
    }

    if (path.startsWith("/api/creators/") && path.split("/").length === 4 && method === "GET") {
      const address = path.split("/")[3]?.trim();
      if (!address) throw new ApiError("Creator address required");
      const profile = await WalletIntelligenceEngine.getCreatorProfile(env.DB, address);
      if (!profile) throw new ApiError("Creator not found in radar records", 404);
      const dossier = await buildCreatorDossier(env.DB, address);
      const fundingEdges = await getFundingEdgesForWallet(env.DB, address, 50);
      return json({ ...profile, dossier, fundingEdges });
    }

    if (path.startsWith("/api/creators/") && path.endsWith("/trace") && method === "POST") {
      const address = path.split("/")[3]?.trim();
      if (!address || !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(address)) {
        throw new ApiError("Valid Solana wallet address required", 400);
      }
      const body: any = await parseJson(request).catch(() => ({}));
      const funding = await traceWalletFunding(env, address, {
        maxDepth: num(body.maxDepth) ?? undefined,
        maxWallets: num(body.maxWallets) ?? undefined,
      });
      const dossier = await buildCreatorDossier(env.DB, address, { funding });
      return json({ address, funding, dossier });
    }

    if (path.startsWith("/api/wallets/") && method === "GET") {
      const address = path.split("/")[3]?.trim();
      if (!address) throw new ApiError("Wallet address required");
      const requestedLimit = Number(url.searchParams.get("limit") ?? 25);
      const requestedOffset = Number(url.searchParams.get("offset") ?? 0);
      if (!Number.isInteger(requestedLimit) || requestedLimit < 1 || requestedLimit > 100) throw new ApiError("Wallet history limit must be an integer between 1 and 100");
      if (!Number.isInteger(requestedOffset) || requestedOffset < 0 || requestedOffset > 100000) throw new ApiError("Wallet history offset must be an integer between 0 and 100000");
      return json(await WalletIntelligenceEngine.getWalletCrossTokenHistory(env.DB, address, { limit: requestedLimit, offset: requestedOffset }));
    }

    if (path.startsWith("/api/wallets/") && path.endsWith("/backfill") && method === "POST") {
      if (!authenticateAdminRequest(request, env)) {
        return json({ error: "Unauthorized: Admin authorization required" }, 401);
      }
      const address = path.split("/")[3]?.trim();
      if (!address || !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(address)) throw new ApiError("Valid Solana wallet address required", 400);
      const body: any = await parseJson(request).catch(() => ({}));
      return json(await backfillWalletTransferHistory(env, address, {
        maxPages: num(body.maxPages) ?? undefined,
        pageSize: num(body.pageSize) ?? undefined,
        maxTransactions: num(body.maxTransactions) ?? undefined,
      }));
    }

    if (path.startsWith("/api/tokens/") && path.endsWith("/holders") && method === "GET") {
      const parts = path.split("/");
      const mint = parts[3]?.trim();
      if (!mint) throw new ApiError("Mint address required");
      const row = await env.DB.prepare(
        "SELECT * FROM holder_snapshots WHERE mint = ? ORDER BY observed_at DESC LIMIT 1"
      ).bind(mint).first<any>();
      return json(row ? { ...row, topHolders: JSON.parse(row.top_holders_json || "[]") } : { top10_percent: 0, topHolders: [] });
    }

    if (path.startsWith("/api/tokens/") && path.endsWith("/narratives") && method === "GET") {
      const mint = path.split("/")[3]?.trim();
      if (!mint) throw new ApiError("Mint address required");
      const rows = await env.DB.prepare(
        "SELECT n.id,n.title,n.normalized_key,n.narrative_score,n.status,n.first_seen_at,n.last_seen_at,tn.match_score,tn.evidence_json FROM token_narratives tn JOIN narratives n ON n.id=tn.narrative_id WHERE tn.mint=? ORDER BY n.narrative_score DESC"
      ).bind(mint).all<any>();
      return json(rows.results || []);
    }

    if (path.startsWith("/api/tokens/") && path.endsWith("/outcomes") && method === "GET") {
      const mint = path.split("/")[3]?.trim();
      if (!mint) throw new ApiError("Mint address required");
      const rows = await env.DB.prepare(
        "SELECT * FROM outcome_labels WHERE mint=? ORDER BY entry_observed_at DESC LIMIT 100"
      ).bind(mint).all<any>();
      return json(rows.results || []);
    }

    if (path.startsWith("/api/tokens/") && path.endsWith("/clusters") && method === "GET") {
      const parts = path.split("/");
      const mint = parts[3]?.trim();
      if (!mint) throw new ApiError("Mint address required");
      return json(await WalletIntelligenceEngine.detectWalletClusters(env.DB, mint));
    }

    if (path.startsWith("/api/tokens/") && path.endsWith("/creator") && method === "GET") {
      const mint = path.split("/")[3]?.trim();
      if (!mint) throw new ApiError("Mint address required");
      const token = await env.DB.prepare("SELECT mint,creator_address,creator_confidence,creator_resolution_json,creator_resolved_at FROM tokens WHERE mint=?").bind(mint).first<any>();
      if (!token) throw new ApiError("Token not found", 404);
      const dossier = token.creator_address ? await buildCreatorDossier(env.DB, token.creator_address) : null;
      const fundingEdges = token.creator_address ? await getFundingEdgesForWallet(env.DB, token.creator_address, 50) : [];
      return json({
        mint,
        creatorAddress: token.creator_address,
        confidence: token.creator_confidence || "unknown",
        resolvedAt: token.creator_resolved_at,
        resolution: (() => { try { return JSON.parse(token.creator_resolution_json || "null"); } catch { return null; } })(),
        dossier,
        fundingEdges,
      });
    }

    if (path.startsWith("/api/tokens/") && path.endsWith("/resolve-creator") && method === "POST") {
      const mint = path.split("/")[3]?.trim();
      if (!mint) throw new ApiError("Mint address required");
      return json(await resolveAndRecordCreator(env, mint));
    }

    if (path.startsWith("/api/tokens/") && path.endsWith("/opportunity") && method === "GET") {
      const mint = path.split("/")[3]?.trim();
      if (!mint) throw new ApiError("Mint address required");
      const latest = await OpportunityService.getLatest(env.DB, mint);
      if (!latest) throw new ApiError("No opportunity assessment stored for this token yet", 404);
      return json(latest);
    }

    if (path.startsWith("/api/tokens/") && path.endsWith("/opportunity") && method === "POST") {
      const mint = path.split("/")[3]?.trim();
      if (!mint) throw new ApiError("Mint address required");
      const body: any = await parseJson(request).catch(() => ({}));
      const assessment = await OpportunityService.buildAssessment(env.DB, env, mint, {
        bankrollUsd: num(body.bankrollUsd),
      });
      if (!assessment) throw new ApiError("Token not found", 404);
      return json(assessment, 201);
    }

    if (path === "/api/opportunities" && method === "GET") {
      const limit = Math.min(100, Math.max(1, Number(url.searchParams.get("limit")) || 20));
      const rows = await env.DB.prepare(
        `SELECT oa.*,t.name,t.symbol,t.first_seen_at,s.market_cap_usd,s.market_cap_sol,s.price_usd,s.liquidity_usd,
                CAST(json_extract(oa.assessment_json,'$.social.narrativeScore') AS REAL) AS narrative_score,
                CAST(json_extract(oa.assessment_json,'$.social.independentSources') AS INTEGER) AS independent_sources
         FROM opportunity_assessments oa
         JOIN (SELECT mint, MAX(generated_at) AS latest FROM opportunity_assessments GROUP BY mint) x
           ON x.mint=oa.mint AND x.latest=oa.generated_at
         JOIN tokens t ON t.mint=oa.mint
         LEFT JOIN token_snapshots s ON s.id=(SELECT id FROM token_snapshots latest WHERE latest.mint=oa.mint ORDER BY latest.observed_at DESC LIMIT 1)
         ORDER BY CASE
           WHEN s.market_cap_usd BETWEEN 3000 AND 20000 THEN 0
           WHEN s.market_cap_usd IS NOT NULL AND s.market_cap_usd < 3000 THEN 1
           WHEN s.market_cap_usd > 100000
             AND CAST(json_extract(oa.assessment_json,'$.social.narrativeScore') AS REAL) >= 70
             AND CAST(json_extract(oa.assessment_json,'$.social.independentSources') AS INTEGER) >= 2 THEN 2
           WHEN s.market_cap_usd BETWEEN 20000 AND 100000 THEN 3
           WHEN s.market_cap_usd > 100000 THEN 4
           ELSE 5 END, oa.generated_at DESC LIMIT `,
      ).bind(limit).all<any>();
      return json((rows.results || []).map(row => ({
        id: row.id,
        mint: row.mint,
        name: row.name,
        symbol: row.symbol,
        firstSeenAt: row.first_seen_at,
        marketCapUsd: row.market_cap_usd,
        marketCapSol: row.market_cap_sol,
        priceUsd: row.price_usd,
        liquidityUsd: row.liquidity_usd,
        narrativeScore: row.narrative_score,
        independentSources: row.independent_sources,
        generatedAt: row.generated_at,
        verdict: row.verdict,
        noTrade: Boolean(row.no_trade),
        riskScore: row.risk_score,
        momentumScore: row.momentum_score,
        calibrationStatus: row.calibration_status,
        assessment: (() => { try { return JSON.parse(row.assessment_json); } catch { return null; } })(),
      })));
    }

    if (path === "/api/outcomes/summary" && method === "GET") {
      return json(await OutcomeService.getSummary(env.DB));
    }

    if (path === "/api/outcomes" && method === "GET") {
      const mint = String(url.searchParams.get("mint") || "").trim();
      if (!mint) throw new ApiError("mint query parameter is required", 400);
      return json(await OutcomeService.getLabels(env.DB, mint));
    }

    // 12. Breakout Signals
    if (path === "/api/breakouts" && method === "GET") {
      return json(await BreakoutEngine.getActiveSignals(env.DB));
    }

    if (path === "/api/breakouts/scan" && method === "POST") {
      return json(await BreakoutEngine.scanForBreakouts(env.DB));
    }

    // 13. Backtesting Engine
    if (path === "/api/backtest/run" && method === "POST") {
      const body: any = await parseJson(request);
      const config = {
        name: String(body.name || "Custom Strategy"),
        minMomentum: Number(body.minMomentum) || 70,
        maxRiskScore: Number(body.maxRiskScore) || 50,
        takeProfitPct: Number(body.takeProfitPct) || 50,
        stopLossPct: Number(body.stopLossPct) || -20,
        maxHoldingHours: Number(body.maxHoldingHours) || 24,
        tradeSizeUsd: Number(body.tradeSizeUsd) || 100,
        initialCapitalUsd: Number(body.initialCapitalUsd) || 1000,
        slippageBps: Number(body.slippageBps) || 50,
        feeBps: Number(body.feeBps) || 10,
      };
      return json(await BacktestService.executeBacktest(env.DB, config));
    }

    if (path === "/api/backtest/runs" && method === "GET") {
      return json(await BacktestService.getRecentRuns(env.DB));
    }

    // 13A. Performance, journaling, streaks, replay, strategy library and risk controls.
    if (path === "/api/performance" && method === "GET") {
      const sessionId = normalizeSessionId(url.searchParams.get("sessionId"));
      if (!sessionId) throw new ApiError("Invalid session identifier", 400);
      return json(await PerformanceService.getPerformance(env.DB, sessionId));
    }
    if (path === "/api/activity/record" && method === "POST") {
      const body:any = await parseJson(request);
      const sessionId = normalizeSessionId(body.sessionId);
      if (!sessionId) throw new ApiError("Invalid session identifier", 400);
      return json(await PerformanceService.recordActivity(env.DB, sessionId, String(body.activityType || "review"), body.referenceId));
    }
    if (path === "/api/journal" && method === "GET") {
      const sessionId = normalizeSessionId(url.searchParams.get("sessionId"));
      if (!sessionId) throw new ApiError("Invalid session identifier", 400);
      return json(await PerformanceService.listJournal(env.DB, sessionId));
    }
    if (path === "/api/journal" && method === "POST") {
      const body:any = await parseJson(request);
      const sessionId = normalizeSessionId(body.sessionId);
      if (!sessionId) throw new ApiError("Invalid session identifier", 400);
      return json(await PerformanceService.saveJournal(env.DB, sessionId, body), 201);
    }
    if (path === "/api/risk-controls" && method === "GET") {
      const sessionId = normalizeSessionId(url.searchParams.get("sessionId"));
      if (!sessionId) throw new ApiError("Invalid session identifier", 400);
      return json(await PerformanceService.getRiskSettings(env.DB, sessionId));
    }
    if (path === "/api/risk-controls" && method === "POST") {
      const body:any = await parseJson(request);
      const sessionId = normalizeSessionId(body.sessionId);
      if (!sessionId) throw new ApiError("Invalid session identifier", 400);
      return json(await PerformanceService.saveRiskSettings(env.DB, sessionId, body));
    }
    if (path === "/api/wallet-leaderboard" && method === "GET") {
      return json(await PerformanceService.getWalletLeaderboard(env.DB, Math.min(100, Math.max(1, Number(url.searchParams.get("limit")) || 50))));
    }
    if (path === "/api/signals/replay" && method === "GET") {
      const mint = url.searchParams.get("mint") || undefined;
      return json(await PerformanceService.replaySignals(env.DB, mint, Math.min(500, Math.max(1, Number(url.searchParams.get("limit")) || 200))));
    }
    if (path === "/api/execution/simulate" && method === "POST") {
      const body:any = await parseJson(request);
      return json(PerformanceService.simulateExecution({
        side: body.side === "sell" ? "sell" : "buy",
        amountUsd: Number(body.amountUsd),
        priceUsd: Number(body.priceUsd),
        liquidityUsd: Number(body.liquidityUsd),
        slippageBps: Math.max(0, Math.min(5000, Number(body.slippageBps) || 50)),
        feeBps: Math.max(0, Math.min(500, Number(body.feeBps) || 10)),
      }));
    }
    if (path === "/api/strategies" && method === "GET") {
      const sessionId = normalizeSessionId(url.searchParams.get("sessionId"));
      if (!sessionId) throw new ApiError("Invalid session identifier", 400);
      return json(await PerformanceService.listStrategies(env.DB, sessionId));
    }
    if (path === "/api/strategies" && method === "POST") {
      const body:any = await parseJson(request);
      const sessionId = normalizeSessionId(body.sessionId);
      if (!sessionId) throw new ApiError("Invalid session identifier", 400);
      return json(await PerformanceService.saveStrategy(env.DB, sessionId, body), 201);
    }

    // 14. Direct Jupiter Swap Lifecycle (Phantom Live Trading)
    if (path === "/api/swap/quote" && method === "GET") {
      const inputMint = url.searchParams.get("inputMint") || "So11111111111111111111111111111111111111112"; // SOL
      const outputMint = url.searchParams.get("outputMint");
      const amount = url.searchParams.get("amount"); // in lamports
      const requestedSlippage = Number(url.searchParams.get("slippageBps") ?? 50);
      if (!Number.isInteger(requestedSlippage) || requestedSlippage < 1 || requestedSlippage > 100) {
        throw new ApiError("Live quote slippage must be between 1 and 100 basis points", 400);
      }
      const slippageBps = requestedSlippage;

      if (!outputMint || !amount) {
        throw new ApiError("outputMint and amount parameters are required");
      }
      if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(inputMint) || !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(outputMint)) {
        throw new ApiError("Valid Solana mint addresses are required", 400);
      }
      if (!/^\d{1,20}$/.test(amount)) {
        throw new ApiError("amount must be an integer string in base units", 400);
      }

      return json(await LiveSwapService.getQuote(inputMint, outputMint, amount, slippageBps));
    }

    if (path === "/api/wallet/spl" && method === "GET") {
      const wallet = url.searchParams.get("wallet");
      if (!wallet || !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(wallet)) throw new ApiError("Valid wallet address required", 400);
      return json(await LiveSwapService.getWalletSplBalances(env, wallet));
    }

    if (path.startsWith("/api/tokens/") && path.endsWith("/decimals") && method === "GET") {
      const mint = path.split("/")[3]?.trim();
      if (!mint) throw new ApiError("mint address required");
      const decimals = await LiveSwapService.getMintDecimals(env, mint);
      return json({ mint, decimals });
    }

    if (path === "/api/swap/transaction" && method === "POST") {
      if (env.LIVE_TRADING_ENABLED !== "true") {
        throw new ApiError("Live trading is disabled. Set LIVE_TRADING_ENABLED=true only after explicit owner approval.", 403);
      }
      const body: any = await parseJson(request);
      const { quoteResponse, userPublicKey, prioritizationFeeLamports } = body;
      if (!quoteResponse || !userPublicKey) {
        throw new ApiError("quoteResponse and userPublicKey are required");
      }
      if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(String(userPublicKey))) {
        throw new ApiError("Valid userPublicKey is required", 400);
      }
      const maxSol = Math.max(0.001, Math.min(10, Number(env.MAX_LIVE_SWAP_SOL) || 0.1));
      const maxImpact = Math.max(0.1, Math.min(50, Number(env.MAX_PRICE_IMPACT_PCT) || 5));
      const inAmount = Number(quoteResponse.inAmount);
      const priceImpact = Math.abs(Number(quoteResponse.priceImpactPct));
      const slippage = Number(quoteResponse.slippageBps);
      if (quoteResponse.inputMint === "So11111111111111111111111111111111111111112" && Number.isFinite(inAmount)) {
        if (inAmount / 1_000_000_000 > maxSol) {
          throw new ApiError(`Live swap exceeds MAX_LIVE_SWAP_SOL (${maxSol} SOL)`, 400);
        }
      }
      if (Number.isFinite(priceImpact) && priceImpact > maxImpact) {
        throw new ApiError(`Quote price impact ${priceImpact}% exceeds MAX_PRICE_IMPACT_PCT (${maxImpact}%)`, 400);
      }
      if (Number.isFinite(slippage) && slippage > 100) {
        throw new ApiError("Quote slippage exceeds the 100 bps live-trading limit", 400);
      }
      return json(await LiveSwapService.buildSwapTransaction(quoteResponse, userPublicKey, prioritizationFeeLamports));
    }

    if (path === "/api/swap/simulate" && method === "POST") {
      if (env.LIVE_TRADING_ENABLED !== "true") {
        throw new ApiError("Live trading is disabled; transaction simulation is unavailable until separately authorised.", 403);
      }
      const body: any = await parseJson(request);
      if (typeof body.swapTransaction !== "string") {
        throw new ApiError("Serialized swapTransaction is required", 400);
      }
      const simulation = await LiveSwapService.simulateSwapTransaction(env, body.swapTransaction);
      if (!simulation.ok) {
        return json({ ...simulation, error: "Solana simulation rejected this transaction; it must not be signed." }, 422);
      }
      return json(simulation);
    }

    if (path === "/api/swap/track" && method === "POST") {
      if (env.LIVE_TRADING_ENABLED !== "true") {
        throw new ApiError("Live trading is disabled; transactions cannot be recorded as live", 403);
      }
      const body: any = await parseJson(request);
      if (!body.signature || !/^[1-9A-HJ-NP-Za-km-z]{64,100}$/.test(String(body.signature))) {
        throw new ApiError("Valid transaction signature is required", 400);
      }
      await LiveSwapService.recordSubmittedTransaction(env.DB, body);
      return json({ ok: true, signature: body.signature });
    }

    if (path.startsWith("/api/swap/status/") && method === "GET") {
      const signature = path.split("/")[4]?.trim();
      if (!signature) throw new ApiError("Transaction signature required");
      return json(await LiveSwapService.checkTransactionStatus(env.DB, env, signature));
    }

    if (path === "/api/swap/history" && method === "GET") {
      const wallet = url.searchParams.get("wallet") || "";
      if (!wallet) throw new ApiError("wallet address is required to retrieve wallet-specific transaction history", 400);
      return json(await LiveSwapService.getTransactionHistory(env.DB, wallet));
    }

    // 15. Authentic PnL Generator & Public Verification Cards
    if (path === "/api/pnl/generate" && method === "POST") {
      const body: any = await parseJson(request);
      const cardType = body.cardType === "portfolio" ? "portfolio" : "trade";
      const tradeType = body.tradeType === "LIVE" ? "LIVE" : "PAPER";
      const cardId = `pnl-${id().slice(0, 8)}`;
      const createdAt = now();

      if (cardType === "trade") {
        let buyPrice = Number(body.buyPriceUsd) || 0;
        let sellPrice = Number(body.sellPriceUsd) || 0;
        let invested = Number(body.investedUsd) || 0;
        let quantity = Number(body.quantity) || 0;
        let realizedPnl = Number(body.realizedPnlUsd) || 0;
        let unrealizedPnl = Number(body.unrealizedPnlUsd) || 0;
        let roiPct = Number(body.roiPct) || 0;
        let symbol = String(body.symbol || "").toUpperCase();
        let name = String(body.name || symbol);
        let mint = String(body.mint || "");
        let txSignature = body.txSignature ? String(body.txSignature) : null;
        let exitTxSignature: string | null = null;
        let openedAt: string | null = null;
        let closedAt: string | null = null;
        let durationSeconds = Math.max(0, Number(body.durationSeconds) || 0);
        let feesUsd = 0;
        let positionStatus: "open" | "closed" = "closed";
        let currentPriceUsd: number | null = null;
        let currentValueUsd: number | null = null;
        let marketCapUsd: number | null = null;
        let currentObservedAt: string | null = null;
        let totalPnlUsd = 0;
        let tokenImageUrl: string | null = null;
        let sourcePositionId: string | null = null;
        let sourceTradeIds: string[] = [];
        let sourceLedgerDigest: string | null = null;

        // Verify authenticity against D1 records - never trust client metrics
        if (tradeType === "PAPER") {
          if (!body.positionId) {
            throw new ApiError("Valid positionId required to generate authentic paper PnL card", 400);
          }
          const pos = await env.DB.prepare("SELECT * FROM paper_positions WHERE id = ?").bind(body.positionId).first<any>();
          if (!pos) throw new ApiError("Paper position record not found in database", 404);
          if (pos.status !== "open" && pos.status !== "closed") {
            throw new ApiError("Paper position is not in a reportable state", 409);
          }
          const [buyTrade, sellTradesResult] = await Promise.all([
            env.DB.prepare("SELECT * FROM paper_trades WHERE position_id=? AND side='buy' ORDER BY executed_at ASC,id ASC LIMIT 1").bind(body.positionId).first<any>(),
            env.DB.prepare("SELECT * FROM paper_trades WHERE position_id=? AND side='sell' ORDER BY executed_at ASC,id ASC").bind(body.positionId).all<any>(),
          ]);
          const sellTrades = sellTradesResult.results || [];
          if (!buyTrade) throw new ApiError("The paper trade ledger is incomplete; no PnL card was generated", 409);
          mint = pos.mint;
          sourcePositionId = String(pos.id);
          const ledgerTrades = [buyTrade, ...sellTrades].map((trade: any) => ({
            id: String(trade.id),
            side: String(trade.side),
            executed_at: String(trade.executed_at),
            simulated_price_usd: Number(trade.simulated_price_usd),
            quantity: Number(trade.quantity),
            notional_usd: Number(trade.notional_usd),
            fees_usd: Number(trade.fees_usd || 0),
            slippage_bps: Number(trade.slippage_bps || 0),
          }));
          sourceTradeIds = ledgerTrades.map(trade => trade.id);
          sourceLedgerDigest = await computePayloadHash(JSON.stringify({ positionId: sourcePositionId, trades: ledgerTrades }));
          const positionAfterLedger = await env.DB.prepare(
            "SELECT status,quantity,entry_value_usd,realized_pnl_usd FROM paper_positions WHERE id=?"
          ).bind(sourcePositionId).first<any>();
          if (!positionAfterLedger ||
              positionAfterLedger.status !== pos.status ||
              Number(positionAfterLedger.quantity) !== Number(pos.quantity) ||
              Number(positionAfterLedger.entry_value_usd) !== Number(pos.entry_value_usd) ||
              Number(positionAfterLedger.realized_pnl_usd || 0) !== Number(pos.realized_pnl_usd || 0)) {
            throw new ApiError("The paper position changed while its share card was being generated. Refresh and try again.", 409);
          }
          const soldQuantity = sellTrades.reduce((sum: number, trade: any) => sum + (Number(trade.quantity) || 0), 0);
          const grossProceeds = sellTrades.reduce((sum: number, trade: any) => sum + (Number(trade.notional_usd) || 0), 0);
          const originalQuantity = Number(buyTrade.quantity) || (Number(pos.quantity) || 0) + soldQuantity;
          invested = Number(buyTrade.notional_usd) || Number(pos.entry_value_usd) || 0;
          buyPrice = Number(buyTrade.simulated_price_usd) || Number(pos.entry_price_usd) || 0;
          openedAt = buyTrade.executed_at || pos.opened_at || null;
          feesUsd = Number(buyTrade.fees_usd) || 0;
          feesUsd += sellTrades.reduce((sum: number, trade: any) => sum + (Number(trade.fees_usd) || 0), 0);

          if (pos.status === "open") {
            const snapshot = await env.DB.prepare(
              "SELECT price_usd, market_cap_usd, observed_at, raw_json FROM token_snapshots WHERE mint=? ORDER BY observed_at DESC LIMIT 1"
            ).bind(mint).first<any>();
            const maxAgeMinutes = Math.max(1, Math.min(60, Number((env as any).PAPER_MAX_PRICE_AGE_MINUTES) || 15));
            const snapshotPrice = Number(snapshot?.price_usd) || 0;
            const ageMs = snapshot?.observed_at ? Date.now() - Date.parse(snapshot.observed_at) : Number.POSITIVE_INFINITY;
            if (snapshotPrice <= 0 || !Number.isFinite(ageMs) || ageMs < 0 || ageMs > maxAgeMinutes * 60_000) {
              throw new ApiError("The latest market price is missing or stale. Refresh the scanner before generating an open-position PnL card.", 409);
            }
            quantity = Number(pos.quantity) || Math.max(0, originalQuantity - soldQuantity);
            const remainingCostBasis = Number(pos.entry_value_usd) || 0;
            if (quantity <= 0 || remainingCostBasis <= 0) {
              throw new ApiError("This open paper position has no remaining token quantity or cost basis.", 409);
            }
            currentPriceUsd = snapshotPrice;
            currentValueUsd = quantity * snapshotPrice;
            marketCapUsd = Number(snapshot.market_cap_usd) > 0 ? Number(snapshot.market_cap_usd) : null;
            currentObservedAt = snapshot.observed_at || null;
            try {
              const raw = JSON.parse(String(snapshot.raw_json || "{}"));
              const candidates = [raw?.info?.imageUrl, raw?.info?.image_url, raw?.baseToken?.logoURI, raw?.baseToken?.imageUrl];
              tokenImageUrl = candidates.find((value: unknown) => {
                if (typeof value !== "string" || value.length > 2048) return false;
                try { const parsed = new URL(value); return parsed.protocol === "https:" && !parsed.username && !parsed.password; } catch { return false; }
              }) || null;
            } catch { tokenImageUrl = null; }
            unrealizedPnl = currentValueUsd - remainingCostBasis;
            realizedPnl = Number(pos.realized_pnl_usd) || 0;
            totalPnlUsd = realizedPnl + unrealizedPnl;
            sellPrice = snapshotPrice;
            closedAt = null;
            positionStatus = "open";
            durationSeconds = openedAt ? Math.max(0, Math.floor((Date.now() - Date.parse(openedAt)) / 1000)) : 0;
          } else {
            if (!sellTrades.length) throw new ApiError("The closed paper trade ledger has no recorded sell; no PnL card was generated", 409);
            const exitAt = pos.closed_at || sellTrades[sellTrades.length - 1]?.executed_at || null;
            const exitSnapshot = exitAt
              ? await env.DB.prepare(
                  "SELECT market_cap_usd,raw_json,observed_at FROM token_snapshots WHERE mint=? AND observed_at<=? ORDER BY observed_at DESC LIMIT 1"
                ).bind(mint, exitAt).first<any>()
              : null;
            marketCapUsd = Number(exitSnapshot?.market_cap_usd) > 0 ? Number(exitSnapshot.market_cap_usd) : null;
            try {
              const raw = JSON.parse(String(exitSnapshot?.raw_json || "{}"));
              const metadata = JSON.parse(String((await env.DB.prepare("SELECT metadata_json FROM tokens WHERE mint=?").bind(mint).first<any>())?.metadata_json || "{}"));
              const candidates = [metadata.image, metadata.imageUrl, metadata.image_url, metadata.logoURI, metadata.logo_uri, raw?.info?.imageUrl, raw?.info?.image_url, raw?.baseToken?.logoURI, raw?.baseToken?.imageUrl];
              tokenImageUrl = candidates.find((value: unknown) => {
                if (typeof value !== "string" || value.length > 2048) return false;
                try { const parsed = new URL(value); return parsed.protocol === "https:" && !parsed.username && !parsed.password; } catch { return false; }
              }) || null;
            } catch { tokenImageUrl = null; }
            quantity = soldQuantity;
            if (quantity <= 0) throw new ApiError("The closed paper trade has no verified sold quantity.", 409);
            realizedPnl = Number(pos.realized_pnl_usd) || 0;
            sellPrice = grossProceeds / quantity;
            closedAt = sellTrades[sellTrades.length - 1]?.executed_at || pos.closed_at || null;
            durationSeconds = openedAt && closedAt ? Math.max(0, Math.floor((Date.parse(closedAt) - Date.parse(openedAt)) / 1000)) : 0;
            totalPnlUsd = realizedPnl;
            positionStatus = "closed";
          }
          roiPct = invested > 0 ? (totalPnlUsd / invested) * 100 : 0;
        } else if (tradeType === "LIVE") {
          throw new ApiError(
            "Live PnL cards are paused until actual on-chain token fills, network fees, and historical USD conversion are reconciled. Confirmed wallet history remains available.",
            409,
          );
        }

        const tokenMeta = mint
          ? await env.DB.prepare("SELECT symbol,name,metadata_json FROM tokens WHERE mint=?").bind(mint).first<any>()
          : null;
        symbol = String(tokenMeta?.symbol || symbol || "").toUpperCase();
        name = String(tokenMeta?.name || name || symbol);
        if (!tokenImageUrl && tokenMeta?.metadata_json) {
          try {
            const metadata = JSON.parse(String(tokenMeta.metadata_json));
            const candidates = [metadata.image, metadata.imageUrl, metadata.image_url, metadata.logoURI, metadata.logo_uri];
            tokenImageUrl = candidates.find((value: unknown) => {
              if (typeof value !== "string" || value.length > 2048) return false;
              try { const parsed = new URL(value); return parsed.protocol === "https:" && !parsed.username && !parsed.password; } catch { return false; }
            }) || null;
          } catch { tokenImageUrl = null; }
        }

        const isPublic = body.isPublic === 1 || body.isPublic === true ? 1 : 0;
        const details = {
          openedAt, closedAt, durationSeconds, feesUsd,
          buyPriceUsd: buyPrice, sellPriceUsd: sellPrice, quantity,
          exitTxSignature, positionStatus, currentPriceUsd, currentValueUsd, marketCapUsd,
          currentObservedAt, realizedPnlUsd: realizedPnl, unrealizedPnlUsd: unrealizedPnl, totalPnlUsd,
          imageUrl: tokenImageUrl,
          sourcePositionId, sourceTradeIds, sourceLedgerDigest,
          source: tradeType === "PAPER" ? "paper_trade_ledger" : "confirmed_wallet_transaction_pair",
        };

        await env.DB.prepare(
          `INSERT INTO pnl_cards (
             id, card_type, trade_type, mint, symbol, name, buy_price_usd, sell_price_usd,
             invested_usd, quantity, realized_pnl_usd, unrealized_pnl_usd, roi_pct, duration_seconds,
             tx_signature, is_public, created_at, details_json
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(
          cardId,
          cardType,
          tradeType,
          mint,
          symbol,
          name,
          buyPrice,
          sellPrice,
          invested,
          quantity,
          realizedPnl,
          unrealizedPnl,
          Number(roiPct.toFixed(2)),
          durationSeconds,
          txSignature,
          isPublic,
          createdAt,
          JSON.stringify(details)
        ).run();

        return json({
          cardId,
          cardType,
          tradeType,
          mint,
          symbol,
          name,
          imageUrl: tokenImageUrl,
          buyPriceUsd: buyPrice,
          sellPriceUsd: sellPrice,
          investedUsd: invested,
          realizedPnlUsd: realizedPnl,
          unrealizedPnlUsd: unrealizedPnl,
          totalPnlUsd,
          positionStatus,
          currentPriceUsd,
          currentValueUsd,
          marketCapUsd,
          roiPct: Number(roiPct.toFixed(2)),
          txSignature,
          createdAt,
          durationSeconds,
          details,
          isPublic: Boolean(isPublic),
          verificationUrl: `/verify/${cardId}`,
        }, 201);
      } else {
        const summary = body.portfolioSummary || {};
        const roiPct = summary.startingBalanceUsd > 0
          ? ((summary.totalEquityUsd - summary.startingBalanceUsd) / summary.startingBalanceUsd) * 100
          : 0;

        await env.DB.prepare(
          `INSERT INTO pnl_cards (
             id, card_type, trade_type, roi_pct, portfolio_summary_json, is_public, created_at
           ) VALUES (?, ?, ?, ?, ?, 1, ?)`
        ).bind(
          cardId,
          cardType,
          tradeType,
          Number(roiPct.toFixed(2)),
          JSON.stringify(summary),
          createdAt
        ).run();

        return json({
          cardId,
          cardType,
          tradeType,
          roiPct: Number(roiPct.toFixed(2)),
          portfolioSummary: summary,
          createdAt,
          verificationUrl: `/verify/${cardId}`,
        }, 201);
      }
    }

    if (path.startsWith("/api/pnl/card/") && method === "GET") {
      const cardId = path.split("/")[4]?.trim();
      if (!cardId) throw new ApiError("Card ID required");
      const card = await env.DB.prepare("SELECT * FROM pnl_cards WHERE id = ?").bind(cardId).first<any>();
      if (!card) throw new ApiError("PnL Card not found", 404);

      // Private cards must not be accessible through public endpoints
      if (!card.is_public && !authenticateAdminRequest(request, env)) {
        throw new ApiError("PnL Card is private and restricted to the authorized owner", 403);
      }

      const details = card.details_json ? JSON.parse(card.details_json) : null;
      let verification: any = { status: "unverified", reason: "This card has no independently checkable source ledger." };
      if (card.card_type === "trade" && card.trade_type === "PAPER" && details?.sourcePositionId && details?.sourceLedgerDigest) {
        const ledgerResult = await env.DB.prepare(
          "SELECT id,side,executed_at,simulated_price_usd,quantity,notional_usd,fees_usd,slippage_bps FROM paper_trades WHERE position_id=? ORDER BY executed_at ASC,id ASC"
        ).bind(details.sourcePositionId).all<any>();
        const ledgerTrades = (ledgerResult.results || []).map((trade: any) => ({
          id: String(trade.id),
          side: String(trade.side),
          executed_at: String(trade.executed_at),
          simulated_price_usd: Number(trade.simulated_price_usd),
          quantity: Number(trade.quantity),
          notional_usd: Number(trade.notional_usd),
          fees_usd: Number(trade.fees_usd || 0),
          slippage_bps: Number(trade.slippage_bps || 0),
        }));
        const digest = await computePayloadHash(JSON.stringify({ positionId: String(details.sourcePositionId), trades: ledgerTrades }));
        const idsMatch = JSON.stringify(ledgerTrades.map((trade: any) => trade.id)) === JSON.stringify(details.sourceTradeIds || []);
        const digestMatches = digest === details.sourceLedgerDigest;
        verification = {
          status: digestMatches && idsMatch ? "verified" : "mismatch",
          source: "paper_trade_ledger",
          sourcePositionId: details.sourcePositionId,
          tradeCount: ledgerTrades.length,
          ledgerDigest: digest,
          verifiedAt: now(),
          ledger: ledgerTrades.map((trade: any) => ({
            id: trade.id, side: trade.side, executedAt: trade.executed_at,
            priceUsd: trade.simulated_price_usd, quantity: trade.quantity,
            notionalUsd: trade.notional_usd, feesUsd: trade.fees_usd,
          })),
        };
      }

      return json({
        ...card,
        portfolioSummary: card.portfolio_summary_json ? JSON.parse(card.portfolio_summary_json) : null,
        details,
        verification,
      });
    }

    if (path === "/api/pnl/history" && method === "GET") {
      // History is restricted to the authenticated owner
      if (!authenticateAdminRequest(request, env)) {
        throw new ApiError("Unauthorized to view card history", 401);
      }
      const limit = Math.min(50, Math.max(1, Number(url.searchParams.get("limit")) || 20));
      const cards = await env.DB.prepare("SELECT * FROM pnl_cards ORDER BY created_at DESC LIMIT ?").bind(limit).all<any>();
      return json((cards.results || []).map(c => ({
        ...c,
        portfolioSummary: c.portfolio_summary_json ? JSON.parse(c.portfolio_summary_json) : null,
        details: c.details_json ? JSON.parse(c.details_json) : null,
      })));
    }

    // 12. Telegram Webhook & Test
    if (path === "/api/telegram/webhook" && method === "POST") {
      if (
        !env.TELEGRAM_WEBHOOK_SECRET ||
        request.headers.get("x-telegram-bot-api-secret-token") !== env.TELEGRAM_WEBHOOK_SECRET
      ) {
        return json({ error: "Unauthorized Telegram webhook" }, 401);
      }
      const update: any = await parseJson(request);
      const post = update.channel_post || update.edited_channel_post;
      if (!post) return json({ ok: true, ignored: true });

      const chatId = String(post.chat?.id || "");
      const allowed = (env.TELEGRAM_ALLOWED_CHANNELS || "").split(",").map(x => x.trim()).filter(Boolean);
      if (allowed.length && !allowed.includes(chatId)) {
        return json({ ok: true, ignored: true, reason: "channel-not-allowlisted" });
      }

      const text = String(post.text || post.caption || "").trim();
      if (!text) return json({ ok: true, ignored: true });

      const username = post.chat?.username;
      const link = username ? `https://t.me/${username}/${post.message_id}` : undefined;
      const res = await ingestSocialObservations(
        env.DB,
        [
          {
            source: `telegram:${chatId}`,
            sourceId: String(post.message_id),
            text,
            url: link,
            observedAt: post.date ? new Date(post.date * 1000).toISOString() : now(),
          },
        ],
        env
      );

      return json({ ok: true, ...res });
    }

    if (path === "/api/telegram/test" && method === "POST") {
      const ok = await TelegramAdapter.sendAlert(env, "Solana Degen Radar: Connection test successful! 🚀");
      return json({ ok });
    }

    // 16. Secure Environment & Integration Status Diagnostic Endpoint
    if (path === "/api/admin/env-status" && method === "GET") {
      if (!authenticateAdminRequest(request, env)) {
        return json({ error: "Unauthorized: Admin authorization required" }, 401);
      }
      const isConfigured = (v?: string) => Boolean(v && v.trim().length > 0);

      const providerConfiguration = getProviderConfigurationStatus(env);
      const statusMatrix = {
        core: {
          appEnv: env.APP_ENV || "production",
          dashboardOrigin: env.DASHBOARD_ORIGIN || "Not set",
          workerActive: true,
          workerStatusMeaning: "This authenticated diagnostic request reached the Worker; it does not prove scheduled-job health.",
          timestamp: now(),
        },
        cloudflare: {
          d1Database: { name: "DB", configured: Boolean(env.DB), status: env.DB ? "binding_present_unverified" : "missing_binding" },
          durableObjects: { name: "PUMPPORTAL_STREAM", configured: Boolean(env.PUMPPORTAL_STREAM), status: env.PUMPPORTAL_STREAM ? "binding_present_unverified" : "missing_binding" },
          cronTriggers: { schedule: "*/5 * * * *", configured: true, status: "declared_execution_unverified" },
        },
        solanaRpc: {
          endpointType: env.HELIUS_API_KEY ? "Helius Dedicated RPC" : "Solana Public RPC",
          isCustomEndpoint: isConfigured(env.SOLANA_RPC_URL),
          hasHeliusKey: isConfigured(env.HELIUS_API_KEY),
          status: "configured_unverified",
        },
        ...providerConfiguration,
        aiAnalyst: {
          configured: (isConfigured(env.AI_API_KEY) && isConfigured(env.AI_MODEL)) || Boolean(env.AI),
          providerHost: Boolean(env.AI) && !(isConfigured(env.AI_API_KEY) && isConfigured(env.AI_MODEL))
            ? "Cloudflare Workers AI"
            : isConfigured(env.AI_BASE_URL) ? (() => { try { return new URL(env.AI_BASE_URL!).hostname; } catch { return "invalid_url"; } })() : "api.groq.com",
          model: env.AI_MODEL || (env.AI ? "@cf/zai-org/glm-4.7-flash" : null),
          modelConfigured: isConfigured(env.AI_MODEL) || Boolean(env.AI),
          dailyRequestLimit: Math.max(1, Math.min(20, Number(env.AI_DAILY_REQUEST_LIMIT) || 5)),
          status: (isConfigured(env.AI_API_KEY) && isConfigured(env.AI_MODEL)) || Boolean(env.AI) ? "configured_unverified" : "not_configured",
        },
        securityCredentials: {
          hasAdminSecret: isConfigured(env.ADMIN_SECRET),
          hasSocialIngestSecret: isConfigured(env.SOCIAL_INGEST_SECRET),
          hasTelegramWebhookSecret: isConfigured(env.TELEGRAM_WEBHOOK_SECRET),
          hasInternalWorkerSecret: isConfigured(env.INTERNAL_WORKER_SECRET),
        },
        tradingConfiguration: {
          paperStartingBalance: Number(env.PAPER_STARTING_BALANCE) || 100,
          liveTradingEnabled: false, // Strict default safeguard
          phantomSupported: true,
        },
      };

      return json(statusMatrix);
    }

    // 13. PumpPortal DO control
    if (path === "/api/pumpportal/status" && method === "GET") {
      return json(await PumpFunDiscovery.checkPumpPortalHealth(env));
    }

    return json({ error: "Not found" }, 404);
  } catch (error) {
    if (error instanceof ApiError) return json({ error: error.message }, error.status);
    const requestId = crypto.randomUUID();
    await recordOperationalError(env.DB, {
      scope: "api",
      name: error instanceof Error ? error.name : "UnknownError",
      message: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : null,
      route: `${method} ${path}`,
      metadata: { requestId },
    });
    console.error("Worker API failure:", { requestId, route: path, error });
    return json({ error: "Internal server error", requestId }, 500);
  }
}

// Concurrency-Safe D1-backed Rate Limiter
const RATE_LIMIT_WINDOW_MS = 60 * 1000; // 60 seconds
// A dashboard load fans out to ~15 reads and several workspaces poll in parallel.
// Keep a generous read ceiling while mutations stay tightly bounded.
const RATE_LIMIT_MAX_REQUESTS = 240;
const RATE_LIMIT_MUTATION_MAX = 40;

async function checkD1RateLimit(
  db: D1Database,
  request: Request,
  isMutation = false,
  identity = "anonymous"
): Promise<boolean> {
  // Rely on Cloudflare cf-connecting-ip header
  const ip = request.headers.get("cf-connecting-ip") || "127.0.0.1";
  const nowMs = Date.now();
  const windowBucket = Math.floor(nowMs / RATE_LIMIT_WINDOW_MS);
  const endpoint = new URL(request.url).pathname;

  const limitKey = `${identity}:${ip}:${isMutation ? "mut:" + endpoint : "all"}:${windowBucket}`;
  const maxLimit = isMutation ? RATE_LIMIT_MUTATION_MAX : RATE_LIMIT_MAX_REQUESTS;
  const expiresAt = (windowBucket + 2) * RATE_LIMIT_WINDOW_MS;

  try {
    // Opportunistic cleanup of expired limits
    if (Math.random() < 0.05) {
      await db.prepare("DELETE FROM rate_limits WHERE expires_at < ?").bind(nowMs).run().catch(() => {});
      await db.prepare("DELETE FROM idempotency_reservations WHERE expires_at < ?").bind(nowMs).run().catch(() => {});
    }

    // Atomic increment or insert in rate_limits
    const result = await db
      .prepare(
        `INSERT INTO rate_limits (limit_key, request_count, window_start, expires_at)
         VALUES (?, 1, ?, ?)
         ON CONFLICT(limit_key) DO UPDATE SET request_count = rate_limits.request_count + 1
         RETURNING request_count`
      )
      .bind(limitKey, windowBucket * RATE_LIMIT_WINDOW_MS, expiresAt)
      .first<{ request_count: number }>();

    const currentCount = result?.request_count ?? 1;
    return currentCount <= maxLimit;
  } catch {
    // Fail-closed for state-changing mutations if database or rate limiting table is unavailable
    if (isMutation) {
      return false;
    }
    return true;
  }
}

// Concurrency-Safe D1-Backed Idempotency Engine
async function computePayloadHash(payload: string): Promise<string> {
  const encoder = new TextEncoder();
  const data = encoder.encode(payload || "");
  const hashBuffer = await crypto.subtle.digest("SHA-256", data);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  return hashArray.map(b => b.toString(16).padStart(2, "0")).join("");
}

export type IdempotencyReservationResult =
  | { state: "reserved" }
  | { state: "completed"; responseBody: string; status: number }
  | { state: "conflict"; message: string }
  | { state: "in_progress" }
  | { state: "unavailable" };

async function reserveIdempotencyKey(
  db: D1Database,
  key: string,
  identity: string,
  endpoint: string,
  payloadHash: string
): Promise<IdempotencyReservationResult> {
  const nowMs = Date.now();
  const ttlMs = 15 * 60 * 1000; // 15 minutes TTL
  const expiresAt = nowMs + ttlMs;
  const createdAt = new Date().toISOString();

  try {
    // 1. Attempt atomic insert of reservation with status 'pending'
    const insertRes = await db
      .prepare(
        `INSERT INTO idempotency_reservations (key, identity, endpoint, payload_hash, status, created_at, expires_at)
         VALUES (?, ?, ?, ?, 'pending', ?, ?)
         ON CONFLICT(key) DO NOTHING`
      )
      .bind(key, identity, endpoint, payloadHash, createdAt, expiresAt)
      .run();

    if (insertRes.meta.changes > 0) {
      return { state: "reserved" };
    }

    // 2. Existing key: check status, payload matching, and expiration
    const existing = await db
      .prepare("SELECT * FROM idempotency_reservations WHERE key = ?")
      .bind(key)
      .first<any>();

    if (!existing) {
      return { state: "in_progress" };
    }

    // Check payload and endpoint binding
    if (existing.endpoint !== endpoint || existing.payload_hash !== payloadHash) {
      return {
        state: "conflict",
        message: "Idempotency key reused with different endpoint or request payload",
      };
    }

    // Check if previous request completed
    if (existing.status === "completed" && existing.response_body) {
      return {
        state: "completed",
        responseBody: existing.response_body,
        status: existing.response_status || 200,
      };
    }

    // If reservation is abandoned or timed out (> 60s in 'pending'), recover reservation
    const reservationAgeMs = nowMs - Date.parse(existing.created_at);
    if (existing.status === "pending" && reservationAgeMs > 60 * 1000) {
      const recovered = await db
        .prepare(
          `UPDATE idempotency_reservations
           SET created_at = ?, expires_at = ?, identity = ?
           WHERE key = ? AND status = 'pending'`
        )
        .bind(createdAt, expiresAt, identity, key)
        .run();

      if (recovered.meta.changes > 0) {
        return { state: "reserved" };
      }
    }

    return { state: "in_progress" };
  } catch {
    // Fail closed: never process a mutation when the idempotency store is unavailable.
    return { state: "unavailable" };
  }
}

async function completeIdempotencyReservation(
  db: D1Database,
  key: string,
  responseBody: string,
  status: number
): Promise<void> {
  try {
    await db
      .prepare(
        `UPDATE idempotency_reservations
         SET status = 'completed', response_body = ?, response_status = ?
         WHERE key = ?`
      )
      .bind(responseBody, status, key)
      .run();
  } catch {
    // Non-fatal
  }
}

async function markIdempotencyFailed(db: D1Database, key: string): Promise<void> {
  try {
    await db.prepare("UPDATE idempotency_reservations SET status = 'failed' WHERE key = ?").bind(key).run();
  } catch {
    // Non-fatal
  }
}

function getSafeAllowedOrigin(request: Request, env: Env): string | null {
  const origin = request.headers.get("Origin");
  if (!origin) return null;

  const allowedOrigins = [
    env.DASHBOARD_ORIGIN,
    "http://localhost:3000",
    "http://localhost:3001",
    "http://localhost:5173",
    "http://127.0.0.1:3000",
  ].filter(Boolean) as string[];

  if (allowedOrigins.includes(origin)) {
    return origin;
  }
  return null;
}

function extractBearerOrSecret(request: Request): string | null {
  const authHeader = request.headers.get("authorization") || "";
  if (authHeader.startsWith("Bearer ")) {
    const token = authHeader.slice(7).trim();
    if (token) return token;
  }
  const radarSecret = request.headers.get("x-radar-secret");
  if (radarSecret && radarSecret.trim()) return radarSecret.trim();
  return null;
}

function authenticateAdminRequest(request: Request, env: Env): boolean {
  // Production and local environments fail-closed if ADMIN_SECRET is not configured
  const expectedSecret = env.ADMIN_SECRET;
  if (!expectedSecret || expectedSecret.trim() === "") {
    return false;
  }
  const provided = extractBearerOrSecret(request);
  return Boolean(provided && provided === expectedSecret);
}

function authenticateInternalRequest(request: Request, env: Env): boolean {
  // Keep the internal credential in its own header so it cannot be confused
  // with ADMIN_SECRET. The generic header remains supported for older clients.
  const expectedSecret = env.INTERNAL_WORKER_SECRET;
  if (!expectedSecret || expectedSecret.trim() === "") return false;
  const provided = request.headers.get("x-radar-internal-secret")?.trim() || extractBearerOrSecret(request);
  return Boolean(provided && provided === expectedSecret);
}

function authenticateSocialIngestRequest(request: Request, env: Env): boolean {
  const expectedSecret = env.SOCIAL_INGEST_SECRET;
  if (!expectedSecret || expectedSecret.trim() === "") {
    return false;
  }
  const provided = extractBearerOrSecret(request);
  return Boolean(provided && provided === expectedSecret);
}

function applyCors(response: Response, request: Request, env: Env): Response {
  const allowedOrigin = getSafeAllowedOrigin(request, env);
  const headers = new Headers(response.headers);
  if (allowedOrigin) {
    headers.set("access-control-allow-origin", allowedOrigin);
    headers.set("access-control-allow-credentials", "true");
    headers.set("access-control-allow-methods", "GET,POST,OPTIONS");
    headers.set("access-control-allow-headers", "content-type,x-radar-secret,x-radar-internal-secret,x-idempotency-key,x-telegram-bot-api-secret-token");
    headers.append("vary", "Origin");
  } else {
    headers.delete("access-control-allow-origin");
  }
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

async function runScheduledTask(
  env: Env,
  jobName: string,
  task: () => Promise<unknown>,
): Promise<unknown> {
  try {
    const result: any = await task();
    const errors = Array.isArray(result?.errors) ? result.errors : [];
    const failed = result?.status === "error" || result?.status === "partial" || result?.state === "error" || errors.length > 0;
    if (failed) {
      await recordOperationalError(env.DB, {
        scope: "scheduled",
        name: "ScheduledJobFailure",
        message: errors.length
          ? errors.map((item: unknown) => typeof item === "string" ? item : JSON.stringify(item)).join("; ").slice(0, 2000)
          : `${jobName} returned status=${result?.status ?? result?.state ?? "failed"}`,
        jobName,
        metadata: { status: result?.status ?? null, errorCount: errors.length },
      });
    }
    return result;
  } catch (error) {
    await recordOperationalError(env.DB, {
      scope: "scheduled",
      name: error instanceof Error ? error.name : "UnknownError",
      message: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : null,
      jobName,
    });
    return { status: "error", errors: [error instanceof Error ? error.message : String(error)] };
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    try {
      return applyCors(await routeRequest(request, env), request, env);
    } catch (error) {
      const requestId = crypto.randomUUID();
      await recordOperationalError(env.DB, {
        scope: "api",
        name: error instanceof Error ? error.name : "UnknownError",
        message: error instanceof Error ? error.message : String(error),
        stack: error instanceof Error ? error.stack : null,
        route: `${request.method} ${new URL(request.url).pathname}`,
        metadata: { requestId, stage: "request-wrapper" },
      });
      console.error("Worker request wrapper failure:", { requestId, error });
      return json({ error: "Internal server error", requestId }, 500);
    }
  },
  async scheduled(controller: ScheduledController, env: Env, ctx: ExecutionContext) {
    const pumpPortal = env.PUMPPORTAL_STREAM.get(env.PUMPPORTAL_STREAM.idFromName("pumpportal-new-token-stream"));
    const selected = new Set(getScheduledJobNames(new Date(controller.scheduledTime)));
    const candidates: Array<[string, () => Promise<unknown>]> = [
      ["pumpportal-stream-start", async () => {
        const response = await pumpPortal.fetch("https://pumpportal.internal/start", { method: "POST" });
        if (!response.ok) throw new Error(`PumpPortal stream start failed: HTTP ${response.status}`);
        return response.json();
      }],
      ["stale-scanner-run-recovery", async () => {
        const recovered = await recoverStaleScannerRuns(env.DB);
        if (recovered > 0) {
          await recordOperationalError(env.DB, {
            scope: "scheduled",
            name: "StaleScannerRunRecovered",
            message: `Recovered ${recovered} scanner run(s) left running for more than 30 minutes.`,
            jobName: "stale-scanner-run-recovery",
            metadata: { recovered },
          });
        }
        return { status: "ok", recovered };
      }],
      ["market-discovery-solana", () => runMarketScan(env)],
      ["social-intelligence-scan", () => runSocialScan(env)],
      ["multi-source-discovery", () => runMultiSourceDiscovery(env)],
      ["direct-pool-discovery", () => runDirectPoolDiscovery(env)],
      ["pool-ohlcv-collection", () => collectPoolOhlcv(env)],
      ["historical-feature-reconstruction", () => HistoricalFeatureReconstructionService.reconstruct(env.DB, { limit: 25 })],
      ["pending-alert-dispatch", () => dispatchPendingAlerts(env)],
    ];
    const jobs = candidates.filter(([name]) => selected.has(name));
    ctx.waitUntil(Promise.allSettled(jobs.map(([name, task]) => runScheduledTask(env, name, task))));
  },
};
