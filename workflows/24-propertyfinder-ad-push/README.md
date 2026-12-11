# Workflow 24 — Property Finder ad push (staged, off by default)

Builds Property Finder Atlas v1 rent-ad payloads for units a human has already
approved, stages them on disk, and (only when explicitly switched on) POSTs them
to Property Finder.

Nothing here is live. No registry row exists, so the runner will not schedule it.

## What it reads

Units in Supabase `public.listings` where:

- `publish_status = 'PUBLISHABLE'` — set by the human verification gate, never by a sync
- `pf_status = 'approved'`
- `deal_type = 'rent'`

Each unit goes through the existing rent gates in `../lib/propertyfinder-rent-ad.js`
(photo count and dimensions, compound geolocation, institutional copy). Units that
fail are logged as `rejected` with their reasons and skipped.

## What it writes

- `.state/pf-staged-ads/<code>.json` — the Atlas v1 payload, every run
- `.state/pf-ad-push.jsonl` — one line per unit: `staged`, `rejected`, `pushed`,
  `push_failed`, `push_error`, plus a `summary` line

It writes nothing back to Supabase. `publish_status`, `pf_status`, `verified_at`
and `verified_by` are untouched: approval stays a human act.

It never messages anyone. No WhatsApp, Telegram or email call is in this path.

## Modes

Dry run is the default and needs no Property Finder credentials.

A live POST requires all three:

| Switch | Where |
|---|---|
| `--live` | command line |
| `PF_AD_PUSH_ENABLED=true` | environment |
| `PF_ATLAS_ENDPOINT` and `PF_API_TOKEN` | environment |

Any one missing and the run stays in dry-run, logging which switch is missing.
The gate lives in `../lib/pf-ad-push-gate.js` and is unit-tested in
`../__tests__/pf-ad-push-gate.test.js`.

## Running it by hand

```bash
node workflows/24-propertyfinder-ad-push/push.js                 # dry run, up to 25 units
node workflows/24-propertyfinder-ad-push/push.js --limit 5
node workflows/24-propertyfinder-ad-push/push.js --code HP-5F-175K
node workflows/24-propertyfinder-ad-push/push.js --live          # still needs the env switches
```

Exit codes: `0` done, `1` fatal, `3` unconfigured (no Supabase credentials).

## Switching it on later

1. Run it dry a few times and read `.state/pf-ad-push.jsonl`.
2. Add the registry row in Workflow Studio (slug `propertyfinder-ad-push`), status
   `paused`, suggested schedule `0 9 * * *` Cairo once it is trusted.
3. Set `PF_ATLAS_ENDPOINT` and `PF_API_TOKEN` in `workflows.env` on the host.
4. Set `PF_AD_PUSH_ENABLED=true` only when the owner has said go.
5. Flip the registry row to `active`. The first scheduled run still needs the env
   switch, so the two steps can be separated in time.

Reversing it: set `PF_AD_PUSH_ENABLED=false` or set the registry row back to
`paused`. Either one stops network traffic on its own.

## Known gaps

- The Atlas endpoint contract has not been exercised against Property Finder from
  here; the payload shape comes from the existing builder and its tests.
- A successful push does not yet record a `pf_pushed_at` stamp, because the live
  schema for that column has not been confirmed. The jsonl log is the record for now.
- Photo requirements are whatever the builder already enforces; it does not fetch
  new photos.
