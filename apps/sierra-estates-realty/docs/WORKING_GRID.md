# The working grid (`/admin/units_grid`)

Owner instruction, 2026-12-18 (Telegram anchor 170206259):

> عايزين نحط حاجة شبه الـsheet تبقى هي دي اللي الـagents تشتغل عليها، ومن خلال الـworkflow تتعدل، ونشوف التعديل بنفسنا مع كل تغيير ومع كل حركة.

The spreadsheet stops being where the work happens. This page is a sheet-like
grid over `public.listings` that he and the agents edit in place, with every
change recorded and shown as it happens.

## What is on the screen

- **The grid** — the columns that matter, not all of them: reference, compound,
  type, deal, bedrooms, area, price, price/m², publish state, status, source,
  last update, and who made the last change. Filter by search, publish state and
  source; 25 rows a page.
- **The change feed** — newest first, beside the grid. Each row: who (or what),
  which unit, which field, the old value, the new value, and when (Africa/Cairo).
  A `رجّع` / Undo button on a field change puts the old value back.

## What can be edited, and why that list

`lib/units-grid/fields.ts` holds the list and the reason for each field.

| Field | Why it is writable |
| --- | --- |
| `price`, `area_sqm` | Read off the unit and corrected by eye; both feed the price-per-m² the publish gate judges. |
| `bedrooms`, `bathrooms` | Small numbers, corrected in place. |
| `property_type` | Describes the unit, not its identity. |
| `deal_type`, `status`, `publish_status` | Fixed vocabularies the team works off every day. |
| `price_currency` | Part of the gate's judgement (it only judges EGP). |

Deliberately **not** editable here, with the reason recorded in the same file:
`code` / `reference_code` (deterministic unit identity), `compound` and
`developer` (they feed dedupe fingerprints and matching), `owner_name` /
`owner_phone` / `broker_*` (personal contact data, and writes there reach
outreach), `verified_by` / `verified_at` (the publish gate's human escape hatch —
it must stay a deliberate act, not a cell someone can tab into), and `raw_data`
or the embeddings.

## How a write travels

```
grid cell → POST /api/admin/units-grid/edit
          → apply_listing_edit(id, patch, actor, actor_kind, source)   [SQL, service_role only]
          → UPDATE public.listings   (whitelisted columns only)
          → listings_log_change trigger → public.listing_change_log   (one row per changed field)
```

1. **The API** (`app/api/admin/units-grid/edit/route.ts`) checks the caller, the
   field, and the value before anything is written.
2. **`apply_listing_edit()`** (`supabase/migrations/20261218_073_listing_change_log.sql`)
   is the only write path the grid has. It refuses any column outside the
   whitelist with `22023`, and sets `sierra.change_actor` / `_kind` / `_source`
   for its own transaction so the trigger can attribute the row.
3. **The trigger** writes one `listing_change_log` row per field that actually
   changed. It is on the table, not in the route, so it covers **every** writer:
   this page, an agent, a bot, a sheet sync, a hand-run SQL statement.

### Who made the change

`lib/server/units-grid/actor.ts` reports only what the authenticated request
carries: a signed admin session → `human` with that email; the scoped
inventory-agent session → `agent` with its bot name; anything else → `unknown`.

A writer that does not identify itself is recorded as `unknown`, in the log and
in the feed. That is a real answer, not a placeholder — nothing is inferred from
the payload, the time, or what an earlier change looked like.

The scoped inventory agent (`sierraestatesrealty@gmail.com`) may open the grid
and edit **`status` only**; `lib/inventory-agent-access.ts` already refuses it
price and compound edits, and `writableFieldsFor()` keeps that refusal here.

## The price gate

`listings_publish_price_sanity` (migration `20261218_071`) is unchanged and
still the authority: a row that becomes `PUBLISHABLE`, or a live row whose
price/area/currency moves, above 500,000 EGP/m² is refused unless it carries
`verified_by` / `verified_at`.

When it refuses, `apply_listing_edit()` lets the exception through, the route
answers **422** with `code: "price_gate_blocked"` and the trigger's own sentence
in `reason`, and the grid prints that sentence under the offending row — plus a
one-line Arabic explanation above it. The row keeps its old value: nothing was
written.

## Reversible

- **Every change** is undone from the feed. An undo is a new edit with its own
  log row (`source = 'undo'`); history is never rewritten.
- **The migration** rolls back with:
  ```sql
  drop trigger if exists listings_log_change on public.listings;
  drop table if exists public.listing_change_log;
  drop function if exists public.apply_listing_edit(text, jsonb, text, text, text);
  ```

## Local preview (no database credentials)

The page and its routes can run against a file-backed preview store when
`UNITS_GRID_LOCAL_STORE=1` **and** `NODE_ENV !== 'production'`. It applies the
same whitelist and the same gate rule (`lib/units-grid/gate.ts` mirrors the
trigger) and every response says `store: "local_preview"`, which the page shows
as a badge and a banner.

Seed it from the site's own published payload:

```bash
node scripts/seed-units-grid-local.mjs --limit 60     # writes .local/units-grid.json
UNITS_GRID_LOCAL_STORE=1 pnpm dev
```

The preview proves the screen and the flow with real units. It does **not**
prove the trigger or the RPC — those need the database.

## Tests

`__tests__/units-grid.test.ts` pins the field whitelist (including that it stays
in step with the migration's `allowed` array), value validation, the gate's
rules, and actor resolution.
