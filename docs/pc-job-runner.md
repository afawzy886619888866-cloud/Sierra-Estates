# PC job runner — a console in the admin, no port on the machine

Owner request (2026-12-23): *"give me PowerShell on the admin page so you can
work on my PC while I am away."* The console is built. The PowerShell is not on
the site, and that is the point.

## The shape

```
   /admin/pc (his browser)
        │  POST /api/admin/pc  { action: "run", line: "diag disk" }
        ▼
   allowlist check (server, lib/server/pc-jobs.ts)  ── refused here? stop. no row.
        ▼
   public.work_queue   one row: command = "diag-disk", requested_by = his email
        ▲                                    │
        │  POST /api/local/jobs/claim        │  POST /api/local/jobs/result
        │  (the PC asks; the site never calls)▼  (exit code, stdout, stderr)
   scripts/local/job-runner.mjs on his Windows PC
        │  spawn(exe, fixedArgs, { shell: false })
        ▼
   the allowlisted command runs, its output is cut at 20,000 chars and written
   back onto the same queue row
```

Three properties, and they are the reason this exists in this shape:

1. **Outbound only.** The runner makes HTTPS calls to the site on a timer. It
   listens on nothing, opens no firewall rule, holds no tunnel. There is nothing
   on the machine for the internet to connect to.
2. **One queue.** Jobs are rows in `public.work_queue` — the queue the bots
   already pull from (migration 098). Migration 133 extends that table with the
   job columns; it does not start a second queue. `work_queue_claim()` now skips
   job rows, so a bot never picks up a command.
3. **An allowlist, twice.** The line is checked on the server before a row
   exists, and again on the PC before anything is spawned, against its own copy
   of the list. A key the PC does not hold is refused there even if the site
   says otherwise.

## What a job records

| On the row (`work_queue`) | Meaning |
|---|---|
| `requested_by` | who queued it (admin email) |
| `created_at` | when it was queued |
| `claimed_at` | when the PC took it |
| `finished_at` | when it finished |
| `exit_code` | the process exit code (null when it never ran) |
| `stdout`, `stderr` | up to 20,000 characters each, `output_truncated` says when it was cut |
| `duration_ms` | how long it took |
| `status` | `queued` → `claimed` → `done` \| `failed` |
| `stop_note` | on failure: the sentence that says why (`exit 2: Error: docker is not running`, `timed out after 1800s and was stopped`, `refused: …`) |

`done` requires `stop_reason = 'finished'` and evidence, `failed` requires
`stop_reason = 'job_failed'` and a note — both enforced by CHECK constraints, so
a job cannot close silently.

## The allowlist (19 commands)

Defined once in `apps/sierra-estates-realty/lib/server/pc-jobs.ts`, copied to
`scripts/local/pc-jobs.allowlist.json` for the PC. A test pins the two together.

| Group | Lines |
|---|---|
| sync | `sync units`, `sync sheets`, `sync phone`, `sync obsidian` |
| station | `station start`, `station stop`, `runner start`, `runner stop` |
| env | `env check`, `env init` |
| diagnostics (read-only) | `diag services`, `diag supabase`, `diag lines`, `diag ports`, `diag disk`, `diag procs`, `diag log` |
| hermes | `hermes read`, `hermes write` |

Anything else is refused with the list of what is allowed. A line containing
`;`, `&&`, `|`, `>`, backticks, `$()` and friends is refused, not cleaned.

### The two Hermes entries (2026-12-24)

He asked for his Hermes config to be sorted out while he was away, and the
runner is the only way onto that machine. Both entries run
`scripts/local/hermes-config.ps1`, which has the path baked in:

- `hermes read` prints `C:\Users\Sierr\AppData\Local\hermes\config.yaml`.
- `hermes write` copies the config to `config.yaml.bak-<timestamp>` beside it,
  checks that copy against the original by hash, and only then replaces the
  config from `config.next.yaml` in the same folder. If the backup or the check
  fails it refuses and changes nothing. There is no path argument on either
  entry: the moment one exists, this stops being two narrow operations and
  becomes a file editor on his PC.

**The read output is a config file, so it holds API keys.** It lands on the
`work_queue` row (stdout, cut at 20,000 characters) and is shown on `/admin/pc`.
The runner log records the job id, the line and the exit code, never the output.
Clear the row when the work is done.

