# Activity journal — where every important event is recorded

Owner instruction (2026-12-04): the earlier outreach rounds were real — messages
went out, units were sold — but nothing durable recorded who was contacted, what
came back, or what a scrape run produced, so the outcome had to be rebuilt by
hand from chat exports. This is the fix: one append-only table that every
important event writes to, dated.

## Table

`public.activity_journal` (migration `20261204_060_activity_journal.sql`)

| column | meaning |
| --- | --- |
| `occurred_at` | when the event happened (not when it was written) |
| `kind` | `send`, `reply`, `scrape`, `inventory`, `sheet`, `queue`, `system` |
| `channel` | `whatsapp`, `sheet`, `web`, … |
| `actor` | who/what did it (`queue-drain`, `broker-batch`, a sender name, a script) |
| `entity` / `entity_id` | the thing touched (`whatsapp_queue`/job id, `broker`/phone, `listing`/code) |
| `summary` | one human line, max 400 chars |
| `details` | JSON payload: counts, ids, error text. Never secrets. |
| `source` | the code path that wrote it |

Append only: a correction is a new row, never an edit. Dry runs write nothing.

Every row is also appended to the **`Activity_Log`** sheet tab (created on the
first write), and the newest row per kind is mirrored into `unified_memory`
under `activity:<kind>`, so both the sheet and the memory brain can answer
"when did we last send / scrape / change inventory" without scanning the
journal.

## Who writes what

| event | writer |
| --- | --- |
| message actually sent (or failed) | `lib/server/whatsapp-drain.ts` — one row per queue job, with provider and line |
| broker batch send | `app/api/admin/whatsapp/broker-batch/route.ts` — one row per recipient, live sends only |
| inbound message / reply | `app/api/whatsapp/webhook/route.ts` — every inbound message, before routing; `app/api/webhooks/whatsapp/route.ts` — the ledgered lane, so both inbound endpoints leave a row |
| owners-DM inventory apply | `app/api/admin/owners-dm/route.ts` — counts of owners upserted and sheet rows touched |
| harvester / scraper run | the local runner posts to `POST /api/admin/activity` with `kind: "scrape"` |
| anything else | `POST /api/admin/activity` with `kind: "system"` |

A local runner that lives outside Next.js (harvester, scraper, gateway helper)
posts its result with the shared secret:

```bash
curl -sS -X POST https://admin.sierra-estates.net/api/admin/activity \
  -H "content-type: application/json" \
  -H "x-sbr-secret-key: $SBR_SECRET_KEY" \
  -d '{"events":[{"kind":"scrape","actor":"whatsapp-harvester","summary":"Harvest run: 14314 group messages, 517 direct","details":{"files":14,"groupMessages":14314,"directMessages":517}}]}'
```

## Reading it

```bash
curl -sS "https://admin.sierra-estates.net/api/admin/activity?limit=50&kind=send" \
  -H "x-sbr-secret-key: $SBR_SECRET_KEY"
```

Returns newest-first. `kind`, `since`, `entityId` and `limit` (max 500) filter it.

## Guarantees

- A journal failure never fails the send, the reply or the scrape it was
  recording: every write is best effort and returns false instead of throwing.
- Sends made by hand from a phone cannot be journaled here — only traffic that
  goes through the app or the gateway webhook is captured.
