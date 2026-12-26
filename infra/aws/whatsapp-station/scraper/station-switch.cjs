#!/usr/bin/env node
'use strict';
/**
 * Station switch CLI.
 * File: infra/aws/whatsapp-station/scraper/station-switch.cjs
 *
 *   node station-switch.cjs status
 *   node station-switch.cjs claim --host aws [--by ahmed] [--assert-stopped]
 *   node station-switch.cjs release --host aws --by ahmed
 *   node station-switch.cjs heartbeat --host aws
 *   node station-switch.cjs guard --host aws        # exit 0 only if this host may serve
 *   node station-switch.cjs watch --host aws --stop-container se-station-gateway
 *
 * State lives in one record, shared by both hosts, in Supabase when
 * SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are set and in
 * data/station-control.json otherwise. The file store is for one machine only:
 * it cannot see the other host, so `claim` on a file store needs the explicit
 * --assert-stopped and says so.
 *
 * Nothing here sends a WhatsApp message or calls an AWS API.
 */

const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const sw = require('./lib/station-switch.cjs');

const STATION_DIR = path.join(__dirname, '..');
const FILE_STORE = process.env.STATION_CONTROL_FILE || path.join(STATION_DIR, 'data', 'station-control.json');
const SUPABASE_URL = (process.env.SUPABASE_URL || '').replace(/\/+$/, '');
const SUPABASE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
const USE_SUPABASE = Boolean(SUPABASE_URL && SUPABASE_KEY);

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  if (i === -1) return fallback;
  const next = process.argv[i + 1];
  return next && !next.startsWith('--') ? next : true;
}

function out(obj) {
  process.stdout.write(`${JSON.stringify(obj)}\n`);
}

function warn(message) {
  process.stderr.write(`station-switch: ${message}\n`);
}

function nowIso() {
  return new Date().toISOString();
}

// ── stores ────────────────────────────────────────────────────────────────
// Both stores answer the same three questions: what does the control record
// say, what are the heartbeats, and can I write one.

async function supabaseGet(pathname) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${pathname}`, {
    headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}`, Accept: 'application/json' },
  });
  if (!res.ok) throw new Error(`supabase ${pathname}: HTTP ${res.status}`);
  return res.json();
}

async function supabaseWrite(pathname, body, { upsert = false } = {}) {
  const headers = {
    apikey: SUPABASE_KEY,
    Authorization: `Bearer ${SUPABASE_KEY}`,
    'Content-Type': 'application/json',
    Prefer: upsert ? 'resolution=merge-duplicates,return=representation' : 'return=representation',
  };
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${pathname}`, { method: 'POST', headers, body: JSON.stringify(body) });
  if (!res.ok) throw new Error(`supabase write ${pathname}: HTTP ${res.status} ${await res.text()}`);
  return res.json();
}

async function readControl() {
  if (USE_SUPABASE) {
    try {
      const rows = await supabaseGet('station_control?id=eq.whatsapp-station&select=*');
      const row = Array.isArray(rows) ? rows[0] : null;
      if (!row) return { activeHost: null, updatedAt: null, updatedBy: null, stoppedAssertedBy: null, stoppedAssertedAt: null };
      return {
        activeHost: row.active_host || null,
        updatedAt: row.updated_at || null,
        updatedBy: row.updated_by || null,
        stoppedAssertedBy: row.stopped_asserted_by || null,
        stoppedAssertedAt: row.stopped_asserted_at || null,
      };
    } catch (err) {
      // The shared record is unreachable or the table does not exist yet (the
      // migration may not have run). One server that must run beats a shared
      // record that cannot be read: fall back to this host's own record and say
      // so, loudly, every time.
      warn(`shared switch unreadable (${err.message}); using this host's own record`);
    }
  }
  if (!fs.existsSync(FILE_STORE)) {
    return { activeHost: null, updatedAt: null, updatedBy: null, stoppedAssertedBy: null, stoppedAssertedAt: null };
  }
  return JSON.parse(fs.readFileSync(FILE_STORE, 'utf8'));
}

