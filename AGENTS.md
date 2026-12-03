# Sierra Estates — Agent Guide

Read this first. It replaces the retired MCD protocol; the archive is in `docs/archive/mcd/`.

## Ground truth
- Supabase is the sole system of record. Google Sheets tabs are mirrors. A failed Supabase write fails the request — never fake success, never `local-*` ids.
- No fabricated data. An unreachable source returns an empty set, not a guess.
- Phone normalization: `apps/sierra-estates-realty/lib/utils/phone.ts` (`normalizeEgyptianPhone`).
- Unit codes: `apps/sierra-estates-realty/lib/server/unit-codes.ts` — deterministic, never random, never re-minted on re-ingest.
- Honest side effects: sheet / Telegram / WhatsApp writes report `ok:false` with the error.
- Secrets stay server-side. `.env.example` is canonical.

## How to work here
- No phase gate. A request to fix or change code is authorized for the scope asked. No board, no contract card, no local service is required to start.
- Nothing in this repo depends on a server on port 8888. If a tool or doc asks you to start a Command Deck, it is stale: say so and continue.
- Smallest correct diff. Fix the cause, not the symptom. No unrelated refactors.

## Checks before you call it done
pnpm lint
pnpm type-check
pnpm --filter sierra-estates-client-page test:ci
pnpm build

<!-- BEGIN:turborepo-agent-rules -->

# This is NOT the Turborepo you know

Turborepo configuration, task behavior, and CLI commands can vary between installed versions and may differ from your training data. Resolve the `turbo` package from this file's directory or relevant workspace; in monorepos, it may not be visible from the repository root. For example, run `node -p "require.resolve('turbo/package.json')"` from a workspace that depends on `turbo`.

Read `docs/README.md` inside that installed package first, then read the relevant pages from its `docs/` directory before changing Turborepo configuration or commands. Heed deprecation notices. These bundled docs match the installed package version and are available without network access.

This block is written and re-added by `turbo` before repository-scoped commands when an AI agent is detected. In the Turborepo source repository, its template is defined in `crates/turborepo-cli/src/cli/agent_guidance.rs`. Removing the managed block while updates are enabled means a later qualifying invocation will add it again. Set `"agentGuidance": false` in the root `turbo.json` or `turbo.jsonc` to opt out; this does not remove an existing block. Keep the block committed with your work to avoid an uncommitted change on the next agent invocation.
<!-- END:turborepo-agent-rules -->
<<<<<<< HEAD
=======

---

## Sierra Estates — Platform Agent Guide (Module 1–5 Revision, 2026-11-15)

## Core rules

1. **Supabase is the sole system of record.** Google Sheets tabs are mirrors. A failed Supabase write fails the request — never fake success (`local-*` ids are forbidden; the old dev fallbacks in `/api/inquiries` and `/api/careers/apply` were removed).
2. **No fabricated data** — matchers/feeds return empty sets when sources are unreachable.
3. **Phone normalization**: every intake surface uses `apps/sierra-estates-realty/lib/utils/phone.ts` (`normalizeEgyptianPhone` → `+20XXXXXXXXXX`, Arabic-Indic digits handled; invalid → rejected).
4. **Canonical unit codes**: `lib/server/unit-codes.ts` — `SE-SL/SE-RNT-[AREA]-[SERIAL]`, gazetteer area codes (`HYD`, `MVI`, `MVD`, `PK`…), deterministic serials (re-ingest never mints a second identity). Never random codes.
5. **Telegram HTML escaping** — values pass through `escapeTelegramHtml` (re-exported by `lib/services/TelegramNotifier.ts`).
6. **Honest side effects** — sheet/Telegram writes report `ok:false` + error on failure; no silent `ok:true`.

## Key modules added in this revision

| Concern | File(s) |
| --- | --- |
| Client Request pipeline (Module 2) | `lib/services/ClientRequestPipeline.ts`, `lib/actions/client-request.ts`, `app/api/admin/client-requests/route.ts` |
| Careers pipeline (Module 3) | `lib/actions/career-application.ts`, `components/client/CareerApplicationForm.tsx`, `app/(site)/career/CareerPage.tsx` |
| Add Listing pipeline (Module 4) | `lib/services/AddListingPipeline.ts`, `app/api/listings/add/route.ts`, `components/client/PublicAddListingForm.tsx`, `components/admin/command-center/QuickAddListingDrawer.tsx` |
| Google Sheets v4 writer | `lib/services/GoogleSheetsV4Service.ts` (tab auto-create, append, update-by-key) |
| Telegram notifier | `lib/services/TelegramNotifier.ts` (role lanes: hr / sales_advisor / team_leader / ceo / general) |
| Phone utils | `lib/utils/phone.ts` |

