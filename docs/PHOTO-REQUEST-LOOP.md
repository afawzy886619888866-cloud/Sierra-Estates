# THE PHOTO REQUEST LOOP

Owner rule, 2026-12-26 (chat 259326370), in his words:

> a client picks a compound and it says "we have 300 units" with their details.
> They pick one. If it has no photos, there is a button that messages the broker
> or whoever holds that unit, asking for the photos and whether it is available.
> If it is available, the photos come back and the unit is confirmed. If it is
> not available, the client is told plainly that this unit is not available.

So it is a loop with an answer, not a fire-and-forget button. This document is
the design; the state module and the table it needs are in the same patch.

## 1. THE STATES

One row per request. `photo_request_log` (20261220_076) stays the cooldown
ledger it is; this is a second table because a cooldown row is a fact about a
phone and a request is a job with a lifecycle.

| state | who moves it | what the client sees | what the admin sees | leaves by |
| --- | --- | --- | --- | --- |
| `sent` | the request route, on POST | "طلبك اتبعت للمالك" / "Sent to the holder" | a row in the photo requests board | holder picked up (queue job id) |
| `waiting` | the WhatsApp queue, when the message is delivered | "مستنيين رد المالك" / "Waiting on the holder" | same, with the age | an answer, or the wait expires |
| `answered_available` | the inbound reply classifier | "الوحدة متاحة، والصور وصلت" / "Available, photos received" + the photos | closed, with the reply text | terminal |
| `answered_unavailable` | the inbound reply classifier | "الوحدة دي مش متاحة" / "This unit is not available" + 3 alternatives from the same compound | closed, with the reply text | terminal |
| `no_answer` | the expiry sweep | "مفيش رد من المالك لحد دلوقتي" / "No reply from the holder" + alternatives | closed, flagged for a call | terminal |
| `needs_person` | the classifier, on a reply it cannot read | "مستنيين رد المالك" (unchanged to the client) | a queue item with the raw reply | a person sets available / unavailable |
| `cancelled` | the client (a second request on the same unit) or an admin | nothing | closed as duplicate | terminal |

```
        POST /api/inventory/request-photos
                    │
                    ▼
                 [ sent ] ── queue job delivered ──▶ [ waiting ]
                    │                                  │
                    │                                  ├─ reply: available ──▶ [ answered_available ]
                    │                                  ├─ reply: unavailable ─▶ [ answered_unavailable ]
                    │                                  ├─ reply unreadable ──▶ [ needs_person ] ─┬─▶ available
                    │                                  │                                        └─▶ unavailable
                    │                                  └─ PHOTO_REQUEST_WAIT_HOURS ──▶ [ no_answer ]
                    └──────────── duplicate / admin ─────────────────────────────────────────▶ [ cancelled ]
```

Two rules the drawing does not show:

* **`no_answer` is not `answered_unavailable`.** A request that got no reply
  must never render as an answer. The client copy differs, the admin queue
  differs, and the alternatives are offered as "while we wait" rather than as
  "this one is gone".
* **A reply moves exactly one request.** The match is the sender's phone key
  (last 9 digits, the same key `photo_request_log` uses) plus the newest open
  request for that key; a unit code in the reply narrows it further. A second
  reply on a closed request is logged and does not reopen it.

## 2. THE TWO DECISIONS HE OWES US

Both are settings with defaults, so his answer is a value, not a rewrite.

| setting | default if he does not answer | what his answer changes |
| --- | --- | --- |
| `PHOTO_REQUEST_WAIT_HOURS` | 48 | when `waiting` becomes `no_answer`, and when the client is told "still waiting" |
| `PHOTO_REQUEST_CLIENT_CHANNEL` | `site` | `site` = the unit page and the request link only. `site+whatsapp` = also message the number the client left, on every state change |

A third, smaller one: `PHOTO_REQUEST_NUDGE_HOURS` (default 24) — whether the
holder gets one reminder before the wait expires. It rides the existing
WhatsApp queue, so it costs nothing to switch on later.

## 3. WHERE EACH PIECE LIVES

| piece | file | state |
| --- | --- | --- |
| states, transitions, expiry, client copy | `apps/sierra-estates-realty/lib/inventory/photo-request-state.ts` | **in this patch** |
| the table | `supabase/migrations/20261226_146_photo_requests.sql` | **in this patch** |
| the request route records a request | `app/api/inventory/request-photos/route.ts` | next slice |
| the reply moves the request | `app/api/whatsapp/webhook/route.ts` | next slice |
| the client sees the answer | `app/(site)/property/[id]/` + `app/(site)/request/[token]/` | next slice |
| the map side, compound count and units | `components/client/InventoryMap.tsx` + `/api/inventory/sheets/compound` | next slice |
| the admin board | `app/admin/` photo requests view | next slice |

The map side needs no new data: `/api/inventory/sheets/compound?name=<compound>&format=json`
already answers with that compound's real count and its units, each with a photo
count, and the browse page already draws the two presentations this needs
(cards with a photo, sheet rows without).

## 4. WHAT THE CLIENT IS TOLD, IN WORDS

* `waiting`: "طلبنا من مالك الوحدة صورها وتأكيد إنها متاحة. هنبلغك أول ما يرد."
* `answered_available`: "الوحدة متاحة، والصور وصلت." + the photos + the details link.
* `answered_unavailable`: "الوحدة دي مش متاحة دلوقتي." + three alternatives from the same compound, same two presentations.
* `no_answer`: "لسه مفيش رد من مالك الوحدة." + the same alternatives, and a line saying we are still trying.

The unavailable copy says the unit is not available. It does not soften it into
"currently unavailable, check back", and it does not leave the client on a page
that still offers the unit.
