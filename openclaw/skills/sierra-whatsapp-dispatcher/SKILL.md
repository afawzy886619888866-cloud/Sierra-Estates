---
name: sierra-whatsapp-dispatcher
description: Admin-only outbound WhatsApp dispatcher — one 2027 unit to a client, a CRM or Sheet campaign filtered by month and status, and campaign status with an immediate STOP. Preview always precedes send, line-2 is refused, and owner contact never leaves.
tier: fast
channel: internal
handler: apps/sierra-estates-realty/lib/openclaw/skills/sierra-whatsapp-dispatcher.ts
---

# Sierra WhatsApp Dispatcher (`sierra-whatsapp-dispatcher`)

- **Model Tier:** `fast`.
- **Execution:** `runSierraWhatsappDispatcherSkill()` builds a preview through
  `WhatsappDispatcher` (`lib/whatsapp/dispatch/service.ts`). It never sends: the only
  send path is `confirm` on a jobId, taken by the admin.
- **API:** `POST /api/admin/whatsapp/dispatch` with `action` =
  `preview_unit` | `preview_campaign` | `confirm` | `status` | `stop`.
- **Public Contact:** every message ends with
  `Sierra Estates | +20 113 389 2192 | sierra-estates.net | info@sierra-estates.net`.

## The three admin intents

### 1. Single unit dispatch (`dispatch_unit` → `preview_unit`)

`{ intent: 'dispatch_unit', unitCode: 'SE27S-HAYAT-6U-24M-01', client: { phone, name? } }`

- Looks the unit up by its 2027 code (CRM `units`, or the injected loader).
- **Photo gate:** the unit must carry at least one verified Cloudflare R2 URL
  (`DISPATCH_R2_PUBLIC_BASE`, default `https://media.sierra-estates.net`). No R2
  photo means the unit is skipped, never sent photo-less.
- **Privacy firewall:** the card is built from a fixed field list, the owner's own
  phone and name are scrubbed out of the finished text, owner key labels are
  removed, and the official footer is stamped on.
- Returns a preview: `jobId`, `recipientCount`, `line`, `sampleMessage`,
  `estimatedDurationSec`, `expiresAt`, `skipped`, `photoCount`. Nothing is sent.

### 2. CRM or Sheet batch dispatch (`dispatch_batch` → `preview_campaign`)

`{ intent: 'dispatch_batch', filter: { source: 'crm' | 'sheet', month: '2026-11', status: 'available', spreadsheetId?, sheetRange? } }`

- **CRM:** Supabase REST read of `units`/`listings` with a whitelisted column
  list (`DISPATCH_SOURCE_COLUMNS` + owner columns, which are read only so the
  firewall can strip them). `status` filters the `status` column; `month`
  (`YYYY-MM`) filters a `created_at` range, and each row's own month is
  `published_at` falling back to `created_at`, because neither table has a month
  column. Currency comes from `price_currency`. Photos come from `images`, which
  may be URLs or `{url|src}` objects; `photos` is often null.
- **CRM has no client column.** `public.listings` names the unit, not the person,
  so a CRM batch passes `clientPhones` — one number per selected unit, paired in
  row order. A count mismatch is refused before anything is queued, and a batch
  with no numbers at all says so instead of quietly sending nothing.
- **Sheet:** a named range through the Sheets API. The header row names the
  columns; `mapSheetValues()` maps them. Read-only, and never a formula-driven
  `Live_Owners_Sale` / `Live_Owners_Rent` tab.
- Recipients are deduplicated inside the job and against anything already sent to
  that phone for that unit today.
- The whole batch is queued as one campaign job with a single jobId.

### 3. Campaign status and STOP (`campaign_status`)

`{ intent: 'campaign_status', jobId, stop?: false }`

- Returns `sent`, `failed`, `skipped`, `replied` and `pending` counts plus every
  outcome (`jobId`, `unitCode`, `phone`, `status`, `at`, `error?`).
- `stop: true` (or `action: 'stop'`) halts a running campaign before its next
  recipient: the rest are logged `skipped / stopped_by_admin`.

## Hard guardrails

1. **Admin only.** `authorizeDispatcherCaller()` accepts an authenticated `/admin`
   session (`verifyAdminRequest`) or a sender number listed in
   `ADMIN_WHATSAPP_NUMBERS`. A rejected session does not fall through to the
   number door. Every other caller gets `403`.
2. **line-2 is forbidden.** `resolveDispatchLine()` routes through
   `DISPATCH_WHATSAPP_LINE` (default `line-3`) and throws
   `ForbiddenDispatchLineError` if line-2 is configured or requested, under any
   spelling. line-2 is Leila's inbound sales line and must not be exposed to
   outbound volume.
3. **Privacy firewall and photo gate.** Owner phone and owner name never appear in
   a message or a preview; the official footer is always present; only units with
   R2 photos dispatch; the dispatcher never writes to `Live_Owners_Sale` or
   `Live_Owners_Rent`.
4. **Two-step dry run, then confirm.** `preview` sends zero messages and returns a
   `jobId` that expires (`DISPATCH_JOB_TTL_SECONDS`, default 900). `confirm`
   requires a valid, unexpired, unconfirmed jobId. The job store is in memory, so
   a dispatcher restart drops every preview: a confirm for a jobId that no longer
   exists answers `410 expired_preview` — "the preview expired and nothing was
   sent, run the preview again" — never "unknown job". `confirm` also sends are paced at a randomized
   20–45s (`DISPATCH_SEND_DELAY_MIN_SEC` / `DISPATCH_SEND_DELAY_MAX_SEC`), capped
   by `DISPATCH_DAILY_CAP` (default 50), stoppable by jobId, and every outcome is
   logged with `sent | failed | skipped`, timestamp, `unitCode` and `jobId`.

## Environment (no secrets in code or docs)

| Variable | Purpose |
|---|---|
| `DISPATCH_WHATSAPP_LINE` | Dispatch line. Default `line-3`. `line-2` throws. |
| `ADMIN_WHATSAPP_NUMBERS` | Comma-separated admin numbers allowed to command the dispatcher. |
| `DISPATCH_DAILY_CAP` | Messages per day. Default `50`. |
| `DISPATCH_SEND_DELAY_MIN_SEC` / `DISPATCH_SEND_DELAY_MAX_SEC` | Pacing window. Defaults `20` / `45`. |
| `DISPATCH_JOB_TTL_SECONDS` | Preview lifetime. Default `900`. |
| `DISPATCH_R2_PUBLIC_BASE` | R2 public base for the photo gate. Default `https://media.sierra-estates.net`. |
| `OPENWA_HOST` / `OPENWA_ADMIN_API_KEY` | Existing OpenWA gateway credentials. |
| `SUPABASE_URL` / `SUPABASE_SERVICE_ROLE_KEY` | CRM reads. |
| `GOOGLE_SHEETS_API_KEY` | Sheet range reads. |

## What this skill never does

- It never sends from a preview, and there is no request shape that turns a
  preview into a send without a jobId.
- It never dispatches on line-2, and never touches `leila-line2-agent.ts` or any
  line-2 webhook handler.
- It never writes owner contact into a message, a preview, a log line or a job.
