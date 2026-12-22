/**
 * Duplicate listings — the guarded delete.
 *
 * Every id is re-verified immediately before it is deleted. A row is deleted
 * only when all of these hold, checked against the live table in this run:
 *
 *   1. it exists;
 *   2. it was created on or after CUTOFF (it is one of today's copies);
 *   3. it has an older twin in the same pipeline band;
 *   4. it is not itself the older row of that band;
 *   5. it does not carry a real owner phone together with a distinct code
 *      (that combination is real inventory, never a copy).
 *
 * Nothing is deleted when IDS=plan. Each delete is recorded with the row that
 * was kept, so the decision can be audited afterwards.
 */
import fs from 'node:fs';
import path from 'node:path';

const BASE = (process.env.SUPABASE_URL || '').replace(/\/+$/, '');
const KEY = process.env.SUPABASE_SECRET_KEY || '';
const OUT = process.env.DEDUPE_OUT || 'dedupe-out';
const CUTOFF = process.env.CUTOFF || '2026-12-20T22:00:00Z';
const IDS = (process.env.IDS || 'plan').trim();
fs.mkdirSync(OUT, { recursive: true });
const write = (n, o) => { fs.writeFileSync(path.join(OUT, n), JSON.stringify(o, null, 2)); console.log(`wrote ${n}`); };

async function req(p, init = {}) {
  const res = await fetch(`${BASE}${p}`, {
    ...init,
    headers: { apikey: KEY, Authorization: `Bearer ${KEY}`, Accept: 'application/json', ...(init.headers || {}) },
  });
  const t = await res.text(); let d = null; try { d = t ? JSON.parse(t) : null; } catch { d = t; }
  return { ok: res.ok, status: res.status, data: d };
}
async function all(table, select, order) {
  const out = [];
  for (let off = 0; ; off += 1000) {
    const r = await req(`/rest/v1/${table}?select=${select}&order=${order}&limit=1000&offset=${off}`);
    if (!r.ok) throw new Error(`${table}: ${r.status} ${JSON.stringify(r.data).slice(0, 300)}`);
    out.push(...r.data);
    if (r.data.length < 1000) return out;
  }
}
const normText = (v) => String(v == null ? '' : v).trim().toLowerCase().replace(/\s+/g, ' ');
const normPhone = (v) => {
  let d = String(v == null ? '' : v).replace(/[^0-9]/g, '');
  if (d.length === 13 && d.startsWith('20')) d = d.slice(2);
  else if (d.length === 12 && d.startsWith('20')) d = d.slice(2);
  if (d.length === 11 && d.startsWith('01')) return d;
  if (d.length === 10 && d.startsWith('1')) return '0' + d;
  return d;
};
const band = (r) => {
  const area = Math.floor(Math.log(Math.max(Number(r.area_sqm) || 0, 1)) / Math.log(1.03));
  const price = Math.floor(Math.log(Math.max(Number(r.price) || 0, 1)) / Math.log(1.05));
  return [normText(r.compound), normText(r.property_type), Number(r.bedrooms) || 0, normPhone(r.owner_phone || r.broker_phone), area, price].join('|');
};
const rank = (t) => ({ owner: 1, property_finder: 2, broker_top_50: 3, legacy: 4 }[t] ?? 4);
const COLS = 'id,code,title,compound,property_type,bedrooms,area_sqm,price,owner_phone,broker_phone,source_tier,status,publish_status,created_at,dedupe_exempt';

const rows = await all('listings', COLS, 'created_at.asc');
const byId = new Map(rows.map((r) => [r.id, r]));
const groups = new Map();
for (const r of rows) {
  if (r.dedupe_exempt === true) continue;
  const k = band(r);
  if (!groups.has(k)) groups.set(k, []);
  groups.get(k).push(r);
}

if (IDS === 'plan') {
  write('apply_result.json', { mode: 'plan', deleted: 0, note: 'IDS=plan: nothing was deleted' });
  process.exit(0);
}

const ids = IDS.split(',').map((s) => s.trim()).filter(Boolean);
const results = [];
let deleted = 0;
for (const id of ids) {
  const row = byId.get(id);
  if (!row) { results.push({ id, action: 'skipped', reason: 'not found' }); continue; }
  if (!(row.created_at >= CUTOFF)) { results.push({ id, action: 'skipped', reason: `created ${row.created_at} is before the cutoff` }); continue; }
  const members = (groups.get(band(row)) || []).filter((m) => m.id !== id);
  const older = members.filter((m) => m.created_at < row.created_at).sort((a, b) => (rank(a.source_tier) - rank(b.source_tier)) || String(a.created_at).localeCompare(String(b.created_at)));
  if (older.length === 0) { results.push({ id, action: 'skipped', reason: 'no older twin in the same band' }); continue; }
  if (normPhone(row.owner_phone || row.broker_phone) && row.code) { results.push({ id, action: 'skipped', reason: 'has an owner phone and a code: real inventory' }); continue; }
  const keep = older[0];
  const del = await req(`/rest/v1/listings?id=eq.${encodeURIComponent(id)}`, { method: 'DELETE', headers: { Prefer: 'return=representation' } });
  const removed = Array.isArray(del.data) ? del.data.length : 0;
  if (del.ok && removed === 1) {
    deleted += 1;
    results.push({ id, action: 'deleted', kept_id: keep.id, kept_code: keep.code, band: band(row) });
  } else {
    results.push({ id, action: 'failed', status: del.status, error: del.data, kept_id: keep.id });
  }
}
write('apply_result.json', { mode: 'apply', requested: ids.length, deleted, results });
console.log(`requested=${ids.length} deleted=${deleted}`);
