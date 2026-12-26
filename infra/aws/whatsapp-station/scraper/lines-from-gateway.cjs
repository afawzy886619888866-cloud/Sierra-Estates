#!/usr/bin/env node
'use strict';
/**
 * Build lines.json from what a gateway actually reports.
 * File: infra/aws/whatsapp-station/scraper/lines-from-gateway.cjs
 *
 *   node scraper/lines-from-gateway.cjs --url http://127.0.0.1:2785 \
 *     --key "$OPENWA_ADMIN_API_KEY" --host pc > lines.json
 *
 *   node scraper/lines-from-gateway.cjs --sessions-file sessions.json --host aws
 *
 * It reads GET /api/sessions, which reports the paired business number per
 * session id and sends nothing. Nothing here is inferred: a session with no
 * phone is written as an empty phone and the manifest says why, a number that
 * two sessions both claim is written as a duplicate on both sides, and every
 * line starts as a reader that may not send until a human assigns a role.
 *
 * The output is the input to line-guard.cjs ownership, which refuses a number
 * claimed twice. Expect that refusal while the PC still holds a duplicate
 * session: it is the truth, not a bug in the generator.
 */

const fs = require('node:fs');

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  if (i === -1) return fallback;
  const next = process.argv[i + 1];
  return next && !next.startsWith('--') ? next : true;
}

const DEFAULT_DISPUTED = ['line-4', 'line-6'];

function normalisePhone(phone) {
  if (!phone) return '';
  const digits = String(phone).replace(/[^\d+]/g, '');
  if (!digits) return '';
  if (digits.startsWith('+')) return digits;
  if (digits.startsWith('00')) return `+${digits.slice(2)}`;
  if (digits.startsWith('0')) return `+20${digits.slice(1)}`;
  if (digits.startsWith('20')) return `+${digits}`;
  return `+${digits}`;
}

/**
 * sessions: the gateway's GET /api/sessions array.
 * Returns the manifest, plus the facts that made it, so a reader can see why a
 * line looks the way it does.
 */
function buildManifest(sessions, { host = 'unknown', disputed = DEFAULT_DISPUTED, now = new Date().toISOString(), source = 'gateway /api/sessions' } = {}) {
  const list = Array.isArray(sessions) ? sessions : [];
  const disputedSet = new Set(disputed);

  const byPhone = new Map();
  for (const s of list) {
    const phone = normalisePhone(s && s.phone);
    if (!phone) continue;
    if (!byPhone.has(phone)) byPhone.set(phone, []);
    byPhone.get(phone).push(String(s.id));
  }

  const lines = list.map((s) => {
    const id = String(s.id);
    const phone = normalisePhone(s.phone);
    const sharers = phone ? byPhone.get(phone).filter((other) => other !== id) : [];
    const isDisputed = disputedSet.has(id);
    const notes = [];
    if (!phone) notes.push('the gateway reports no paired number for this session: pair it, then regenerate');
    if (sharers.length) notes.push(`the same number is also held by ${sharers.join(', ')}: two sessions on one account send twice`);
    if (isDisputed) notes.push('recorded as disputed (line-4 / line-6 VIP label): excluded from any test or drain until the pairing is verified');

    return {
      id,
      name: s.name || id,
      phone,
      host,
      // Nothing sends until a human says so. The safest role is the one that
      // can never send, and the guard already refuses a reader with canSend.
      role: 'reader',
      canSend: false,
      status: s.status || 'unknown',
      pushName: s.pushName || null,
      duplicateOf: sharers.length ? sharers : undefined,
      disputed: isDisputed || sharers.length > 0,
      note: notes.join('; ') || undefined,
    };
  });

  return {
    generatedAt: now,
    generatedFrom: source,
    hosts: {
      aws: 'the AWS instance (t3.small)',
      pc: "the owner's PC",
      unknown: 'not verified from a gateway: fill in only from what a gateway reports',
    },
    disputed,
    lines,
  };
}

async function fetchSessions(url, key) {
  const res = await fetch(`${String(url).replace(/\/+$/, '')}/api/sessions`, {
    headers: key ? { 'X-API-Key': String(key) } : {},
  });
  if (!res.ok) throw new Error(`GET ${url}/api/sessions: HTTP ${res.status}`);
  return res.json();
}

async function main() {
  const host = String(arg('host', 'unknown'));
  const disputed = String(arg('disputed', DEFAULT_DISPUTED.join(','))).split(',').map((s) => s.trim()).filter(Boolean);
  const sessionsFile = arg('sessions-file', null);

  let sessions;
  let source;
  if (sessionsFile) {
    sessions = JSON.parse(fs.readFileSync(String(sessionsFile), 'utf8'));
    source = `file ${sessionsFile}`;
  } else {
    const url = String(arg('url', process.env.OPENWA_GATEWAY_URL || 'http://127.0.0.1:2785'));
    const key = arg('key', process.env.OPENWA_ADMIN_API_KEY || '');
    sessions = await fetchSessions(url, key);
    source = `gateway ${url}`;
  }

  const manifest = buildManifest(sessions, { host, disputed, source });
  process.stdout.write(`${JSON.stringify(manifest, null, 2)}\n`);
  const duplicates = manifest.lines.filter((l) => l.duplicateOf).length;
  process.stderr.write(`lines: ${manifest.lines.length}, duplicates: ${duplicates}, disputed: ${manifest.lines.filter((l) => l.disputed).length}, host: ${host}\n`);
}

if (require.main === module) {
  main().catch((err) => {
    process.stderr.write(`${err.message}\n`);
    process.exit(1);
  });
}

module.exports = { buildManifest, normalisePhone, DEFAULT_DISPUTED };
