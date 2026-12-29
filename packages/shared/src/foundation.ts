import type { EvidenceConfidence } from "./index.js";

export type CreatorResolutionMethod =
  | "mint_initialization_fee_payer"
  | "mint_authority"
  | "launchpad_provider"
  | "rugcheck_creator_field"
  | "unknown";

export interface CreatorResolution {
  mint: string;
  creatorAddress: string | null;
  method: CreatorResolutionMethod;
  confidence: EvidenceConfidence;
  signature?: string | null;
  slot?: number | null;
  blockTime?: string | null;
  feePayer?: string | null;
  mintAuthority?: string | null;
  metadata?: { name?: string | null; symbol?: string | null; uri?: string | null; updateAuthority?: string | null } | null;
  evidence: Record<string, unknown>;
  resolvedAt: string;
  limitations: string[];
}

export interface WalletFundingEdge {
  id: string;
  fromWallet: string;
  toWallet: string;
  signature: string;
  slot: number | null;
  blockTime: string | null;
  lamports: number;
  solAmount: number;
  relationship: "direct_funding";
  confidence: EvidenceConfidence;
  evidence: Record<string, unknown>;
  observedAt: string;
}

export interface CreatorLaunchOutcome {
  mint: string;
  symbol?: string | null;
  name?: string | null;
  firstSeenAt: string;
  observedAt?: string | null;
  currentLiquidityUsd?: number | null;
  peakLiquidityUsd?: number | null;
  currentMarketCapUsd?: number | null;
  peakMarketCapUsd?: number | null;
  ageHours?: number | null;
  status: "active" | "collapsed" | "abandoned" | "suspicious" | "exceptional" | "unknown";
  statusBasis: string;
  evidence: Record<string, unknown>;
}

export interface FundingTrace {
  wallet: string;
  edges: WalletFundingEdge[];
  funders: Array<{
    wallet: string;
    depth: number;
    solAmount: number;
    signature: string;
    blockTime: string | null;
    label: string;
    labelBasis: "configured" | "unlabeled";
  }>;
  complete: boolean;
  depthReached: number;
  maxDepth: number;
  truncatedReason?: string | null;
  unknowns: string[];
  observedAt: string;
}

export interface CreatorDossier {
  address: string;
  resolved: boolean;
  confidence: EvidenceConfidence;
  resolution?: CreatorResolution | null;
  firstSeenAt?: string | null;
  reputationScore?: number | null;
  reputationStatus?: string | null;
  totalTokensCreated: number;
  rugCount: number;
  successfulTokens: number;
  launches: CreatorLaunchOutcome[];
  funding: FundingTrace | null;
  relatedWallets: Array<{
    wallet: string;
    relationship: "shared_funder" | "co_holding" | "unknown";
    confidence: EvidenceConfidence;
    evidence: Record<string, unknown>;
  }>;
  limitations: string[];
}

export interface OutcomeLabel {
  id: string;
  mint: string;
  entryObservedAt: string;
  horizon: "5m" | "15m" | "1h" | "6h" | "24h" | "3d" | "7d";
  entryPriceUsd: number | null;
  exitPriceUsd: number | null;
  forwardReturnPct: number | null;
  maxFavourableExcursionPct: number | null;
  maxAdverseExcursionPct: number | null;
  exitLiquidityUsd: number | null;
  liquidityAdjustedReturnPct: number | null;
  status: "computed" | "insufficient_future_data" | "untradeable" | "unknown";
  computedAt: string;
  evidence: Record<string, unknown>;
}
