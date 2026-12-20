# Client follow-up — the contract Hermes runs

One page, two endpoints, one token. Everything Hermes needs to run the daily
client follow-up, and nothing it has to guess.

The job definition (what to do, in order, and when to stop) is in
[`AGENT.md`](./AGENT.md). The limits as data are in [`rules.json`](./rules.json).
Sample payloads are in [`examples/`](./examples).

---

## The shape of it

```
cron (site)          →  builds today's plan        →  client_followup_plans (proposed)
you, in the admin    →  approve / reject           →  status: approved
Hermes               →  GET  ?mode=send            →  approved, unsent, capped, in order
Hermes               →  sends on its own WhatsApp  →  POST {action:'sent', fingerprint}
client replies       →  Hermes posts the reply     →  needs_human + the exact words
```

The site never sends. Hermes never decides *who* or *what*. A person approves
the exact words. That split is the whole safety model, and it is why the plan
can run every day without anyone watching it.

## Auth

```
Authorization: Bearer $HERMES_FOLLOWUP_TOKEN
```

- The token is a server secret on the Worker (`HERMES_FOLLOWUP_TOKEN`).
- **Unset token = the route refuses everything with 503 `not_configured`.** There
  is no open mode.
- Wrong token = `401 unauthorized`.

Base URL: `https://sierra-estates.net`

## 1. Read the send list

```bash
curl -sS -H "Authorization: Bearer $HERMES_FOLLOWUP_TOKEN" \
  "https://sierra-estates.net/api/hermes/client-followup?mode=send"
```

```json
{
  "agent": "hermes-client-followup",
  "generated_at": "2026-12-20T18:10:03.114Z",
  "mode": "send",
  "sendable": true,
  "rules": { "batchSize": 10, "gapMinutesMin": 4, "gapMinutesMax": 11, "windowStartHour": 11, "windowEndHour": 20, "timezone": "Africa/Cairo", "...": "see rules.json" },
  "send_rules": {
    "batch_size": 10,
    "gap_minutes": [4, 11],
    "window": "11:00–20:00 Africa/Cairo",
    "one_per_client_per_week": true,
    "on_fingerprint_mismatch": "stop_this_message_and_report",
    "on_gateway_down": "stop_the_whole_run_and_report"
  },
  "messages": [
    {
      "plan_id": "9f2c…",
      "client_ref": "lead:1c85461f-…",
      "client_name": "Owais Maarouf",
      "phone": "201111776668",
      "language": "ar",
      "unit": {
        "code": "SE-SL-NEW-5422DD",
        "url": "https://sierra-estates.net/property/SE-SL-NEW-5422DD",
        "photo": "https://…/1.jpg",
        "price_text": "6,500,000 جنيه"
      },
      "body": "أهلاً Owais، معاك Sierra Estates…",
      "fingerprint": "3f9a…64 hex…",
      "scheduled_for": "2026-12-20T18:15:00.000Z"
    }
  ]
}
```

**Only approved, unsent rows are here.** Empty `messages` means there is nothing
to do today — not that something failed.

- `phone` is digits with the country code, no `+`.
- `body` is final. Send it character for character.
- `unit` is `null` when no published unit fits; the body then asks for the
  requirement instead of inventing one.
- `price_text` is the only price you may show. It is a formatted number or
  "السعر عند الطلب". Never compute a price yourself.
- `fingerprint` must be echoed back on `sent`.

### Preview (no sending)

```
GET …/api/hermes/client-followup?mode=preview
```

Same shape, `sendable: false`, phones masked to the last four digits, every
status for the day, plus `counts`. Use it to see the plan before it is approved;
never send from it.

## 2. Report what happened

```bash
curl -sS -X POST -H "Authorization: Bearer $HERMES_FOLLOWUP_TOKEN" \
  -H 'content-type: application/json' \
  -d '{"action":"sent","plan_id":"9f2c…","fingerprint":"3f9a…","sent_at":"2026-12-20T18:15:04Z","channel":"whatsapp","message_id":"wamid…"}' \
  "https://sierra-estates.net/api/hermes/client-followup"
```

