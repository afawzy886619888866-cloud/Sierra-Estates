# Sierra Estates

AI-assisted real-estate platform for New Cairo / East Cairo, Egypt. It runs a public property website, an admin console, a Supabase-backed inventory, and a set of automation engines that collect listings, talk to owners over WhatsApp, and publish ads.

Live site: https://sierra-estates.net

> Status labels used below: **Live** (serving users), **Operational** (runs, but on an operator machine or Docker host, not at the edge), **Partial** (code exists, not fully wired or not verified end to end), **Planned** (design or docs only). When code and this file disagree, the code wins. Please fix this file.

## Contents

1. [What is in this repo](#1-what-is-in-this-repo)
2. [How the parts connect](#2-how-the-parts-connect)
3. [The four engines](#3-the-four-engines)
4. [Repository layout](#4-repository-layout)
5. [Live vs planned](#5-live-vs-planned)
6. [Requirements](#6-requirements)
7. [Setup and run](#7-setup-and-run)
8. [Test and check](#8-test-and-check)
9. [Deploy](#9-deploy)
10. [Rules the system must keep](#10-rules-the-system-must-keep)
11. [More documentation](#11-more-documentation)

## 1. What is in this repo

| Part | Where | Tech | Status |
|---|---|---|---|
| Public site and admin console | `apps/sierra-estates-realty` | Next.js (App Router), React, Tailwind, deployed as one Cloudflare Worker through OpenNext | Live |
| Database, auth, storage | `supabase/` (migrations) | Supabase Postgres with RLS, `pgvector`, Storage | Live |
| Workflow runner (scheduled automations) | `workflows/` | Node.js, PM2 or Docker | Operational |
| WhatsApp multi-line gateway | `apps/agents/whatsapp-multi-session`, `services/openwa` | Node.js (OpenWA) | Operational |
| Intelligence API | `apps/api`, `sierra_webhook.py` | Python FastAPI | Operational |
| Shared TypeScript libraries | `packages/*` | TypeScript | Used by the app and scripts |
| Operator scripts | `scripts/` | Node.js, tsx, Python | Operational |
| Legacy static SPA | `deploy/` | Plain HTML/JS | Legacy, kept for reference |

## 2. How the parts connect

```mermaid
flowchart TD
    Visitor["Visitors (web)"] --> CF["Cloudflare DNS and edge"]
    CF --> Worker["Cloudflare Worker 'sierra-estates'\napps/sierra-estates-realty"]
    Worker -->|"public, redacted views"| DB[("Supabase\nPostgres, Auth, Storage, pgvector")]
    Admin["Admin (admin host, behind Cloudflare Access)"] --> Worker

    subgraph Operator["Operator host (PM2 or Docker)"]
        Runner["Workflow runner\nworkflows/runner.js"]
        WA["WhatsApp gateway\napps/agents/whatsapp-multi-session"]
        Bridge["Admin bridge\nworkflows/sierra-admin-bridge.mjs"]
        API["FastAPI\nsierra_webhook.py, apps/api"]
    end

    Runner <--> DB
    Runner <--> WA
    Runner <--> API
    Bridge <--> Runner
    Owners["Owners and brokers (WhatsApp)"] <--> WA
    Sheets["Google Sheets (mirror)"] <--> Runner
    API --> PF["Property Finder API"]
    Telegram["Telegram intake"] --> Runner
```

Reading the diagram:

- The website only reads public, redacted data from Supabase. Owner contact data never reaches the browser.
- Everything that talks to owners (WhatsApp, Telegram, email) runs on the operator host, not at the edge. The runner schedules it and records results in Supabase.
- Google Sheets are a mirror for humans. Supabase is the source of truth.
- Worker secrets and `.env` values live outside git. See `.env.example` for the variable names.

### Data flow for a listing

```mermaid
flowchart LR
    In["Intake: WhatsApp groups, Telegram, web form, Sheets"] --> Parse["Parse and classify (Gemini, Arabic NLP)"]
    Parse --> Norm["Normalize phone, build unit code"]
    Norm --> Dedup["Deduplicate"]
    Dedup --> DB[("Supabase listings")]
    DB --> Gate["Publish gates (photos, data quality)"]
    Gate --> Site["Website and map"]
    Gate --> PF["Property Finder feed"]
    DB <--> Sheets["Sheets mirror"]
```

## 3. The four engines

The automation side is organised as four engines. Details: `docs/FOUR_ENGINE_AUTOMATION_ARCHITECTURE.md`.

| Engine | Job | Main code | Command |
|---|---|---|---|
| 1. Memory | Leads, owner history, price-drop tracking, notes | `packages/memory-engine`, `packages/obsidian`, `packages/agents` | `pnpm write-memory` |
| 2. Inventory, RAG and map | Serve geocoded listings, match photos to compounds, queue photo gaps | `apps/sierra-estates-realty/app/api/inventory`, `scripts/openclaw-task-runner.ts` | `pnpm harvest:photos` |
| 3. Evaluation harness | Reasoning scenarios (valuation, Arabic intent) and health thresholds | `packages/deepseek-harness`, `scripts/run-harness.ts`, `scripts/check-thresholds.ts` | `pnpm run-harness`, `pnpm check-thresholds` |
| 4. Workflows and syndication | Scheduled WhatsApp, Sheets and Supabase loops, Property Finder ads and leads | `workflows/`, `packages/property-finder-api`, `scripts/sync-propertyfinder.ts` | `pnpm automation:cycle` |

## 4. Repository layout

pnpm monorepo (`pnpm-workspace.yaml`) with Turborepo for build, lint and test.

```
apps/
  sierra-estates-realty/   Website and admin (Next.js). The only app deployed to the edge.
  api/                     FastAPI services (ad scoring, Property Finder sync, memory)
  agents/                  Bots: WhatsApp multi-session, scraper, Vertex agent, Telegram bot
  automations/, whatsapp-bot/   Smaller TypeScript services
packages/                  Shared libraries (db, shared, ui, agents, memory-engine, ...)
workflows/                 Numbered automations 01..23, runner.js, admin bridge
supabase/                  SQL migrations, RLS tests
scripts/                   Operator and maintenance scripts (build, sync, checks)
infra/                     Docker, Cloudflare, AWS, Kubernetes, n8n definitions
deploy/                    Legacy static SPA (not the production path)
services/openwa/           WhatsApp gateway service files
docs/                      Architecture notes, runbooks, reports
.github/workflows/         CI, deploy and scheduled jobs
```

A fuller map, including what is safe to move and what is not, is in [`docs/REPO-MAP.md`](./docs/REPO-MAP.md).

## 5. Live vs planned

| Area | Status | Notes |
|---|---|---|
| Public website, search, map, listing pages | Live | One Cloudflare Worker serves the main, `www` and admin hosts |
| Price & Yield Lab on the home page | In review | Uses recorded listings only; says "too few listings" under 3 comparables |
| Admin console | Live | Behind Cloudflare Access |
| Supabase inventory and RLS | Live | Migrations in `supabase/migrations` |
| Workflow runner and WhatsApp gateway | Operational | Run on an operator host. Exact host state is not tracked in git |
| Property Finder syndication | Partial | Code and feeds exist; live publishing depends on account credentials |
| GitHub-hosted CI | Blocked | Actions minutes are exhausted, so CI cannot gate merges until billing is restored |
| GitHub scheduled workflows | Overlap | They duplicate the runner. Do not run both for owner outreach |
| Docker runner migration | Planned | `infra/DOCKER-RUNNER-MIGRATION.md` |
| Multi-agent fleet, omnichannel syndication | Planned | See `docs/MULTI_AGENT_ENGINE_ARCHITECTURE.md`, `docs/OMNICHANNEL_SOCIAL_SYNDICATION_PLAN.md` |

## 6. Requirements

- Node.js 20 or newer
- pnpm 9 (`packageManager` is pinned to 9.15.4)
- Python 3.10 or newer for `apps/api` and Python scripts
- A Supabase project, a Cloudflare account, and the credentials listed in `.env.example`
- Memory: a full production build of the website needs roughly 4 GB free RAM. Use `pnpm --filter sierra-estates-client-page build:low-memory` on hosts with less than 7 GB

Never commit secrets. `.env` files are ignored by git.

## 7. Setup and run

```bash
pnpm install
cp .env.example .env            # fill in values locally
pnpm dev                        # website on http://localhost:3000
```

Other parts, each in its own terminal:

```bash
pip install -r requirements.txt
python sierra_webhook.py        # FastAPI, port 8000
node workflows/runner.js        # workflow runner, port 2786
pnpm openwa:8lines              # WhatsApp gateway, port 2785
npx pm2 start ecosystem.config.cjs   # all four daemons under PM2
npx pm2 status
```

Do not start the runner or the gateway against real owner data unless you mean to: they send real messages.

## 8. Test and check

```bash
pnpm lint                       # repo boundary checks plus lint
pnpm type-check
pnpm test                       # package tests plus root Vitest suite
pnpm --filter sierra-estates-client-page test
pnpm check:public-env           # no secrets in public env vars
pnpm check:hygiene
pnpm test:rls                   # Supabase row-level security tests
```

## 9. Deploy

Website (Cloudflare Worker `sierra-estates`), from `apps/sierra-estates-realty`:

```bash
node scripts/ensure-snapshot.mjs
pnpm exec next build --webpack            # or: pnpm build:low-memory (app script)
npx opennextjs-cloudflare build --skipNextBuild --minify
npx wrangler deploy                       # needs CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID
```

The GitHub workflow `deploy-cloudflare.yml` does the same and needs manual approval. Merging to `main` does not deploy.

Rollback: `wrangler versions list`, then `wrangler rollback <version-id>`, or redeploy the previous version from the Cloudflare dashboard.

Database: migrations in `supabase/migrations`, applied with `pnpm deploy:schema` or the `deploy-supabase.yml` workflow.

More: [`DEPLOYMENT.md`](./DEPLOYMENT.md), `docs/deployment/`.

## 10. Rules the system must keep

1. Owner and broker phone numbers never appear in public views or client-facing API responses. Public inquiries go to the agency contact only.
2. Supabase is the source of truth. Sheets and feeds are mirrors.
3. Phones go through `normalizeEgyptianPhone()`. Units get deterministic codes.
4. Valuations and yields come from recorded listings and visible user inputs. Nothing on the site is invented. When data is too thin, the page says so.
5. Side effects (Sheets, Telegram, Supabase calls) return explicit success or error. No silent failures.
6. Merging never deploys. A deploy needs an explicit go-ahead.

## 11. More documentation

- [`ARCHITECTURE.md`](./ARCHITECTURE.md): system design and diagrams
- [`docs/REPO-MAP.md`](./docs/REPO-MAP.md): folder-by-folder map and cleanup proposals
- [`docs/FOUR_ENGINE_AUTOMATION_ARCHITECTURE.md`](./docs/FOUR_ENGINE_AUTOMATION_ARCHITECTURE.md): the four engines
- [`DEPLOYMENT.md`](./DEPLOYMENT.md), [`SECURITY.md`](./SECURITY.md), [`CONTRIBUTING.md`](./CONTRIBUTING.md), [`API.md`](./API.md), [`TEST_INFRA.md`](./TEST_INFRA.md)
- [`workflows/README.md`](./workflows/README.md): the numbered automations
- [`infra/README.md`](./infra/README.md): Docker, Cloudflare, AWS, Kubernetes
