# Sierra Estates: Comprehensive Operational Gap Analysis & Action Plan
**Domain Focus:** Automation & Workflows | Inventory & Listing Lifecycle | Property Finder Integration | Unified Intake & ML Scoring  
**Revision Status:** **Updated Nov 16, 2026 — Phases 1–5 Engineering Gaps Resolved (`e1054b919` on `main`)**

---

## Executive Summary

Following the architectural scan of the Sierra Estates monorepo and the subsequent **Phase 1–5 Full-Stack Stabilization execution (Commit `e1054b919`)**, the core structural fragmentation gaps are **now resolved in code and verified across CI gates**:

- **Control Plane & Session Resilience:** `workflows/runner.js` (`:2786`) now exposes `/health`, dispatches `P0_INBOUND`, and runs under PM2 (`ecosystem.config.cjs`, `500M` restart cap). WhatsApp sessions are guarded by `session-guardian.ts` (`!chat.isGroup`, disconnect QR alerts, and `outreach_dead_letter_queue` `1h / 4h / 24h` exponential backoff), and Telegram webhooks persist raw updates in `inbound_telegram_audit_log` with `UNASSIGNED_DISPATCH_FALLBACK`.
- **Single System of Record & Arabic/WebP Intake:** `version_id` + `rpc_update_unit_field` prevent stale sheet overwrites; `@sierra-estates/arabic-nlp` + `02-gemini-property-classifier` triage rent/sale/demand deterministically (`>= 0.85` staging / `< 0.85` Telegram review); `03-media-harvester` mirrors WhatsApp images to WebP in `unit-photos/{unit_id}/{index}.webp`; and `14-sheets-supabase-sync` + `09-owner-outreach` handle composite matching, `WF_SHEET_WRITE_URL` fallback, `tier_2_search_only`, and `Excluded_Brokers`.
- **Property Finder Gate, LightGBM Scorer & Unified Intake:** Fuzzy Jaro-Winkler compound matching + `< 3` photo owner alerts live in `publish-gate.ts`; Property Finder inbound webhooks fast-track `P0_INBOUND` leads to `13-paced-outreach`; `/api/ml/train-and-score` is mounted in FastAPI (`3/3` pytest pass); and `/api/listings/intake` + `/api/viewing-requests` unify public forms with top-3 `tier_1` matching and `RequestsSpreadsheetView` rendering.

---

## 1. Automation & Workflow Engine — ✅ Resolved in Commit `e1054b919`

1. **✅ Control Plane Supervision (`workflows/runner.js` + `ecosystem.config.cjs`):**
   - **Resolved:** Added `/health` liveness route, `P0_INBOUND` handling, PM2 `ecosystem.config.cjs` (`max_memory_restart: '500M'`, `autorestart: true`), and updated `scripts/start-detached-daemons.ps1`. PM2 `sierra-workflow-runner` is active (`status: online`).
   - **Remaining Live Cutover Note:** A pre-existing Docker container (`sierra-workflow-runner`) still maps `127.0.0.1:2786->2786/tcp` on this workstation while PM2 serves on `0.0.0.0:2786`. Retire/replace that container when moving loopback traffic solely to PM2.

2. **✅ WhatsApp Session Guardian & Outreach DLQ (`apps/agents/whatsapp-multi-session/src/session-guardian.ts` & `workflows/13-paced-outreach/paced-outreach.js`):**
   - **Resolved:** Enforced `if (!chat.isGroup) return;` in `harvester.js`, added urgent Telegram QR/pairing notifications on `disconnected` / `loggedOut`, and wired failed `13-paced-outreach` sends into `outreach_dead_letter_queue` (`20261115_049`) with `1h / 4h / 24h` backoff.

3. **✅ Telegram Webhook Audit & Fallback (`app/api/telegram/webhook/route.ts` & `lib/server/telegram-role-chats.ts`):**
   - **Resolved:** Every inbound webhook payload is persisted into `inbound_telegram_audit_log` before parsing, and null/missing role chats route to `UNASSIGNED_DISPATCH_FALLBACK`.

