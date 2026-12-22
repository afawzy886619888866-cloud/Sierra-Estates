/**
 * Duplicate listings — the chain rule, plan and delete.
 *
 * WHAT MAKES A ROW A COPY (this is the bug's own signature, not a similarity):
 * the ingest writes `code = <the id of the row it copied>`. So a listing whose
 * `code` is the id of another listing row is, by construction, a second copy of
 * that row. Chains are visible: A (original) → B(code=A) → C(code=B) → ...
 *
 * The original of a chain is the oldest row whose code is NOT another row's id.
 * Every later row in the chain is a copy.
 *
 * GUARD (never crossed): a row that carries an owner phone together with a code
 * that is not another row's id is real inventory and is never deleted. A row
 * whose code is another row's id fails that test by definition, which is why it
 * is safe to remove.
 *
 * MODE=plan writes the plan only. MODE=apply re-verifies every id against the
 * live table in the same run before deleting it.
 */
import fs from 'node:fs';
import path from 'node:path';

const BASE = (process.env.SUPABASE_URL || '').replace(/\/+$/, '');
const KEY = process.env.SUPABASE_SECRET_KEY || '';
const OUT = process.env.DEDUPE_OUT || 'dedupe-out';
const CUTOFF = process.env.CUTOFF || '2026-12-20T22:00:00Z';
const MODE = (process.env.WHAT || 'plan').trim();
fs.mkdirSync(OUT, { recursive: true });
const write = (n, o) => { fs.writeFileSync(path.join(OUT, n), JSON.stringify(o, null, 2)); console.log(`wrote ${n}`); };

async function req(p, init = {}) {
  const res = await fetch(`${BASE}${p}`, {
    ...init,
    headers: { apikey: KEY, Authorization: `Bearer ${KEY}`, Accept: 'application/json', 'Content-Type': 'application/json', ...(init.headers || {}) },
  });
  const t = await res.text(); let d = null; try { d = t ? JSON.parse(t) : null; } catch { d = t; }
  return { ok: res.ok, status: res.status, data: d };
}
const COLS = 'id,code,title,compound,property_type,bedrooms,area_sqm,price,owner_phone,broker_phone,source_tier,status,publish_status,created_at,updated_at,images,description';

// every id and code, keyset-paged by id so nothing times out and nothing is skipped
const index = new Map(); // id -> {code, created_at}
let last = null; let read = 0;
for (;;) {
  const p = `select=id,code,created_at&order=id.asc&limit=1000${last ? `&id=gt.${last}` : ''}`;
  const r = await req(`/rest/v1/listings?${p}`);
  if (!r.ok) { write('error.json', r); process.exit(1); }
  for (const row of r.data) index.set(row.id, { code: row.code, created_at: row.created_at });
  read += r.data.length;
  if (r.data.length < 1000) break;
  last = r.data[r.data.length - 1].id;
}
console.log(`indexed ${read} listings`);

const arr = await req(`/rest/v1/listings?select=${COLS}&created_at=gte.${CUTOFF}&order=created_at.asc&limit=1000`);
if (!arr.ok) { write('error.json', arr); process.exit(1); }
const arrivals = arr.data;

const photoCount = (r) => {
  const i = r.images;
  if (Array.isArray(i)) return i.filter(Boolean).length;
  if (typeof i === 'string') { try { const p = JSON.parse(i); return Array.isArray(p) ? p.length : (i ? 1 : 0); } catch { return i ? 1 : 0; } }
  return 0;
};

// group arrivals into chains by the original they descend from
const chainOf = (row) => {
  let cur = row; const seen = new Set();
  for (let i = 0; i < 50; i++) {
    if (!cur || !cur.code || !index.has(cur.code) || seen.has(cur.code)) break;
    seen.add(cur.code);
    const parent = index.get(cur.code);
    const parentRow = arrivals.find((a) => a.id === cur.code);
    if (!parentRow) return cur.code; // the original predates the cutoff
    cur = parentRow;
  }
  return cur.id;
};

