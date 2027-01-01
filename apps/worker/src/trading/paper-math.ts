export interface PaperBuyExecution {
  referencePriceUsd: number;
  fillPriceUsd: number;
  quantity: number;
  notionalUsd: number;
  feeUsd: number;
  slippageBps: number;
}

export interface PaperSellExecution {
  referencePriceUsd: number;
  fillPriceUsd: number;
  soldQuantity: number;
  remainingQuantity: number;
  allocatedCostBasisUsd: number;
  grossProceedsUsd: number;
  feeUsd: number;
  netProceedsUsd: number;
  realizedPnlUsd: number;
  slippageBps: number;
  isFullExit: boolean;
}

function finitePositive(value: number, label: string): number {
  if (!Number.isFinite(value) || value <= 0) throw new Error(`${label} must be a positive finite number`);
  return value;
}

function boundedBps(value: number, label: string, maximum = 5_000): number {
  if (!Number.isFinite(value) || value < 0 || value > maximum) {
    throw new Error(`${label} must be between 0 and ${maximum} basis points`);
  }
  return value;
}

function effectiveSlippageBps(requestedBps: number, notionalUsd: number, liquidityUsd: number): number {
  const requested = boundedBps(requestedBps, "Slippage");
  const notional = finitePositive(notionalUsd, "Trade notional");
  const liquidity = finitePositive(liquidityUsd, "Pool liquidity");
  const estimatedImpactBps = Math.ceil(Math.sqrt(notional / liquidity) * 10_000);
  return Math.max(10, Math.min(5_000, requested + estimatedImpactBps));
}

export function calculatePaperBuyExecution(input: {
  notionalUsd: number;
  referencePriceUsd: number;
  liquidityUsd: number;
  slippageBps: number;
  feeBps: number;
}): PaperBuyExecution {
  const notionalUsd = finitePositive(input.notionalUsd, "USD amount");
  const referencePriceUsd = finitePositive(input.referencePriceUsd, "Reference price");
  const feeBps = boundedBps(input.feeBps, "Paper fee", 500);
  const slippageBps = effectiveSlippageBps(input.slippageBps, notionalUsd, input.liquidityUsd);
  const feeUsd = notionalUsd * feeBps / 10_000;
  const fillPriceUsd = referencePriceUsd * (1 + slippageBps / 10_000);
  const quantity = (notionalUsd - feeUsd) / fillPriceUsd;
  if (!Number.isFinite(quantity) || quantity <= 0) throw new Error("Paper buy produced an invalid token quantity");
  return { referencePriceUsd, fillPriceUsd, quantity, notionalUsd, feeUsd, slippageBps };
}

export function calculatePaperSellExecution(input: {
  quantity: number;
  entryValueUsd: number;
  referencePriceUsd: number;
  liquidityUsd: number;
  slippageBps: number;
  feeBps: number;
  portion: number;
}): PaperSellExecution {
  const quantity = finitePositive(input.quantity, "Position quantity");
  const entryValueUsd = finitePositive(input.entryValueUsd, "Remaining cost basis");
  const referencePriceUsd = finitePositive(input.referencePriceUsd, "Reference price");
  const feeBps = boundedBps(input.feeBps, "Paper fee", 500);
  if (!Number.isFinite(input.portion) || input.portion <= 0 || input.portion > 1) {
    throw new Error("Sell portion must be greater than 0 and no more than 1");
  }

  const isFullExit = input.portion === 1;
  const soldQuantity = isFullExit ? quantity : quantity * input.portion;
  const remainingQuantity = isFullExit ? 0 : quantity - soldQuantity;
  const allocatedCostBasisUsd = isFullExit ? entryValueUsd : entryValueUsd * (soldQuantity / quantity);
  const grossProceedsUsd = soldQuantity * referencePriceUsd;
  const slippageBps = effectiveSlippageBps(input.slippageBps, grossProceedsUsd, input.liquidityUsd);
  const fillPriceUsd = referencePriceUsd * (1 - slippageBps / 10_000);
  const actualGrossProceedsUsd = soldQuantity * fillPriceUsd;
  const feeUsd = actualGrossProceedsUsd * feeBps / 10_000;
  const netProceedsUsd = actualGrossProceedsUsd - feeUsd;
  const realizedPnlUsd = netProceedsUsd - allocatedCostBasisUsd;

  return {
    referencePriceUsd,
    fillPriceUsd,
    soldQuantity,
    remainingQuantity,
    allocatedCostBasisUsd,
    grossProceedsUsd: actualGrossProceedsUsd,
    feeUsd,
    netProceedsUsd,
    realizedPnlUsd,
    slippageBps,
    isFullExit,
  };
}

export function calculatePositionPnl(input: {
  remainingQuantity: number;
  remainingCostBasisUsd: number;
  realizedPnlUsd: number;
  currentPriceUsd: number | null;
  priceStatus: "fresh" | "stale" | "unknown";
}): {
  currentValueUsd: number | null;
  unrealizedPnlUsd: number | null;
  totalPnlUsd: number | null;
  roiPct: number | null;
} {
  if (input.priceStatus !== "fresh" || input.currentPriceUsd == null ||
      !Number.isFinite(input.currentPriceUsd) || input.currentPriceUsd <= 0) {
    return { currentValueUsd: null, unrealizedPnlUsd: null, totalPnlUsd: null, roiPct: null };
  }
  const currentValueUsd = Math.max(0, input.remainingQuantity) * input.currentPriceUsd;
  const unrealizedPnlUsd = currentValueUsd - Math.max(0, input.remainingCostBasisUsd);
  const totalPnlUsd = input.realizedPnlUsd + unrealizedPnlUsd;
  const originalCostBasis = input.remainingCostBasisUsd + Math.max(0, input.realizedPnlUsd * 0);
  const roiPct = originalCostBasis > 0 ? totalPnlUsd / originalCostBasis * 100 : null;
  return { currentValueUsd, unrealizedPnlUsd, totalPnlUsd, roiPct };
}
