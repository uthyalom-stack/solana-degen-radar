import type { Env } from "../types.ts";
import type { CreatorLaunchOutcome, CreatorProfile, CreatorResolution, WalletHolderRecord, WalletRelationship, WalletReputationCategory } from "@radar/shared";

const now = () => new Date().toISOString();
const id = () => crypto.randomUUID();

export class WalletIntelligenceEngine {
  /** Persist one wallet/token activity using the migrated tx_signature column and a deterministic ID. */
  static async recordWalletActivity(
    db: D1Database,
    input: {
      walletAddress: string;
      mint: string;
      activityType: string;
      signature: string;
      observedAt: string;
      amountTokens?: number | null;
      amountUsd?: number | null;
    },
  ): Promise<boolean> {
    const activityId = `wa:${input.signature}:${input.walletAddress}:${input.mint}`;
    const result = await db.prepare(
      `INSERT OR IGNORE INTO wallet_activities
       (id,wallet_address,mint,activity_type,amount_tokens,amount_usd,tx_signature,observed_at)
       VALUES (?,?,?,?,?,?,?,?)`,
    ).bind(
      activityId,
      input.walletAddress,
      input.mint,
      input.activityType,
      input.amountTokens ?? null,
      input.amountUsd ?? null,
      input.signature,
      input.observedAt,
    ).run();
    return Number(result.meta?.changes || 0) > 0;
  }

  /**
   * Record or update creator profile based on on-chain launch observation
   */
  static async recordCreatorLaunch(
    db: D1Database,
    creatorAddress: string,
    mint: string,
    launchLiquidityUsd = 0,
    peakMarketCapUsd = 0
  ): Promise<CreatorProfile> {
    const existing = await db
      .prepare("SELECT * FROM creators WHERE address = ?")
      .bind(creatorAddress)
      .first<any>();
    if (!existing) {
      await db.prepare(
        `INSERT OR IGNORE INTO creators
          (address, first_seen_at, total_tokens_created, rug_count, successful_tokens, reputation_status, reputation_score, evidence_json, updated_at)
         VALUES (?, ?, 0, 0, 0, 'unknown', 50, '{}', ?)`,
      ).bind(creatorAddress, now(), now()).run();
    }
    const association = await db
      .prepare("SELECT launch_liquidity_usd, peak_market_cap_usd FROM creator_tokens WHERE creator_address=? AND mint=?")
      .bind(creatorAddress, mint)
      .first<any>();

    const observedCountRow = await db
      .prepare("SELECT COUNT(*) AS n FROM creator_tokens WHERE creator_address=?")
      .bind(creatorAddress)
      .first<any>();
    const observedBefore = Number(observedCountRow?.n || 0);

    if (association) {
      await db
        .prepare(
          `UPDATE creator_tokens
           SET launch_liquidity_usd=COALESCE(?,launch_liquidity_usd),
               peak_market_cap_usd=MAX(COALESCE(peak_market_cap_usd,0), COALESCE(?,0)),
               is_active=1
           WHERE creator_address=? AND mint=?`,
        )
        .bind(launchLiquidityUsd || null, peakMarketCapUsd || null, creatorAddress, mint)
        .run();
    } else {
      await db
        .prepare(
          `INSERT OR IGNORE INTO creator_tokens (creator_address, mint, created_at, launch_liquidity_usd, peak_market_cap_usd, is_active)
           VALUES (?, ?, ?, ?, ?, 1)`,
        )
        .bind(creatorAddress, mint, now(), launchLiquidityUsd, peakMarketCapUsd)
        .run();
    }

    const firstSeen = existing?.first_seen_at || now();
    const totalCreated = observedBefore + (association ? 0 : 1);
    const rugCount = existing?.rug_count || 0;
    const successful = existing?.successful_tokens || 0;
    const repStatus: WalletReputationCategory = totalCreated >= 2
      ? (rugCount > 0 ? "suspicious" : successful >= 2 ? "established" : "insufficient")
      : "unknown";
    const repScore = totalCreated >= 2
      ? Math.max(0, Math.min(100, 50 - rugCount * 30 + successful * 15))
      : 50;

    const evidence = {
      historyNotes: [
        `Observed mint ${mint.slice(0, 8)}... at ${now()}`,
        `Observed launches attributed to this address: ${totalCreated}`,
      ],
      previousMints: [mint],
    };

    await db
      .prepare(
        `INSERT INTO creators (address, first_seen_at, total_tokens_created, rug_count, successful_tokens, reputation_status, reputation_score, evidence_json, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(address) DO UPDATE SET
           total_tokens_created = excluded.total_tokens_created,
           reputation_status = excluded.reputation_status,
           reputation_score = excluded.reputation_score,
           updated_at = excluded.updated_at`,
      )
      .bind(creatorAddress, firstSeen, totalCreated, rugCount, successful, repStatus, repScore, JSON.stringify(evidence), now())
      .run();

    return {
      address: creatorAddress,
      firstSeenAt: firstSeen,
      totalTokensCreated: totalCreated,
      rugCount,
      successfulTokens: successful,
      reputationStatus: repStatus,
      reputationScore: repScore,
      evidence,
    };
  }

