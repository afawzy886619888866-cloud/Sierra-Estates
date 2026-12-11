# Cloudflare Workers Setup — Sierra Estates

The production web app is one unified Cloudflare Worker named `sierra-estates`,
built with Next.js and OpenNext from `apps/sierra-estates-realty`. The Worker
serves `sierra-estates.net`, `www.sierra-estates.net`, and
`admin.sierra-estates.net`; deployment configuration is in
`apps/sierra-estates-realty/wrangler.jsonc`.

## Production deployment

The supported release path is `.github/workflows/deploy-cloudflare.yml`. It
runs after successful CI on `main` (or by manual dispatch), verifies the exact
tested commit, and checks the existing Worker before deployment. Documentation-
only pushes do not trigger main-branch CI, and automatic deployments skip a
commit that already has a successful Cloudflare Production deployment. Manual
dispatch remains available for intentional same-commit redeploys and repairs.
Automatic deployments preserve live runtime secrets; secret sync is an explicit
manual option. Every deployment performs live smoke tests and fails closed if
credentials are missing or if creating a new Worker would be required.

Existing GitHub deployment records are retained as history; this workflow does
not delete or rewrite them.

Configure the GitHub Actions values documented in
[`.github/SECRETS_SETUP.md`](../../.github/SECRETS_SETUP.md). Do not put secret
values in this file or in source control.

## Local build and deployment

Install dependencies and run the Cloudflare-specific build from the repository
root:

```powershell
corepack pnpm install --frozen-lockfile
corepack pnpm --filter sierra-estates-client-page run build:cf
```

For an intentional local production deployment, set `CLOUDFLARE_API_TOKEN` and
`CLOUDFLARE_ACCOUNT_ID` in the operator environment and run:

```powershell
corepack pnpm deploy:check
corepack pnpm deploy:prod
```

`pnpm deploy:prod` builds the OpenNext Worker and runs `wrangler deploy` for the
existing `sierra-estates` configuration. It does not create workers or sync
secrets. Runtime secrets are managed by the CI workflow; database migrations
are an explicit, separate operation (`pnpm deploy:supabase`).

## Runtime configuration

`NEXT_PUBLIC_*` values are build-time public configuration. Server-side values
are supplied to the Worker through GitHub Actions secrets and the workflow's
`wrangler secret bulk` step. Never expose service-role keys or API tokens as
public variables.

## Domains and operational checks

The workflow verifies the three production hostnames and checks application
health after deployment. For routine status checks, run `pnpm live:status`; for
release readiness, run `pnpm deploy:check`. Cloudflare account, domain, DNS,
API-token scope, and external project settings are managed outside this
repository and are not changed by the local deployment scripts.
