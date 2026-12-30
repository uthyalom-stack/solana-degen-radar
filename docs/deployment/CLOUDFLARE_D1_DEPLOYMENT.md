# Cloudflare deployment preparation (Worker + D1 + dashboard)

Status: preparation only. No Cloudflare resources are created by this document, and no deployment is performed by the offline CI workflow.

## Deployment layout

This repository deploys two separate Workers:

- API: `solana-degen-radar-worker` (`apps/worker/wrangler.toml`)
- Dashboard: `solana-degen-radar-dashboard` (`apps/web/wrangler.jsonc`, OpenNext)

Both configs enable `workers.dev`; a custom domain and DNS zone are not required for the first deployment. The account's existing Workers subdomain determines the final URLs:

- API: `https://solana-degen-radar-worker.<account-subdomain>.workers.dev`
- Dashboard: `https://solana-degen-radar-dashboard.<account-subdomain>.workers.dev`

The API Worker now enables `workers_dev = true`. The dashboard config already had `workers_dev = true`; both Worker configs now declare an empty `previews` block because the connected Cloudflare Workers Builds preview command (`npx wrangler preview`) rejects Wrangler configs without it. That command is a preview path, not a production deployment command.

## Before provisioning

1. Select the Cloudflare account to own the production database and both Workers. Do not reuse another application's D1 database.
2. Confirm the account's Workers subdomain is active.
3. Keep live trading disabled. Do not add a wallet private key or enable live swaps.
4. Do not configure paid/credentialed providers (X, Helius, PumpPortal, hosted AI, Telegram) unless separately approved. Public DEX Screener, GeckoTerminal, RugCheck and public RPC defaults can be tested without adding those credentials; availability and quotas still depend on the provider.

## Create and bind production D1

Run from the repository root after selecting the account and authenticating Wrangler:

```sh
npx wrangler d1 create solana-degen-radar
```

Copy the returned database UUID into `apps/worker/wrangler.toml`, replacing only `REPLACE_AFTER_CREATING_D1`. Keep the binding name `DB`, database name `solana-degen-radar`, and migrations directory `../../migrations`.

Apply the checked-in migrations to the remote database:

```sh
npx wrangler d1 migrations list solana-degen-radar --remote --config apps/worker/wrangler.toml
npx wrangler d1 migrations apply solana-degen-radar --remote --config apps/worker/wrangler.toml
npx wrangler d1 migrations list solana-degen-radar --remote --config apps/worker/wrangler.toml
```

The final list must show every migration through `0020` applied. Do not deploy the API before this check passes. Never use the local database flag for production migration application.

## Configure the API and dashboard origins

After the account subdomain is known, use the exact URLs above.

1. In `apps/worker/wrangler.toml`, change `DASHBOARD_ORIGIN` from the localhost development value to the exact dashboard URL, for example `https://solana-degen-radar-dashboard.<account-subdomain>.workers.dev`. Do not add a trailing slash or wildcard.
2. Set the dashboard's production build variables to the API URL:
   - `NEXT_PUBLIC_RADAR_API_URL=https://solana-degen-radar-worker.<account-subdomain>.workers.dev`
   - `RADAR_API_URL=https://solana-degen-radar-worker.<account-subdomain>.workers.dev`
3. For local CLI deployment, export those variables in the shell that runs the dashboard build/deploy. For Cloudflare Workers Builds, set them as build variables/secrets so Next.js can inline public variables at build time. Do not commit a production `.env` file.

The Next.js config bakes the backend URL into rewrites at build time, so changing only a runtime dashboard variable after building is not sufficient; rebuild and redeploy the dashboard after changing either API URL variable.

## Required Worker secrets

Create strong, unique values for these server-side secrets; never commit them or put them in `.vars` files tracked by Git:

- `ADMIN_SECRET` — required for protected admin operations.
- `INTERNAL_WORKER_SECRET` — separate credential for internal-only operations.
- `SOCIAL_INGEST_SECRET` — required for protected social-ingest operations.

Set them using Wrangler from the Worker workspace (or the Cloudflare dashboard):

```sh
npx wrangler secret put ADMIN_SECRET
npx wrangler secret put INTERNAL_WORKER_SECRET
npx wrangler secret put SOCIAL_INGEST_SECRET
```

Optional integrations remain disabled until deliberately configured. Do not paste secret values into chat or GitHub. `AI_API_KEY` and `AI_MODEL` are optional; no AI provider call is made unless both are configured. X API access is not part of the free/no-credential baseline.

## Deployment order

Only after the database ID, all migrations, exact origins and required secrets are configured:

1. Deploy API: from repository root run `npm run deploy:worker`.
2. Verify `https://solana-degen-radar-worker.<account-subdomain>.workers.dev/health` returns JSON with `ok: true`.
3. Deploy dashboard: set both API URL build variables, then run `npm run deploy:web`.
4. Verify the dashboard loads and its API requests reach the API Worker without CORS errors.
5. Verify the Worker status/diagnostic endpoint, D1 persistence, scheduled collection and Durable Object status from the dashboard. Treat provider errors as unavailable evidence, not as zero activity.
6. Re-run the migration list and record the deployed Worker versions and test results.

The Worker has a five-minute cron schedule. Monitor D1 read/write usage, Worker CPU/subrequests, cron outcomes and public-provider rate limits after deployment; a successful upload alone does not prove scheduled ingestion is healthy.

## Offline checks already passed

The main-branch CI for PR #14 passed 85 tests, TypeScript checks, shared package build, Worker build and dashboard build. A mocked-Phantom Playwright regression also passed. Those checks validate code and build compatibility, not a live Cloudflare account, D1 migration state, secrets, cron execution, provider responses or production CORS.

## Known constraints / no false guarantees

- Production D1 is a new database and will start empty. Historical data is collected incrementally after the Worker runs; there is no preloaded production dataset.
- Wallet history, pool scans and OHLCV collection are bounded. They are not complete chain-wide historical indexes.
- The public RPC and public market-data endpoints can rate-limit or change. A free endpoint is not an uptime guarantee.
- The current OpenNext setup is retained because it is already integrated and CI-tested. Cloudflare's current guidance recommends vinext for new Next.js projects, while documenting OpenNext for existing projects; do not switch adapters as part of first deployment without a separate compatibility review.
- No deployment can be guaranteed to have zero issues. The steps above are designed to expose account, binding, migration, build-time environment and CORS problems before treating the service as live.
- Live trading remains disabled. Deployment is for research, monitoring and paper simulation only.

## References

- Cloudflare Workers configuration: https://developers.cloudflare.com/workers/wrangler/configuration/
- Cloudflare D1 migrations: https://developers.cloudflare.com/d1/reference/migrations/
- Cloudflare OpenNext adapter: https://developers.cloudflare.com/workers/framework-guides/web-apps/opennext/
- OpenNext environment variables: https://opennext.js.org/cloudflare/howtos/env-vars
