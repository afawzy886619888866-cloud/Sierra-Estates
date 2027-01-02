# Master sheet: the converted workbook and the bound Apps Script

The inventory pipeline reads one tab, `Master_Inventory`, from the master workbook and
upserts each row into `public.listings`. As of 16 December 2026 the master workbook is a
native Google Sheet, converted from the uploaded `.xlsx` Ahmed shared:

- New master: `1WCoNs95UB6POIEdmlzo01J6ftLrsaNVN0RJnmEpCXwY`
  (`Master_Inventory` tab gid `1734301610`)
- Previous master: `1g9GIcCM0slC5QplgzatZRxU46O_N4CR2jgDp9DeMYZk`
- Source file, untouched: the uploaded `16-11-2026.xlsx`

The converted sheet now carries 34 `Master_Inventory` columns: the old archive's 27 in the
same order, plus `Drive Media Folder Link`, `Drive Media Status`, `Assigned_To`,
`Outreach_Status`, `Next_Followup_Date`, `Creative_Status` and `Social_Status`. It holds
8,018 non-empty rows (header + 8,017 units) as read on 2 January 2027; the old archive is
frozen at 5,830 rows (header + 5,829).

## One writer, one table

| Path | Credential it needs | Status |
| --- | --- | --- |
| `.github/workflows/inventory-sync.yml` -> `scripts/inventory/sync-master-sheet.mjs` | None of its own: OIDC -> Workload Identity Federation -> `sierra-sheets-writer` with `spreadsheets.readonly`, plus `SUPABASE_SECRET_KEY` already in CI | The writer. Daily 03:20 UTC, plus a manual dispatch |
| `apps-script/master-sheet-sync.gs`, bound to the new sheet | `SUPABASE_SERVICE_ROLE_KEY` in Script Properties only | A port kept as a reference. Do not enable its trigger while inventory-sync runs: two writers of the same rows |

### What was retired on 2026-12-23

`apps/sierra-estates-realty/lib/services/master-sheet-sync.ts` read `Master_Inventory`
inside the Cloudflare Worker using a Google service-account key. The Worker has no such
key and must not have one, so the route `GET /api/cron/sync-master-sheet` and the admin
console's `POST /api/sync/master-sheet` answered `502 Private Google Sheets credentials are
not configured` on every call, and the fix we asked the owner for was a credential that
should never exist. Both routes now dispatch `inventory-sync.yml` through
`lib/server/dispatch-workflow.ts` (the `GITHUB_DISPATCH_TOKEN` the snapshot and the daily
brief already use). One writer, no key, and a manual call still works.

## The Apps Script

`apps-script/master-sheet-sync.gs` is a faithful port of the mapping in
`scripts/inventory/sync-master-sheet.mjs`: the same column aliases, price parsing
(shorthand, thousands separators, USD at `USD_EGP_RATE`), status and deal parsing, photo
filtering, phone normalisation, deterministic `id` from the unit code, coordinate
resolution (stored listings → `compounds` → gazetteer), and the `can_transition_listing`
guard. A test harness compared both implementations on 399 real rows across 29 fields and
found no differences.

Setup, once, by the sheet owner:

1. Extensions → Apps Script, replace `Code.gs` with this file, Save.
2. Project Settings → Script properties: add `SUPABASE_SERVICE_ROLE_KEY`. Optionally
   `SUPABASE_URL`, `USD_EGP_RATE`, `SYNC_SOURCE`, `SYNC_LOG_TAB`.
3. Run `setupMasterSheetSync()` once to grant authorisations, then `testMapping()` to
   check the mapping rules without any network call.
4. Reload the sheet: a `Sierra Sync` menu appears with a dry run, a confirmed write, and
   a daily trigger installer.

Nothing is written until a run is started with apply, and no run deletes a listing row.

### Credential note

The script needs a Supabase key that can write `public.listings`. The service-role key
bypasses RLS, and Script Properties are readable by anyone who can edit the bound script,
which in practice means anyone who can edit the sheet. Keep the sheet's editor list to
people who may hold that key, or put a narrower key in front of it. `SECURITY.md` says
service-role credentials stay server-only; a bound script is server-side, but it is a
different trust boundary from GitHub Actions secrets.

## Still pointing at the old workbook

Sixty-two files mention the previous sheet id. Most are documentation, migrations, and
workflow scripts for other subsystems (WhatsApp intake, outreach, owner sync). These were
left alone deliberately; each one needs a decision rather than a search-and-replace:

- `INVENTORY_SHEET_ID` / `INVENTORY_SHEET_GID` feed the published-CSV inventory map. Moving
  them needs the new workbook published to the web in the same shape, otherwise the map
  goes blank.
- `WF_SHEET_WRITE_URL` / `WF_SHEET_GID` point at the web-app deployment bound to the old
  workbook. That deployment writes back into the old sheet; it has to be redeployed from
  the new one before its gid changes.
- `workflows/` scripts and `sierra_master.py` read the master sheet directly with their own
  credentials.

## What the owner must do

Nothing, for the sync to keep running: the workflow is keyless and green (5,829 rows
written on 23 Dec 2026). Two optional items remain, both about the Apps Script, not the
pipeline: set `MASTER_SHEET_ID` to `1WCoNs95UB6POIEdmlzo01J6ftLrsaNVN0RJnmEpCXwY` if that
variable is still used elsewhere, and keep the bound script's trigger off while
inventory-sync is the writer.
