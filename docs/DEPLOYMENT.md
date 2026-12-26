# Sierra Estates — Master Deployment & Operations Guide

This document is the **single source of truth** for all deployment, operations, and infrastructure policies across Sierra Estates. The repository operates under a strict, unified architectural contract:

- **Web Surfaces:** Hosted on a **single unified Cloudflare Worker** `sierra-estates` (2026-11-19, Lane A architecture) built with `@opennextjs/cloudflare` from `apps/sierra-estates-realty` — it serves all hostnames via Next.js host-based rewrites: `sierra-estates.net` (client portal), `www.sierra-estates.net` (edge 301 redirect), `admin.sierra-estates.net` (admin OS behind Cloudflare Access). Worker creation is strictly locked (`ALLOW_CREATE_NEW_WORKER` gate).
- **Authoritative Datastore:** **Supabase PostgreSQL** (`https://tyubilswpgmyjiaiyogh.supabase.co`) with `pgvector`, Auth, Storage, and RLS.
- **Worker & Outreach Control Plane:** Local / Docker Workflow Runner (`:2786`) and OpenWA 8-Line Pool (`:2785`) connected via **Cloudflare Tunnel**.
- **Heavy / Background Processing:** Executes strictly in workers (`workflows/`, GitHub Actions, n8n), never inside user-facing Next.js request handlers.
- **Retired Infrastructure:** Legacy Firebase deployments and the legacy AWS EC2 host (`54.89.162.250`) are permanently deactivated.

---

## 1. Production Deployment Matrix

| Surface / Service | Target Host / URL | Cloudflare Worker | Runtime | Trigger / Deployment Method |
|---|---|---|---|---|
| **Client Luxury Portal** | `https://sierra-estates.net` | `sierra-estates` (unified) | Next.js 16.4 (App Router) via OpenNext | Green CI `workflow_run` / manual dispatch → `deploy-cloudflare.yml` |
| **Admin Intelligence OS** | `https://admin.sierra-estates.net` | `sierra-estates` (unified, host rewrite to `/admin` + Zero Trust Access) | Next.js 16.4 (App Router) via OpenNext | Same workflow — single worker, no separate deploy |
| **Projects Agent (imported, not production-ready)** | `apps/projects-agent` — no production URL | Not configured; no additional worker | Next.js + Eve; auth/runtime still expects Vercel environment values | No deployment until adapted to the unified Cloudflare Worker |
| **Static Portal (Fallback)** | `deploy/` directory — the old static site. **Not deployed, and not in the production path**: the Worker serves the console from `app/admin` | none | none | Nothing deploys it; kept as history |
| **Authoritative Database** | Supabase Postgres | `tyubilswpgmyjiaiyogh.supabase.co` | PostgreSQL 15 + pgvector | `.github/workflows/deploy-supabase.yml` applies the chain on a push touching `supabase/**`; `supabase/MIGRATION_NUMBERS.md` is the ledger |
| **WhatsApp RAG Gateway** | OpenWA 8-Line Pool (`:2785`) | Container / Cloudflare Tunnel | Node.js OpenWA | `infra/docker-compose.rag-station.yml` |
| **Automation Workflow Runner** | Sierra Runner (`:2786`) | Container / Local Worker | Node.js Runner | `infra/docker-compose.runner.yml` (`workflows/runner.js`) |
| **Syndication & Scraping** | Property Finder Atlas v1 | Cloud Worker / GitHub Actions | Node / Python | `scripts/sync-propertyfinder.ts` & `.github/workflows/agent-fleet.yml` |

---

## 2. Cloudflare Configuration & Ownership

Cloudflare Workers deployments are managed through wrangler configuration files:

* **Worker Configuration:** `apps/sierra-estates-realty/wrangler.jsonc` — the single unified `sierra-estates` worker (OpenNext transform, standalone output, Durable Object queue/tag-cache bindings).
* **Deploy Workflow:** [`.github/workflows/deploy-cloudflare.yml`](./.github/workflows/deploy-cloudflare.yml) runs ONLY on a green CI `workflow_run` (or manual dispatch), verifies credentials (fails loudly on missing `CLOUDFLARE_API_TOKEN`/`CLOUDFLARE_ACCOUNT_ID`), **refuses to create a brand-new worker** unless secret `ALLOW_CREATE_NEW_WORKER=true`, deploys via `wrangler deploy --keep-vars`, preserves live runtime secrets unless `sync_runtime_secrets` is set, and runs a five-endpoint live verification (real HTML on the apex, the `www` redirect, `/api/health`, `/api/openclaw-terminal`, and Access on the admin host).
* **Static Fallback (pending):** `deploy/wrangler.jsonc` + `deploy/_headers` hold a prepared, **not yet wired** Workers Assets config for the legacy portal — enabling it is a Lane A call (second static worker vs. `public/` ingestion into the unified worker).

