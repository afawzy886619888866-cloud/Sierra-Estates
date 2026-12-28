# Sierra Estates — Technical Operations Guide

Single operational reference for data sync, the admin console, local PC daemons, and WhatsApp agent workflows. Canonical system identities (URLs, Cloudflare Worker, Supabase project ref, sheet ID, retired platforms) live only in [`PROJECT.md`](../PROJECT.md) under **The system, in facts**. Live health counts and run status live in [`BRAIN.md`](../BRAIN.md) (generated) and `/admin/brain`.

---

## 1. `King Master` Inventory Sync & Writeback

- **Source workbook:** `King Master` (`PROJECT.md` holds the canonical ID), tab `Master_Inventory`, 27 columns `A:AA` (Z = `Source Tab`, AA = `Listed on PF`).
- **Two-tab invariant (R50 / `config/sierra.config.json`):** `tabPolicy.createMissingTabs` is `false`. The `Available` tab is a read-only `QUERY` view over `Master_Inventory` — no writer may create missing tabs or write into the `Available` view.
- **Daily sheet → Supabase sync (`03:20 UTC` / `05:20 Africa/Cairo`):**
  - Triggered by the Cloudflare Worker cron router (`apps/sierra-estates-realty/wrangler.jsonc` -> `lib/server/cron-dispatch.ts`), which dispatches `.github/workflows/inventory-sync.yml` via `GITHUB_DISPATCH_TOKEN` (also invocable manually via `workflow_dispatch` or `GET /api/cron/sync-master-sheet`).
  - Executed by `scripts/inventory/sync-master-sheet.mjs` using keyless OIDC / Workload Identity Federation (no service-account JSON stored on the Worker).
  - Unit identity is deterministic (`Unit Code` / `dupe_check_hash`), coordinates come from stored compound pins or the built-in gazetteer (never invented), and writes obey `can_transition_listing` and `R32` price sanity checks.
- **7 operational feedback & tracking columns:** `Master_Inventory` carries 27 columns (`A:AA`) combining core unit attributes with the 7 operational status/feedback/tracking columns (`Availability`, owner/outreach status & feedback notes, verification timestamps, `Source Tab`, and `Listed on PF`) aligned dynamically by header name rather than hard-coded column indices.
- **15-minute writeback & outbox cadence:** Outbound operational queues and sheet writebacks (`workflows/14-sheets-supabase-sync/sync.js`, `whatsapp-dispatch`, and the `*/15` Worker cron slot) drain approved updates on a 15-minute cycle. `workflows/14-sheets-supabase-sync/sync.js` defaults to dry-run (`WF_DRY_RUN` unset = dry); live writes require `WF_DRY_RUN=0` explicitly.

---

## 2. Admin Console (`admin.sierra-estates.net`)

- **Hosting & access:** Served by the single Cloudflare Worker `sierra-estates` (`next.config.ts` rewrites the `admin` host to `/admin`), gated by **Cloudflare Zero Trust Access** plus a signed `sierra_sess` session cookie (`lib/server/auth-guard.ts`, `ROLE_PERMISSIONS`, default-deny).
- **Theme:** Light Theme default (`[data-theme="light"]`), Arabic + English together (`R28`).
- **Six navigation hubs** (`apps/sierra-estates-realty/components/admin/console-six.ts`):
  1. **Dashboard** (`/admin/dashboard`) — Board, Overview (`/admin`), Morning screen (`/admin/today`), Commission report.
  2. **CRM** (`/admin/pipeline`) — Pipeline, Leads, Property Finder leads, Client requests, Client follow-up (`/admin/client-followup`), Owners & brokers, Owner intakes.
  3. **Inventory** (`/admin/properties`) — Properties, Unified inventory OS, Units studio, Units grid, Easy listing, Property Finder approvals.
  4. **WhatsApp station** (`/admin/whatsapp`) — Station controls, Broker batch, Outreach campaigns.
  5. **Workflows** (`/admin/queue`) — Work queue, Needs media, Tasks, Workflow operations (`/admin/workflow_ops`), Console all screens, Applications, PC console (`/admin/pc`).
  6. **Agents** (`/admin/office`) — Agents & bots office, AI agents workflow, Agent intelligence, Hunter, Training & recruitment, Applicants.
- **Diagnostics & platform utilities** (footer utility cluster + operational screens):
  - **`/admin/brain`** — Live Brain view backed by the generated `BRAIN.md` snapshot and memory status.
  - **`/admin/errors` & error monitoring** — Error visibility across failed runs, DLQ items, and webhook errors is surfaced through `/admin/queue`, `/admin/workflow_ops`, and the `WorkflowHealthPanel` (`GET /api/admin/workflow-health`); `/admin/errors` routes into the console's error/failure diagnostic surface when enabled.
  - **`/admin/system-map`** — Code-derived page-by-page map (`lib/admin/system-map.ts`) showing every admin screen, its live data sources, and any read-only or unwired screens.

