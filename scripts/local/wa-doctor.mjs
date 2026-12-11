#!/usr/bin/env node
/**
 * Sierra Estates — WhatsApp gateway doctor
 * ----------------------------------------
 * One command that answers "why are my lines stuck on ERROR?" without guessing.
 *
 *   node scripts/local/wa-doctor.mjs
 *   node scripts/local/wa-doctor.mjs --port 2785
 *
 * It checks, in order:
 *   1. Node version
 *   2. Whether @open-wa/wa-automate is installed, which version, and whether that
 *      version still speaks the option names worker.js passes it
 *   3. Whether a Chrome/Edge executable actually exists at a path the worker tries
 *   4. Whether a previous crashed run left a profile lock behind
 *   5. What the running gateway reports for each line, including s.error —
 *      the field the controller UI used to hide
 *
 * Read-only. It never starts, stops or restarts a session.
 */

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '..', '..');
const APP = path.join(REPO, 'apps', 'agents', 'whatsapp-multi-session');

const args = process.argv.slice(2);
const argVal = (flag, fallback) => {
  const i = args.indexOf(flag);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const PORT = Number(argVal('--port', process.env.WHATSAPP_GATEWAY_PORT || process.env.PORT || 2785));
const BASE = `http://127.0.0.1:${PORT}`;

const out = [];
const line = (s = '') => out.push(s);
const ok = (s) => line(`  OK    ${s}`);
const warn = (s) => line(`  WARN  ${s}`);
const bad = (s) => line(`  FAIL  ${s}`);
const info = (s) => line(`  ·     ${s}`);

const verdicts = [];

// ── 1. Node ──────────────────────────────────────────────────────────────────
line('1. Node runtime');
const major = Number(process.versions.node.split('.')[0]);
if (major >= 18) ok(`node ${process.version}`);
else {
  bad(`node ${process.version} — the gateway needs >=18`);
  verdicts.push('Node is too old. Install Node 20 or newer.');
}

// ── 2. The engine package ────────────────────────────────────────────────────
line('');
line('2. @open-wa/wa-automate (the browser engine driver)');
const requireFromApp = createRequire(path.join(APP, 'package.json'));
let pkgPath = null;
try {
  pkgPath = requireFromApp.resolve('@open-wa/wa-automate/package.json');
} catch {
  try {
    pkgPath = requireFromApp.resolve('@open-wa/wa-automate');
  } catch {
    pkgPath = null;
  }
}

let installedVersion = null;
if (pkgPath) {
  let dir = path.dirname(pkgPath);
  for (let i = 0; i < 4; i += 1) {
    const pj = path.join(dir, 'package.json');
    if (fs.existsSync(pj)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(pj, 'utf8'));
        if (parsed.name === '@open-wa/wa-automate') {
          installedVersion = parsed.version;
          break;
        }
      } catch {}
    }
    dir = path.dirname(dir);
  }
}

if (!installedVersion) {
  bad('not installed in apps/agents/whatsapp-multi-session');
  info('This alone makes every line fail at require(), which the old UI showed as "Starting browser engine".');
  info('Fix: cd apps/agents/whatsapp-multi-session && npm ci');
  verdicts.push('The engine package is missing. worker.js cannot start any browser without it.');
} else {
  ok(`installed version ${installedVersion}`);
  const wanted = (() => {
    try {
      const pj = JSON.parse(fs.readFileSync(path.join(APP, 'package.json'), 'utf8'));
      return pj.dependencies?.['@open-wa/wa-automate'] || '?';
    } catch {
      return '?';
    }
  })();
  info(`package.json asks for ${wanted}`);
  const v5 = /^5\./.test(installedVersion);
  if (v5) {
    // Proven against the published 5.15.1 tarball: these option names do not
    // exist anywhere in the package, and the config schema strips unknown keys
    // silently, so they are ignored rather than rejected.
    warn('v5 does not implement qrCallback, statusFind, customUserAgent, cacheEnabled or killProcessOnBrowserClose.');
    warn('worker.js passes all five. They are dropped silently, so no QR is ever captured and no status callback ever fires.');
    info('That does not by itself throw, but it means a v5 engine can never reach SCAN QR or READY in this controller.');
    verdicts.push('Engine is v5 while worker.js is written for the v4 callback API. Pin @open-wa/wa-automate to ^4.76.0, or migrate the callbacks to v5 hooks.');
  } else {
    ok('v4-era API matches the option names worker.js uses');
  }
}

// ── 2b. Can the engine actually load? ───────────────────────────────────────
line('');
line('2b. Loading the engine (exactly what worker.js does at startup)');
if (installedVersion) {
  try {
    requireFromApp('@open-wa/wa-automate');
    ok('@open-wa/wa-automate loaded without error');
  } catch (err) {
    const msg = String(err && err.message ? err.message : err).split('\n')[0];
    bad(msg);
    const missing = /Cannot find module '([^']+)'/.exec(msg);
    if (missing) {
      info(`The engine needs "${missing[1]}" and it is not installed.`);
      info('This is a node_modules tree that does not match the committed package-lock.json.');
      info('Durable fix:  npm ci   (in apps/agents/whatsapp-multi-session)');
      verdicts.push(`The engine cannot load: missing module "${missing[1]}". Run npm ci in apps/agents/whatsapp-multi-session (a plain npm install can leave the same gap).`);
    } else {
      verdicts.push(`The engine threw while loading: ${msg}`);
    }
  }
} else {
  info('skipped: the package is not installed');
}