> [!WARNING]
> The unified worker is under a strict single-project lock: `deploy-cloudflare.yml` refuses to create any brand-new Cloudflare Worker unless secret `ALLOW_CREATE_NEW_WORKER=true` is explicitly set.

---

## 3. GitHub Actions CI/CD Pipeline

The repository enforces CI-gated production releases via [`.github/workflows/deploy-cloudflare.yml`](./.github/workflows/deploy-cloudflare.yml):

```mermaid
flowchart TD
    CI["ci.yml green on main"] --> RUN["workflow_run triggers deploy-cloudflare.yml"]
    GATE["Job 1: CI Gate (exact-SHA, fail-closed)"] -->|"eligible green run"| DEPLOY["Job 2: OpenNext deploy · sierra-estates (unified)"]
    GATE -->|"Failed CI & No Override"| BLOCK["Release BLOCKED (Fail Closed)"]
    DEPLOY --> LOCK{"Worker exists?"}
    LOCK -->|"no + ALLOW_CREATE_NEW_WORKER!=true"| REFUSE["Refuse: no brand-new worker"]
    LOCK -->|"yes"| SECRETS["npx wrangler secret bulk (runtime secrets)"]
    SECRETS --> VERIFY["five-endpoint live verification (apex, www, /api/health, openclaw-terminal, admin)"]
    VERIFY -->|"Apex not 200"| FAIL["Deploy marked failed"]
```

### Key GitHub Secrets & Environment Variables
| Variable Name | Secret / Env | Purpose |
|---|:---:|---|
| `CLOUDFLARE_API_TOKEN` | Secret | Cloudflare API token — `Workers Scripts:Edit` (account) + `Zone DNS:Edit` (zone `sierra-estates.net`). |
| `CLOUDFLARE_ACCOUNT_ID` | Variable | Cloudflare account identifier for wrangler + domain attach. |
| `NEXT_PUBLIC_SUPABASE_URL` | Public Env | Canonical Supabase project URL (`https://tyubilswpgmyjiaiyogh.supabase.co`). |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Public Env | Anonymous public Supabase API key for client-side reads (also build-time for both Next workers). |
| `SUPABASE_SERVICE_ROLE_KEY` | Secret | Server-only admin key for elevated mutations and RLS bypasses (synced to worker runtime). |
| `SESSION_SECRET` | Secret | HMAC-SHA256 signing secret for session cookies (synced to worker runtime). |
| `TELEGRAM_BOT_TOKEN` | Secret | Bot token for agency operations alerts (`@arias_sierra_blue_bot`). |
| `PROPERTY_FINDER_API_KEY` | Secret | Property Finder Enterprise Atlas v1 client key. |
| `PROPERTY_FINDER_API_SECRET` | Secret | Property Finder Enterprise Atlas v1 client secret. |
| `CRON_SECRET` | Secret | Bearer token authenticating `/api/cron/*` — used by the Worker's own cron router and by a manual dispatch, and synced to the worker runtime. |
| `GEMINI_API_KEY` / `OPENAI_API_KEY` / `DEEPSEEK_API_KEY` | Secret | LLM structured extraction, inventory matching & evaluation APIs. |
| `SHEETS_WEBAPP_URL` / `SIERRA_SECRET_KEY` | Env / Secret | Google Apps Script Web App endpoint + secret for Client_Requests, Career_Applications & Inventory sync. |
| `WHATSAPP_API_URL` / `OPENWA_ADMIN_API_KEY` / `WA_ADMIN_NUMBER` | Secret | OpenWA 8-line gateway URL, auth key & confidential admin phone (`<agency-whatsapp>`). |

### Startup Environment Validation (`core/env-validator.ts`)
Run `validateEnv({ strict: true })` (or inspect `GET /api/admin/prompts`) to fail fast with grouped diagnostics across all 5 service domains (`DATABASE`, `LLM_APIS`, `GOOGLE_SHEETS`, `WHATSAPP_TELEGRAM`, `DEPLOYMENT`).

---

## 4. Authoritative Datastore: Supabase Postgres

All persistent state (listings, leads, admin users, embeddings, media) resides in Supabase:

* **PostgreSQL Engine:** 149 migration files in `supabase/migrations/`, each mirrored under `apps/sierra-estates-realty/supabase/migrations/` and recorded as applied. `supabase/MIGRATION_NUMBERS.md` is the ledger; `public.schema_migrations` is what actually ran.
* **Spatial GIS:** Coordinates and polygon boundaries stored as GeoJSON geometry objects.
* **Vector Embeddings:** 768-dimensional `vector` columns for semantic listing matchmaker.
* **Media Storage:** Assets reside in `property-media` public storage bucket (`https://tyubilswpgmyjiaiyogh.supabase.co/storage/v1/object/public/property-media/`).
* **Migrations Command:**
  ```bash
  # Apply schema and verify connection
  pnpm deploy:supabase
  # Generate vector embeddings for unindexed units
  pnpm embeddings:generate
  # Synchronize compound polygon gazetteer
  pnpm gazetteer:sync
  ```