---

## 2. Listing & Inventory Management — ✅ Resolved in Commit `e1054b919`

1. **✅ Optimistic Locking & Privacy (`20261115_049` + `14-sheets-supabase-sync/sync.js` + `09-owner-outreach/outreach.js`):**
   - **Resolved:** Added `version_id` + `rpc_update_unit_field`, `public_properties_view` (excluding owner/broker phone & name columns), composite row matching `(phone_last7, compound, price)` / `Unit_Code`, automatic `WF_SHEET_WRITE_URL` (`upsert_units`) fallback when `GOOGLE_SERVICE_ACCOUNT_JSON` is unset, `tier_2_search_only` classification, and `Broker Excluded` routing to `Excluded_Brokers`.

2. **✅ Deterministic Arabic NLP Pre-Filter (`packages/arabic-nlp` & `workflows/02-gemini-property-classifier/index.js`):**
   - **Resolved:** Deterministic Rent/Sale (`إيجار/شهري/سنوي` vs `كاش/تقسيط/مقدم/أوفر`), Demand/Supply (`مطلوب` vs `معروض`), and Broker/Owner rules run before Gemini 2.5 Flash extraction, staging `>= 0.85` confidence and sending Telegram inline `"Rent or Sale?"` triage for `< 0.85`.

3. **✅ WebP Media Mirroring (`workflows/03-media-harvester/index.js`):**
   - **Resolved:** Downloads image buffers, converts to WebP (`1920px` max, `80%` quality), uploads to Supabase Storage `unit-photos/{unit_id}/{index}.webp`, and stores permanent CDN URLs in `properties.images` and `photo_count`.

---

## 3. Property Finder Integration, ML Ad Scorer & Unified Intake — ✅ Resolved in Commit `e1054b919`

1. **✅ Fuzzy Compound Gazetteer & Photo Alert (`compound-gazetteer.ts` + `publish-gate.ts`):**
   - **Resolved:** Jaro-Winkler matching (`resolveCanonicalCompoundFuzzy >= 0.82`) + Arabic/English aliases auto-resolve variants like `ميفيدا التجمع` -> `Mivida` and `هاي سيلو` -> `Hyde Park` (preserving strict exact pin lookup where required), and `evaluateWithPhotoAlert` emits Telegram alerts when an eligible direct-owner unit has `< 3` photos.

2. **✅ P0 Inbound Lead Speed-to-Lead (`app/api/webhooks/property-finder/route.ts` + `lib/server/p0-inbound-dispatch.ts`):**
   - **Resolved:** Inbound Property Finder buyer leads dispatch directly to `13-paced-outreach` with `priority: "P0_INBOUND"` for `< 60s` WhatsApp outreach.

3. **✅ LightGBM Ad Scorer & Unified UI Pipelines:**
   - **Resolved:** `/api/ml/train-and-score` (`apps/api/routers/ad_scoring.py`, `3/3` pytest pass, `dry_run: true` HTTP 200) paired with active n8n workflow `infra/n8n-workflows/05-ml-ad-scoring.json` (using `X-N8N-Secret`); `/api/listings/intake` wired to `/list-property` and `apps/easy-listing` (confidence badges `< 0.75` + live PF Title `30–47` & Description `750–2,000` char counters); `/request`, `/ar/request`, and `/ar/add-request` wired to `/api/viewing-requests` attaching top-3 `tier_1_top_ad` / `tier_1_broker_top` `Unit_Code`s to `RequestsSpreadsheetView`.

---

## 4. Verification Baseline & Remaining Live Actions