## End-to-end data flow

```text
ingestion (web forms / WhatsApp / Telegram / cron)
  → AI parsing (Gemini) & unit coding (unit-codes.ts)
  → dedup (phone + compound + unit-no./BUA ±5% — AddListingPipeline.findDuplicateListing)
  → Supabase persistence (packages/db, service-role)
  → Google Sheets sync (GoogleSheetsV4Service + Apps Script bridge for owner tabs/Drive)
  → Telegram 1-to-1 & group notifications (TelegramNotifier role lanes)
```

## Cache revalidation contract (admin inventory mutations)

`bustInventoryCache()` + `revalidateTag('inventory', 'max')` + `revalidatePath('/admin…')` —
reference implementation in `app/api/listings/add/route.ts` and `app/api/admin/listings/[id]/route.ts`.

## Migrations (this revision)

- `supabase/migrations/20261115_046_client_requests_pipeline.sql` — `client_requests` table + RLS, career scorecard columns (`role_applied`, `work_mode`, `experience_years`, `brokerage`, `cv_file_path`, `scorecard_rating`, `stage`, `stage_notes`), storage buckets (`property-media`, `career-applications`), `whatsapp_lead_sessions` DDL backfill.
- `supabase/migrations/20261115_047_units_views_reproducible.sql` — `units`/`real_available_units` views DDL, `listings.floor`/`listings.availability` + availability↔status trigger, dedup indexes.

## Environment

`.env.example` is canonical. New keys: `GOOGLE_SERVICE_ACCOUNT_KEY` (raw/base64 service-account JSON), `GOOGLE_SHEET_ID`, tab overrides (`CLIENT_REQUESTS_TAB`…), `TELEGRAM_HR_CHAT_ID`, `TELEGRAM_GENERAL_CHAT_ID`, `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_ZONE_ID`.

---

## Official Production Hosting Announcement (2026-11-19 · Cloudflare Cutover Complete)

- **Sole Production Host:** Unified Cloudflare Worker **`sierra-estates`** (`@opennextjs/cloudflare`, Account `22804b3ba513993444a33357d7bca953`, Zone `sierra-estates.net` / `e2263fa4159f29a08a8d589d08e9ce8e`).
- **Active Domains:** `https://sierra-estates.net`, `https://www.sierra-estates.net` (public), and `https://admin.sierra-estates.net` (Admin OS via Next.js host rewrite + Cloudflare Zero Trust Access).
- **Single-Project Lock:** `.github/workflows/deploy-cloudflare.yml` ONLY updates existing `sierra-estates` and fails closed if any attempt would create a new Worker without explicit `ALLOW_CREATE_NEW_WORKER=true`.
- **Production Deployment:** Cloudflare Workers is the sole web deployment target; `.github/workflows/deploy-cloudflare.yml` is the gated production path. Firebase deployment is retired.
- **Canonical Announcement & Sync Script:** See `docs/CLOUDFLARE_MIGRATION_ANNOUNCEMENT.md` and `scripts/sync-sierra-cloudflare-and-memory.ps1`.

---

## Chief Delivery & Self-Improving Zero-Cost RAG Manager Agent

- **Always prioritize `$0` / free tier** (Cloudflare Workers Free `sierra-estates`, Supabase Postgres `gaxfqcietzoonlmatiot`, Free LLM Router `agent_llm_providers`) and minimize file/module count by merging and reusing existing services instead of creating parallel files or docs.
- **Project Hub & Roadmap:** See [`docs/PROJECT_HUB.md`](docs/PROJECT_HUB.md) and [`docs/IDEAS_AND_ROADMAP.md`](docs/IDEAS_AND_ROADMAP.md).
- **Manager Skill & Outsourcing Brief:** Any agent acting as Delivery / Engineering / RAG Manager MUST load [`.agents/skills/sierra-delivery-manager/SKILL.md`](.agents/skills/sierra-delivery-manager/SKILL.md) and use [`docs/MANAGER_AGENT_BRIEF.md`](docs/MANAGER_AGENT_BRIEF.md) for task delegation packets, strict file locks, player roles (CEO `a.fawzy8866@gmail.com`, scoped `sierraestatesrealty@gmail.com` Inventory/Bot account, Lane A/B, external agents like GLM-5.3), and the closed-loop `$0` self-improving RAG evaluation flywheel.
>>>>>>> origin/backup/vercel-removal-wip-20261128
