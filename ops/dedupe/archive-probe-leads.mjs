/**
 * Archive (never delete) the harness probe leads that are still live.
 *
 * Why archive and not delete: the standing rule in this system is archive,
 * never delete. On 2026-12-22 a lead delete in this schema took its viewings
 * and followups with it (viewings.lead_id and followups.lead_id are
 * ON DELETE CASCADE), which is how 9 appointment rows died. Archiving touches
 * one boolean and cascades nothing.
 *
 * Safety gate, so this cannot be pointed at a real client:
 *   the phone must be in the harness synthetic block, checked on the subscriber
 *   number after the +20 country code:
 *     10 + six zeros + two digits      (+201000000000 .. +201000000099)
 *     10 + three zeros + "2" + four    (+201000020700 .. +201000020999)
 *   A real Egyptian mobile is 10/11/12/15 + 8 digits and cannot be all zeros
 *   in positions 3-6. Any row that fails the gate stops the whole run.
 *
 * Inputs (env): SUPABASE_URL, SUPABASE_SECRET_KEY, IDS (comma separated),
 * MODE = plan | apply (the workflow passes WHAT; MODE falls back to it),
 * DEDUPE_OUT = artifact directory.
 */
import fs from 'node:fs';
import path from 'node:path';

const BASE = (process.env.SUPABASE_URL || '').replace(/\/+$/, '');
const KEY = process.env.SUPABASE_SECRET_KEY || '';
const OUT = process.env.DEDUPE_OUT || 'dedupe-out';
// Mode follows the workflow's documented contract: IDS="plan" writes the plan
// and changes nothing; a comma list of ids applies. The workflow passes WHAT
// (the table) but no mode flag, so IDS is the switch.
const RAW_IDS = (process.env.IDS || '').trim();
const MODE = RAW_IDS.toLowerCase() === 'plan' ? 'plan' : 'apply';
const DEFAULT_IDS = [
  'f679b68d-7cd8-42ca-83a8-70cbd43d9ef6',
  '2390502d-bf02-4446-a8af-3ee9e706556f',
  'a70eba19-2c9a-48c4-9284-2bdf93d13ae7',
  '9d7fac2b-7667-4db3-aff0-70f6b5707aca',
  'fc6067d6-1c45-400b-8c6d-3d0567be568f',
  'e233a9ed-51d4-4216-b863-3555c2906833',
];
const IDS = MODE === 'plan' ? DEFAULT_IDS : RAW_IDS.split(',').map((s) => s.trim()).filter(Boolean);
fs.mkdirSync(OUT, { recursive: true });

if (!BASE || !KEY) { console.error('missing SUPABASE_URL / SUPABASE_SECRET_KEY'); process.exit(1); }
if (!IDS.length) { console.error('no IDS given'); process.exit(1); }

const H = { apikey: KEY, Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' };
const SYNTH = /^10(0{6}\d{2}|0{3}2\d{4})$/;
const subscriber = (p) => String(p || '').replace(/\D/g, '').replace(/^20/, '');
const isSynthetic = (p) => SYNTH.test(subscriber(p));

async function getLead(id) {
  const r = await fetch(`${BASE}/rest/v1/leads?id=eq.${id}&select=id,full_name,phone,source,status,archived,created_at,lead_type`, { headers: H });
  const d = await r.json();
  if (!Array.isArray(d)) throw new Error(`read ${id}: ${JSON.stringify(d).slice(0, 200)}`);
  return d[0] || null;
}
async function countChild(table, id) {
  const r = await fetch(`${BASE}/rest/v1/${table}?select=id&lead_id=eq.${id}&limit=1`, {
    headers: { ...H, Prefer: 'count=exact', 'Range-Unit': 'items', Range: '0-0' },
  });
  return Number(String(r.headers.get('content-range') || '*/0').split('/')[1]);
}

const report = { generated_at: new Date().toISOString(), mode: MODE, gate: 'synthetic phone block only', rows: [] };
for (const id of IDS) {
  const l = await getLead(id);
  if (!l) { console.error(`STOP: lead ${id} not found`); process.exit(1); }
  const row = {
    id, name: l.full_name, phone: l.phone, source: l.source, status: l.status,
    archived_before: l.archived === true, created_at: l.created_at, lead_type: l.lead_type,
    synthetic_phone: isSynthetic(l.phone),
    followups: await countChild('followups', id),
    messages: await countChild('lead_messages', id),
    viewings: await countChild('viewings', id),
  };
  if (!row.synthetic_phone) {
    report.rows.push(row);
    fs.writeFileSync(path.join(OUT, 'archive-probe-leads.json'), JSON.stringify(report, null, 2));
    console.error(`STOP: ${id} has phone ${l.phone}, which is not in the synthetic block. Nothing was changed.`);
    process.exit(1);
  }
  report.rows.push(row);
  console.log(`${id} ${l.phone} archived=${row.archived_before} followups=${row.followups} messages=${row.messages} viewings=${row.viewings}`);
}

const todo = report.rows.filter((r) => !r.archived_before);
if (MODE !== 'apply') {
  report.action = 'plan';
  report.would_archive = todo.map((r) => r.id);
  fs.writeFileSync(path.join(OUT, 'archive-probe-leads.json'), JSON.stringify(report, null, 2));
  console.log(`plan: ${report.rows.length} rows, ${todo.length} to archive`);
  process.exit(0);
}

const done = [];
for (const r of todo) {
  const res = await fetch(`${BASE}/rest/v1/leads?id=eq.${r.id}`, {
    method: 'PATCH',
    headers: { ...H, Prefer: 'return=representation' },
    body: JSON.stringify({ archived: true }),
  });
  const body = await res.json();
  if (!res.ok || !Array.isArray(body) || body.length !== 1 || body[0].archived !== true) {
    report.error = { id: r.id, status: res.status, body: JSON.stringify(body).slice(0, 400) };
    fs.writeFileSync(path.join(OUT, 'archive-probe-leads.json'), JSON.stringify(report, null, 2));
    console.error(`FAILED archiving ${r.id}: ${res.status} ${JSON.stringify(body).slice(0, 300)}`);
    process.exit(1);
  }
  done.push(r.id);
  console.log(`archived ${r.id}`);
}

// Read back from the table, do not trust the PATCH response.
const readback = [];
for (const id of IDS) {
  const l = await getLead(id);
  readback.push({ id, archived: l ? l.archived : null, phone: l ? l.phone : null });
}
const stillLive = readback.filter((r) => r.archived !== true);
report.action = 'apply';
report.archived_now = done;
report.readback = readback;
report.still_live = stillLive.map((r) => r.id);
report.counts = { rows_checked: report.rows.length, already_archived: report.rows.length - todo.length, archived_now: done.length, still_live: stillLive.length };
fs.writeFileSync(path.join(OUT, 'archive-probe-leads.json'), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report.counts));
if (stillLive.length) { console.error(`STOP: ${stillLive.length} still live after patch`); process.exit(1); }
