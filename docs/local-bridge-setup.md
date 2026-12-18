# Local bridge — one-time setup on the PC

The admin page shows what is running on your PC by reading **one heartbeat row**
in Supabase. Your PC pushes it; the site never calls your PC. If the PC stops
pushing, the card goes **STALE**, then **PC OFF**, and says how old the last
value is instead of showing a stale number as if it were live.

## What you run, in order

**1. Set the shared key on the site (once, from any machine)**

```bash
cd apps/sierra-estates-realty
npx wrangler secret put LOCAL_HEARTBEAT_KEY
```

Paste a long random string when it asks. Keep that same string for step 3.
Without this the endpoint answers `503` and stores nothing — it fails closed on
purpose, there is no fallback key in the code.

Success looks like: `Success! Uploaded secret LOCAL_HEARTBEAT_KEY`.

**2. Create the table (once)**

Run `supabase/migrations/20261211_063_local_heartbeat.sql` in the Supabase SQL
editor, or let the migration job apply it.

Success looks like: `select * from local_heartbeat;` returns zero rows and no error.

**3. Tell the PC the key**

In the repo root on the PC:

```bash
mkdir -p scripts/local
printf 'LOCAL_HEARTBEAT_KEY=%s\n' 'THE-SAME-STRING-FROM-STEP-1' > scripts/local/.env.bridge
```

`.env.bridge` is git-ignored. Never commit it.

**4. Dry run — collect and print, send nothing**

```bash
node scripts/local/heartbeat.mjs --dry
```

Success looks like one line plus a JSON block, for example:

```
[9:14:02 AM] dry  runner=down wa=0/4 harvested=1 unpinned=1 n8n=up tunnel=no
```

`wa=0/4` is expected until a WhatsApp session is paired. `runner=down` means
nothing is answering on `http://127.0.0.1:2786` — start the workflow runner.

**5. Send one real heartbeat**

```bash
node scripts/local/heartbeat.mjs --once
```

Success looks like `[9:15:10 AM] sent runner=up wa=0/4 ...`. Then open
`https://sierra-estates.net/admin` — the System Pulse card shows **LIVE** and
starts counting the age up.

**6. Leave it running**

```bash
node scripts/local/heartbeat.mjs
```

Success looks like one `sent ...` line every 60 seconds. To survive reboots,
register it with the existing watchdog, or as a Task Scheduler entry:

```
schtasks /create /tn "Sierra Heartbeat" /tr "node C:\path\to\repo\scripts\local\heartbeat.mjs" /sc onstart /ru %USERNAME%
```

## What each number means

| Field | Source on the PC | Notes |
| --- | --- | --- |
| `runnerUp` | `GET :2786/api/health` | falls back to the presence of `ENABLE-ENGINE.flag` |
| `waLinesActive` | `GET :2785/api/sessions`, sessions in `ready` | the OpenWA gateway |
| `waTotalSent` | sum of `totalSent` across sessions | resets when the gateway restarts |
| `harvesterUnits` | `GET :2785/api/harvester/stats` | units parsed since the gateway started |
| `harvesterBroken` | `/api/harvester/recent` rows with no lat/lng | harvested but not pinnable on the map |
| `n8nReachable` | `GET :5678/healthz` | |
| `n8nLastRunAt` | `GET :5678/api/v1/executions?limit=1` | needs `N8N_API_KEY` |
| `tunnelUrl` | `TUNNEL_URL` env, else the `tunnel-url` file | |
| `lastSheetSyncAt` | not collected yet | reserved; the cloud side fills this later |

## When the card says PC OFF

Nothing is wrong with the site. The heartbeat stopped, which means one of:
the script is not running, the PC is off or asleep, or the key was rejected
(`[..] FAILED 401 invalid heartbeat key` in the script's own output).

## States

- **LIVE** — heartbeat under 3 minutes old
- **STALE** — 3 to 15 minutes
- **PC OFF** — over 15 minutes
- **NO SIGNAL** — nothing has ever arrived

---

## The agent runner — picking up a task from the board

The heartbeat proves the PC is alive. The agent runner is the other half: it
lets a task from the admin task list actually be worked on that PC and come
back with a result the owner can see.

**The path, in four steps**

| Step | Where | What happens |
| --- | --- | --- |
| 1 | Admin | A task is handed to the agent: `POST /api/admin/agent/dispatch` with `{ taskId }` (admin session or admin key). It writes one `agent_executions` row with status `queued`. |
| 2 | PC | `START-AGENT-RUNNER.bat` (or `node scripts/local/agent-runner.mjs`) claims the oldest queued row: `POST /api/local/agent/claim`. The row flips to `claimed` before the answer, so two runners cannot take the same task. |
| 3 | PC | The runner runs `AGENT_EXEC_COMMAND` with the task as JSON on stdin and its answer on stdout. No executor configured means the task is reported **failed** with that reason — never faked as done. |
| 4 | PC → cloud | `POST /api/local/agent/result` closes the execution with the output and latency, writes one `activity_journal` entry, and appends the result to the task's notes — marking it completed on success. That is what the owner sees in the admin task list. |

**What the runner needs**

Both credentials already exist on the PC; either one opens the local routes:

- `LOCAL_HEARTBEAT_KEY` — the same key as the heartbeat, in `scripts/local/.env.bridge`
- or `WHATSAPP_AGENT_TOKEN` — the agent bearer token, in `apps/sierra-estates-realty/.env.local`

**Config, all optional except the credential**

| Variable | Meaning |
| --- | --- |
| `AGENT_EXEC_COMMAND` | the program that does the work; receives the task JSON on stdin. `START-AGENT-RUNNER.bat` defaults it to `node` |
| `AGENT_EXEC_ARGS` | arguments for it. Defaults to `scripts\local\openclaw-exec.mjs` |
| `GEMINI_API_KEY` | the model key `openclaw-exec.mjs` uses (the same key the site has). A local Ollama is used if no key is present |
| `AGENT_MODEL` | Gemini model name, default `gemini-2.5-flash` |
| `OLLAMA_URL` / `OLLAMA_MODEL` | local fallback, defaults `http://127.0.0.1:11434` and `llama3.1` |
| `AGENT_POLL_INTERVAL_MS` | how often to ask for a task, default 60000 |
| `AGENT_NAME` | the name recorded on the execution, default `openclaw` |

**What success looks like**

```
[agent] claimed exec-abc123 — Call the owner about the Maadi unit
[agent] reported exec-abc123: succeeded (task updated)
```

and in the admin, the task now carries the agent's answer in its notes and is
marked completed. A failed run leaves the task open with the error appended.

**The executor, and why it is not `openclaw-task-runner.ts`**

`scripts/openclaw-task-runner.ts` is the documented OpenClaw entry point, but it
delegates to `VertexAgent`, which builds `GoogleGenAI({ vertexai: true, project,
location })` — Google Cloud Vertex AI with Application Default Credentials. A
machine with a Gemini API key but no GCP project fails on auth there. So
`scripts/local/openclaw-exec.mjs` is the executor: it loads the OpenClaw persona
from `packages/agents-core/src/openclaw.md`, sends one prompt to the Gemini API
with the key already on the machine, falls back to a local Ollama, and exits
non-zero with the reason if it has neither.

`node scripts\local\openclaw-exec.mjs --check` reports which backend it found
without doing any work. `START-AGENT-RUNNER.bat` runs that check before it
claims anything, so a machine with no model never turns a queued task into a
failed one.

**What it never does**

It does not auto-queue anything: one dispatch call hands over one task, chosen
by a person. It does not delete or rewrite data. And it does not invent a
result — with no executor configured it reports the failure honestly.