---

## 5. Worker & Outreach Control Plane

Long-running workers run in isolated runtimes rather than Next.js request threads:

### Local & Containerized Runners
* **OpenWA 8-Line WhatsApp Gateway (`:2785`):**
  Managed via `infra/docker-compose.rag-station.yml` with a Cloudflare Tunnel sidecar (`.tunnel-url`). Supports QR code pairing and 8-character phone pairing codes.
* **Workflow Runner (`:2786`):**
  Managed via `infra/docker-compose.runner.yml`. Executes the 26 numbered folders in `workflows/`; each script's status and cron are read from `public.workflows`, so a schedule change is a database row, not a redeploy.

### Scheduled GitHub Actions
* **`whatsapp-outreach.yml`:** Scheduled every 30 minutes during Cairo business hours (`10:00–20:00 Africa/Cairo`), defaulting to safe `WF_DRY_RUN=true`.
* **`agent-fleet.yml`:** Daily automated scheduled workflow executing backend policy gates, daily briefings, Property Finder sync, and threshold verification.

---

## 6. Scheduled Automation (Cron Jobs)

Scheduled jobs are fired by **Cloudflare Cron Triggers on the Worker itself**, not by GitHub Actions and not by any external scheduler. GitHub fired these crons on 32 of 34 days about nine hours late, so the schedule moved into `wrangler.jsonc` on 2026-12-21; `lib/server/cron-dispatch.ts` maps each slot to a job in `lib/server/automation-jobs.ts`.

| Trigger (UTC) | Jobs it fires | Purpose |
|---|---|---|
| `*/15 * * * *` | `tasks-reminders` | Due staff task reminders |
| `10 10-17 * * *` | `whatsapp-dispatch`, `client-followup` | Outbound WhatsApp dispatch and client follow-up, 12:10-19:10 Cairo |
| `25 */3 * * *` | `lead-timers`, `check-availability-sla`, `llm-catalog-refresh` | Lead timers, availability SLA, provider catalogue refresh |
| `5,10,20,35,40 2,3,6,10 * * *` | router slots: 02:05 `ingest-tiers`, 02:10 night, 03:20 inventory-sync, 03:35 memory-consolidation, 03:40 snapshot, 06:10 morning, 10:10 `sync-leads` | The daily and three-hourly windows |
| `15 4 1 * *` | `price-index` | Monthly price index on the first |

* **Mechanism:** each fire calls the same dispatcher the rest of the system uses, `https://sierra-estates.net/api/cron/dispatch/<job>` with `Authorization: Bearer $CRON_SECRET`; the dispatcher keeps its own dedupe guard and writes the `automation_runs` ledger row, so a cron fire and a deploy-triggered run landing together collapse to one. `.github/workflows/automations.yml` keeps `workflow_dispatch` only, so any job can still be run by hand. `__tests__/cron-dispatch.test.ts` asserts the triggers and the job list together, so a trigger cannot exist without a job.

---

## 7. Operational Verification & Health Checks

Before promoting any change or deployment, execute the full verification chain:

```bash
# 1. Type-check across monorepo packages
pnpm type-check

# 2. Run Vitest suite (857 tests across 94 suites)
pnpm test:root

# 3. Check for compiled twins and legacy runtime boundaries
node scripts/check-no-compiled-twins.mjs
node scripts/check-legacy-runtime-boundary.mjs

# 4. Probe live deployment capability and SBR gate
pnpm live:status
```

---

## 8. Rollback & Emergency Incident Runbook

1. **Cloudflare Worker Instant Rollback:**
   - Via CLI: `pnpm exec wrangler rollback --name sierra-estates`, or in the Cloudflare Dashboard under **Workers & Pages → sierra-estates → Deployments (Version history)** → select the last green version → **Rollback**. Version rollbacks are atomic and instant; the next green CI run will re-deploy on top.
2. **Database State Protection:**
   - Supabase schema migrations are strictly backward-compatible. Column additions are nullable or provide default values; column drops are only performed after code deprecation.
3. **WhatsApp Outbound Kill Switch:**
   - If an anomalous messaging pattern occurs, toggle `WHATSAPP_LIVE_OUTREACH=false` in the GitHub repository settings or terminate the OpenWA gateway container (`docker compose -f infra/docker-compose.rag-station.yml down`).