  /**
   * Retrieve full Creator Profile including observed launches, outcomes and the
   * on-chain creator-resolution evidence. Outcome labels remain unknown when
   * the radar has not observed the token after launch.
   */
  static async getCreatorProfile(db: D1Database, creatorAddress: string): Promise<CreatorProfile | null> {
    const creator = await db
      .prepare("SELECT * FROM creators WHERE address = ?")
      .bind(creatorAddress)
      .first<any>();

    if (!creator) return null;

    const tokens = await db
      .prepare(
        `SELECT ct.*, t.symbol, t.name, t.first_seen_at, t.creator_resolution_json,
           s.price_usd, s.liquidity_usd, s.market_cap_usd, s.observed_at,
           (SELECT MAX(x.liquidity_usd) FROM token_snapshots x WHERE x.mint = ct.mint) AS peak_liquidity_usd,
           (SELECT MAX(x.market_cap_usd) FROM token_snapshots x WHERE x.mint = ct.mint) AS peak_market_cap_usd_live,
           r.risk_score, r.flags_json
         FROM creator_tokens ct
         JOIN tokens t ON t.mint = ct.mint
         LEFT JOIN token_snapshots s ON s.id = (SELECT id FROM token_snapshots x WHERE x.mint = ct.mint ORDER BY observed_at DESC LIMIT 1)
         LEFT JOIN risk_assessments r ON r.id = (SELECT id FROM risk_assessments y WHERE y.mint = ct.mint ORDER BY assessed_at DESC LIMIT 1)
         WHERE ct.creator_address = ?`,
      )
      .bind(creatorAddress)
      .all<any>();

    let evidence: any = {};
    try {
      evidence = JSON.parse(creator.evidence_json || "{}");
    } catch {
      evidence = {};
    }
    if (!Array.isArray(evidence.historyNotes)) evidence.historyNotes = [];
    if (!Array.isArray(evidence.previousMints)) evidence.previousMints = [];

    const launchOutcomes: CreatorLaunchOutcome[] = [];
    let resolution: CreatorResolution | null = null;

    for (const row of tokens.results || []) {
      if (!resolution && row.creator_resolution_json) {
        try { resolution = JSON.parse(row.creator_resolution_json) as CreatorResolution; } catch { resolution = null; }
      }
      let flags: string[] = [];
      try { flags = JSON.parse(row.flags_json || "[]"); } catch { flags = []; }
      const currentLiquidity = row.liquidity_usd == null ? null : Number(row.liquidity_usd);
      const peakLiquidity = row.peak_liquidity_usd == null ? null : Number(row.peak_liquidity_usd);
      const currentMarketCap = row.market_cap_usd == null ? null : Number(row.market_cap_usd);
      const peakMarketCap = row.peak_market_cap_usd_live == null ? null : Number(row.peak_market_cap_usd_live);
      const ageHours = row.first_seen_at ? Math.max(0, (Date.now() - Date.parse(row.first_seen_at)) / 3_600_000) : null;
      const observationAgeHours = row.observed_at ? (Date.now() - Date.parse(row.observed_at)) / 3_600_000 : null;

      let status: CreatorLaunchOutcome["status"] = "unknown";
      let statusBasis = "No post-launch market observation is recorded; outcome remains unknown.";
      const suspiciousFlag = flags.find(flag => /honeypot|transfer hook|non-transferable|permanent delegate|liquidity removed/i.test(flag));
      if (suspiciousFlag) {
        status = "suspicious";
        statusBasis = `Observed risk evidence: ${suspiciousFlag}`;
      } else if (currentLiquidity != null) {
        if (currentLiquidity < 2_000 && (peakLiquidity ?? 0) >= 5_000) {
          status = "collapsed";
          statusBasis = `Current liquidity $${currentLiquidity.toFixed(0)} is below $2,000 after a peak of $${(peakLiquidity ?? 0).toFixed(0)}.`;
        } else if (observationAgeHours != null && observationAgeHours > 24 && currentLiquidity < 2_000) {
          status = "abandoned";
          statusBasis = `No observation for ${observationAgeHours.toFixed(1)}h and liquidity below $2,000.`;
        } else if (peakLiquidity != null && peakLiquidity >= 50_000 && currentLiquidity >= peakLiquidity * 0.5 && (peakMarketCap ?? 0) >= 1_000_000) {
          status = "exceptional";
          statusBasis = `Peak liquidity $${peakLiquidity.toFixed(0)} and peak market cap $${(peakMarketCap ?? 0).toFixed(0)}; current liquidity retains at least half of peak.`;
        } else if (currentLiquidity >= 5_000) {
          status = "active";
          statusBasis = `Current liquidity $${currentLiquidity.toFixed(0)} is above $5,000.`;
        }
      }
      launchOutcomes.push({
        mint: row.mint,
        symbol: row.symbol || null,
        name: row.name || null,
        firstSeenAt: row.first_seen_at,
        observedAt: row.observed_at || null,
        currentLiquidityUsd: currentLiquidity,
        peakLiquidityUsd: peakLiquidity,
        currentMarketCapUsd: currentMarketCap,
        peakMarketCapUsd: peakMarketCap,
        ageHours: ageHours == null ? null : Number(ageHours.toFixed(2)),
        status,
        statusBasis,
        evidence: { riskScore: row.risk_score, flags },
      });

      await db
        .prepare(
          `INSERT INTO creator_launch_outcomes
            (id, creator_address, mint, status, status_basis, current_liquidity_usd, peak_liquidity_usd,
             current_market_cap_usd, peak_market_cap_usd, age_hours, evidence_json, computed_at)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?)
           ON CONFLICT(creator_address, mint) DO UPDATE SET
             status=excluded.status, status_basis=excluded.status_basis,
             current_liquidity_usd=excluded.current_liquidity_usd,
             peak_liquidity_usd=excluded.peak_liquidity_usd,
             current_market_cap_usd=excluded.current_market_cap_usd,
             peak_market_cap_usd=excluded.peak_market_cap_usd,
             age_hours=excluded.age_hours, evidence_json=excluded.evidence_json,
             computed_at=excluded.computed_at`,
        )
        .bind(
          id(), creatorAddress, row.mint, status, statusBasis, currentLiquidity, peakLiquidity,
          currentMarketCap, peakMarketCap, ageHours, JSON.stringify({ riskScore: row.risk_score, flags }), now(),
        )
        .run();
    }

    const observed = launchOutcomes.filter(item => item.status !== "unknown");
    const exceptional = observed.filter(item => item.status === "exceptional").length;
    const active = observed.filter(item => item.status === "active").length;
    const collapsed = observed.filter(item => item.status === "collapsed" || item.status === "abandoned").length;
    const suspicious = observed.filter(item => item.status === "suspicious").length;

    let reputationScore = 50;
    let reputationStatus: WalletReputationCategory = "insufficient";
    if (!observed.length) {
      reputationStatus = "unknown";
    } else {
      reputationScore = Math.max(0, Math.min(100, 50 + exceptional * 12 + active * 4 - collapsed * 8 - suspicious * 25));
      reputationStatus = suspicious > 0 ? "suspicious" : (exceptional + active >= 2 && collapsed === 0) ? "established" : "insufficient";
    }

    const totalObserved = launchOutcomes.length;
    await db.prepare(
      `UPDATE creators SET total_tokens_created=?, rug_count=?, successful_tokens=?,
         reputation_status=?, reputation_score=?, evidence_json=?, updated_at=? WHERE address=?`,
    ).bind(
      totalObserved,
      suspicious,
      exceptional + active,
      reputationStatus,
      reputationScore,
      JSON.stringify({
        ...evidence,
        launchOutcomes,
        outcomeBasis: "Status uses observed snapshots only; an unobserved token is never labelled a rug.",
        collapsed,
        suspicious,
      }),
      now(),
      creatorAddress,
    ).run();

    return {
      address: creator.address,
      firstSeenAt: creator.first_seen_at,
      totalTokensCreated: totalObserved,
      rugCount: suspicious,
      successfulTokens: exceptional + active,
      reputationStatus,
      reputationScore,
      evidence: {
        ...evidence,
        launchOutcomes,
      },
      resolution,
    };
  }

