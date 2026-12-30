export interface PumpPortalMarketEstimate {
  priceSol: number | null;
  priceUsd: number | null;
  marketCapSol: number | null;
  marketCapUsd: number | null;
  virtualSolReserve: number | null;
  virtualTokenReserve: number | null;
  solUsdPrice: number | null;
}

const positive = (value: unknown): number | null => {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : null;
};

/**
 * Convert PumpPortal's bonding-curve observation into a clearly labelled
 * market estimate. Virtual reserves and market cap are not LP depth or proof
 * that a buy/sell route can execute.
 */
export function derivePumpPortalMarketEstimate(
  event: Record<string, unknown>,
  solUsdPrice: number | null,
): PumpPortalMarketEstimate {
  const virtualSolReserve = positive(event.vSolInBondingCurve);
  const virtualTokenReserve = positive(event.vTokensInBondingCurve);
  const suppliedMarketCapSol = positive(event.marketCapSol);
  const priceSol = virtualSolReserve && virtualTokenReserve
    ? virtualSolReserve / virtualTokenReserve
    : suppliedMarketCapSol ? suppliedMarketCapSol / 1_000_000_000 : null;
  const marketCapSol = suppliedMarketCapSol
    ?? (priceSol ? priceSol * 1_000_000_000 : null);
  const solUsd = positive(solUsdPrice);
  const priceUsd = priceSol && solUsd ? priceSol * solUsd : null;
  const marketCapUsd = marketCapSol && solUsd ? marketCapSol * solUsd : null;
  return {
    priceSol,
    priceUsd: priceUsd && Number.isFinite(priceUsd) ? priceUsd : null,
    marketCapSol,
    marketCapUsd: marketCapUsd && Number.isFinite(marketCapUsd) ? marketCapUsd : null,
    virtualSolReserve,
    virtualTokenReserve,
    solUsdPrice: solUsd,
  };
}


/** Stable source-only evidence. USD conversion is intentionally excluded because SOL/USD changes between retries. */
export function buildPumpPortalSourceEvidence(
  event: Record<string, unknown>,
  estimate: PumpPortalMarketEstimate,
): Record<string, unknown> {
  return {
    source: "pumpportal_bonding_curve",
    mint: typeof event.mint === "string" ? event.mint : null,
    signature: typeof event.signature === "string" ? event.signature : null,
    bondingCurveKey: typeof event.bondingCurveKey === "string" ? event.bondingCurveKey : null,
    marketCapSol: estimate.marketCapSol,
    priceSol: estimate.priceSol,
    virtualSolReserve: estimate.virtualSolReserve,
    virtualTokenReserve: estimate.virtualTokenReserve,
    note: "PumpPortal virtual bonding-curve source observation; not withdrawable liquidity or an executable route.",
  };
}