### Verified Checks (Post-Edit Final Gate)
- `pnpm turbo run type-check lint test build --filter=sierra-estates-client-page`: **16/16 tasks passed** (Jest: **186 passed, 1 skipped**; **1,871 passed, 13 skipped**; ESLint: **0 errors**; Next.js build green)
- `pnpm --filter sierra-easy-listing type-check`: **passed (`tsc --noEmit`)**
- `python -m pytest apps/api/tests/test_ad_scoring.py -v`: **3/3 passed**
- `bash supabase/tests/run-rls-tests.sh`: **12/12 offline checks PASS** (`SUPABASE_ACCESS_TOKEN` live checks skipped without token)
- `node .agents/skills/floorplan/scripts/build.mjs .`: **1,986/1,986 files (0.0% unassigned) · 390/390 routes · 55/55 modules · 63 screens · 19 recent-work cards · HEALTH: 0 important, 1 worth fixing (37 large files), 6 minor**

### Remaining Live Actions & Floorplan Audit Backlog
1. **Apply Migrations `048` & `049` Live:** Run with `SUPABASE_ACCESS_TOKEN` / `SUPABASE_DB_URL` set, then verify live RLS checks (`pnpm test:rls`).
2. **Set Live Environment Variables:** `WF_SHEET_WRITE_URL`, `WF_SHEET_WRITE_SECRET`, `UNASSIGNED_DISPATCH_FALLBACK`, `RUNNER_API_KEY`, `WORKFLOW_RUNNER_URL`, `N8N_WEBHOOK_SECRET`, `PYTHON_API_URL`, and optional keys (`SENDGRID_API_KEY`, `GOOGLE_CSE_API_KEY`, `NEXT_PUBLIC_OPENWA_MAP_URL`, `MCP_DEV_REDIRECT_URI`).
3. **Optional Loopback Cutover:** Retire stale Docker `sierra-workflow-runner` container holding `127.0.0.1:2786` if switching loopback traffic exclusively to PM2.
4. **Code-Level Security, RLS & Stub Backlog (Surfaced by Full `1,986`-File / `390`-Route Floorplan Review):**
   - **Database RLS & Schema Drift:** Restrict `"client_requests_staff_access"` in `20261115_046_client_requests_pipeline.sql` (`FOR ALL TO authenticated USING (TRUE)`) to `public.is_staff()`, and synchronize `apps/sierra-estates-realty/supabase/schema.sql` with root `supabase/schema.sql`.
   - **Unauthenticated Routes:** Gate `apps/easy-listing` (`/api/save`, `/api/extract`, `/api/generate`), `apps/sierra-estates-realty` (`/api/whatsapp/{pairing-code,qr,heartbeat}`, `/api/inventory/scan-and-merge`, `/api/listings/owner-intakes`, `/api/agent-orchestrator`, `/api/contracts/[id]/sign`, `/api/integrations/jira`, `/api/broker-brain`, `/api/concierge/{dashboard,complete}`, `/api/memory/ecc`, `/api/mcp/oauth/{authorize,register}`, `/api/teasers/video`), `apps/api/main.py`, `apps/agents/vertex-omni-agent/api.py`, `worker.js` (`/api/pair/reload` & local auth bypass), `packages/memory-engine/src/api-router.ts`, and `workflows/sierra-admin-bridge.mjs` (`:2790`).
   - **Hardcoded Fallbacks & Simulated Handlers:** Remove fallback secret/URL literals when env vars are unset (`easy-listing` `/api/save`, `sync/sheet-webhook`, `admin/whatsapp/{screen,outbox,qr}`, `email-alert-service.ts`, `multiLineListener.ts`, `worker.js`) and replace or retire simulated/stubbed handlers (`/api/internal/*`, `/api/admin/{workflows/[id],agents/repair,deploy}`, `/api/sync/obsidian`, `/api/closer/initiate`, `/api/concierge/voice-briefing`, `/api/intelligence/deepseek-reasoning`, `VipInquiryModal.tsx`, `CareerSheetSyncService`/`RequestSheetSyncService` `{ ok: true, error }`, and `17-atlas-sync-guardian/atlas.js` `isPublishedToPF = true` on connector fallback).