| action | body fields | what it does |
|---|---|---|
| `sent` | `plan_id`, `fingerprint`, `sent_at`, `channel`, `message_id` | marks the plan sent, logs the event. Refuses without approval (`409 not_approved`) or when the words changed (`409 fingerprint_mismatch`). Repeating it is safe: the second call returns `idempotent: true`. |
| `reply` | `plan_id`, `body`, `received_at` | stores the client's exact words, flags `needs_human`, returns `opt_out: true` when the reply asks to stop |
| `skipped` | `plan_id`, `reason` | the message was not sent, and why |
| `failed` | `plan_id`, `error` | the send failed; flags `needs_human` |
| `needs_human` | `plan_id`, `note` | anything that needs a person's decision |

Every successful write answers `{ "ok": true, "plan_id": "…", "status": "…" }`.

### Status codes

| code | error | what Hermes does |
|---|---|---|
| 200 | — | continue |
| 400 | `invalid_json`, `unknown_action`, `plan_id_required` | fix the call; do not retry blindly |
| 401 | `unauthorized` | stop; the token is wrong |
| 404 | `plan_not_found` | skip this message, report it |
| 409 | `not_approved`, `fingerprint_mismatch` | **do not send**; report it |
| 503 | `not_configured`, `migration_not_applied` | stop the whole run; report it |

## The daily loop, as code

```js
const res = await fetch(`${BASE}/api/hermes/client-followup?mode=send`, { headers });
const { messages } = await res.json();
if (!messages.length) return report('no approved messages today');
if (!(await whatsapp.isConnected('011-line'))) return report('gateway down, nothing sent');

let sent = 0;
for (const m of messages) {
  if (!withinWindow(new Date(), 'Africa/Cairo', 11, 20)) break;
  if (m.scheduled_for && Date.now() < Date.parse(m.scheduled_for)) continue;
  try {
    const { messageId } = await whatsapp.send(m.phone, m.body);
    await post({ action: 'sent', plan_id: m.plan_id, fingerprint: m.fingerprint,
                 sent_at: new Date().toISOString(), channel: 'whatsapp', message_id: messageId });
    sent += 1;
  } catch (error) {
    await post({ action: 'failed', plan_id: m.plan_id, error: String(error) });
    break; // a broken line stops the run; it does not skip to the next client
  }
  await sleep(randomBetween(4, 11) * 60_000);
}
report(`${sent} sent`);
```

Replies arrive on the same WhatsApp account Hermes uses. Post each one with
`action: 'reply'` as it comes in — not in a nightly batch, because the client is
waiting and the 24-hour promise is the one the template makes.

## Where the data comes from

One place, and only one: this endpoint. Hermes never reads the database, never
scrapes the site, and never holds a list of clients.

Behind it, the site reads:

| what | where |
|---|---|
| clients | `public.leads` (last 21 days) + `public.client_requests` (the /request form), merged one row per phone |
| consent | `client_requests.whatsapp_optin`, or a lead that came in on WhatsApp / Property Finder; `[WhatsApp opt-in: no]` always wins |
| published units | `public.listings` where `status='active'` **and** `publish_status='PUBLISHABLE'` **and** `price > 0` **and** a photo exists |
| opt-outs | `public.opt_out` |
| who was contacted | `public.client_followup_plans` (this week) + `public.whatsapp_queue` (last 7 days) |
| the log | `public.client_followup_runs`, `public.client_followup_plans`, `public.client_followup_events` (append-only) |
| the daily numbers | `public.v_client_followup_daily` |

## What Hermes has to provide

1. **A token.** I generate `HERMES_FOLLOWUP_TOKEN` on the site and hand it over
   once; it goes in Hermes's secret store, never in a message or a file.
2. **Outbound HTTPS** to `sierra-estates.net`.
3. **Its WhatsApp send capability**, on the 011 line, plus a way to tell whether
   that session is actually connected (the run must stop when it is not).
4. **A daily trigger** at ~11:15 Africa/Cairo (or any time inside 11:00–20:00),
   and an inbound hook for replies.
5. **If you want push instead of pull** — Hermes accepting a POST with today's
   batch — then: the local port it listens on, the API key it expects, and
   whether that port is reachable from outside (a tunnel). Without that, pull is
   the contract above and needs nothing from Hermes but the token.

## Not negotiable

- No send without approval, ever.
- No second message to the same client in the same week (the database enforces
  it, not the prompt).
- No invented number, price or unit; a missing price is "السعر عند الطلب".
- No message while the gateway is down — stop and say so.
- Nothing is deleted, anywhere.
