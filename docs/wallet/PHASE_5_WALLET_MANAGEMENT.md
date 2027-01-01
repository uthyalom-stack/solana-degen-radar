# Phase 5 — Wallet management and account selection

## Scope and custody boundary

Phase 5 provides non-custodial wallet connection and read-only account inspection. It does not enable live trading, transaction signing, seed-phrase import, private-key storage, or account registration.

Supported injected Solana providers are Phantom, Solflare and Backpack when exposed by the current browser or wallet in-app browser. Only providers present in the current browser session are offered. The wallet's own approval UI chooses the account; Radar tracks one active account/provider at a time.

## Session isolation

- The active wallet address and provider label live in in-memory page state only.
- Changing the wallet account or disconnecting invalidates pending wallet operations and clears the previous SOL/SPL balances, quote, signature and status.
- Balance responses are accepted only when the operation generation, provider instance and provider public key still match the address that initiated the RPC reads.
- SOL is read from `getBalance`; SPL balances include both Token and Token-2022 programs and aggregate raw integer token amounts by mint.
- Wallet-specific live transaction history is requested with the selected address and filtered again client-side by exact case-insensitive address match.
- PnL workspace reloads clear old records immediately and discard out-of-order responses after the selected wallet or paper session changes.
- Paper trading records remain scoped to their paper session and are not presented as live wallet-owned trades.

## Security

Never ask a user to paste a seed phrase or private key into Radar. Wallets keep custody and sign only through their own provider. Wallet connection is not transaction approval. Live swap endpoints remain subject to the existing server-side live-trading disabled guard.

## Verification

- Unit tests cover injected-provider discovery, unknown provider rejection, public-key validation and listener cleanup.
- Browser regression covers Phantom connection, account switching while an RPC read is pending, stale-balance rejection, disconnect cleanup and Solflare connection.
- Full CI validates tests, typechecks and builds. A real user wallet and live on-chain account balances must still be manually verified in a wallet-enabled browser before production sign-off.
