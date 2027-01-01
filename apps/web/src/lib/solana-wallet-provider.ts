export type SolanaWalletProvider = {
  publicKey?: { toString(): string } | null;
  connect(options?: { onlyIfTrusted?: boolean }): Promise<{ publicKey?: { toString(): string } } | void>;
  disconnect?(): Promise<void> | void;
  on?(event: string, handler: (...args: any[]) => void): void;
  off?(event: string, handler: (...args: any[]) => void): void;
  removeListener?(event: string, handler: (...args: any[]) => void): void;
  signAndSendTransaction?(transaction: unknown): Promise<{ signature: string }>;
};
export type InjectedWallet = { id: string; name: string; provider: SolanaWalletProvider };

function validProvider(value: unknown): value is SolanaWalletProvider {
  return Boolean(value && typeof value === "object" && typeof (value as SolanaWalletProvider).connect === "function");
}

/** Discover only wallets injected into this browser session; never enumerate unrelated stored accounts. */
export function getInjectedSolanaWallets(scope: any = typeof window === "undefined" ? null : window): InjectedWallet[] {
  if (!scope) return [];
  const candidates: Array<{ id: string; name: string; provider: unknown }> = [
    { id: "phantom", name: "Phantom", provider: scope.phantom?.solana },
    { id: "solflare", name: "Solflare", provider: scope.solflare },
    { id: "backpack", name: "Backpack", provider: scope.backpack?.solana || scope.backpack },
    { id: scope.solana?.isPhantom ? "phantom" : scope.solana?.isSolflare ? "solflare" : scope.solana?.isBackpack ? "backpack" : "generic", name: scope.solana?.isPhantom ? "Phantom" : scope.solana?.isSolflare ? "Solflare" : scope.solana?.isBackpack ? "Backpack" : "Solana wallet", provider: scope.solana },
  ];
  const seen = new Set<unknown>();
  return candidates.filter(candidate => {
    if (!validProvider(candidate.provider) || seen.has(candidate.provider)) return false;
    seen.add(candidate.provider);
    if (candidate.id === "generic" && !(
      (candidate.provider as any).isPhantom ||
      (candidate.provider as any).isSolflare ||
      (candidate.provider as any).isBackpack
    )) return false;
    return true;
  }).map(candidate => ({ id: candidate.id, name: candidate.name, provider: candidate.provider as SolanaWalletProvider }));
}

export function getSolanaAddress(value: unknown): string | null {
  const address = typeof value === "string" ? value : (value as any)?.toString?.();
  return typeof address === "string" && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(address) ? address : null;
}

export function removeWalletListener(provider: SolanaWalletProvider | null, event: string, handler: (...args: any[]) => void): void {
  if (!provider) return;
  if (typeof provider.removeListener === "function") provider.removeListener(event, handler);
  else provider.off?.(event, handler);
}
