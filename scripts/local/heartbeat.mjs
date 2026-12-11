#!/usr/bin/env node
/**
 * Sierra Estates - local bridge heartbeat
 * ---------------------------------------
 * Posts one row every 60s to POST /api/local/heartbeat on the site, so the
 * Cloudflare admin page can show what is actually running on this PC without
 * ever calling the PC directly.
 *
 *   node scripts/local/heartbeat.mjs            # loop, one post per minute
 *   node scripts/local/heartbeat.mjs --once     # one post, print the result
 *   node scripts/local/heartbeat.mjs --dry      # collect and print, do not post
 *
 * Required env (put them in scripts/local/.env.bridge, see docs/local-bridge-setup.md):
 *   LOCAL_HEARTBEAT_KEY   the shared key set on the site
 * Optional:
 *   SITE_URL              default https://sierra-estates.net
 *   HEARTBEAT_ID          default primary-pc
 *   OPENWA_URL            default http://127.0.0.1:2785
 *   RUNNER_URL            default http://127.0.0.1:2786
 *   N8N_URL               default http://127.0.0.1:5678
 *   N8N_API_KEY           only needed for the last-run timestamp
 *   TUNNEL_URL            overrides the tunnel-url file
 *
 * Every collector is best-effort: a service that is down reports itself down
 * and the heartbeat still goes out. Nothing here throws.
 */

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '..', '..');

function loadEnvFile() {
  for (const candidate of [path.join(HERE, '.env.bridge'), path.join(REPO, '.env.bridge')]) {
    if (!fs.existsSync(candidate)) continue;
    for (const raw of fs.readFileSync(candidate, 'utf8').split(/\r?\n/)) {
      const line = raw.trim();
      if (!line || line.startsWith('#')) continue;
      const eq = line.indexOf('=');
      if (eq < 1) continue;
      const k = line.slice(0, eq).trim();
      const v = line.slice(eq + 1).trim().replace(/^["']|["']$/g, '');
      if (!(k in process.env) && v) process.env[k] = v;
    }
    return candidate;
  }
  return null;
}

const envFile = loadEnvFile();
const args = process.argv.slice(2);
const ONCE = args.includes('--once');
const DRY = args.includes('--dry');
const INTERVAL_MS = Number(process.env.HEARTBEAT_INTERVAL_MS || 60000);

const SITE = (process.env.SITE_URL || 'https://sierra-estates.net').replace(/\/+$/, '');
const KEY = (process.env.LOCAL_HEARTBEAT_KEY || '').trim();
const ID = (process.env.HEARTBEAT_ID || 'primary-pc').trim();
const OPENWA = (process.env.OPENWA_URL || 'http://127.0.0.1:2785').replace(/\/+$/, '');
const RUNNER = (process.env.RUNNER_URL || 'http://127.0.0.1:2786').replace(/\/+$/, '');
const N8N = (process.env.N8N_URL || 'http://127.0.0.1:5678').replace(/\/+$/, '');

async function getJson(url, { headers, timeoutMs = 4000 } = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: ctrl.signal, headers });
    const text = await res.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {}
    return { ok: res.ok, status: res.status, json, text };
  } catch (err) {
    return { ok: false, error: err.message };
  } finally {
    clearTimeout(timer);
  }
}

async function collectOpenwa() {
  const sessions = await getJson(`${OPENWA}/api/sessions`);
  if (!sessions.ok || !Array.isArray(sessions.json)) {
    return { active: 0, total: 0, sent: 0, detail: `gateway down (${sessions.error || sessions.status})` };
  }
  const list = sessions.json;
  const active = list.filter((s) => s.status === 'ready').length;
  const sent = list.reduce((n, s) => n + (Number(s.totalSent) || 0), 0);
  const errs = list.filter((s) => s.error).map((s) => `${s.id}: ${s.error}`);
  return {
    active,
    total: list.length,
    sent,
    detail: errs.length ? errs[0].slice(0, 180) : `${active}/${list.length} paired`,
  };
}

async function collectHarvester() {
  const stats = await getJson(`${OPENWA}/api/harvester/stats`);
  const recent = await getJson(`${OPENWA}/api/harvester/recent`);
  const units = Number(stats.json?.unitsHarvested) || 0;
  const lastAt = stats.json?.lastHarvestTime || null;
  let broken = 0;
  if (Array.isArray(recent.json)) {
    broken = recent.json.filter((u) => u && (u.lat == null || u.lng == null)).length;
  }
  return { units, broken, lastAt };
}

