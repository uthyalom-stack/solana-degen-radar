export type WalletScopedRecord = { walletAddress?: string | null };

/** Keep only records belonging to the currently selected wallet. */
export function filterTransactionsForWallet<T extends WalletScopedRecord>(
  transactions: T[],
  walletAddress: string | null | undefined,
): T[] {
  const expected = String(walletAddress || "").trim().toLowerCase();
  if (!expected) return [];
  return transactions.filter(
    transaction => String(transaction.walletAddress || "").trim().toLowerCase() === expected,
  );
}
