#!/usr/bin/env node
/**
 * Sierra Estates — PC job runner (the machine side of the admin console).
 *
 * WHAT THIS IS. A small loop that asks the site "any job for me?", takes one,
 * runs it from a fixed allowlist, and posts back the exit code, stdout and
 * stderr. That is the whole of it.
 *
 * WHAT IT IS NOT. It does not listen on a port. It opens no firewall rule, asks
 * for no inbound connection and holds no tunnel. Every connection it makes is
 * outbound HTTPS to the site, on its own schedule. Nothing on the internet can
 * reach this process — there is nothing to reach.
 *
 * WHY IT EXISTS (2026-12-23). He asked for PowerShell on the admin page so work
 * could happen on this PC while he is away. A public page that runs a shell on
 * this machine is one stolen password away from being a public shell on this
 * machine. This keeps the console he asked for and removes that: the page
 * writes a job into the queue the bots already use, and this pulls it.
 *
 * THE THREE RULES, and none of them is negotiable at runtime:
 *   1. Only an allowlisted key runs. The list is this PC's own copy
 *      (scripts/local/pc-jobs.allowlist.json). A key that is not in that file is
 *      refused here even if the site says otherwise.
 *   2. No shell. spawn() with an argv array and shell:false. `;`, `&&`, `|` and
 *      backticks are characters in a string, never syntax.
 *   3. Nothing the caller typed reaches argv. The queue carries a key; the key
 *      resolves to a fixed argv from the list. Arguments in the queue row are
 *      ignored, on purpose.
 *
 *   node scripts/local/job-runner.mjs              # loop (what the task runs)
 *   node scripts/local/job-runner.mjs --once       # one claim, then exit
 *   node scripts/local/job-runner.mjs --dry        # print config, claim nothing
 *   node scripts/local/job-runner.mjs --self-test  # check the allowlist, run nothing
 *
 * Stopping it, three ways, all documented in docs/pc-job-runner.md:
 *   · create scripts/local/PC-RUNNER-STOP.flag  → this loop stops taking work
 *   · the switch on /admin/pc (pc_runner_state.enabled = false) → the claim
 *     returns nothing, so nothing is taken even if the flag is missing
 *   · Stop-ScheduledTask -TaskName "Sierra PC Job Runner" → the process stops
 */
import { spawn } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, statSync } from 'node:fs';
import { dirname, isAbsolute, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import os from 'node:os';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..', '..');
const RUNNER_VERSION = '1.0.0';
const WORKER_NAME = 'pc-job-runner';

const LOG_DIR = join(HERE, '.runner');
const LOG_PATH = join(LOG_DIR, 'job-runner.log');
const STOP_FLAG = join(HERE, 'PC-RUNNER-STOP.flag');
const ALLOWLIST_PATH = join(HERE, 'pc-jobs.allowlist.json');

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
const POLL_MS = Math.max(5_000, Number(process.env.PC_JOB_POLL_MS || 10_000));
const MAX_OUTPUT = Math.max(2_000, Number(process.env.PC_JOB_MAX_OUTPUT || 20_000));
const LEASE_MINUTES = Math.max(2, Number(process.env.PC_JOB_LEASE_MINUTES || 10));

const argv = new Set(process.argv.slice(2));
const once = argv.has('--once');
const dry = argv.has('--dry');
const selfTest = argv.has('--self-test');

/* ── the log ─────────────────────────────────────────────────────────────── */

function rotateIfBig() {
  try {
    if (statSync(LOG_PATH).size > 5 * 1024 * 1024) renameSync(LOG_PATH, `${LOG_PATH}.1`);
  } catch {
    /* no log yet, or a locked file on Windows — appending still works */
  }
}

function log(line) {
  const stamp = new Date().toISOString();
  const text = `[${stamp}] ${line}`;
  // The console line is what a person watching the window sees; the file is
  // what survives the window closing.
  console.log(text);
  try {
    if (!existsSync(LOG_DIR)) mkdirSync(LOG_DIR, { recursive: true });
    rotateIfBig();
    appendFileSync(LOG_PATH, text + os.EOL, 'utf8');
  } catch (err) {
    console.error('[runner] could not write the log:', err?.message || err);
  }
}

/* ── the allowlist, this PC's copy ───────────────────────────────────────── */

let ALLOWLIST = null;

function loadAllowlist() {
  if (!existsSync(ALLOWLIST_PATH)) {
    throw new Error(`allowlist missing at ${ALLOWLIST_PATH} — refusing to run anything`);
  }
  const parsed = JSON.parse(readFileSync(ALLOWLIST_PATH, 'utf8'));
  if (!parsed || !Array.isArray(parsed.jobs) || parsed.jobs.length === 0) {
    throw new Error('allowlist has no jobs — refusing to run anything');
  }
  const byKey = new Map();
  for (const job of parsed.jobs) {
    if (!job || typeof job.key !== 'string' || !job.key) throw new Error('allowlist entry without a key');
    if (!Array.isArray(job.args)) throw new Error(`allowlist entry ${job.key} has no args array`);
    if (!['node', 'powershell', 'docker'].includes(job.exe)) {
      throw new Error(`allowlist entry ${job.key} names an executable this runner does not run: ${job.exe}`);
    }
    if (byKey.has(job.key)) throw new Error(`allowlist entry ${job.key} appears twice`);
    byKey.set(job.key, job);
  }
  return byKey;
}

/** node.exe / powershell.exe / docker — resolved here, never taken from the queue. */
function exePath(kind) {
  if (kind === 'node') return process.execPath; // the node running this file
  if (kind === 'powershell') {
    // Windows PowerShell is on every Windows box; pwsh is the 7+ name.
    return process.platform === 'win32' ? 'powershell.exe' : 'pwsh';
  }
  if (kind === 'docker') return process.platform === 'win32' ? 'docker.exe' : 'docker';
  throw new Error(`unknown executable kind: ${kind}`);
}

/** Keep the working directory inside the repo. A cwd of '..' is a bug, not a path. */
function jobCwd(job) {
  const rel = job.cwd && job.cwd !== '.' ? job.cwd : '.';
  const abs = normalize(join(ROOT, rel));
  if (!abs.startsWith(ROOT)) throw new Error(`allowlist entry ${job.key} points outside the repo: ${rel}`);
  return abs;
}

/* ── the site ────────────────────────────────────────────────────────────── */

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
    signal: AbortSignal.timeout(30_000),
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* a non-JSON body is reported below with its first characters */
  }
  if (!res.ok) {
    throw new Error(`${path} answered ${res.status}: ${(json && json.error) || text.slice(0, 200)}`);
  }
  return json ?? {};
}

