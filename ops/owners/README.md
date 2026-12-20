# The owner fleet

Two halves of one thing:

| Half | File | Answers |
| :--- | :--- | :--- |
| Who owns what | `.github/agents/roster.yml` and `OWNERS.md` | which paths, tables, screens and API endpoints each of the seven owners may touch |
| What gets read | `ops/brain/` and `ops/owners/` | the morning brief over every domain, and the one owner job that has been proven end to end |

The roster is the permission. This directory is the only code that acts on it.

```
ops/owners/
  run.mjs                       the runner: node ops/owners/run.mjs <owner> <job>
  lib/roster.mjs                reads the roster's api_access blocks
  lib/api.mjs                   the one read-only client; GET only, roster-gated
  jobs/index.mjs                which owner has which job
  jobs/catalogue-by-source.mjs  the inventory owner's job
  samples/                      captured runs, so a number can be checked later
```

## Run it

```
node ops/owners/run.mjs --list
node ops/owners/run.mjs inventory catalogue-by-source
node ops/owners/run.mjs inventory catalogue-by-source --json --out /tmp/catalogue.txt
```

Exit codes: `0` the job produced numbers, `1` it produced none, `2` the request
was not a job that owner has.

## Why the roster is the permission

`lib/api.mjs` builds its allowlist from the owner's `api_access` block at run
time. An endpoint that is not listed is refused before a request leaves the
machine, a table that is not listed is refused the same way, and the client has
no method that issues anything but `GET`. That is the whole safety story: the
code cannot do more than the roster says, and the roster says read only.

A missing credential is not an error to work around. It returns
`NOT COMPUTED` and the job prints no number for that line, because a failed read
is not a zero (`AGENTS.md` §21).

Credentials, all from the environment, never from the repo:

| Env var | Reaches |
| :--- | :--- |
| `SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY` | the tables, through Supabase REST |
| `SBR_SECRET_KEY` | `/api/internal/*` |
| `SIERRA_SESSION_COOKIE` | `/api/admin/*` (the `sierra_sess` cookie from `POST /api/admin/auth`) |
| `CRON_SECRET` | `/api/cron/*`, which no owner is given |

## How this fits the rest of the fleet

- `.github/workflows/agent-fleet.yml` runs named `pnpm` tasks, not agents. The
  one owner task, `owners:inventory`, is in its explicit allowlist and runs
  daily at 07:00 Africa/Cairo from the workflow's `0 5 * * *` slot. That slot
  runs nothing else, and no other owner is scheduled.

### The slot is GitHub's, and GitHub is late

Written down because it looks like a bug and is not one. This workflow's
scheduled runs have started 6h02m, 6h40m and 7h04m after their nominal time on
the last three days before 2026-12-20 (cron `45 6 * * *`, unchanged since
2026-11-16). A 07:00 brief therefore lands early afternoon. The job is right;
the trigger is late, and no code in this directory can fix a scheduler.

The known-good alternative, deliberately not built: the project's Cloudflare
Worker cron fires on time. Its 03:25Z trigger on 2026-12-20 landed within four
seconds of its declared schedule and ran both of its jobs, and the Worker
already dispatches workflow jobs. A Worker cron calling `workflow_dispatch` for
`owners:inventory` is the route to a seven o'clock brief. It is a change to the
Worker, so it needs Ahmed's word, and until he gives it the GitHub cron stays
as the only trigger.
- `ops/brain/daily-brief.mjs` is the morning read across all seven domains. It
  answers "what happened"; an owner job answers one owner's question in depth
  and can be run any time.
- `agents/index.ts` is the runtime pipeline registry (parsing, unit coding,
  matching). It is a different thing from an owner and is untouched.

## Adding a job

1. Write `jobs/<job-id>.mjs` exporting `JOB_ID`, `OWNER_ID`, `meta`, `run(ctx)`
   and `render(result)`.
2. Register it in `jobs/index.mjs` under its owner.
3. Make sure every endpoint and table it needs is already in that owner's
   `api_access` in the roster. If it is not, the job is asking for a permission
   the owner does not have, and that is a roster change, not a code change.
4. Add the owner's first job to the fleet allowlist only after it has produced
   real numbers once, and schedule it only when he says so.
