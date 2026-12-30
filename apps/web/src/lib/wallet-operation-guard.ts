export type WalletSignerOperation = { generation: number; address: string };

/** Invalidates stale wallet reads/signing attempts whenever the active account changes. */
export class WalletOperationGuard {
  private currentGeneration = 0;

  get generation(): number {
    return this.currentGeneration;
  }

  invalidate(): number {
    this.currentGeneration += 1;
    return this.currentGeneration;
  }

  isCurrent(generation: number): boolean {
    return generation === this.currentGeneration;
  }

  captureSigner(address: string): WalletSignerOperation {
    if (!address || address.length > 128) throw new Error("Invalid wallet signer address");
    return { generation: this.currentGeneration, address };
  }

  isSignerCurrent(operation: WalletSignerOperation, currentAddress: string | null | undefined): boolean {
    return this.isCurrent(operation.generation) && Boolean(currentAddress) && operation.address === currentAddress;
  }
}
