# Phases 8–9: shareable PnL verification, dashboard audit and rollout

## Phase 8 — PnL cards and public verification

### Card content

Paper trade cards are generated from the D1 paper position and trade ledger, not client-supplied PnL figures. Cards include:

- Token name, symbol and an available HTTPS token image (with a deterministic symbol fallback).
- Mint address, entry price and entry timestamp.
- Exit price for closed positions, or current marked price and observation time for open positions.
- Initial capital, remaining/sold quantity and open/closed status.
- Market cap from the current snapshot for open positions or the latest snapshot at/before exit for closed positions.
- Realized PnL, unrealized PnL and total PnL, with ROI.
- A public URL only when the owner explicitly enables public visibility.

### Independent ledger verification

Each generated paper card stores the source position ID, exact source trade IDs and a SHA-256 digest over normalized trade rows (side, timestamp, fill price, quantity, notional, fees and slippage).

When another person opens `/verify/{cardId}`, the API reads the source trade rows again, recomputes the digest and compares the trade IDs. It returns `verified`, `mismatch` or `unverified`; the page displays the source ledger rows so the calculation can be inspected. Missing or modified source records cannot retain a green verified state.

Open positions, multiple partial exits and fully closed positions are covered by migration-backed Worker integration tests. Tests also modify a source ledger row and assert that public verification detects the mismatch.

Live trade cards remain blocked until exact on-chain fills, network fees, rent and historical USD conversion are reconciled. The public cards currently represent paper-trading ledger records, not proof of live trading.

### Image and responsive behavior

- Exported PNG cards embed a token image when its HTTPS host permits CORS; otherwise the image falls back to a token-symbol badge.
- The verification page displays the token image independently of PNG export.
- Verification detail grids use responsive auto-fit columns; ledger evidence tables scroll horizontally on narrow screens.

## Phase 9 — Dashboard audit

### Navigation and controls

The main dashboard has 21 rendered workspaces:

`overview`, `discovery`, `launches`, `trending`, `opportunities`, `creators`, `wallets`, `narratives`, `risk`, `breakouts`, `paper`, `live_swap`, `portfolio`, `alerts`, `backtesting`, `providers`, `settings`, `performance`, `streaks`, `pnl`, and `x_intel`.

The standalone routes are `/analyst`, `/decision`, `/knowledge` and `/verify/[id]`.

- Audited the main page's 57 button controls. No empty/no-op handlers were found; controls with disabled states have explicit gating conditions and actions.
- The knowledge page's document-ingestion and search forms have submit handlers, validation and error/notice feedback.
- Search, launchpad and risk filters are state-controlled. Token lists have deterministic section-specific sorting (newest launches, momentum for trending, volume for the general market list).
- Loading, error and empty-state paths exist across the major dashboard workspaces. Polling and wallet account-switch protections remain in place.
- Responsive CSS includes desktop/tablet/mobile breakpoints; tables use horizontal overflow containers and multi-column detail layouts collapse with auto-fit rules.
- The PnL share/verification view now uses responsive cards and tables.

### Production deployment status

The current production API Worker and dashboard Worker deployments were last created on 2026-12-30. They do not contain this latest development-branch work.

On 2027-01-01, Cloudflare D1 Insights reported 14,026,148 rows read and 135,522 rows written since UTC midnight, exceeding the Free daily allowances of 5,000,000 reads and 100,000 writes. D1 query execution returned Cloudflare error 7500.

The top read consumers were still old production query shapes:
- Dashboard token/latest-snapshot lookup: approximately 6.98 million rows read.
- Pool OHLCV backfill selection: approximately 4.90 million.
- Old PumpPortal seven-day aggregation: approximately 3.28 million.

The development branch already contains the scanner/query efficiency changes intended to remove these hotspots, but production cannot safely receive the combined Worker because migrations 0023–0027 remain unapplied and D1 is currently refusing queries. Do not deploy only the new dashboard against the old API because the new verification response and card fields would be unavailable.

No paid plan upgrade was made. Production deployment is intentionally deferred until the D1 allowance permits the required migrations and the new API can be deployed and smoke-tested together with the dashboard.

## Verification checklist

- [x] Shareable card includes required trade and PnL fields.
- [x] Public verification URL is generated only for public cards.
- [x] Public verification recomputes a digest from the source paper trade ledger.
- [x] Open-position, partial-sell and closed-trade paths are integration-tested.
- [x] Tampered/missing source ledger records are detected.
- [x] Token image and fallback behavior are implemented.
- [x] Dashboard navigation and controls statically audited.
- [x] Search, filters, deterministic sorting, loading/error/empty states and responsive styles audited.
- [x] Latest CI and browser regression passed on final branch head `97b7f81f68b29ec785b6b67cb338a6dc5767dc6f`.
- [ ] Production D1 migrations and API deployment: blocked by current D1 quota.
- [ ] Dashboard production deployment and end-to-end production smoke test: pending API rollout.