  /**
   * Save top holder snapshot and track concentration over time
   */
  static async recordHolderSnapshot(
    db: D1Database,
    mint: string,
    holders: Array<{ address: string; amount: string; uiAmount: number }>,
    totalSupply: number,
    creatorAddress?: string
  ): Promise<{
    top10Percent: number;
    top20Percent: number;
    holderList: WalletHolderRecord[];
  }> {
    if (!holders.length || totalSupply <= 0) {
      return { top10Percent: 0, top20Percent: 0, holderList: [] };
    }

    // Filter and classify known pool and burn addresses
    const KNOWN_POOLS_AND_BURNS = new Set([
      "11111111111111111111111111111111", // Burn address
      "5Q544fKrFoe6tsEbD7S8EmxGTJYAKtTVhAW5Q5pge4j1", // Raydium Authority V4
      "675kPX9MHTjS2zt1qfr1NYHuzeLXfQM9H24wFSUt1Mp8", // Raydium AMM
      "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA", // Token Program
      "srmqPvymJeFKQ4zGQed1GFppgkRHL9kaELCbyksJtPX", // OpenBook
    ]);

    const holderList: WalletHolderRecord[] = holders.map(h => {
      const amt = Number(h.amount) || 0;
      const pct = Math.min(100, Math.max(0, (amt / totalSupply) * 100));
      const isPoolOrVault = KNOWN_POOLS_AND_BURNS.has(h.address);
      const isCreator = Boolean(creatorAddress && h.address === creatorAddress);

      return {
        address: h.address,
        pct: Number(pct.toFixed(2)),
        amount: amt,
        isPoolOrVault,
        isCreator,
      };
    });

    // Calculate Top 10 excluding known LP pools/burn addresses for real whale concentration
    const beneficialHolders = holderList.filter(h => !h.isPoolOrVault);
    const top10Sum = beneficialHolders.slice(0, 10).reduce((acc, curr) => acc + curr.pct, 0);
    const top20Sum = beneficialHolders.slice(0, 20).reduce((acc, curr) => acc + curr.pct, 0);

    const snapshotId = id();
    const observed = now();

    await db
      .prepare(
        `INSERT INTO holder_snapshots (id, mint, observed_at, total_holders, top10_percent, top20_percent, top_holders_json)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        snapshotId,
        mint,
        observed,
        holders.length,
        Number(top10Sum.toFixed(2)),
        Number(top20Sum.toFixed(2)),
        JSON.stringify(holderList.slice(0, 20))
      )
      .run();

    // Upsert individual wallets in wallets table
    for (const h of holderList.slice(0, 10)) {
      await db
        .prepare(
          `INSERT INTO wallets (address, first_seen_at, last_active_at, reputation_category, reputation_score)
           VALUES (?, ?, ?, 'unknown', 50)
           ON CONFLICT(address) DO UPDATE SET last_active_at = excluded.last_active_at`
        )
        .bind(h.address, observed, observed)
        .run();
    }

    return {
      top10Percent: Number(top10Sum.toFixed(2)),
      top20Percent: Number(top20Sum.toFixed(2)),
      holderList,
    };
  }

  /**
   * Cross-token wallet query:
   * "This wallet is holding or buying this token. What other tokens has it been involved in, and what happened to those tokens?"
   */
  static async getWalletCrossTokenHistory(
    db: D1Database, walletAddress: string, options: { limit?: number; offset?: number } = {},
  ): Promise<{
    wallet: any;
    tokensInvolved: Array<{ mint: string; symbol: string; name: string; activityType: string; observedAt: string; currentPriceUsd?: number; liquidityUsd?: number; riskScore?: number; isRuggedOrCollapsed: boolean; launchOutcome?: string; outcomeBasis?: string }>;
    relationships: WalletRelationship[];
    tokenTransfers: Array<{ mint: string; signature: string; rawDelta: string; decimals: number; uiDelta: number; direction: string; observedAt: string; slot?: number; provider: string }>;
    nativeTransfers: Array<{ signature: string; counterparty: string; lamports: string; direction: string; observedAt: string; slot?: number; lamportsExact: boolean }>;
    pagination: { limit: number; offset: number; returned: number; hasMore: boolean; nextOffset: number | null };
    coverage: { activityRows: number; holderSnapshotRows: number; creatorLaunchRows: number; tokenTransferRows: number; nativeTransferRows: number; note: string };
  }> {
    const limit = Math.max(1, Math.min(100, Math.trunc(options.limit ?? 25)));
    const offset = Math.max(0, Math.min(100_000, Math.trunc(options.offset ?? 0)));
    const wallet = await db.prepare("SELECT * FROM wallets WHERE address = ?").bind(walletAddress).first<any>();
    const rows = await db.prepare(
      "SELECT * FROM (" +
      " SELECT wa.id AS evidence_id, wa.mint, wa.activity_type, wa.observed_at, t.symbol, t.name, s.price_usd, s.liquidity_usd, r.risk_score, NULL AS launch_outcome, NULL AS outcome_basis " +
      " FROM wallet_activities wa JOIN tokens t ON t.mint=wa.mint " +
      " LEFT JOIN token_snapshots s ON s.id=(SELECT x.id FROM token_snapshots x WHERE x.mint=wa.mint AND x.observed_at<=wa.observed_at ORDER BY x.observed_at DESC, x.id DESC LIMIT 1) " +
      " LEFT JOIN risk_assessments r ON r.id=(SELECT y.id FROM risk_assessments y WHERE y.mint=wa.mint AND y.assessed_at<=wa.observed_at ORDER BY y.assessed_at DESC, y.id DESC LIMIT 1) WHERE wa.wallet_address=? " +
      " UNION ALL " +
      " SELECT hs.id AS evidence_id, hs.mint, 'large_holder' AS activity_type, hs.observed_at, t.symbol, t.name, s.price_usd, s.liquidity_usd, r.risk_score, NULL AS launch_outcome, NULL AS outcome_basis " +
      " FROM holder_snapshots hs JOIN tokens t ON t.mint=hs.mint " +
      " LEFT JOIN token_snapshots s ON s.id=(SELECT x.id FROM token_snapshots x WHERE x.mint=hs.mint AND x.observed_at<=hs.observed_at ORDER BY x.observed_at DESC, x.id DESC LIMIT 1) " +
      " LEFT JOIN risk_assessments r ON r.id=(SELECT y.id FROM risk_assessments y WHERE y.mint=hs.mint AND y.assessed_at<=hs.observed_at ORDER BY y.assessed_at DESC, y.id DESC LIMIT 1) " +
      " WHERE EXISTS (SELECT 1 FROM json_each(hs.top_holders_json) AS holder WHERE json_extract(holder.value,'$.address')=?) " +
      " UNION ALL " +
      " SELECT ct.creator_address || ':' || ct.mint AS evidence_id, ct.mint, 'creator_launch' AS activity_type, ct.created_at AS observed_at, t.symbol, t.name, s.price_usd, s.liquidity_usd, r.risk_score, o.status AS launch_outcome, o.status_basis AS outcome_basis " +
      " FROM creator_tokens ct JOIN tokens t ON t.mint=ct.mint " +
      " LEFT JOIN token_snapshots s ON s.id=(SELECT x.id FROM token_snapshots x WHERE x.mint=ct.mint AND x.observed_at<=ct.created_at ORDER BY x.observed_at DESC, x.id DESC LIMIT 1) " +
      " LEFT JOIN risk_assessments r ON r.id=(SELECT y.id FROM risk_assessments y WHERE y.mint=ct.mint AND y.assessed_at<=ct.created_at ORDER BY y.assessed_at DESC, y.id DESC LIMIT 1) " +
      " LEFT JOIN creator_launch_outcomes o ON o.mint=ct.mint AND o.creator_address=ct.creator_address WHERE ct.creator_address=? " +
      ") ORDER BY observed_at DESC, mint ASC, activity_type ASC, evidence_id ASC LIMIT ? OFFSET ?"
    ).bind(walletAddress, walletAddress, walletAddress, limit + 1, offset).all<any>();
    const fetched = rows.results || [];
    const hasMore = fetched.length > limit;
    const tokensInvolved = fetched.slice(0, limit).map(row => ({
      mint: row.mint, symbol: row.symbol || "UNKNOWN", name: row.name || "Unknown",
      activityType: row.activity_type, observedAt: row.observed_at,
      currentPriceUsd: row.price_usd == null ? undefined : Number(row.price_usd),
      liquidityUsd: row.liquidity_usd == null ? undefined : Number(row.liquidity_usd),
      riskScore: row.risk_score == null ? undefined : Number(row.risk_score),
      isRuggedOrCollapsed: ["suspicious", "collapsed", "abandoned"].includes(String(row.launch_outcome || "")),
      launchOutcome: row.launch_outcome || undefined, outcomeBasis: row.outcome_basis || undefined,
    }));
    const [tokenTransferRows, nativeTransferRows, relRows] = await Promise.all([
      db.prepare(
        "SELECT mint,tx_signature,slot,raw_delta,decimals,ui_delta,direction,observed_at,provider FROM wallet_token_transfer_observations WHERE wallet_address=? ORDER BY observed_at DESC,tx_signature DESC LIMIT 50",
      ).bind(walletAddress).all<any>(),
      db.prepare(
        "SELECT tx_signature,slot,counterparty,lamports,direction,observed_at,evidence_json FROM wallet_native_transfer_observations WHERE wallet_address=? ORDER BY observed_at DESC,tx_signature DESC LIMIT 50",
      ).bind(walletAddress).all<any>(),
      db.prepare("SELECT * FROM wallet_relationships WHERE wallet_a=? OR wallet_b=? ORDER BY confidence_score DESC, wallet_a ASC, wallet_b ASC LIMIT 100").bind(walletAddress, walletAddress).all<any>(),
    ]);
    const tokenTransfers = (tokenTransferRows.results || []).map(row => ({
      mint: row.mint, signature: row.tx_signature, slot: row.slot ?? undefined,
      rawDelta: row.raw_delta, decimals: Number(row.decimals), uiDelta: Number(row.ui_delta),
      direction: row.direction, observedAt: row.observed_at, provider: row.provider,
    }));
    const nativeTransfers = (nativeTransferRows.results || []).map(row => {
      let evidence: any = {}; try { evidence = JSON.parse(row.evidence_json || "{}"); } catch { evidence = {}; }
      return {
        signature: row.tx_signature, slot: row.slot ?? undefined, counterparty: row.counterparty,
        lamports: row.lamports, direction: row.direction, observedAt: row.observed_at,
        lamportsExact: Boolean(evidence.lamportsExact),
      };
    });
    const relationships: WalletRelationship[] = (relRows.results || []).map(r => {
      let ev: any = {}; try { ev = JSON.parse(r.evidence_json); } catch { ev = {}; }
      const conf = Number(r.confidence_score) || 50;
      const category = r.relationship_type === "shared_funding" ? "Confirmed" : conf >= 70 ? "Strong inference" : conf >= 40 ? "Weak indicator" : "Unknown";
      return { walletA: r.wallet_a, walletB: r.wallet_b, relationshipType: r.relationship_type, confidenceScore: conf, category, evidence: ev };
    });
    const counts = await db.prepare(
      "SELECT (SELECT COUNT(*) FROM wallet_activities WHERE wallet_address=?) AS activity_rows, (SELECT COUNT(*) FROM holder_snapshots hs WHERE EXISTS (SELECT 1 FROM json_each(hs.top_holders_json) AS holder WHERE json_extract(holder.value,'$.address')=?)) AS holder_snapshot_rows, (SELECT COUNT(*) FROM creator_tokens WHERE creator_address=?) AS creator_launch_rows, (SELECT COUNT(*) FROM wallet_token_transfer_observations WHERE wallet_address=?) AS token_transfer_rows, (SELECT COUNT(*) FROM wallet_native_transfer_observations WHERE wallet_address=?) AS native_transfer_rows",
    ).bind(walletAddress, walletAddress, walletAddress, walletAddress, walletAddress).first<any>();
    return {
      wallet: wallet || { address: walletAddress, reputation_category: "unknown", reputation_score: 50 },
      tokensInvolved, relationships, tokenTransfers, nativeTransfers,
      pagination: { limit, offset, returned: tokensInvolved.length, hasMore, nextOffset: hasMore ? offset + limit : null },
      coverage: {
        activityRows: Number(counts?.activity_rows || 0),
        holderSnapshotRows: Number(counts?.holder_snapshot_rows || 0),
        creatorLaunchRows: Number(counts?.creator_launch_rows || 0),
        tokenTransferRows: Number(counts?.token_transfer_rows || 0),
        nativeTransferRows: Number(counts?.native_transfer_rows || 0),
        note: "Counts describe retained database records, not complete on-chain history. SPL values are net owner+mint transaction balance changes; native transfers include only parsed System Program transfers. Missing records must not be interpreted as no activity.",
      },
    };
  }
  /**
   * Identify wallet clusters based on shared funding or co-investing in multiple tokens
   */
  static async detectWalletClusters(db: D1Database, mint: string): Promise<WalletRelationship[]> {
    const holders = await db
      .prepare("SELECT top_holders_json FROM holder_snapshots WHERE mint = ? ORDER BY observed_at DESC LIMIT 1")
      .bind(mint)
      .first<any>();

    if (!holders) return [];

    let list: WalletHolderRecord[] = [];
    try {
      list = JSON.parse(holders.top_holders_json || "[]");
    } catch {
      list = [];
    }

    const clusters: WalletRelationship[] = [];
    const nonPoolHolders = list.filter(h => !h.isPoolOrVault).slice(0, 8);

    for (let i = 0; i < nonPoolHolders.length; i++) {
      for (let j = i + 1; j < nonPoolHolders.length; j++) {
        const wA = nonPoolHolders[i].address;
        const wB = nonPoolHolders[j].address;

        // 1. Check for verified shared funding (e.g. funded_by:<funder> matching)
        const commonFunder = await db
          .prepare(
            `SELECT a1.activity_type as funder
             FROM wallet_activities a1
             JOIN wallet_activities a2 ON a1.activity_type = a2.activity_type
             WHERE a1.wallet_address = ? AND a2.wallet_address = ?
               AND a1.activity_type LIKE 'funded_by:%'
             LIMIT 1`
          )
          .bind(wA, wB)
          .first<any>();

        const sharedFunder = commonFunder?.funder ? commonFunder.funder.replace('funded_by:', '') : null;
        const sharedTxs = sharedFunder ? 1 : 0;

        // 2. Check if both wallets appear in snapshots of other tokens (inferred co-holding)
        const sharedTokens = await db
          .prepare(
            `SELECT COUNT(DISTINCT hs.mint) as count FROM holder_snapshots hs
             WHERE EXISTS (SELECT 1 FROM json_each(hs.top_holders_json) AS holder WHERE json_extract(holder.value,'$.address')=?)
               AND EXISTS (SELECT 1 FROM json_each(hs.top_holders_json) AS holder WHERE json_extract(holder.value,'$.address')=?)`
          )
          .bind(wA, wB)
          .first<any>();

        const coHoldCount = Number(sharedTokens?.count) || 0;

        if (sharedTxs > 0 || coHoldCount >= 2) {
          // Shared funding transaction is confirmed evidence (higher confidence), co-holding is inferred
          const isConfirmed = sharedTxs > 0;
          const confidence = isConfirmed
            ? Math.min(98, 75 + sharedTxs * 10)
            : Math.min(85, 30 + coHoldCount * 15);

          const category = isConfirmed
            ? "Confirmed"
            : confidence >= 70
            ? "Strong inference"
            : confidence >= 40
            ? "Weak indicator"
            : "Unknown";

          const rel: WalletRelationship = {
            walletA: wA,
            walletB: wB,
            relationshipType: isConfirmed ? "shared_funding" : "coordinated_buy",
            confidenceScore: confidence,
            category,
            evidence: {
              commonTxsCount: sharedTxs || coHoldCount,
              confirmedSharedFunding: isConfirmed,
              description: isConfirmed
                ? `[Confirmed] Verified shared funder (${sharedFunder}) via on-chain transaction flow`
                : `[${category}] Wallets co-hold top positions across ${coHoldCount} distinct Solana tokens`,
            },
          };
          clusters.push(rel);

          await db
            .prepare(
              `INSERT OR REPLACE INTO wallet_relationships (id, wallet_a, wallet_b, relationship_type, confidence_score, evidence_json)
               VALUES (?, ?, ?, ?, ?, ?)`
            )
            .bind(id(), wA, wB, rel.relationshipType, rel.confidenceScore, JSON.stringify(rel.evidence))
            .run();
        }
      }
    }

    return clusters;
  }
}