async function writeControl(control) {
  if (USE_SUPABASE) {
    try {
      await supabaseWrite('station_control', [{
        id: 'whatsapp-station',
        active_host: control.activeHost,
        updated_at: control.updatedAt,
        updated_by: control.updatedBy,
        stopped_asserted_by: control.stoppedAssertedBy,
        stopped_asserted_at: control.stoppedAssertedAt,
      }], { upsert: true });
      return;
    } catch (err) {
      warn(`shared switch not writable (${err.message}); writing this host's own record`);
    }
  }
  fs.mkdirSync(path.dirname(FILE_STORE), { recursive: true });
  const tmp = `${FILE_STORE}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(control, null, 2)}\n`, { mode: 0o600 });
  fs.renameSync(tmp, FILE_STORE);
}

async function readHeartbeats() {
  if (USE_SUPABASE) {
    try {
      const rows = await supabaseGet('station_heartbeats?select=host,seen_at');
      return Object.fromEntries((rows || []).map((r) => [r.host, r.seen_at]));
    } catch (err) {
      warn(`shared heartbeats unreadable (${err.message}); using this host's own record`);
    }
  }
  const file = path.join(path.dirname(FILE_STORE), 'station-heartbeats.json');
  if (!fs.existsSync(file)) return {};
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

async function writeHeartbeat(host, seenAt) {
  if (USE_SUPABASE) {
    try {
      await supabaseWrite('station_heartbeats', [{ host, seen_at: seenAt }], { upsert: true });
      return;
    } catch (err) {
      warn(`shared heartbeat not writable (${err.message}); writing this host's own record`);
    }
  }
  const file = path.join(path.dirname(FILE_STORE), 'station-heartbeats.json');
  const all = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
  all[host] = seenAt;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(`${file}.tmp`, `${JSON.stringify(all, null, 2)}\n`, { mode: 0o600 });
  fs.renameSync(`${file}.tmp`, file);
}

// ── commands ──────────────────────────────────────────────────────────────

async function cmdStatus() {
  const [control, heartbeats] = await Promise.all([readControl(), readHeartbeats()]);
  const host = String(arg('host', 'aws'));
  const decision = sw.decide({ control, host, heartbeats });
  out({
    store: USE_SUPABASE ? 'supabase' : `file:${FILE_STORE}`,
    activeHost: control.activeHost,
    updatedAt: control.updatedAt,
    updatedBy: control.updatedBy,
    stoppedAssertedBy: control.stoppedAssertedBy || null,
    stoppedAssertedAt: control.stoppedAssertedAt || null,
    askingAs: host,
    serve: decision.serve,
    reason: decision.reason,
    violations: decision.violations,
    hosts: decision.hosts,
  });
  return decision.serve ? 0 : 1;
}

async function cmdClaim() {
  const host = String(arg('host', 'aws'));
  const by = String(arg('by', process.env.USER || 'operator'));
  const assertStopped = arg('assert-stopped', false) === true;
  const [control, heartbeats] = await Promise.all([readControl(), readHeartbeats()]);
  const verdict = sw.canClaim({ control, host, heartbeats, assertStopped });

  if (!verdict.ok) {
    out({ claimed: false, host, reason: verdict.reason, blockers: verdict.blockers, needsAssertStopped: verdict.needsAssertion, store: USE_SUPABASE ? 'supabase' : 'file' });
    return 1;
  }

  const at = nowIso();
  await writeControl({
    activeHost: host,
    updatedAt: at,
    updatedBy: by,
    stoppedAssertedBy: verdict.blockers.length ? by : null,
    stoppedAssertedAt: verdict.blockers.length ? at : null,
  });
  out({ claimed: true, host, at, by, reason: verdict.reason, assertedOtherStopped: Boolean(verdict.blockers.length), store: USE_SUPABASE ? 'supabase' : 'file' });
  return 0;
}

async function cmdRelease() {
  const host = String(arg('host', 'aws'));
  const by = String(arg('by', process.env.USER || 'operator'));
  const control = await readControl();
  if (control.activeHost && control.activeHost !== host) {
    out({ released: false, reason: `the active host is ${control.activeHost}, not ${host}` });
    return 1;
  }
  const at = nowIso();
  await writeControl({ activeHost: null, updatedAt: at, updatedBy: by, stoppedAssertedBy: null, stoppedAssertedAt: null });
  out({ released: true, host, at, by, store: USE_SUPABASE ? 'supabase' : 'file' });
  return 0;
}

async function cmdHeartbeat() {
  const host = String(arg('host', 'aws'));
  const at = nowIso();
  await writeHeartbeat(host, at);
  out({ heartbeat: true, host, at, store: USE_SUPABASE ? 'supabase' : 'file' });
  return 0;
}

async function cmdGuard() {
  const host = String(arg('host', 'aws'));
  let control;
  let heartbeats;
  try {
    [control, heartbeats] = await Promise.all([readControl(), readHeartbeats()]);
  } catch (err) {
    // The switch cannot be read. Refusing to serve is the safe answer here:
    // an unreadable switch is exactly when two hosts would both decide they
    // are the one.
    out({ serve: false, host, reason: `the switch could not be read: ${err.message}` });
    return 2;
  }
  const decision = sw.decide({ control, host, heartbeats });
  out({ serve: decision.serve, host, reason: decision.reason, violations: decision.violations, activeHost: decision.activeHost });
  return decision.serve ? 0 : 1;
}

async function cmdWatch() {
  const host = String(arg('host', 'aws'));
  const container = String(arg('stop-container', 'se-station-gateway'));
  const socketPath = String(arg('docker-socket', '/var/run/docker.sock'));
  const intervalMs = Number(arg('interval', 15)) * 1000;
  let stopped = false;

  const tick = async () => {
    await writeHeartbeat(host, nowIso()).catch((err) => out({ warn: `heartbeat failed: ${err.message}` }));
    let decision;
    try {
      const [control, heartbeats] = await Promise.all([readControl(), readHeartbeats()]);
      decision = sw.decide({ control, host, heartbeats });
    } catch (err) {
      // Fail safe, not closed: a transient read error must not take the live
      // station down. It is reported every tick and never silently swallowed.
      out({ warn: `switch unreadable, keeping current state: ${err.message}`, host, stopped });
      return;
    }
    if (decision.serve) {
      if (stopped) out({ resumed: true, host, reason: decision.reason });
      stopped = false;
      return;
    }
    if (!stopped) {
      out({ stopping: container, host, reason: decision.reason, violations: decision.violations });
      try {
        const status = await dockerStop(container, socketPath);
        // 204 = stopped now, 304 = already stopped. Anything else is reported.
        out({ stopped: container, status });
        stopped = true;
      } catch (err) {
        out({ error: `could not stop ${container} through ${socketPath}: ${err.message}` });
      }
    }
  };

  await tick();
  setInterval(tick, intervalMs);
}

/**
 * Stop a container through the Docker socket, so the guard image needs no
 * docker CLI and no root shell. 204 means it stopped, 304 means it was already
 * stopped; both are the outcome we want.
 */
function dockerStop(container, socketPath) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { socketPath, path: `/containers/${encodeURIComponent(container)}/stop?t=10`, method: 'POST', timeout: 20000 },
      (res) => {
        res.resume();
        res.on('end', () => {
          if (res.statusCode === 204 || res.statusCode === 304) resolve(res.statusCode);
          else reject(new Error(`HTTP ${res.statusCode}`));
        });
      },
    );
    req.on('error', reject);
    req.on('timeout', () => req.destroy(new Error('timed out talking to the Docker socket')));
    req.end();
  });
}

const cmd = process.argv[2];
const commands = { status: cmdStatus, claim: cmdClaim, release: cmdRelease, heartbeat: cmdHeartbeat, guard: cmdGuard, watch: cmdWatch };

if (!commands[cmd]) {
  process.stdout.write('usage: station-switch.cjs <status|claim|release|heartbeat|guard|watch> [--host aws] [--by NAME] [--assert-stopped] [--stop-container NAME] [--interval SECONDS]\n');
  process.exit(2);
}

commands[cmd]()
  .then((code) => process.exit(Number(code) || 0))
  .catch((err) => {
    out({ error: err.message });
    process.exit(1);
  });