const chains = new Map();
for (const a of arrivals) {
  const root = chainOf(a);
  if (!chains.has(root)) chains.set(root, []);
  chains.get(root).push(a);
}

const plan = [];
const untouched = [];
for (const [root, members] of chains) {
  const sorted = [...members].sort((x, y) => String(x.created_at).localeCompare(String(y.created_at)));
  const rootMeta = index.get(root);
  const rootRow = arrivals.find((a) => a.id === root);
  for (const m of sorted) {
    const isCopy = !!m.code && index.has(m.code);
    if (!isCopy) { untouched.push({ id: m.id, code: m.code, created_at: m.created_at, tier: m.source_tier, phone: m.owner_phone || m.broker_phone, title: m.title, note: 'code is not another row id: not a copy' }); continue; }
    const parent = arrivals.find((a) => a.id === m.code) || null;
    plan.push({
      delete_id: m.id,
      delete_code: m.code,
      copied_from: m.code,
      copied_from_created_at: index.get(m.code) ? index.get(m.code).created_at : null,
      copied_from_in_this_batch: !!parent,
      root_id: root,
      root_code: rootMeta ? rootMeta.code : null,
      root_created_at: rootMeta ? rootMeta.created_at : null,
      chain_length: members.length,
      tier: m.source_tier,
      created_at: m.created_at,
      phone: m.owner_phone || m.broker_phone,
      title: m.title,
      price: m.price,
      area: m.area_sqm,
      photos: photoCount(m),
      desc_len: String(m.description || '').length,
    });
  }
}

write('plan_chains.json', {
  generated_at: new Date().toISOString(),
  cutoff: CUTOFF,
  listings_total: index.size,
  arrivals: arrivals.length,
  chains: chains.size,
  copies: plan.length,
  not_copies: untouched.length,
  rule: 'code = another listing row\'s id means the ingest copied that row. The oldest row of a chain (code not an id) is kept; every later row in the chain is deleted.',
  plan,
  not_copies_list: untouched,
});
console.log(`arrivals=${arrivals.length} chains=${chains.size} copies=${plan.length} not_copies=${untouched.length}`);

if (MODE !== 'apply') { write('apply_chains.json', { mode: 'plan', deleted: 0 }); process.exit(0); }

const results = [];
let deleted = 0;
for (const p of plan) {
  const live = await req(`/rest/v1/listings?select=id,code,created_at,owner_phone,broker_phone&id=eq.${encodeURIComponent(p.delete_id)}`);
  if (!live.ok || !Array.isArray(live.data) || live.data.length !== 1) { results.push({ id: p.delete_id, action: 'skipped', reason: 'not found' }); continue; }
  const row = live.data[0];
  if (!(row.created_at >= CUTOFF)) { results.push({ id: p.delete_id, action: 'skipped', reason: 'before cutoff' }); continue; }
  if (!row.code || !index.has(row.code)) { results.push({ id: p.delete_id, action: 'skipped', reason: 'code is not another row id' }); continue; }
  if (row.code === row.id) { results.push({ id: p.delete_id, action: 'skipped', reason: 'code equals its own id' }); continue; }
  const del = await req(`/rest/v1/listings?id=eq.${encodeURIComponent(p.delete_id)}`, { method: 'DELETE', headers: { Prefer: 'return=representation' } });
  const removed = Array.isArray(del.data) ? del.data.length : 0;
  if (del.ok && removed === 1) { deleted += 1; results.push({ id: p.delete_id, action: 'deleted', kept_id: p.root_id, copied_from: row.code }); }
  else results.push({ id: p.delete_id, action: 'failed', status: del.status, error: del.data });
}
write('apply_chains.json', { mode: 'apply', planned: plan.length, deleted, results });
console.log(`planned=${plan.length} deleted=${deleted}`);
