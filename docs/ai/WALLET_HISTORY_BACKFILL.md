# Wallet transaction-history backfill

The Worker includes a protected, bounded on-demand backfill endpoint:

`POST /api/wallets/{address}/backfill`

Optional JSON body:
- `maxPages`: 1–5, default 2
- `pageSize`: 1–50, default 25
- `maxTransactions`: 1–150, default 50

The endpoint requires the existing admin authentication secret. It uses the configured Solana RPC and reports signatures scanned, transactions parsed, failures, inserted SPL observations, inserted native SOL transfers, pagination cursor and whether the scan is complete.

## What is recorded

- SPL Token and Token-2022 net owner+mint balance changes from transaction pre/post token balances.
- Parsed native System Program transfers with lamport amounts stored as decimal strings and a precision flag. RPC-parsed numeric values beyond JavaScript's safe integer range are not claimed to be exact.
- Wallet activity projections only when the mint is already in the radar token registry.

## Evidence boundaries

- SPL metadata yields a net balance delta per owner+mint per transaction. It does not reveal each individual transfer when a wallet owns multiple token accounts.
- A net inflow/outflow does not prove a buy/sell, cost basis, realized PnL or wallet ownership.
- Native transfer parsing covers recognized parsed System Program transfer instructions, not every possible program-mediated movement.
- RPC history is bounded and provider retention varies. A truncated scan includes a continuation cursor and is never labeled complete.
- This does not infer common ownership from shared funding or temporal proximity.
