# Per-bot failure feedback

**Status:** half built, and this note says which half. Written 2026-12-22 at the
owner's instruction: "the things that succeeded are fine, but go back to each
bot so each one knows what did not work and does it."

### What is built (2026-12-22, migration 105)

A failure is now a row in the queue the bots pull from, not a line in a table
nobody reads:

- `work_queue_fail()` puts it there: one row per pipeline for its whole life,
  carrying the job, the error, `failure_count`, and the one line to act on.
  `queued` when a bot can fix it, `waiting` + `blocked_station` when the runner
  is the blocker. `work_queue_resolve_failure()` closes it on a success with the
  success run id as evidence, and the next failure reopens the same row.
- `planFailure()` (lib/server/automation-run.ts) turns the error into that line
  and makes the queued/waiting call. Pure function, tested against the real
  error strings in today's ledger.
- `recordAutomationFailure()` writes the row; `resolveAutomationFailures()` closes
  it. A row a bot has claimed keeps its claim when it fails again, so two bots
  never chase one fix.
- Proof: `scripts/queue/verify-failure-queue.py`, 30 checks against a real
  PostgreSQL 16.

### What is NOT built

A bot reading its own failures **at the start of its own run** — the
`readOwnFailures` shape below — so a run begins knowing what the last one failed
on, retries it before new work, and reports the debt it still carries in its own
response. Today a bot learns about a failure only by claiming the queue row,
which is pull, not memory: if nothing claims it, the failing job still starts
its next run blind.

That is the remaining half, and it is separate work, one bot at a time, starting
with `sync-listings` as described below.

## What exists tonight

Every scheduled job already records what happened, in three places:

| where | what it holds | who reads it |
|---|---|---|
| `automation_runs` | one row per run: status, duration, truncated response, error | an operator, by hand |
| `failed_orchestrations` | a DLQ entry per failure, resolved by a later success | the dispatcher, to resolve |
| the dispatch response | the window's results, including each job's diagnostics | the GitHub Actions log |

All three are written *about* the bots. None of them is read *by* the bot. A bot
starts its next run with no memory of the last one: it does not know that it
failed yesterday, what it failed on, or that the same rows are still waiting.
That is the gap, and it is why a job can fail every night for a week and the
only trace is a table nobody opens.

## What "each bot knows its own failures" has to mean

Three properties, in order of importance:

1. **Its own, not a shared report.** A bot reads failures for its own job name.
   A dashboard with every job on it is what already exists and is what nobody
   reads.
2. **Actionable.** A failure it can retry, it retries on its next run, before it
   starts new work. A failure it cannot retry says why, once, in its own output.
3. **Visible in its result.** The bot's response carries what it retried and
   what it still cannot do, so the ledger row of a *successful* run still shows
   the debt it is carrying.

## The shape

```
lib/server/bot-failure-feedback.ts
  readOwnFailures(job, { sinceHours })   -> Failure[]        // unresolved, own job only
  resolveFailure(id, outcome)            -> void            // called when a retry lands
  reportDebt(job, failures)              -> string[]        // lines for the run's response
```

`readOwnFailures` reads `automation_runs` (status `failed`, own `job`, newer
than the window) joined to `failed_orchestrations` where a DLQ entry exists, so
a bot sees the reason the dispatcher recorded rather than only its own error
string.

Each bot route then does, in this order:

1. `const failures = await readOwnFailures('sync-listings')`
2. retry the work each failure names (the payload is already stored on the run)
3. `resolveFailure(id, 'retried-ok')` for the ones that land
4. put the remainder in its response as `unresolved: [{id, reason}]`

A bot that reports `success` while carrying unresolved failures is the failure
mode this is designed to make impossible to hide.

## First concrete step (tomorrow, ~1 hour)

Wire it into **one** bot, not all of them: `sync-listings`, because it now
completes and its failure payload is the most legible (it names the phase and
the row count). That proves the read-retry-resolve loop end to end against real
ledger data.

Specifically:

1. `readOwnFailures` + `resolveFailure` + `reportDebt` in the new module, with
   unit tests that use fixture rows rather than a database.
2. `sync-listings` calls them and reports `unresolved` in its response.
3. Prove it: force a `sync-listings` failure (a bad page size is enough), then
   let the next run pick it up and resolve it, and show both ledger rows.

Only then the other bots, one PR each, because each has a different idea of what
"retry the thing that failed" means and they should not share a guess.

## What this is not

- It is not a dashboard. There is one; nobody opens it.
- It is not a shared report at the end of a window. That is the current state.
- It does not decide what a bot should do about a failure it cannot retry. That
  is the bot's own policy and belongs in the bot.
