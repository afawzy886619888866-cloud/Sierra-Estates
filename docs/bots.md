# Every bot and agent, in one registry

`agents/registry.json` is the list. One row per bot or agent, with the one job it
has, when it runs, the output that proves it ran, whether it pulls from the work
queue, and the verdict. `scripts/queue/render-registry.mts` turns it into the
table the owner reads.

**Why a registry at all.** On 22 December the system had four places a bot could
live — `automation-jobs.ts` (19 dispatcher jobs), `.github/workflows` (29
workflows), `agents/fleet.json` (7 agents) and `system_status` (21 bot names) —
and no single place that said what was actually running. The answer, read live,
was: none of the 21 bots had pulsed that day, ten had been frozen since 31
October while reporting `active`, and one job (`work-queue`) was succeeding every
15 minutes with nobody collecting its work.

## The verdicts

| verdict | means |
|---|---|
| `running` | it ran inside its expected window, and the ledger proves it |
| `fix` | it is scheduled and it runs, but it fails or it never writes a ledger row |
| `blocked` | it cannot run because something we depend on is down (the station, the owner's PC) |
| `merge` | two names or two triggers for one job |
| `retire` | it is superseded; the code stays, the registration goes |
| `retired` | it is dead and marked retired with the reason on the row (never deleted) |
| `start` | it exists on paper and has no declared job, so it never runs |

## The queue column

- `pulls` — the bot takes its next item from `public.work_queue`.
- `مجدول` (schedule) — it is a clock, not a queue: a fixed time, a fixed job.
- `none` — it has no work source at all, which is a finding, not a state.

A bot that does not pull from the queue is a bot with its own schedule and its
own opinion. The order of 22 December was to make that the exception.

## Keeping it honest

`bot_fleet_health` (migration 099) classifies every `system_status` row by its
pulse: `alive` (<1 day), `stale` (<7 days), `frozen` (older), `never` (no pulse),
`retired`. Read that, not `status` alone — a row can report `active` for seven
weeks without a heartbeat, and that is exactly what happened.