**To add a command:** add an entry to `pc-jobs.ts`, regenerate the JSON copy,
run the test. That is a code change with a review — on purpose.

## Installing it (once)

On the PC, from the repo root:

```powershell
cd /d "H:\Sierra Estates"
powershell -NoProfile -ExecutionPolicy Bypass -File .\install-pc-job-runner.ps1
```

It checks node, the runner and the allowlist; asks for `LOCAL_HEARTBEAT_KEY` if
`scripts/local/.env.bridge` does not have it (read hidden, never printed); runs
the runner's self-test; registers the scheduled task **Sierra PC Job Runner**;
starts it; and prints the task name, the state, the log path and how to stop it.

**No administrator shell is needed (2026-12-24).** The first version registered
the task with `-RunLevel Highest`, which asks Windows for administrator and
fails on a normal account at the last step with "Access is denied, 0x80070005" -
leaving a runner that works tonight and is gone at the next reboot. The task is
now registered at the user's own level, which is all it ever needed: the runner
spawns node, docker and allowlisted scripts, and none of that should run with
administrator rights.

If Task Scheduler still refuses (some machines require elevation for anything in
the task root), the installer falls back to a shortcut in the current user's
Startup folder. That never needs elevation, starts the runner immediately, and
says plainly what it costs: the shortcut starts the runner when you sign in but
Windows will not restart it if it dies, which the scheduled task would. Pass
`-Startup` to choose that route deliberately. `-Uninstall` removes whichever of
the two is installed.

- **Default trigger: at sign-in.** It survives every reboot and starts by
  itself when he signs in. Docker Desktop only runs inside a signed-in session,
  so the station commands need that anyway.
- **`-Boot`** registers it at boot instead (Windows asks for the password once
  and Task Scheduler keeps it). The Docker commands will fail until someone
  signs in — the runner records that as a failure, it does not hang.
- **`-Uninstall`** stops and removes the task. Nothing else is touched.

## Stopping it — three ways

| What | How | What happens |
|---|---|---|
| Stop taking work (keep the service) | create `scripts/local/PC-RUNNER-STOP.flag` | the loop logs and claims nothing |
| Stop taking work (from the site) | the switch on `/admin/pc`, or `update pc_runner_state set enabled = false where id = 1` | `pc_job_claim()` returns nothing |
| Stop the service | `Stop-ScheduledTask -TaskName "Sierra PC Job Runner"` | the process stops; jobs stay queued |

Nothing is lost by stopping it: queued jobs wait, and a job whose PC died
mid-run comes back when its 10-minute lease expires.

## Who can open the console

- The admin layout admits every portal role (partners and viewers included), so
  the page re-checks the session itself and redirects anyone who is not
  `owner`, `admin` or `superadmin`.
- `/api/admin/pc` and `/api/admin/pc/[id]` run `verifyAdminRequest` (which
  already refuses partners and scoped inventory agents) **and** the role check
  again. A customer account at any role level gets a 403 and no data.
- The PC's own endpoints use the credential it already holds
  (`x-heartbeat-key` = `LOCAL_HEARTBEAT_KEY`, or the agent bearer token).

## Logs

- Runner log: `scripts/local/.runner/job-runner.log` (rotates at 5 MB to `.1`).
- Per job: the queue row, shown on `/admin/pc` and counted on `/admin/queue`.
- Every queued job and every switch change also writes one `activity_journal` row.

## What was tested, and what was not

Tested here (Linux, Node 22, PostgreSQL 16): the migration applied on top of
098/105/109/113/114/115/122 and eleven behaviours passed — bot claims skip job
rows, the PC claim is a lease with a token, exit 0 closes `done` with evidence, a
second report is refused, a wrong token is refused, exit 2 closes `failed` with
the first line of stderr, a timeout is recorded as the reason, 25,000 characters
are cut to 20,000 and flagged, the switch stops claims, and a `failed` row with
no reason is refused by the constraint. The runner was run end-to-end against a
stand-in site: 12 checks passed, including the timeout kill, the local refusal of
an unknown key, the stop flag, a paused server, and refusing to start with no
credential. The allowlist logic passed 10 assertion groups including the
parity test, and the installer parses under PowerShell 7.4.

Not tested: anything on Windows itself — `powershell.exe` argument handling,
`taskkill` on a hung child, Task Scheduler's restart behaviour, and the real
`docker compose` / `sync-phone-cable.ps1` commands. The first run on the PC is
the first real run.
