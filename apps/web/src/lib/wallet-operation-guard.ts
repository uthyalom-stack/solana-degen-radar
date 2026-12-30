export type WalletSignerOperation = { generation: number; address: string };

/** Invalidates stale wallet reads/signing attempts whenever the active account changes. */
export class WalletOperationGuard {
  private currentGeneration = 0;
  private signingInFlight = false;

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

  beginSigning(): boolean {
    if (this.signingInFlight) return false;
    this.signingInFlight = true;
    return true;
  }

  endSigning(): void {
    this.signingInFlight = false;
  }

  get isSigning(): boolean {
    return this.signingInFlight;
  }

  captureSigner(address: string): WalletSignerOperation {
    if (!address || address.length > 128) throw new Error("Invalid wallet signer address");
    return { generation: this.currentGeneration, address };
  }

  isSignerCurrent(operation: WalletSignerOperation, currentAddress: string | null | undefined): boolean {
    return this.isCurrent(operation.generation) && Boolean(currentAddress) && operation.address === currentAddress;
  }
}
