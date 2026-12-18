#!/usr/bin/env node
/**
 * Sierra Estates — local agent runner (the PC side of task pickup).
 *
 * The cloud side is three routes:
 *   POST /api/admin/agent/dispatch   a task becomes an agent execution (queued)
 *   POST /api/local/agent/claim      this runner takes the oldest queued one
 *   POST /api/local/agent/result     this runner reports what happened
 *
 * What this file does, once a minute:
 *   1. claims one task,
 *   2. runs the configured executor with the task on stdin,
 *   3. posts the result back, which closes the execution, writes an activity
 *      entry, and appends the outcome to the task in the admin task list.
 *
 * Auth: LOCAL_HEARTBEAT_KEY (same key as the heartbeat bridge) or the WhatsApp
 * agent token. Both are read from scripts/local/.env.bridge.
 *
 * The executor is deliberately explicit. There is no model call hidden in here:
 * set AGENT_EXEC_COMMAND to whatever should actually do the work on this
 * machine, and it receives the task as JSON on stdin and returns its answer on
 * stdout. With no command configured the runner reports `failed` with
 * "no executor configured" instead of pretending the task was done — an honest
 * failure is better than a fabricated result.
 *
 *   node scripts/local/agent-runner.mjs            # loop, one claim per minute
 *   node scripts/local/agent-runner.mjs --once     # one claim, then exit
 *   node scripts/local/agent-runner.mjs --dry      # claim nothing, print config
 *
 * Nothing here deletes or rewrites data. It only reads a task and reports one.
 */
import { execFile } from 'node:child_process';
import { readFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const HERE = dirname(fileURLToPath(import.meta.url));

/** Load KEY=VALUE pairs from scripts/local/.env.bridge without printing them. */
function loadEnvFile() {
  const path = join(HERE, '.env.bridge');
  if (!existsSync(path)) return { path, found: false };
  const text = readFileSync(path, 'utf8');
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (!m) continue;
    const [, k, rawV] = m;
    if (k in process.env) continue;
    process.env[k] = rawV.replace(/^["']|["']$/g, '');
  }
  return { path, found: true };
}

const envFile = loadEnvFile();
const SITE = (process.env.SITE_URL || 'https://sierra-estates.net').replace(/\/+$/, '');
const KEY = (process.env.LOCAL_HEARTBEAT_KEY || '').trim();
const AGENT_TOKEN = (process.env.WHATSAPP_AGENT_TOKEN || '').trim();
const EXEC_COMMAND = (process.env.AGENT_EXEC_COMMAND || '').trim();
const EXEC_ARGS = (process.env.AGENT_EXEC_ARGS || '').trim();
const INTERVAL_MS = Number(process.env.AGENT_POLL_INTERVAL_MS || 60_000);
const AGENT_NAME = (process.env.AGENT_NAME || 'openclaw').trim();

const args = new Set(process.argv.slice(2));
const once = args.has('--once');
const dry = args.has('--dry');

function authHeaders() {
  const h = { 'content-type': 'application/json' };
  if (KEY) h['x-heartbeat-key'] = KEY;
  else if (AGENT_TOKEN) h.authorization = `Bearer ${AGENT_TOKEN}`;
  return h;
}

function configured() {
  return Boolean(KEY || AGENT_TOKEN);
}

async function post(path, body) {
  const res = await fetch(`${SITE}${path}`, {
    method: 'POST',
    headers: authHeaders(),
    body: JSON.stringify(body ?? {}),
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* non-JSON body is reported below */
  }
  if (!res.ok) throw new Error(`${path} answered ${res.status}: ${(json && json.error) || text.slice(0, 200)}`);
  return json ?? {};
}

/** Run the configured executor; returns { ok, output } and never throws. */
async function runExecutor(task) {
  if (!EXEC_COMMAND) {
    return { ok: false, output: 'no executor configured — set AGENT_EXEC_COMMAND in scripts/local/.env.bridge' };
  }
  const startedAt = Date.now();
  try {
    const cmdArgs = EXEC_ARGS ? EXEC_ARGS.split(/\s+/).filter(Boolean) : [];
    const { stdout, stderr } = await execFileAsync(EXEC_COMMAND, cmdArgs, {
      input: JSON.stringify(task),
      timeout: 15 * 60_000,
      maxBuffer: 8 * 1024 * 1024,
      windowsHide: true,
    });
    const out = String(stdout || '').trim();
    const err = String(stderr || '').trim();
    return { ok: true, output: out || err || '(executor produced no output)', latencyMs: Date.now() - startedAt };
  } catch (err) {
    return {
      ok: false,
      output: `${err?.message || String(err)}\n${(err?.stderr || '').toString().slice(0, 1_000)}`.trim(),
      latencyMs: Date.now() - startedAt,
    };
  }
}

async function tick() {
  const claim = await post('/api/local/agent/claim');
  const task = claim?.task;
  if (!task) return { claimed: false };

  console.log(`[agent] claimed ${task.id} — ${task.name || '(untitled)'}`);
  const result = await runExecutor(task);
  const posted = await post('/api/local/agent/result', {
    executionId: task.id,
    status: result.ok ? 'succeeded' : 'failed',
    output: result.output.slice(0, 20_000),
    latencyMs: result.latencyMs,
  });
  console.log(`[agent] reported ${task.id}: ${posted.status}${posted.taskUpdated ? ' (task updated)' : ''}`);
  return { claimed: true, ok: result.ok };
}

async function main() {
  if (dry) {
    console.log('site         :', SITE);
    console.log('credentials  :', configured() ? (KEY ? 'heartbeat key' : 'agent token') : 'MISSING — put LOCAL_HEARTBEAT_KEY in scripts/local/.env.bridge');
    console.log('env file     :', envFile.found ? envFile.path : `not found at ${envFile.path}`);
    console.log('executor     :', EXEC_COMMAND || 'not configured (tasks will be reported as failed, never faked)');
    console.log('agent name   :', AGENT_NAME);
    return;
  }
  if (!configured()) {
    console.error('[agent] no credential. Add LOCAL_HEARTBEAT_KEY to scripts/local/.env.bridge (see docs/local-bridge-setup.md).');
    process.exit(1);
  }

  if (once) {
    const r = await tick();
    if (!r.claimed) console.log('[agent] no task queued.');
    return;
  }

  console.log(`[agent] running — polling ${SITE} every ${Math.round(INTERVAL_MS / 1000)}s`);
  for (;;) {
    try {
      await tick();
    } catch (err) {
      console.error('[agent]', err?.message || err);
    }
    await new Promise((r) => setTimeout(r, INTERVAL_MS));
  }
}

main().catch((err) => {
  console.error('[agent] fatal:', err?.message || err);
  process.exit(1);
});
