# Phases 6–7: Trading execution and portfolio accounting

## Execution boundaries

- Paper trading is the default, simulated execution path. It never signs or broadcasts a blockchain transaction.
- Live swaps are a separate path. The Worker refuses transaction construction, simulation and tracking unless `LIVE_TRADING_ENABLED=true`.
- The app never requests or stores a recovery phrase or private key. The connected wallet remains the signer and must approve each live transaction.
- No live transaction was submitted as part of this implementation. The live gate remains unchanged; production activation requires separate owner approval and a real wallet smoke test.

## Paper execution model

Paper fills are calculated in `apps/worker/src/trading/paper-math.ts`.

- Buy quantity = (USD notional − buy fee) / simulated fill price.
- Buy fill price applies requested slippage plus a deterministic liquidity-impact estimate.
- A sell validates a strict portion in (0, 1]. It allocates remaining cost basis pro rata to the quantity actually sold.
- Net sell proceeds = gross simulated proceeds − sell fee.
- Realized PnL = net sell proceeds − allocated cost basis.
- Partial exits preserve the remaining quantity and cost basis. A full exit sells the entire remaining quantity and sets both to zero.
- Position fee totals accumulate buy and sell fees. The PnL ledger already includes those fees in cost basis and net proceeds; fees are not subtracted a second time.
- Paper order requests carry stable idempotency keys and the client prevents overlapping order submissions.

## Portfolio and PnL

- Average entry price is the simulated buy fill for each independently opened position.
- Realized PnL accumulates across partial exits.
- Unrealized PnL is current marked value minus remaining cost basis, only when the mark is fresh.
- Total position PnL is realized plus unrealized. ROI uses the original buy notional as its denominator.
- Stale or missing marks produce unavailable position PnL, not a fabricated zero or a fallback to entry price.
- Portfolio equity is labelled partial when one or more open positions cannot be valued.
- Win rate counts completed positions only; partial exits on still-open positions do not count as completed wins or losses.
- The paper ledger retains historical trades and exposes a full trade count independently of the recent history window.
- Switching paper sessions clears the previous portfolio immediately and guards against late responses from the previous session.

## Live transaction lifecycle

1. Convert human token amounts to SPL base units with integer arithmetic; reject excess decimal precision.
2. Retrieve a Jupiter quote with bounded slippage.
3. Build an unsigned versioned transaction with a blockhash expiry and provider priority-fee estimate.
4. Simulate the unsigned transaction through Solana RPC before opening the wallet approval prompt.
5. Re-check the connected signer immediately before wallet approval.
6. Record the submitted signature against the captured wallet, idempotently.
7. Poll on-chain status; distinguish confirming, confirmed, failed and expired.
8. After confirmation, capture actual network fee lamports and slot metadata when RPC transaction details are available.
9. Refresh balances only for the signer that approved the transaction.

Transaction history is always queried by the selected wallet address. A transaction signature cannot be reassigned to another wallet record.

## Live PnL limitation

Live PnL cards are deliberately disabled for now. Existing quote-based transaction records are not enough to claim accounting-grade PnL: exact on-chain token deltas, network fees, rent effects, all external wallet activity and historical USD conversion must be reconciled first. Confirmed wallet transaction history remains available. This avoids labelling SOL-denominated quote amounts as USD or inventing a cost basis.

## Verification

The worker test suite includes:

- Exact SPL base-unit conversion and excess-precision rejection.
- Paper buy fee/slippage/quantity reconciliation.
- Multiple partial exits followed by a full close, with complete cost-basis allocation.
- Stale/missing mark handling and PnL completeness.
- Wallet-bound, idempotent live transaction recording.
- Blockhash expiry and confirmed network-fee/slot capture.
- Live swap preflight simulation success and failure paths.

A passing CI run validates development code and migration-backed local SQLite tests. It does not enable live trading or apply migrations to production D1.