async function collectN8n() {
  const health = await getJson(`${N8N}/healthz`, { timeoutMs: 3000 });
  const reachable = health.ok;
  let lastRunAt = null;
  if (reachable && process.env.N8N_API_KEY) {
    const execs = await getJson(`${N8N}/api/v1/executions?limit=1`, {
      headers: { 'X-N8N-API-KEY': process.env.N8N_API_KEY },
      timeoutMs: 4000,
    });
    const first = execs.json?.data?.[0];
    lastRunAt = first?.startedAt || first?.stoppedAt || null;
  }
  return { reachable, lastRunAt };
}

async function collectRunner() {
  const health = await getJson(`${RUNNER}/api/health`, { timeoutMs: 3000 });
  if (health.ok) {
    const jobs = health.json?.jobs ?? health.json?.activeJobs;
    return { up: true, detail: typeof jobs === 'number' ? `${jobs} jobs` : 'health ok' };
  }
  const flag = path.join(REPO, 'ENABLE-ENGINE.flag');
  if (fs.existsSync(flag)) {
    return { up: false, detail: `flag present, no answer on ${RUNNER}` };
  }
  return { up: false, detail: `no answer on ${RUNNER}` };
}

function collectTunnel() {
  if (process.env.TUNNEL_URL) return process.env.TUNNEL_URL.trim();
  for (const f of [path.join(REPO, 'tunnel-url'), path.join(HERE, 'tunnel-url')]) {
    try {
      if (fs.existsSync(f)) {
        const v = fs.readFileSync(f, 'utf8').trim().split(/\r?\n/)[0];
        if (v) return v;
      }
    } catch {}
  }
  return null;
}

async function collect() {
  const [openwa, harvester, n8n, runner] = await Promise.all([
    collectOpenwa(),
    collectHarvester(),
    collectN8n(),
    collectRunner(),
  ]);
  return {
    id: ID,
    host: os.hostname(),
    runnerUp: runner.up,
    runnerDetail: runner.detail,
    waLinesActive: openwa.active,
    waLinesTotal: openwa.total,
    waTotalSent: openwa.sent,
    harvesterUnits: harvester.units,
    harvesterBroken: harvester.broken,
    harvesterLastAt: harvester.lastAt,
    n8nReachable: n8n.reachable,
    n8nLastRunAt: n8n.lastRunAt,
    tunnelUrl: collectTunnel() || undefined,
    notes: { openwaDetail: openwa.detail, node: process.version, platform: process.platform },
  };
}

async function post(payload) {
  const res = await fetch(`${SITE}/api/local/heartbeat`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-heartbeat-key': KEY },
    body: JSON.stringify(payload),
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {}
  return { status: res.status, json, text: text.slice(0, 300) };
}

function summary(p) {
  return [
    `runner=${p.runnerUp ? 'up' : 'down'}`,
    `wa=${p.waLinesActive}/${p.waLinesTotal}`,
    `harvested=${p.harvesterUnits}`,
    `unpinned=${p.harvesterBroken}`,
    `n8n=${p.n8nReachable ? 'up' : 'down'}`,
    `tunnel=${p.tunnelUrl ? 'yes' : 'no'}`,
  ].join(' ');
}

async function tick() {
  const payload = await collect();
  const stamp = new Date().toLocaleTimeString();
  if (DRY) {
    console.log(`[${stamp}] dry  ${summary(payload)}`);
    console.log(JSON.stringify(payload, null, 2));
    return;
  }
  const result = await post(payload);
  if (result.status === 200 && result.json?.ok) {
    console.log(`[${stamp}] sent ${summary(payload)}`);
  } else {
    console.error(`[${stamp}] FAILED ${result.status} ${result.json?.error || result.text}`);
  }
}

if (!DRY && !KEY) {
  console.error('LOCAL_HEARTBEAT_KEY is not set. Put it in scripts/local/.env.bridge (see docs/local-bridge-setup.md).');
  process.exit(1);
}

if (envFile) console.log(`env: ${envFile}`);

if (ONCE || DRY) {
  await tick();
  process.exit(0);
}

console.log(`Sierra Estates heartbeat -> ${SITE}  (id=${ID}, every ${Math.round(INTERVAL_MS / 1000)}s)`);
await tick();
setInterval(() => {
  tick().catch((err) => console.error('heartbeat tick failed:', err.message));
}, INTERVAL_MS);