/* ── running one job ─────────────────────────────────────────────────────── */

function cap(text, limit = MAX_OUTPUT) {
  if (typeof text !== 'string') return { text: '', cut: false };
  if (text.length <= limit) return { text, cut: false };
  return { text: text.slice(0, limit), cut: true };
}

/**
 * Run one allowlisted job. Never throws: a job that cannot start is a result
 * with an error, because "it did not run" must reach the console too.
 */
function runJob(job) {
  return new Promise((resolvePromise) => {
    const startedAt = Date.now();
    let stdout = '';
    let stderr = '';
    let stdoutCut = false;
    let stderrCut = false;
    let killedFor = null;
    let settled = false;

    let child;
    try {
      child = spawn(exePath(job.exe), job.args, {
        cwd: jobCwd(job),
        shell: false, // the whole point
        windowsHide: true,
        env: { ...process.env, SIERRA_JOB_KEY: job.key },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (err) {
      resolvePromise({
        exitCode: null,
        stdout: '',
        stderr: '',
        durationMs: Date.now() - startedAt,
        error: `could not start ${job.exe}: ${err?.message || err}`,
      });
      return;
    }

    child.stdout.on('data', (chunk) => {
      if (stdoutCut) return;
      stdout += chunk.toString('utf8');
      if (stdout.length > MAX_OUTPUT) {
        stdout = stdout.slice(0, MAX_OUTPUT);
        stdoutCut = true;
      }
    });
    child.stderr.on('data', (chunk) => {
      if (stderrCut) return;
      stderr += chunk.toString('utf8');
      if (stderr.length > MAX_OUTPUT) {
        stderr = stderr.slice(0, MAX_OUTPUT);
        stderrCut = true;
      }
    });

    const timer = setTimeout(() => {
      killedFor = `timed out after ${Math.round(job.timeoutMs / 1000)}s and was stopped`;
      killTree(child);
    }, Math.min(job.timeoutMs, 60 * 60_000));

    const finish = (code, signal, spawnError) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const durationMs = Date.now() - startedAt;
      let error = null;
      if (spawnError) error = `could not run ${job.exe}: ${spawnError.message}`;
      else if (killedFor) error = killedFor;
      else if (signal) error = `stopped by signal ${signal}`;
      resolvePromise({
        exitCode: typeof code === 'number' ? code : null,
        stdout,
        stderr,
        durationMs,
        truncated: stdoutCut || stderrCut,
        error,
      });
    };

    child.on('error', (err) => finish(null, null, err));
    child.on('close', (code, signal) => finish(code, signal, null));
  });
}

/** Kill the process and its children — on Windows a wrapper can hold the work. */
function killTree(child) {
  if (!child || child.killed) return;
  try {
    if (process.platform === 'win32' && child.pid) {
      spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
      return;
    }
    child.kill('SIGKILL');
  } catch (err) {
    console.error('[runner] could not stop the child:', err?.message || err);
  }
}

/* ── one turn of the loop ────────────────────────────────────────────────── */

async function tick() {
  if (existsSync(STOP_FLAG)) {
    log('stopped by scripts/local/PC-RUNNER-STOP.flag — not taking work');
    return { state: 'stopped' };
  }

  const claim = await post('/api/local/jobs/claim', {
    worker: WORKER_NAME,
    version: RUNNER_VERSION,
    host: os.hostname(),
  });

  if (claim?.paused) {
    log('the switch on /admin/pc is off — not taking work');
    return { state: 'paused' };
  }
  const job = claim?.job;
  if (!job) return { state: 'idle' };

  const spec = ALLOWLIST.get(job.key);
  if (!spec) {
    // The site asked for something this PC does not hold. Refuse it loudly and
    // tell the queue, so the console shows a refusal rather than a silence.
    log(`REFUSED job ${job.id}: "${job.key}" is not on this PC's allowlist`);
    await report(job, {
      exitCode: null,
      stdout: '',
      stderr: '',
      durationMs: 0,
      error: `refused: "${job.key}" is not on this PC's allowlist (scripts/local/pc-jobs.allowlist.json)`,
    });
    return { state: 'refused' };
  }

  log(`taking job ${job.id} — ${spec.line}`);
  const result = await runJob(spec);
  log(
    `finished job ${job.id} — ${spec.line} — exit ${result.exitCode ?? 'none'}` +
      `${result.error ? ` (${result.error})` : ''} in ${result.durationMs} ms`,
  );
  await report(job, result);
  return { state: 'ran' };
}

async function report(job, result) {
  const body = {
    jobId: job.id,
    token: job.token,
    exitCode: result.exitCode,
    stdout: cap(result.stdout).text,
    stderr: cap(result.stderr).text,
    truncated: Boolean(result.truncated),
    durationMs: result.durationMs,
    error: result.error ?? null,
  };
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const answered = await post('/api/local/jobs/result', body);
      log(`reported job ${job.id}: ${answered?.status || 'ok'}`);
      return;
    } catch (err) {
      log(`could not report job ${job.id} (attempt ${attempt}): ${err?.message || err}`);
      if (attempt < 3) await sleep(5_000 * attempt);
    }
  }
  // The lease expires and the queue takes the row back, so nothing is lost —
  // but the console will show it as never reported, which is the truth.
  log(`gave up reporting job ${job.id}; its lease will expire and the queue will take it back`);
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

/* ── entry ───────────────────────────────────────────────────────────────── */

async function main() {
  if (selfTest) {
    try {
      ALLOWLIST = loadAllowlist();
    } catch (err) {
      console.error('[runner] allowlist check FAILED:', err?.message || err);
      process.exit(1);
    }
    console.log(`allowlist OK — ${ALLOWLIST.size} jobs, exe kinds node/powershell/docker, no shell`);
    for (const [key, job] of ALLOWLIST) console.log(`  ${key.padEnd(16)} ${job.line.padEnd(18)} ${job.exe} ${job.args.join(' ')}`);
    console.log(`repo root: ${ROOT}`);
    return;
  }

  try {
    ALLOWLIST = loadAllowlist();
  } catch (err) {
    console.error('[runner]', err?.message || err);
    process.exit(1);
  }

  if (dry) {
    console.log('site         :', SITE);
    console.log('credentials  :', configured() ? (KEY ? 'heartbeat key' : 'agent token') : 'MISSING — put LOCAL_HEARTBEAT_KEY in scripts/local/.env.bridge');
    console.log('env file     :', envFile.found ? envFile.path : `not found at ${envFile.path}`);
    console.log('allowlist    :', `${ALLOWLIST.size} jobs from ${ALLOWLIST_PATH}`);
    console.log('log          :', LOG_PATH);
    console.log('stop flag    :', STOP_FLAG, existsSync(STOP_FLAG) ? '(PRESENT — the loop will not take work)' : '(absent)');
    console.log('repo root    :', ROOT);
    console.log('poll         :', `${Math.round(POLL_MS / 1000)}s`);
    return;
  }

  if (!configured()) {
    console.error('[runner] no credential. Add LOCAL_HEARTBEAT_KEY to scripts/local/.env.bridge (see docs/local-bridge-setup.md).');
    process.exit(1);
  }

  log(`started ${RUNNER_VERSION} — polling ${SITE} every ${Math.round(POLL_MS / 1000)}s — ${ALLOWLIST.size} allowlisted jobs — log ${LOG_PATH}`);

  if (once) {
    const r = await tick();
    if (r.state === 'idle') log('no job queued');
    return;
  }

  let stopping = false;
  const stop = () => {
    stopping = true;
    log('stop signal received — finishing this turn and exiting');
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);

  while (!stopping) {
    try {
      await tick();
    } catch (err) {
      // A site that is down, a laptop that slept, a DNS hiccup: none of these
      // should end the loop. It logs and tries again on the next beat.
      log(`turn failed: ${err?.message || err}`);
    }
    if (stopping) break;
    await sleep(POLL_MS);
  }
  log('exited');
}

main().catch((err) => {
  console.error('[runner] fatal:', err?.message || err);
  process.exit(1);
});
