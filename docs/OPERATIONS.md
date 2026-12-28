# Sierra Estates — Technical Operations Guide

> **Canonical Identities:** Stated once in [`PROJECT.md`](../PROJECT.md) ("The system, in facts"). Every rule below obeys [`RULES.md`](../RULES.md).

---

## 1. Master Sheet Sync (`King Master` → Supabase)

- **Workbook & Tab:** `King Master` (`1WCoNs95UB6POIEdmlzo01J6ftLrsaNVN0RJnmEpCXwY`), tab `Master_Inventory` (`gid=1734301610`), **27 columns `A:AA`** (`config/sierra.config.json`).
- **Schedule & Writer:** Dispatched daily at **`03:20 UTC`** (`05:20 Africa/Cairo`) by the Cloudflare Cron Router to `.github/workflows/inventory-sync.yml`, which executes `scripts/inventory/sync-master-sheet.mjs` using keyless Google Workload Identity Federation (read-only Sheets scope).
- **Strict Header Contract:** Columns are resolved strictly by exact header name (`apps/sierra-estates-realty/lib/services/master-sheet-schema.ts`). Missing or duplicated required headers fail closed before any write.
- **Identity & Geocoding:** Unit identity is `dupe_check_hash` / `Unit Code` (minted once, never re-minted). Coordinates resolve from median compound pin → `public.compounds` → built-in gazetteer (never invented).
- **7 Feedback & Operational Columns:**
  1. `Availability` (Available / Not Available / Sold / Rented / Not Confirmed)
  2. `Last_Contact_Date`
  3. `Next_Available_Date`
  4. `Feedback_Status`
  5. `Sourced_By`
  6. `Source_Group_Name`
  7. `Listed on PF` (column `AA`, alongside `Source Tab` in column `Z`)
- **15-Minute Writeback Queue:** Operational feedback updates (contact dates, owner status changes, availability confirmations) queue asynchronously and flush back to the sheet on the 15-minute writeback cadence (`supabase/migrations/20261101_042_sheet_writeback_last_contact_date.sql` & Cloudflare `*/15` worker slot). Writeback failures are logged honestly (`ok: false`) and never roll back the canonical Supabase write.

---

## 2. Admin Console (`admin.sierra-estates.net`)

- **Security & Access:** Hosted on the single Cloudflare Worker (`sierra-estates`) via hostname rewrite to `/admin`, protected by **Cloudflare Zero Trust Access** plus server-side session guards (`lib/server/auth-guard.ts`, `lib/server/role-levels.ts`).
- **UI Standard:** **Light Theme**, bilingual Arabic + English displayed together on every screen (`RULES.md` R28 — Arabic leads, English beside it, no hidden toggle required).
- **6 Operational Hubs:**
  1. **Morning & Command Hub** (`/admin/today`, `/admin`, `/admin/dashboard`, `/admin/tasks`) — daily priorities, assigned clients, KPIs, and staff task register (`public.followups`).
  2. **Inventory Hub** (`/admin/properties`, `/admin/units_grid`, `/admin/units_studio`, `/admin/easy_listing`, `/admin/pf-approval`) — canonical `public.listings` management, photo review, and Property Finder publish gate.
  3. **Sales & CRM Hub** (`/admin/leads`, `/admin/pipeline`, `/admin/client-requests`, `/admin/pf-leads`) — 10-stage CRM pipeline (`lib/crm-stages.ts`), deals, viewings, and demand matching.
  4. **WhatsApp & Owners Hub** (`/admin/owners_outreach`, `/admin/owner-intakes`, `/admin/whatsapp`) — owner reply correlation, outbound approval queue (`whatsapp_queue`), and opt-out registry (`opt_out`).
  5. **Intelligence & Brain Hub** (`/admin/brain`, `/admin/intelligence`) — unified memory (`unified_memory`), RAG insights, and live system brain snapshot (`BRAIN.md`).
  6. **System & Operations Hub** (`/admin/errors`, `/admin/system-map`, `/admin/apps`, `/admin/bots`, `/admin/hunter`) — live error ledger, page-to-table map (`lib/admin/system-map.ts`), automation run telemetry, and local PC daemon health.
- **Key Diagnostic Routes:**
  - `/admin/brain` — live read of the generated brain state and unified memory.
  - `/admin/errors` — failed runs, DLQ items, and `no_evidence` alerts (R46).
  - `/admin/system-map` — authoritative screen-by-screen map of what each admin page reads and writes (`lib/admin/system-map.ts`).

---

