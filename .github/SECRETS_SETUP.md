# GitHub Actions environment setup

**The list of names, and whether each is a secret or a variable, lives in
[RULES.md section 4](../RULES.md#4-secrets-and-variables) and in
`.github/env-contract.json`.** This file is the walkthrough for setting them;
it does not restate the list.

The active deployment uses **Cloudflare Workers + Supabase** (unified worker
via `.github/workflows/deploy-cloudflare.yml`). Do not add Firebase credentials
or credentials for another hosting provider to the active workflow.

## Required values

Configure these in GitHub repository **Secrets and variables → Actions**:

- `CLOUDFLARE_API_TOKEN` (secret) — wrangler deploy token
- `CLOUDFLARE_ACCOUNT_ID` (repository **variable**, not a secret — as wired in deploy-cloudflare.yml)
- `NEXT_PUBLIC_SUPABASE_URL`
- `SUPABASE_ANON_KEY`
- `SUPABASE_SERVICE_ROLE_KEY`
- `SESSION_SECRET`
- `SBR_SECRET_KEY`
- `CRON_SECRET`
- `TELEGRAM_CHAT_ID` and `TELEGRAM_ADMIN_CHAT_ID` (when Telegram notifications are enabled)

Add integration-specific secrets only when the corresponding worker is enabled.
Use the names in `scripts/setup-github-secrets.js`; it reads values from the
operator environment and never contains credentials itself.

## Common Cross-App / Vite Secrets

The provisioner (`pnpm env:push` / `scripts/setup-github-secrets.js`) also keeps
standard cross-app and Vite names in sync alongside Next.js names (auto-aliasing
from local `.env` / `.env.local` keys when present):

- `SUPABASE_URL` & `VITE_SUPABASE_URL` — **Supabase Dashboard → Project Settings → API → Project URL** (`https://gaxfqcietzoonlmatiot.supabase.co`, auto-mapped from `NEXT_PUBLIC_SUPABASE_URL` / `SUPABASE_URL`)
- `VITE_SUPABASE_ANON_KEY` — **Supabase Dashboard → Project Settings → API → `anon` / `public` key** (auto-mapped from `SUPABASE_ANON_KEY` / `NEXT_PUBLIC_SUPABASE_ANON_KEY`)
- `SUPABASE_SERVICE_ROLE_KEY` — **Supabase Dashboard → Project Settings → API → `service_role` secret** (server-only, never `VITE_*` / `NEXT_PUBLIC_*`)
- `ADMIN_PASSCODE` — Admin portal passcode (auto-mapped from `ADMIN_PASSWORD` / `ADMIN_BOOTSTRAP_PASSWORD` if `ADMIN_PASSCODE` is not set separately)
- `VITE_GOOGLE_OAUTH_CLIENT_ID` — **Google Cloud Console → APIs & Services → Credentials → Create Credentials → OAuth client ID (Web application)**, adding `https://sierra-estates.net`, `https://admin.sierra-estates.net`, and `http://localhost:3000` to Authorized JavaScript origins

To check readiness without printing values or uploading:

```bash
node scripts/setup-github-secrets.js --dry-run
```

To upload all configured secrets and variables to GitHub Secrets:

```bash
gh auth login -h github.com
pnpm env:push
# Or sync to both origin and fork repositories:
node scripts/setup-github-secrets.js --all-repos
```

## Validation

Run the following before enabling production deployment:

```bash
pnpm check:public-env
pnpm check:backend
pnpm deploy:check:env
pnpm deploy:check
```

Service-role keys and integration tokens must remain encrypted GitHub secrets.
Only public Supabase configuration may be stored as a repository variable.
