# The two dead batches in the WhatsApp outbox (2026-12-24)

Read before anyone "recovers" these rows. Neither batch is a set of clients who
were ignored, and re-queueing either would be a mistake.

The numbers below were read from `GET /api/admin/whatsapp/outbox` on 2026-12-24
at 17:01 EET, not from the station screen. The screen shows "50 failed" with no
context, which is how it was first read as fifty clients who never got a reply.

## 50 rows with `status = failed`

- `errorMessage` on every one of the 50: **"Cancelled by admin"**.
- `attempts` 0, `retryCount` 0, `sentAt` null, `assignedNumberId` null — no line
  was ever assigned and nothing left the building.
- All created inside one hour: 2026-12-20 07:xx UTC (09:xx Cairo).
- 25 distinct recipient numbers, two rows each.
- `metadata.kind = "auto-photo-sweep"`, `unitCode = SE-SL-NEW-10D569`,
  `photosCount = 0` against `minPhotosThreshold = 8`. The recipientName on each
  row is the listing title, not a person.

So this was the automatic "your unit has no photographs" sweep, addressed to
listing contacts, cancelled by an admin before it was dispatched.

**It was deliberately not re-queued on 2026-12-24.** The unit still has no
photos: sending the same message again would tell 25 listing contacts a second
time that a photo is missing, without the thing that would make the ask worth
answering. When the photo queue exists in the Inventory section, the sweep
becomes a real request and can be rebuilt from the unit, not from these rows.

## 66 rows with `status = expired`

- All created 2026-12-04.
- `recipientPhone` is literally **"Via Group DM"** — the batch was addressed to a
  group, not to a number, so it could never have been dispatched.
- `errorMessage`: "unusable recipient number - archived 2026-12-22 by status".

These were archived on purpose. They are not failures; they are rows that should
never have been built. A future sweep should refuse to create a batch whose
recipient is not a number, rather than creating rows whose only possible end
state is `expired`.

## Why this file exists

A count on a screen is not a diagnosis. "50 failed" next to a live WhatsApp
station reads as fifty people who never heard back; the data says it was one
cancelled sweep, before dispatch, with no line and no attempt. The difference
matters to the person deciding whether to apologise to anyone.

---

# Why a job with no row is not always a stopped job (2026-12-24 17:06)

Written because the same day produced the counter-example, and because it changes
what "silent" means for every job in the registry.

`cline-automation` is weekly, Monday 05:00 UTC. Its reporter step landed on
2026-12-22; its last run was 2026-12-21. So for six days the ledger could only say
nothing about it, and the staleness guard read that nothing as "no ledger row at
all" and called the job silent - every hour, through job-liveness answering 503.
The guard was right about the row and wrong about the meaning: a reporter that
has not had a chance to run is not a job that stopped.

**The rule now (owner's decision, 2026-12-24 17:05).** A job may carry
`watchingSince` in the registry: the moment its reporter began existing. While a
job has no row that counts as life and its `watchingSince` plus one interval plus
grace has not yet passed, it is **not-yet-due**, not silent. It delays the alarm;
it never cancels it.

Two conditions, and they are the whole safety of the rule:

1. **The exemption expires on its own.** It only applies while the job has no
   row that counts as life. The first success (or a skip that means "ran, nothing
   to do") ends it for good - there is no flag to clear by hand.
2. **A job that was instrumented and then misses a run still goes red.** Once a
   row exists, the ordinary clock runs from it, and silence past one interval
   plus grace is reported exactly as before.

It is deliberately narrow: only a job that has never recorded a row can use it,
and only for one interval past its instrumentation. A job that has always
reported leaves `watchingSince` out and keeps the hard rule that a job with no
row is reported.

**Where it lives:** `lib/server/job-expectations.ts` - `JobExpectation.watchingSince`
and the guard in `findSilentJobs`. `cline-automation` carries
`watchingSince: '2026-12-22T04:48:06Z'`; its first post-instrumentation run is
Monday 2026-12-28 05:00 UTC, and from that row onward the normal clock applies.