## 3. Local Operator PC Stack (4 PM2 Daemons + Heartbeat + `line-2` Protection)

All WhatsApp transport and heavy local collectors run on the owner's PC under PM2 (`ecosystem.config.cjs`), exposed selectively through a Cloudflare Tunnel:

| Daemon (`ecosystem.config.cjs`) | Port | Entrypoint | Role |
| :--- | :---: | :--- | :--- |
| `sierra-openwa-gateway` | `2785` | `apps/agents/whatsapp-multi-session/worker.js` | Multi-session WhatsApp station (Baileys/OpenWA) — sole WhatsApp sending transport |
| `sierra-workflow-runner` | `2786` | `workflows/runner.js` | Local workflow control plane & HTTP health/trigger API (`127.0.0.1:2786`) |
| `sierra-admin-bridge` | `2790` | `workflows/sierra-admin-bridge.mjs` | Authenticated local bridge for operator admin actions |
| `sierra-fastapi-engine` | `8000` | `sierra_webhook.py` | Local Python FastAPI webhook & NLP/scoring engine |

- **Local Heartbeat (`scripts/local/heartbeat.mjs`):** Posts a telemetry payload every **60 seconds** to `POST https://sierra-estates.net/api/local/heartbeat` (authenticated with `LOCAL_HEARTBEAT_KEY`), reporting live status of `:2785`, `:2786`, `:5678`, and tunnel URL into `public.local_heartbeat` so `admin.sierra-estates.net` reflects real PC state without calling the PC directly.
- **`line-2` Protection & Client-Line Isolation:**
  - `apps/sierra-estates-realty/lib/server/client-line-guard.ts` enforces strict separation between client-facing and owner/broker-facing lines: jobs with `purpose` starting with `client-` route exclusively to `WHATSAPP_CLIENT_SESSION` (failing closed if unset — never falling back to the owner/broker round-robin pool).
  - Conversely, owner/broker outreach pools (`OPENWA_SESSION_IDS`) explicitly exclude the client line and protect `line-2` from accidental cross-traffic, ban-inducing burst pacing, or unapproved bulk sends. Every outbound message checks `public.opt_out` first.

---

## 4. Client Workflows — Leila & Hermes (`01133892192` Line)

Every automated client-facing workflow obeys the **4-Question Contract** (*Trigger, Action, Destination, Feedback*):

### A. Leila — Client Qualification & Lead Intake (`LailaLeadIntakeService` / `01133892192`)
1. **Trigger:** Inbound client inquiry on the published agency WhatsApp line (`01133892192`), website request form (`/request`, `/api/inquiries`), or Property Finder lead webhook (`/api/webhooks/property-finder`).
2. **Action:** Normalizes phone via `normalizeEgyptianPhone`, classifies intent (`ChatListingRouter.isClientRequest`), qualifies budget/compound/bedrooms/deal-type, matches strictly against `PUBLISHABLE` units in `public.listings` (zero owner phone numbers exposed, zero invented prices), and stages the reply.
3. **Destination:** Writes lead & request records into `public.leads`, `public.inquiries`, and `public.client_requests`; stages outbound client response in `public.whatsapp_queue` pinned to the client line (`client-line-guard.ts`).
4. **Feedback:** Records delivery outcome in `public.lead_messages` / `public.automation_runs`, surfaces qualified leads on `/admin/today` and `/admin/leads`, and escalates complex or ambiguous requests to a human agent (`handoff`).

### B. Hermes — Client Follow-Up & Inbound Reply Queue (`hermes-client-replies.ts` / `client-followup`)
1. **Trigger:** Scheduled follow-up window (`app/api/cron/lead-timers`, `client-followup` plan built from `public.leads` / `public.followups`) or an inbound client reply arriving on the `01133892192` client line (`public.hermes_client_reply_queue`, migration `20261224_135`).
2. **Action:** Atomically claims the next pending reply (`hermes_client_reply_claim`), verifies `hermesClientReplyMode() === 'live'` (never sends outside live approval), validates that any referenced unit IDs are explicitly allowed `PUBLISHABLE` rows, or issues a fixed holding reply + human handoff when outside policy.
3. **Destination:** Queues approved outbound follow-up exclusively on the `01133892192` client session (`client-` purpose prefix via OpenWA `:2785`) and updates `public.hermes_client_reply_queue` and `public.followups`.
4. **Feedback:** Logs completion (`send_reply` with referenced unit IDs or `handoff` with explicit reason), updates `public.automation_runs` with real work counters (R46), and flags human-handoff items immediately in `/admin/today` and `/admin/tasks`.
