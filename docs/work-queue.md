# The work queue

**One queue. Bots pull from it. Nothing stops without a written reason.**

Written 22 December 2026, after Ahmed asked at 02:30 why three running bots
still left 58 tasks undone. The answer was that there was no queue: each bot
took one thing, finished it and stopped, and nothing walked the rest of the
list. The list only grew, and every row in it waited for him.

## What it is

| piece | where | what it does |
|---|---|---|
| the table | `public.work_queue` (migration `20261222_098`) | one row per piece of work, from any list |
| the claim | `work_queue_claim(worker, limit, lease, lanes)` | hands an item to exactly one worker, with a lease, using `FOR UPDATE SKIP LOCKED` |
| the lease sweep | `work_queue_release_expired()` | returns a dead claim to the queue; three dead claims and the item stops as `worker_died` |
| the report | `work_queue_close(id, token, outcome, …)` | `done` (needs evidence) / `waiting` (needs a reason and a sentence) / `requeue` |
| the pump | `/api/cron/work-queue`, on the existing 15-minute slot | sweeps leases, and says out loud when work is ready and nobody holds it |
| the worker API | `POST /api/queue` | `ingest` · `claim` · `close` · `heartbeat` |
| the board | `/admin/queue` | five lanes, no report to read |
| the classifier | `lib/server/work-queue.ts` → `decide()` | the rules, in one pure function that the API, the board and the tests all share |

No new scheduler. The pump rides the Cloudflare Cron Trigger that already fires
`tasks-reminders` every 15 minutes, so the queue costs no new trigger, no new
secret and no second clock.

## The four states

A row is in exactly one of these. There is no fifth, and there is no silent one.

1. **queued** — a bot may pull it now.
2. **claimed** — one named worker holds it until `lease_expires_at`.
3. **waiting** — nobody is on it, and `stop_reason` + `stop_note` say why.
4. **done** — closed, with `evidence` something another person can open.

The database enforces 3 and 4 with CHECK constraints. A row cannot be inserted
or updated into `waiting` without a reason and a sentence, and cannot be `done`
without evidence. Silence is not a stop reason, which is the failure this whole
change is about.

## The stop reasons, and what each one means

| reason | lane on the board | means |
|---|---|---|
| `needs_ahmed_decision` | Waiting on you | his call is what unblocks it, and the row carries the question |
| `worker_died` | Waiting on you | claims on it kept dying; how to approach it is his call |
| `blocked_station` | Waiting on something else | a system we run is down (the WhatsApp station, the tunnel, the browser) |
| `blocked_third_party` | Waiting on something else | a person or company outside is holding it, and the row names them |
| `no_next_action` | Waiting on something else | nobody has written a step a bot can take; it needs splitting |
| `standing_job` | Waiting on something else | it is a schedule, not a task — it runs on its own wake |
| `finished` | Finished | done, with evidence |

## What makes an item eligible

`decide()` in `lib/server/work-queue.ts`:

1. a **written next action** makes the item pullable — that is the licence, not
   who owns it. "Build the revenue model" is his ask and a bot's step, so it is
   queued; "which pay scheme is the real offer" has no bot step, so it waits on
   him with the question on the row;
2. a **curated stop** that carries a sentence is honoured — a person already
   looked;
3. a curated stop **without** a sentence is ignored and re-derived, because a
   reason with no words is not a decision;
4. no next action and no curated stop: the owner decides where it waits — his
   items wait on him, `world` items wait on the third party, and a bot-owned
   item with no step stops as `no_next_action` with a sentence saying so.

## How a bot pulls

```bash
# what is the state
node scripts/queue/queue.mjs board

# take one item, hold it for 45 minutes
node scripts/queue/queue.mjs pull --worker main --limit 1

# report what happened, with the sentence
node scripts/queue/queue.mjs close --id <uuid> --token <uuid> \
  --outcome waiting --reason blocked_station \
  --note "The station answers 530, so the message cannot send." \
  --waiting-on "the WhatsApp station"
```

The same three calls over HTTP are `POST /api/queue` with
`{"action":"claim"|"close"|"heartbeat"|"ingest"}`. Both need `CRON_SECRET`.

A worker that gets nothing back must read the board before concluding there is
no work: the API says so in its own `note`.

## Ingesting a list

`POST /api/queue` with `{"action":"ingest","items":[…]}` upserts on
`(source, source_ref)`. A row the pushed list no longer carries is closed as
`done` with that fact as its evidence — the list no longer having it is a real
fact, not a guess. A row a bot currently holds is never overwritten.

The first seed is `scripts/queue/seed-20261222-instinct-todos.json`: the 63 open
items on Ahmed's own list at 02:31 on 22 December, each with a lane and either a
next action or a written reason. Nothing in it is marked done, because nothing
closed that day and an item that only looks finished is queued as "prove it on
production" rather than claimed as finished.

## What is deliberately not here

- **No claim by the pump.** A claim belongs to a named worker that will report
  back. A pump that claimed work nobody would do would be the same silence in a
  new place.
- **No auto-close.** An item closes when a worker says what happened, or when
  the source list drops it.
- **No deletion.** Retiring a row means closing it with a reason. The
  never-delete rule applies to the queue like everywhere else.

## Screenshots

The board is rendered as a still for review without deploying:

```bash
npx tsx scripts/queue/render-board.mts --out /tmp/board.html [--working 2]
google-chrome --headless=new --screenshot=/downloads/queue.png --window-size=1180,1500 file:///tmp/board.html
```

It uses the real classifier and the real stylesheet, so the image cannot drift
from what the page shows.
