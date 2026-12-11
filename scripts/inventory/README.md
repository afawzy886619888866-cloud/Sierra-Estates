# Inventory pipeline

One path from the owner's master sheet to everything that reads inventory.

## What runs

`sync-master-sheet.mjs` reads the `Master_Inventory` tab of the master sheet and
upserts every row that carries a Unit Code into `public.listings`. It is the
same table the public site, the map, the admin console and the AI read, so a
unit written here exists everywhere at once.

Scheduled by `.github/workflows/inventory-sync.yml` every day at 03:20 UTC
(05:20 Cairo), and runnable by hand from the Actions tab with a dry-run switch.

## Why it lives in GitHub Actions and not in the Worker

The in-app version (`apps/sierra-estates-realty/lib/services/master-sheet-sync.ts`)
runs inside the Cloudflare Worker on the free plan, which allows 10 ms of CPU per
request. Parsing and writing ~5,800 rows in one request does not fit, and
`listings.sync_source = 'master-owner-sheet'` was empty — it had never completed
a write. Actions has no CPU ceiling and already holds `GOOGLE_SERVICE_ACCOUNT_JSON`
and `SUPABASE_SERVICE_ROLE_KEY` as repository secrets, so nothing new is needed.

## What it guarantees

- **Every row with a Unit Code is written.** Rows without one are counted and
  skipped, never invented.
- **Identity is the Unit Code.** Each run reads the ids that already hold those
  codes and updates them, so a re-run never duplicates a unit.
- **Coordinates are filled, not guessed.** The pin comes from the median pin
  already stored for that compound, else `public.compounds`, else the built-in
  gazetteer. A compound unknown to all three gets `NULL` and is listed in the
  report's `missingPins`.
- **Photos are carried through.** `Photo URLs` becomes `images[]` and `img`;
  the previous ingest dropped them, which is why so few units had a picture.
- **Publish status follows the sheet.** A unit the sheet marks available is
  written `status = 'active'`, `publish_status = 'PUBLISHABLE'`. Anything else
  stays `REVIEW_REQUIRED` and out of the public surfaces.
- **The database's own lifecycle guard is respected.** A status change the guard
  would reject (`archived → active`, for example) is skipped for that row and
  reported in `deferredStatus` instead of failing the batch.

## Running it

```bash
# dry run: parse and report, write nothing
node scripts/inventory/sync-master-sheet.mjs

# write
node scripts/inventory/sync-master-sheet.mjs --apply

# offline: from a captured sheet payload and a pin file
node scripts/inventory/sync-master-sheet.mjs \
  --from-file /tmp/values.json --pins-file /tmp/pins.json --payload-out /tmp/payload.json

# tests
node --test scripts/inventory/sync-master-sheet.test.mjs
```

Environment: `MASTER_SHEET_ID`, `GOOGLE_SERVICE_ACCOUNT_JSON` (raw or base64),
`SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, optional `USD_EGP_RATE`.

## Report

The JSON report on stdout (and the Actions artifact) carries the numbers that
matter after each run: rows parsed, rows with coordinates, rows with photos,
rows published, new versus updated, deferred status changes, and every compound
still without a pin.
