# Provider integration plan

Provider-specific ingestion is implemented in the Worker. Keep each source explicitly enabled/disabled; do not imply coverage when credentials or access are missing.

| Provider | Initial role | Access caveat |
|---|---|---|
| DEX Screener | Latest Solana token profiles, latest/top boosts, and pair snapshots | Implemented with timeout/retry; respect rate limits and API changes |
| GeckoTerminal | New and trending Solana pools, liquidity, volume and price | Implemented with timeout/retry; public API rate limits apply |
| Jupiter Quote API | Sell-route and sellability checks for risk evidence | Implemented as a quote probe; it does not prove a live exit will succeed at size |
| Pump.fun Developer API | Approved, read-only social data such as public profiles, posts, and feeds | Requires organisation approval and a server-only bearer key; it is not a market/price feed. Its terms impose strict caching and data-use limits, so no adapter is enabled until retention/compliance is designed |
| PumpPortal WebSocket | New Pump.fun token and migration events | Optional Durable Object adapter implemented; requires a provider API key and long-lived outbound WebSocket. Only free creation/migration subscriptions are enabled; metered token/account trade streams are not subscribed |
| Solana RPC / Helius | Mint initialization, mint authority, and freeze authority checks | Implemented for the ten highest-liquidity candidates per scan; public RPC is rate-limited, Helius is optional |
| Helius | Enhanced Solana data | Optional API key and quota |
| X | Public crypto discussion | API access and pricing may restrict search |
| Reddit | Public subreddit discussions | Use approved API access and follow terms |
| TikTok | Trend discovery | Research/Discovery access is restricted; do not scrape around access controls |
| Telegram | Public channel signals | Only ingest channels and data the operator is permitted to access |
| RSS/news | Public trend signals | HTTPS RSS/Atom polling is implemented; respect publisher terms and attribution |
| Spotify Web Playback | Ambient music player while trading | Requires Spotify Developer application Client ID, user OAuth authorization with PKCE, and active Spotify Premium subscription for Web Playback SDK streaming. Non-premium accounts can control external playback via Web API |

Unavailable providers must report `disabled` or `unavailable`; the system must not fabricate observations.


## Current connection state
- DEX Screener: implemented for discovery and snapshots. The profile/boost discovery endpoints are limited to 60 requests/minute; batch token pair lookup accepts up to 30 mints and is limited to 300 requests/minute.
- PumpPortal: optional Durable Object stream for new token and migration events; enable only after provider key and Cloudflare usage review.
- RSS/Atom: implemented when `SOCIAL_RSS_FEEDS` is configured.
- Social webhook: implemented at `/api/social/ingest`; set `SOCIAL_INGEST_SECRET` before exposing it.
- Telegram: outgoing alerts and test-message delivery are implemented when bot credentials are configured; channel-post ingestion is implemented when a bot webhook secret is configured.
- Solana RPC: mint initialization, authority checks, holder concentration, LP burn evidence, recent signatures and parsed transfer history are implemented for a bounded top-liquidity sample. Helius enhanced APIs are not required.
- GeckoTerminal: implemented for new/trending Solana pools; pools are merged with DEX Screener and synthesized when DEX Screener has no pair yet.
- Jupiter Quote API: implemented for bounded sell-route checks; no swap is submitted by the probe.
- Creator funding traces: implemented with configurable depth, wallet, transaction and page caps. Truncated history is reported as incomplete.
- Pump.fun official Developer API, X API, Reddit API, and TikTok API: not connected. X search works only with `X_BEARER_TOKEN`; Reddit RSS feeds are supported through the generic RSS adapter.
- Telegram channel ingestion requires a bot webhook secret and permitted channels; Telegram alerts require bot token and chat ID.
- Provider health history is recorded in `provider_health_history` when `/api/providers` is called. A provider that is not configured must not be treated as healthy.

PumpPortal real-time feed documentation: https://pumpportal.fun/data-api/real-time/. Official Pump.fun developer docs: https://docs.pump.fun/ and API terms: https://docs.pump.fun/terms/. The API is approved-organisation-only and read-only; it does not provide token market/price data. Review current terms before enabling any integration.

## Spotify Player Integration Details
The trading terminal includes a client-side Spotify music player integration in the Settings and bottom utility drawer.
- **Client-Side OAuth (PKCE):** Users supply their public Spotify Client ID in Terminal Settings to initiate authorization against `accounts.spotify.com/authorize` with scopes `streaming user-read-email user-read-private user-modify-playback-state user-read-playback-state`.
- **Premium Constraint:** Audio streaming directly in the browser via Spotify's Web Playback SDK strictly requires an active Spotify Premium subscription according to Spotify developer terms.
- **Fallback Mode:** For non-premium users, the integration controls active external Spotify sessions (desktop client, mobile app, or Spotify Connect devices) via the Spotify Web API.


## Canonical evidence ledger

Provider observations that are actually collected are appended to the canonical `evidence_events` ledger. Market snapshots are reconstructed into the ledger for historical feature building; older snapshots may not preserve exact upstream aggregator attribution. Security/holder snapshots, Jupiter sellability probes, mint initialization, PumpPortal launch events, public social posts, exact-mint social observations and selected on-chain program interactions retain their source/provider labels and time semantics.

A passing CI suite proves adapter and ledger behaviour against test fixtures; it does not prove that production credentials are configured or that a live Worker can reach a provider. Use the provider health endpoint in the intended runtime and record last-success time, response status, latency, and provider-specific coverage before marking a provider live.


## Live smoke verification (2026-12-29)

A GitHub Actions smoke test made real read-only requests from the Actions runner (not from a deployed Worker):
- HTTP 200 and expected response shape: DEX Screener, GeckoTerminal, RugCheck, public Solana RPC, Jupiter quote API and Decrypt RSS.
- Reddit public JSON returned HTTP 403 from that environment. Do not bypass the denial; use approved access or keep Reddit unavailable.
- X, Telegram and PumpPortal credentials were absent from the smoke-test environment, so their authenticated paths were not tested.
- TikTok remains disabled pending official approved access.

The smoke workflow is `.github/workflows/provider-smoke.yml`. It deliberately does not make a billable X API request. Public endpoint reachability does not prove Cloudflare Worker secrets, D1 writes, scheduled collection or historical coverage. See [Project Status and Gaps](ai/PROJECT_STATUS_AND_GAPS.md).
