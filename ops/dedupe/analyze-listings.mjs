/**
 * Duplicate listings — the analysis pass, using the pipeline's own probe.
 *
 * For every listing row created on or after the cutoff, this asks production
 * `rpc_listing_duplicate_probe` — the same ±3% area / ±5% price window on the
 * (compound, unit type, bedrooms, normalised phone) bucket that the ingestion
 * pipeline uses before it inserts. Any row the probe returns that is OLDER than
 * the arrival is a twin the arrival copied.
 *
 * Read only.
 */
import fs from 'node:fs';
import path from 'node:path';

const BASE = (process.env.SUPABASE_URL || '').replace(/\/+$/, '');
const KEY = process.env.SUPABASE_SECRET_KEY || '';
const OUT = process.env.DEDUPE_OUT || 'dedupe-out';
const CUTOFF = process.env.CUTOFF || '2026-12-20T22:00:00Z';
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
const COLS = 'id,code,title,compound,property_type,bedrooms,area_sqm,price,owner_phone,broker_phone,source_tier,status,publish_status,created_at,updated_at,images,description,reference_code,pf_reference_number';

const arr = await req(`/rest/v1/listings?select=${COLS}&created_at=gte.${CUTOFF}&order=created_at.asc&limit=1000`);
if (!arr.ok) { write('error.json', arr); process.exit(1); }
const arrivals = arr.data;
console.log(`arrivals ${arrivals.length}`);

const matches = new Map(); // arrival id -> [match rows]
for (const a of arrivals) {
  const body = {
    p_compound: a.compound, p_type: a.property_type, p_bedrooms: a.bedrooms,
    p_area: a.area_sqm, p_price: a.price, p_phone: a.owner_phone || a.broker_phone,
    p_exclude_id: a.id,
  };
  const r = await req('/rest/v1/rpc/rpc_listing_duplicate_probe', { method: 'POST', body: JSON.stringify(body) });
  matches.set(a.id, r.ok ? r.data : { error: r.status, detail: r.data });
}

// created_at for every id the probe returned
const ids = new Set();
for (const v of matches.values()) if (Array.isArray(v)) for (const m of v) ids.add(m.id);
const created = new Map();
const idList = [...ids];
for (let i = 0; i < idList.length; i += 100) {
  const chunk = idList.slice(i, i + 100);
  const r = await req(`/rest/v1/listings?select=id,code,created_at,source_tier,status,publish_status,images,description&id=in.(${chunk.map((x) => `"${x}"`).join(',')})`);
  if (r.ok) for (const row of r.data) created.set(row.id, row);
}
const photoCount = (r) => {
  const i = r && r.images;
  if (Array.isArray(i)) return i.filter(Boolean).length;
  if (typeof i === 'string') { try { const p = JSON.parse(i); return Array.isArray(p) ? p.length : (i ? 1 : 0); } catch { return i ? 1 : 0; } }
  return 0;
};

const candidates = [];
const noTwin = [];
const errors = [];
for (const a of arrivals) {
  const m = matches.get(a.id);
  if (!Array.isArray(m)) { errors.push({ id: a.id, probe: m }); continue; }
  const older = m.filter((x) => {
    const c = created.get(x.id);
    return c && c.created_at < a.created_at;
  });
  if (older.length === 0) {
    noTwin.push({ id: a.id, code: a.code, created_at: a.created_at, title: a.title, compound: a.compound, price: a.price, area: a.area_sqm, tier: a.source_tier, probe_matches: m.length });
    continue;
  }
  const keep = older.sort((x, y) => {
    const cx = created.get(x.id), cy = created.get(y.id);
    return (x.source_tier_rank - y.source_tier_rank) || String(cx.created_at).localeCompare(String(cy.created_at));
  })[0];
  const kc = created.get(keep.id);
  candidates.push({
    delete_id: a.id,
    delete: { code: a.code, created_at: a.created_at, tier: a.source_tier, title: a.title, price: a.price, area: a.area_sqm, phone: a.owner_phone || a.broker_phone, photos: photoCount(a), desc_len: String(a.description || '').length, status: a.status, publish_status: a.publish_status },
    keep_id: keep.id,
    keep: { code: kc.code, created_at: kc.created_at, tier: kc.source_tier, photos: photoCount(kc), desc_len: String(kc.description || '').length, status: kc.status, publish_status: kc.publish_status },
    area_delta_pct: keep.area_delta_pct,
    price_delta_pct: keep.price_delta_pct,
    older_twins: older.length,
  });
}

write('plan_listings.json', {
  generated_at: new Date().toISOString(),
  cutoff: CUTOFF,
  arrivals: arrivals.length,
  arrivals_with_an_older_twin: candidates.length,
  arrivals_without_an_older_twin: noTwin.length,
  probe_errors: errors.length,
  rule: 'rpc_listing_duplicate_probe (the pipeline\'s own pre-insert rule): same (compound, unit type, bedrooms, normalised phone) bucket, area within ±3%, price within ±5%. A row created on/after the cutoff that the probe matches to an older row is the copy; the older row is the original.',
  candidates,
  arrivals_without_an_older_twin_list: noTwin,
  errors,
});
console.log(`arrivals=${arrivals.length} twins=${candidates.length} no-twin=${noTwin.length} errors=${errors.length}`);
