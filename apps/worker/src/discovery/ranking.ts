import type { Pair } from "../types.ts";

export interface DiscoveryRank {
  score: number;
  coverage: number;
  factors: Record<string, number | null>;
}

const finitePositive = (value: unknown): number | null => {
  const n = Number(value);
  return value == null || value === "" || !Number.isFinite(n) || n <= 0 ? null : n;
};
const clamp = (value: number, min = 0, max = 100) => Math.max(min, Math.min(max, value));

/**
 * Rank research candidates from observed evidence. Market cap is deliberately
 * a modest component, not an eligibility threshold or a stand-alone signal.
 * Missing inputs are excluded and coverage is returned separately.
 */
export function scoreDiscoveryPair(pair: Pair, nowMs = Date.now(), sourceCount = 0, narrativeScore: number | null = null): DiscoveryRank {
  const marketCap = finitePositive(pair.marketCap);
  const liquidity = finitePositive(pair.liquidity?.usd);
  const volume1h = finitePositive(pair.volume?.h1);
  const buysValue = pair.txns?.h1?.buys;
  const sellsValue = pair.txns?.h1?.sells;
  const buys = buysValue == null || !Number.isFinite(Number(buysValue)) ? null : Number(buysValue);
  const sells = sellsValue == null || !Number.isFinite(Number(sellsValue)) ? null : Number(sellsValue);
  const priceChange = pair.priceChange?.h1;
  const change = priceChange == null || !Number.isFinite(Number(priceChange)) ? null : Number(priceChange);
  const createdAt = Number(pair.pairCreatedAt);
  const ageHours = Number.isFinite(createdAt) && createdAt > 0 ? Math.max(0, (nowMs - createdAt) / 3_600_000) : null;

  const factors: Record<string, number | null> = {
    earlyMarketCap: marketCap == null ? null : clamp(100 - Math.log10(Math.max(1, marketCap)) * 10),
    launchFreshness: ageHours == null ? null : clamp(100 - ageHours * (100 / 72)),
    volumeToLiquidity: volume1h == null || liquidity == null ? null : clamp((volume1h / liquidity) * 50),
    buyPressure: buys == null || sells == null || buys + sells <= 0 ? null : clamp((buys / (buys + sells)) * 100),
    liquidityDepth: liquidity == null ? null : clamp(Math.log10(Math.max(1, liquidity)) * 16.67),
    priceMomentum: change == null ? null : clamp(50 + change * 2),
    sourceConvergence: sourceCount > 0 ? clamp((sourceCount / 4) * 100) : null,
    narrativePotential: narrativeScore == null || !Number.isFinite(narrativeScore) ? null : clamp(narrativeScore),
  };
  const weights: Record<string, number> = {
    earlyMarketCap: 0.10,
    launchFreshness: 0.15,
    volumeToLiquidity: 0.15,
    buyPressure: 0.12,
    liquidityDepth: 0.10,
    priceMomentum: 0.13,
    sourceConvergence: 0.10,
    narrativePotential: 0.15,
  };
  let weighted = 0;
  let availableWeight = 0;
  for (const [key, value] of Object.entries(factors)) {
    if (value == null) continue;
    weighted += value * weights[key];
    availableWeight += weights[key];
  }
  return {
    score: availableWeight > 0 ? Math.round((weighted / availableWeight) * 100) / 100 : 0,
    coverage: Math.round(availableWeight * 100),
    factors,
  };
}

export function rankDiscoveryPairs(pairs: Pair[], limit = 30, nowMs = Date.now(), sourceCounts: Map<string, number> = new Map(), narrativeScores: Map<string, number> = new Map()): Array<Pair & { discoveryRank: DiscoveryRank }> {
  return pairs
    .map(pair => ({ ...pair, discoveryRank: scoreDiscoveryPair(pair, nowMs, sourceCounts.get(String(pair.baseToken?.address || "")) || 0, narrativeScores.get(String(pair.baseToken?.address || "")) ?? null) }))
    .sort((a, b) => b.discoveryRank.score - a.discoveryRank.score
      || b.discoveryRank.coverage - a.discoveryRank.coverage
      || (finitePositive(b.liquidity?.usd) ?? 0) - (finitePositive(a.liquidity?.usd) ?? 0))
    .slice(0, Math.max(1, Math.min(100, Math.floor(limit))));
}