// ── 3. Browser executable ────────────────────────────────────────────────────
line('');
line('3. Browser executable');
const chromeCandidates = [
  process.env.CHROME_BIN,
  process.env.PUPPETEER_EXECUTABLE_PATH,
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  path.join(os.homedir(), 'AppData', 'Local', 'Google', 'Chrome', 'Application', 'chrome.exe'),
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
].filter(Boolean);

const found = chromeCandidates.filter((p) => {
  try {
    return fs.existsSync(p);
  } catch {
    return false;
  }
});
if (found.length === 0) {
  bad('no Chrome or Edge found at any path worker.js tries');
  info('worker.js falls back to useChrome:true, which asks open-wa to find or download one.');
  verdicts.push('No browser executable found. Install Chrome, or set CHROME_BIN to its full path.');
} else {
  found.forEach((p) => ok(p));
  const workerTries = [
    process.env.CHROME_BIN,
    process.env.PUPPETEER_EXECUTABLE_PATH,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  ].filter(Boolean);
  const workerWouldFind = workerTries.find((p) => {
    try {
      return fs.existsSync(p);
    } catch {
      return false;
    }
  });
  if (workerWouldFind) ok(`worker.js itself would pick: ${workerWouldFind}`);
  else warn('worker.js finds none of its own paths, so it falls back to useChrome:true');
}

// ── 4. Profile locks ────────────────────────────────────────────────────────
line('');
line('4. Session profiles and stale locks');
const authDirs = [
  process.env.WA_AUTH_DIR,
  path.join(APP, '.wwebjs_auth'),
  path.join(APP, 'sessions'),
  path.join(APP, 'auth'),
].filter(Boolean);
let sawProfile = false;
for (const dir of authDirs) {
  if (!fs.existsSync(dir)) continue;
  sawProfile = true;
  let entries = [];
  try {
    entries = fs.readdirSync(dir).filter((e) => e.startsWith('profile-'));
  } catch {}
  if (entries.length === 0) info(`${dir} exists, no profile-* dirs yet`);
  for (const p of entries) {
    const locks = ['SingletonLock', 'SingletonCookie', 'SingletonSocket', 'lockfile', 'DevToolsActivePort']
      .filter((f) => fs.existsSync(path.join(dir, p, f)));
    if (locks.length) {
      warn(`${p} holds lock files: ${locks.join(', ')}`);
      verdicts.push(`A profile lock from an earlier crashed run is still on disk (${p}). worker.js clears these on start; if it did not, close every chrome.exe first.`);
    } else {
      ok(`${p} clean`);
    }
  }
}
if (!sawProfile) info('no auth directory found yet — expected on a first run');

// ── 5. What the gateway says right now ──────────────────────────────────────
line('');
line(`5. Running gateway on ${BASE}`);
async function getJson(p) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 4000);
  try {
    const res = await fetch(`${BASE}${p}`, { signal: ctrl.signal });
    const text = await res.text();
    try {
      return { status: res.status, json: JSON.parse(text) };
    } catch {
      return { status: res.status, text };
    }
  } catch (err) {
    return { error: err.message };
  } finally {
    clearTimeout(t);
  }
}

const health = await getJson('/api/health');
if (health.error) {
  bad(`nothing answering on ${PORT} (${health.error})`);
  verdicts.push(`The gateway is not running on port ${PORT}. Start it before reading line state.`);
} else {
  ok(`/api/health → ${JSON.stringify(health.json)}`);
  const sessions = await getJson('/api/sessions');
  if (sessions.error || !Array.isArray(sessions.json)) {
    bad(`/api/sessions unreadable: ${sessions.error || sessions.status}`);
  } else {
    line('');
    line('   per-line state (this is the field the controller UI hid):');
    for (const s of sessions.json) {
      const tag = `${s.id}`.padEnd(8);
      const st = `${s.status}`.padEnd(12);
      if (s.error) {
        line(`   ${tag} ${st} ERROR: ${s.error}`);
        verdicts.push(`${s.id} reports: ${s.error}`);
      } else if (s.status === 'ready') {
        line(`   ${tag} ${st} ${s.phone || ''} sent=${s.totalSent ?? 0}`);
      } else if (s.hasQr) {
        line(`   ${tag} ${st} QR waiting to be scanned`);
      } else {
        line(`   ${tag} ${st} no error recorded yet`);
      }
    }
  }
}

// ── Verdict ─────────────────────────────────────────────────────────────────
line('');
line('VERDICT');
if (verdicts.length === 0) {
  line('  No fault found by these checks. If lines are still ERROR, the message is in');
  line(`  GET ${BASE}/api/sessions — the card now shows it too.`);
} else {
  const unique = [...new Set(verdicts)];
  unique.forEach((v, i) => line(`  ${i + 1}. ${v}`));
}

console.log(out.join('\n'));
