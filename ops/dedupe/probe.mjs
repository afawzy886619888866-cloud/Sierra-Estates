/**
 * Duplicate probe — read-only.
 *
 * Reads the production tables through PostgREST with the service-role key that
 * only GitHub Actions holds, and writes JSON to DEDUPE_OUT for the artifact.
 * Nothing here writes to a table.
 */
import fs from 'node:fs';
import path from 'node:path';

const BASE = (process.env.SUPABASE_URL || '').replace(/\/+$/, '');
const KEY = process.env.SUPABASE_SECRET_KEY || '';
const OUT = process.env.DEDUPE_OUT || 'dedupe-out';
const MODE = process.env.MODE || 'schema';
const CUTOFF = process.env.CUTOFF || '2026-12-21T22:00:00Z';
const PAGE = 1000;

fs.mkdirSync(OUT, { recursive: true });

function write(name, obj) {
  fs.writeFileSync(path.join(OUT, name), JSON.stringify(obj, null, 2));
  console.log(`wrote ${name} (${JSON.stringify(obj).length} bytes)`);
}

async function req(p, { method = 'GET', headers = {}, body } = {}) {
  const res = await fetch(`${BASE}${p}`, {
    method,
    headers: { apikey: KEY, Authorization: `Bearer ${KEY}`, Accept: 'application/json', ...headers },
    body: body == null ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  return { ok: res.ok, status: res.status, data, range: res.headers.get('content-range') };
}

async function rows(table, { select = '*', filter = '', order = '', limit = PAGE, offset = 0 } = {}) {
  const qs = [select && `select=${select}`, filter, order && `order=${order}`, `limit=${limit}`, offset ? `offset=${offset}` : '']
    .filter(Boolean).join('&');
  const r = await req(`/rest/v1/${table}?${qs}`);
  if (!r.ok) return { ok: false, status: r.status, error: r.data, rows: [] };
  return { ok: true, rows: Array.isArray(r.data) ? r.data : [] };
}

async function count(table, filter = '') {
  const qs = ['select=id', filter, 'limit=1'].filter(Boolean).join('&');
  const r = await req(`/rest/v1/${table}?${qs}`, { headers: { Prefer: 'count=exact', 'Range-Unit': 'items', Range: '0-0' } });
  const total = r.range ? String(r.range).split('/')[1] : null;
  return { ok: r.ok, status: r.status, count: total == null ? null : Number(total), error: r.ok ? null : r.data };
}

const digits = (v) => {
  let s = String(v == null ? '' : v).replace(/[^\d+]/g, '');
  if (s.startsWith('+20')) s = '0' + s.slice(3);
  else if (s.startsWith('0020')) s = '0' + s.slice(4);
  else if (s.startsWith('20') && s.length === 12) s = '0' + s.slice(2);
  return s.replace(/\D/g, '');
};
const norm = (v) => String(v == null ? '' : v).trim().toLowerCase().replace(/\s+/g, ' ');

async function schema() {
  const r = await req('/rest/v1/');
  const defs = r.data && r.data.definitions ? r.data.definitions : {};
  const tables = Object.keys(defs).sort().map((t) => ({ table: t, columns: Object.keys(defs[t].properties || {}) }));
  write('schema.json', { ok: r.ok, status: r.status, base_host: BASE.replace(/^https?:\/\//, ''), table_count: tables.length, tables });
}

async function listings() {
  const today = [];
  for (let offset = 0; ; offset += PAGE) {
    const r = await rows('listings', { filter: `created_at=gte.${CUTOFF}`, order: 'created_at.asc', offset });
    if (!r.ok) { write('listings_today_error.json', r); break; }
    today.push(...r.rows);
    if (r.rows.length < PAGE) break;
  }
  write('listings_today.json', { cutoff: CUTOFF, count: today.length, rows: today });

  const fp = (r) => [norm(r.compound), String(r.price ?? ''), String(r.area_sqm ?? r.area ?? ''), digits(r.owner_phone)].join('|');
  const groups = new Map();
  for (const r of today) {
    const k = fp(r);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(r);
  }
  const results = [];
  for (const [key, members] of groups) {
    const m = members[0];
    const filters = [
      m.compound != null ? `compound=eq.${encodeURIComponent(m.compound)}` : null,
      m.price != null ? `price=eq.${encodeURIComponent(m.price)}` : null,
      (m.area_sqm ?? m.area) != null ? `area_sqm=eq.${encodeURIComponent(m.area_sqm ?? m.area)}` : null,
    ].filter(Boolean).join('&');
    const older = await rows('listings', { filter: `${filters}&created_at=lt.${CUTOFF}`, order: 'created_at.asc', limit: 50 });
    results.push({ fingerprint: key, today: members, older: older.ok ? older.rows : { error: older.error } });
  }
  const withOlder = results.filter((g) => Array.isArray(g.older) && g.older.length > 0);
  write('listings_fingerprints.json', {
    cutoff: CUTOFF,
    today_rows: today.length,
    distinct_fingerprints_today: results.length,
    fingerprints_with_older_match: withOlder.length,
    today_rows_matching_an_older_row: withOlder.reduce((n, g) => n + g.today.length, 0),
    groups: results,
  });
}

async function leads() {
  const tables = ['leads', 'lead', 'clients', 'client_leads', 'whatsapp_leads', 'followups'];
  const found = {};
  for (const t of tables) found[t] = await count(t);
  const sample = {};
  for (const t of tables) {
    if (found[t] && found[t].ok) {
      const r = await rows(t, { limit: 3 });
      sample[t] = r.ok ? r.rows : r.error;
    }
  }
  write('leads_probe.json', { tables: found, sample });
}

async function followups() {
  const out = { total: await count('followups'), by_status: {}, reminder_sent_at_null: await count('followups', 'reminder_sent_at=is.null') };
  for (const s of ['pending', 'overdue', 'cancelled', 'done', 'completed']) out.by_status[s] = await count('followups', `status=eq.${s}`);
  const r = await rows('followups', { order: 'created_at.desc', limit: 5 });
  out.samples = r.ok ? r.rows : r.error;
  write('followups_probe.json', out);
}

const modes = { schema, listings, leads, followups };
if (!BASE || !KEY) {
  write('error.json', { error: 'missing SUPABASE_URL or SUPABASE_SECRET_KEY', base_set: !!BASE, key_set: !!KEY });
  process.exit(1);
}
for (const m of MODE.split(',')) {
  const fn = modes[m.trim()];
  if (!fn) { console.error(`unknown mode ${m}`); process.exit(2); }
  console.log(`--- mode ${m}`);
  await fn();
}
