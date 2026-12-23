# Who owns the clock

Four things can start an automation. Only one of them is supposed to.

Measured on the ledger (`automation_runs`), 7 days to 2026-12-22 06:00 UTC:
`github-actions` 502 rows, `scheduled` 464, `docker-runner` 108. The split matters
because the same job dispatched twice inside a dedupe window is silently recorded
as `skipped`, so a second clock is invisible until the first one stops.

## 1. Cloudflare Cron Triggers — the intended owner

`wrangler.jsonc` → `custom-worker.ts` scheduled handler → `lib/server/cron-dispatch.ts`
→ `GET https://sierra-estates.net/api/cron/dispatch/<job>?source=scheduled`.

| trigger | jobs |
| --- | --- |
| `*/15 * * * *` | tasks-reminders, work-queue |
| `10 10-17 * * *` | whatsapp-dispatch, client-followup |
| `25 */3 * * *` | lead-timers, check-availability-sla, llm-catalog-refresh, research-sweep |
| `5,10,40 2,3,6,10 * * *` (router, by UTC slot) | ingest-tiers (02:05), night (02:10), snapshot (03:40), brain (06:05), morning (06:10), sync-leads (10:10) |
| `15 4 1 * *` | price-index |

The handler's only work is the HTTP call: the job itself then runs in a normal
request invocation, with that invocation's CPU budget. Anything that cannot run
inside a Worker invocation (the inventory snapshot, the daily brief, the research
sweep) is asked for as a GitHub workflow instead — the cron fires, GitHub does the
work.

## 2. GitHub Actions

- `automations.yml` — manual (`workflow_dispatch`, one job or window per input) and
  `workflow_run` after a deploy. It calls the same dispatcher with
  `?source=github-actions`. This is why every deploy looks like a scheduler: it is
  a mask, not a schedule. On a quiet day with no deploys the Worker is the only clock.
- The job workflows themselves — `research-sweep.yml`, `brain-brief.yml`,
  `inventory-snapshot.yml`, `inventory-sync.yml` — run the heavy work and report
  their own outcome back through `/api/cron/job-outcome`.

## 3. docker-runner — external, not ours

A scheduler outside this repository that calls the dispatcher with
`?source=docker-runner`. Nothing in the repository starts it, documents it, or needs
it: every job it fires is already on a Cloudflare trigger. Its 7-day rows are 108,
of which the hourly `lead-timers` / `check-availability-sla` / `llm-catalog-refresh`
set dominates.

It also still spends dispatches on two routes that are retired:

- `ingest-from-sheets` — the route no longer exists in this tree. Every call is a 404
  inside the dispatcher. Nothing we control calls it.
- `sync-master-sheet` — registered `window: null` (manual only); the route dispatches
  `inventory-sync.yml` and never reads the sheet itself. Superseded by
  `inventory-sync.yml`, which authenticates with Workload Identity Federation and
  needs no key. The old route asked the Worker for a service-account key that does
  not exist, so it failed on every fire (HTTP 403 from the Apps Script web app).

Both are failures on every call. They are recorded in `automation_runs` as failures,
which is honest, and they cost nothing else. The fix is to stop the external caller,
not to delete the registry entries: a manual call is still a legitimate thing to
allow, and the entries are what make the failure visible.

## The rule this file exists to record

Cloudflare owns the clock. GitHub Actions owns the heavy work. A second scheduler
is not a backup — it is a dedupe guard's job to hide, and a silent `skipped` row
when it fires second. If a job must run somewhere else, move the trigger, do not
add a clock.
