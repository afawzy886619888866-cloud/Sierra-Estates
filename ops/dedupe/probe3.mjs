/** Duplicate work — third read-only probe: the Dec 21 listing arrivals and their older twins. */
import fs from 'node:fs';
import path from 'node:path';
const BASE = (process.env.SUPABASE_URL || '').replace(/\/+$/, '');
const KEY = process.env.SUPABASE_SECRET_KEY || '';
const OUT = process.env.DEDUPE_OUT || 'dedupe-out';
fs.mkdirSync(OUT, { recursive: true });
const write = (n, o) => { fs.writeFileSync(path.join(OUT, n), JSON.stringify(o, null, 2)); console.log(`wrote ${n}`); };
async function req(p, headers = {}) {
  const res = await fetch(`${BASE}${p}`, { headers: { apikey: KEY, Authorization: `Bearer ${KEY}`, Accept: 'application/json', ...headers } });
  const t = await res.text(); let d = null; try { d = t ? JSON.parse(t) : null; } catch { d = t; }
  return { ok: res.ok, status: res.status, data: d, range: res.headers.get('content-range') };
}
const q = (o) => Object.entries(o).filter(([, v]) => v !== undefined && v !== '').map(([k, v]) => `${k}=${v}`).join('&');
async function list(table, params, page = 1000) {
  const out = [];
  for (let off = 0; ; off += page) {
    const r = await req(`/rest/v1/${table}?${q({ ...params, limit: page, offset: off })}`);
    if (!r.ok) return { ok: false, status: r.status, error: r.data, rows: out };
    out.push(...(Array.isArray(r.data) ? r.data : []));
    if (!Array.isArray(r.data) || r.data.length < page) return { ok: true, rows: out };
  }
}
async function count(table, filter = '') {
  const params = { select: 'id', limit: 1 };
  if (filter) { const i = filter.indexOf('='); params[filter.slice(0, i)] = filter.slice(i + 1); }
  const r = await req(`/rest/v1/${table}?${q(params)}`, { Prefer: 'count=exact', 'Range-Unit': 'items', Range: '0-0' });
  const total = r.range ? String(r.range).split('/')[1] : null;
  return { ok: r.ok, count: total == null ? null : Number(total), status: r.status, error: r.ok ? null : r.data };
}
const digits = (v) => { let s = String(v == null ? '' : v).replace(/[^\d+]/g, ''); if (s.startsWith('+20')) s = '0' + s.slice(3); else if (s.startsWith('0020')) s = '0' + s.slice(4); else if (s.startsWith('20') && s.length === 12) s = '0' + s.slice(2); return s.replace(/\D/g, ''); };
const nm = (v) => String(v == null ? '' : v).trim().toLowerCase().replace(/\s+/g, ' ');
const COLS = 'id,code,title,compound,property_type,bedrooms,bathrooms,area_sqm,price,owner_phone,owner_name,broker_phone,source_tier,source_channel,sync_source,status,publish_status,listing_status,created_at,updated_at,last_sync_at,images,description,raw_data,reference_code,pf_reference_number,dupe_check_hash,unit_code';

const W = {
  since_dec21_cairo: 'created_at=gte.2026-12-20T22:00:00Z',
  since_dec21_utc: 'created_at=gte.2026-12-21T00:00:00Z',
  since_1900z: 'created_at=gte.2026-12-21T19:00:00Z',
  since_0930z: 'created_at=gte.2026-12-21T09:30:00Z',
};
const windows = {};
for (const [k, f] of Object.entries(W)) windows[k] = await count('listings', f);
write('r_windows.json', windows);

const arrivals = await list('listings', { select: COLS, created_at: 'gte.2026-12-20T22:00:00Z', order: 'created_at.asc' });
write('r_arrivals.json', { ok: arrivals.ok, count: arrivals.rows.length, error: arrivals.ok ? null : arrivals.error, rows: arrivals.rows });

const fpKey = (r) => [nm(r.compound), nm(r.property_type), String(r.bedrooms ?? ''), String(r.area_sqm ?? ''), String(r.price ?? ''), digits(r.owner_phone || r.broker_phone)].join('|');
const groups = new Map();
for (const r of arrivals.rows) {
  const k = fpKey(r);
  if (!groups.has(k)) groups.set(k, []);
  groups.get(k).push(r);
}
const pairs = [];
for (const [key, members] of groups) {
  const m = members[0];
  const params = { select: COLS, order: 'created_at.asc' };
  if (m.compound != null) params.compound = `eq.${encodeURIComponent(m.compound)}`;
  if (m.property_type != null) params.property_type = `eq.${encodeURIComponent(m.property_type)}`;
  if (m.bedrooms != null) params.bedrooms = `eq.${m.bedrooms}`;
  if (m.area_sqm != null) params.area_sqm = `eq.${m.area_sqm}`;
  if (m.price != null) params.price = `eq.${m.price}`;
  const older = await list('listings', params);
  const olderRows = (older.rows || []).filter((r) => r.created_at < '2026-12-20T22:00:00Z');
  pairs.push({ fingerprint: key, arrivals: members, older: olderRows });
}
const withOlder = pairs.filter((p) => p.older.length > 0);
write('r_pairs.json', {
  arrival_rows: arrivals.rows.length,
  fingerprints: pairs.length,
  fingerprints_with_an_older_row: withOlder.length,
  arrival_rows_with_an_older_row: withOlder.reduce((n, p) => n + p.arrivals.length, 0),
  groups: pairs,
});

const runs = await list('tier_ingest_runs', { select: '*', order: 'started_at.desc', limit: 30 });
write('r_tier_runs.json', runs);

const leads = await list('leads', { select: 'id,full_name,phone,whatsapp,email,channel,source,status,stage,archived,assigned_agent_id,created_at,updated_at,external_message_id,pf_lead_id,interaction_count,last_contact_at,contacted_at,summary_notes', order: 'created_at.asc' });
const L = { ok: leads.ok, total: leads.rows.length };
if (leads.ok) {
  const g = new Map();
  for (const r of leads.rows) { const k = digits(r.phone || r.whatsapp || ''); if (!k) continue; if (!g.has(k)) g.set(k, []); g.get(k).push(r); }
  const dup = [...g.entries()].filter(([, v]) => v.length > 1);
  L.phone_groups_with_dupes = dup.length;
  L.surplus = dup.reduce((n, [, v]) => n + v.length - 1, 0);
  L.groups = dup.map(([phone, v]) => ({ phone, n: v.length, members: v.map((r) => ({ id: r.id, name: r.full_name, created: r.created_at, status: r.status, stage: r.stage, archived: r.archived, assigned: r.assigned_agent_id, interactions: r.interaction_count, ext: r.external_message_id, pf: r.pf_lead_id, channel: r.channel })) }));
}
write('r_lead_groups.json', L);
