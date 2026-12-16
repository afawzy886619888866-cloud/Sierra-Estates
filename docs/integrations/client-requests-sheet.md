# Client requests → Google Sheet (OPTIONAL export, off by default)

> **Status (2026-12-14, owner decision): the sheet is not a primary surface.**
> Requests live in the admin at `/admin/client-requests`. This export stays off
> unless he asks for it: with no service account configured nothing is written,
> nothing is journalled as a failure, and the admin hides the sheet strip and
> the "Sync to Sheet" button entirely. Nothing in the UI suggests it is
> required.

When it is switched on, every buyer request, viewing request and career
application is written to one Google Sheet, so the owner can read the pipeline
where he already works instead of opening the admin.

This document says what the code does, what it needs from a human, and how to
tell whether it is working.

## What the code does now

| Lane | Tab | Key column | Writer |
| --- | --- | --- | --- |
| `client_requests` | `Client_Requests` | `Request_ID` | Google Sheets v4, service account |
| `careers_applicants` | `Careers_Applicants` | `App_ID` | Google Sheets v4, service account |

- `syncRequestToSheet` (client requests) and `syncCareerToSheet` (careers) call
  `upsertManagedRow` in `lib/services/GoogleSheetsV4Service.ts`.
- The write is an **upsert by request code**: a retry, an admin "sync now" or a
  status change rewrites the existing row instead of adding a duplicate.
- The writer creates the tab and the header row when they are missing, and
  extends a header row that predates a column (append only, never reordered).
- `ok` is true only when Google accepted the write. A skipped or failed write
  returns `ok: false` with the Google error text.
- Every attempt is appended to `public.activity_journal` (kind `sheet`) through
  `lib/server/sheet-sync-status.ts`, and the admin reads the newest rows back.
- The old Google Apps Script bridge (`SHEETS_WEBAPP_URL`) still works, but only
  as a fallback when Sheets v4 is not configured. It is no longer the primary
  path and it no longer reports success for a failed POST.

## Columns

`Client_Requests`

`Request_ID | Timestamp | Client_Name | Phone_Normalized | Transaction_Type |
Property_Type | Compound_Zone | Budget_EGP | Area_SQM | Bedrooms | Promo_Applied |
Matched_Unit_Codes | Assigned_Agent | Status | Source | Notes`

`Careers_Applicants`

`App_ID | Timestamp | Full_Name | Phone | Email | Role | Work_Mode |
Experience_Yrs | Current_Brokerage | CV_Link | Scorecard_Rating | Stage | Notes`

## What has to be provided once, ONLY if he asks for the export

1. **A Google service account with the Sheets API enabled.**
   Google Cloud console → new project (or an existing one) → enable
   *Google Sheets API* → create a service account → create a JSON key.
   Whoever owns the Google Cloud project does this; today that is Ahmed.
2. **Share the spreadsheet with the service account.**
   Open the target spreadsheet → Share → paste the service account's
   `client_email` (looks like `sierra-sheets@<project>.iam.gserviceaccount.com`)
   → **Editor**. Without this the API answers *The caller does not have
   permission*, which the admin now shows verbatim.
3. **Set two secrets in Cloudflare (production) and in the preview environment:**
   - `GOOGLE_SERVICE_ACCOUNT_KEY` — the whole JSON key, raw or base64.
   - `GOOGLE_SHEET_ID` — the id from the spreadsheet URL
     (`https://docs.google.com/spreadsheets/d/<ID>/edit`).
   Optional: `CLIENT_REQUESTS_TAB`, `CAREERS_APPLICANTS_TAB` to rename tabs.

Nothing else is needed. No Apps Script deployment, no OAuth consent screen, no
domain verification: a service account talks to the API directly.

## How to verify in 30 seconds

Admin → the requests/spreadsheet view (`/admin/client-requests`, or the
"Requests Online Spreadsheet" module). The status strip above the table says
one of:

- **green** — the writer is configured and the last write succeeded, with the
  timestamp.
- **red, "not connected"** — the strip names the missing environment variables.
- **red, with an error** — the exact Google error from the last failed attempt.

The **Test connection** button proves the service account can open this
spreadsheet: it ensures the tab and header row exist, reads A1 back, and
returns the real Google error when it cannot reach the sheet. It writes no
request or applicant rows.

`POST /api/admin/requests/sheet` with `{"action":"test_sheet","tab":"requests"}`
does the same thing from a script.

## Why the old tile said "never"

The admin overview tile labelled *Sheet sync* reads the local bridge heartbeat
(the PC that runs the workflow runner). It reports `never` when the PC has never
posted a heartbeat, which is unrelated to whether the website wrote a row. The
website-side status is the strip described above.
