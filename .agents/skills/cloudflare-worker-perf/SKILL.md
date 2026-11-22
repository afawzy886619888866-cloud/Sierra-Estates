---
name: cloudflare-worker-perf
description: Optimize Next.js App Router (@opennextjs/cloudflare) bundles, Server Components, ISR/cache tags, and Supabase query fan-out to stay well within Cloudflare Workers Free ($0) CPU and memory limits and eliminate HTTP 1102 timeouts.
---

# Cloudflare Workers Free (`$0`) Performance · Sierra Estates

Sole production host: Cloudflare Worker **`sierra-estates`** (`@opennextjs/cloudflare`), Account `22804b3ba513993444a33357d7bca953`, serving `sierra-estates.net`, `www.sierra-estates.net`, and `admin.sierra-estates.net`.

## Non-Negotiable `$0` Runtime Rules

1. **Stay Below Free-Plan CPU Limits (No HTTP `1102`):**
   - Never eagerly import heavyweight Node/eval libraries in hot public routes unless actually needed for the code path — prefer dynamic `await import(...)` inside infrequent actions (as done in `/api/openclaw-terminal`).
   - Keep `GET` handlers bounded (`limit`, column projections via `.select('col1, col2')` instead of `select('*')` on large JSONB tables) and avoid full-table scans on `public.listings` (21k+ rows).
2. **Canonical Cache Revalidation on Inventory Mutations:**
   - Every inventory write route must call `bustInventoryCache()` + `revalidateTag('inventory', 'max')` + `revalidatePath(...)` cleanly so edge/ISR caches stay fresh without hammering Postgres on every read.
3. **Resilient Fail-Soft Background Telemetry:**
   - Use short timeouts (`AbortSignal.timeout(8000)`–`30000`) on external HTTP calls and wrap optional memory/LLM logging in fail-soft `try/catch` blocks so user-facing responses never stall or 500 on third-party slowness.
4. **Bundle & Worker Discipline:**
   - Never pull local-only Chromium/Puppeteer (`@open-wa/wa-automate`) or raw CSV dumps into `apps/sierra-estates-realty`.
   - Keep `worker.js` / `workflows/runner.js` on local Windows PM2, communicating only via authenticated HTTPS webhooks (`/api/sync/sheet-webhook`, `/api/cron/idle-self-improve`, `/api/inventory/*`).
   - Never modify `.github/workflows/deploy-cloudflare.yml` or mint parallel Workers without explicit owner authorization.
