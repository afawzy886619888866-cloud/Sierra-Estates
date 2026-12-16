# Master sheet: the converted workbook and the bound Apps Script

The inventory pipeline reads one tab, `Master_Inventory`, from the master workbook and
upserts each row into `public.listings`. As of 16 December 2026 the master workbook is a
native Google Sheet, converted from the uploaded `.xlsx` Ahmed shared:

- New master: `1WCoNs95UB6POIEdmlzo01J6ftLrsaNVN0RJnmEpCXwY`
  (`Master_Inventory` tab gid `1734301610`)
- Previous master: `1g9GIcCM0slC5QplgzatZRxU46O_N4CR2jgDp9DeMYZk`
- Source file, untouched: the uploaded `16-11-2026.xlsx`

Both workbooks carry the same 27 `Master_Inventory` columns in the same order, and the
converted sheet holds the same rows: 5,830 non-empty rows (header + 5,829 units).

## Two writers, one table

| Path | Credential it needs | Status |
| --- | --- | --- |
| `.github/workflows/inventory-sync.yml` → `scripts/inventory/sync-master-sheet.mjs` | `GOOGLE_SERVICE_ACCOUNT_JSON` shared on the sheet, plus `SUPABASE_SERVICE_ROLE_KEY` | Runs, but the service account must be shared on the new sheet or the Sheets read fails |
| `apps-script/master-sheet-sync.gs`, bound to the new sheet | `SUPABASE_SERVICE_ROLE_KEY` in Script Properties only | Avoids the Google share entirely; runs as the sheet owner |

Only one of them should be enabled at a time. They write the same rows through the same
mapping, so a second writer only doubles the work; a disagreement between them would be a
mapping bug, not a data problem.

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

1. Set the `MASTER_SHEET_ID` repository secret to `1WCoNs95UB6POIEdmlzo01J6ftLrsaNVN0RJnmEpCXwY`
   (or disable `inventory-sync.yml` if the Apps Script becomes the only writer).
2. Share the new sheet with the Google service account, or keep the Apps Script as the
   writer and skip this step.
3. Add `SUPABASE_SERVICE_ROLE_KEY` to the bound script's Script Properties.