---

## 3. Local PC Stack (`ecosystem.config.cjs`), Heartbeat & `line-2` Protection

Everything that holds a live WhatsApp session or runs local workflows runs on the owner's Windows PC under PM2 (`ecosystem.config.cjs`) and is reached from Cloudflare via Cloudflare Tunnel — never from a second cloud host.

### Four Local PM2 Daemons

| PM2 App | Port | Entrypoint | Responsibility |
| --- | ---: | --- | --- |
| `sierra-openwa-gateway` | `2785` | `apps/agents/whatsapp-multi-session/worker.js` | Multi-session OpenWA / Baileys WhatsApp gateway (sole WhatsApp transport; `WA_PERSIST_SESSIONS=true`). |
| `sierra-workflow-runner` | `2786` | `workflows/runner.js` | Polls `public.workflows`, executes due local workflow scripts, records exit code/duration, exposes `/api/health` on `127.0.0.1`. |
| `sierra-admin-bridge` | `2790` | `workflows/sierra-admin-bridge.mjs` | Authenticated local bridge relaying admin/webhook commands to local daemons. |
| `sierra-fastapi-engine` | `8000` | `sierra_webhook.py` | Local Python FastAPI webhook and processing engine. |

### Heartbeat (`scripts/local/heartbeat.mjs`)

- Posts every **60 seconds** (`HEARTBEAT_INTERVAL_MS=60000`) to `POST https://sierra-estates.net/api/local/heartbeat` authenticated with `LOCAL_HEARTBEAT_KEY` (loaded from `scripts/local/.env.bridge`).
- Collects best-effort health for OpenWA (`:2785`), Workflow Runner (`:2786`), local n8n (`:5678`), and the Cloudflare Tunnel URL so the admin console reflects real PC status without calling the PC directly.
- Operator modes: `--once` (single post) and `--dry` (collect and print without posting).

### `line-2` Protection Rules

- `line-2` is an active persistent WhatsApp session in `OPENWA_SESSION_IDS` (`ecosystem.config.cjs`, `WA_PERSIST_SESSIONS=true`).
- Auth state lives in isolated per-line directories (`whatsapp-auth/profile-line-2` / `baileys-line-2`).
- **Never** delete, overwrite, or wipe `line-2` auth state, restart the gateway, or send outbound messages through the owner's PC without Ahmed's explicit approval (see `agents/fleet.json` -> `whatsapp-channel` escalation rule). Any stale session troubleshooting must archive rather than delete.

---

## 4. WhatsApp Agent Workflows — 4-Question Contract

Every conversational or outreach automation must answer four operational questions: **Trigger**, **Action**, **Destination**, and **Feedback**. All client-facing surfaces publish only the current line **`01133892192`** (`R19`; never any retired line).

### Leila (Arabic Brokerage, Intake & Owner Negotiation Agent)

| Contract Question | Operational Definition |
| --- | --- |
| **Trigger** | Inbound WhatsApp/Telegram owner or broker listing message, photo-request follow-up, or an overpriced / incomplete listing flagged during intake or valuation review. |
| **Action** | Parses Egyptian Arabic & English unit details, normalizes phone numbers and compound names, screens against `R32` price sanity and `opt_out`, and drafts Egyptian Arabic negotiation or photo-request follow-ups. |
| **Destination** | Writes normalized staging/intake records to Supabase (`public.owner_listing_intakes`, `public.listing_waiting_list`, or `public.listings`) and enqueues outbound WhatsApp drafts into `public.whatsapp_queue` (requiring explicit staff approval before send). |
| **Feedback** | Logs approval audit (`whatsapp_queue_approval_audit`), classifies inbound owner replies, updates `owner_outreach_log` / `photo_requests`, and immediately writes any refusal to `public.opt_out` and `unified_memory`. |

### Hermes (Client Follow-Up Agent — `011` Published Line)

| Contract Question | Operational Definition |
| --- | --- |
| **Trigger** | Daily client follow-up schedule executed by the external Hermes runtime (running on the owner's PC, reading only staff-approved rows from `/admin/client-followup`). |
| **Action** | Calls `GET /api/hermes/client-followup?mode=send` with `Authorization: Bearer $HERMES_FOLLOWUP_TOKEN` (fail-closed `503` if unset). Enforces database-backed guards: published units only, no invented prices, explicit staff approval with matching message fingerprint (`409` on mismatch), `opt_out` check, and max one follow-up per client per week. |
| **Destination** | Sends approved client messages on the **`011` line (`01133892192`)** exclusively through the local OpenWA station (`:2785`) via Cloudflare Tunnel. |
| **Feedback** | Reports every outcome back via `POST /api/hermes/client-followup` with `{ action: "sent" | "reply" | "skipped" | "failed" | "needs_human" }`; unresolvable client threads set `needsHumanReason` for staff takeover in `/admin/client-followup`. |
