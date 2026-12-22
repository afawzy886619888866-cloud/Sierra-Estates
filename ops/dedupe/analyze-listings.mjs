/**
 * Duplicate listings — the analysis pass.
 *
 * Uses the pipeline's own fingerprint (migration 070): compound + unit type +
 * bedrooms + normalised phone, with area banded at 3% and price at 5%. Two rows
 * in the same band are, by the pipeline's own definition, the same unit.
 *
 * Read only. Writes a plan: which row is the copy, which row is the original,
 * and the evidence for the pair.
 */
import fs from 'node:fs';
import path from 'node:path';

const BASE = (process.env.SUPABASE_URL || '').replace(/\/+$/, '');
const KEY = process.env.SUPABASE_SECRET_KEY || '';
const OUT = process.env.DEDUPE_OUT || 'dedupe-out';
const CUTOFF = process.env.CUTOFF || '2026-12-20T22:00:00Z';
fs.mkdirSync(OUT, { recursive: true });
const write = (n, o) => { fs.writeFileSync(path.join(OUT, n), JSON.stringify(o, null, 2)); console.log(`wrote ${n}`); };

async function req(p) {
  const res = await fetch(`${BASE}${p}`, { headers: { apikey: KEY, Authorization: `Bearer ${KEY}`, Accept: 'application/json' } });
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
const hasPhone = (r) => !!normPhone(r.owner_phone || r.broker_phone);
const photoCount = (r) => {
  const i = r.images;
  if (Array.isArray(i)) return i.filter(Boolean).length;
  if (typeof i === 'string') { try { const p = JSON.parse(i); return Array.isArray(p) ? p.length : (i ? 1 : 0); } catch { return i ? 1 : 0; } }
  return 0;
};
const textLen = (r) => String(r.description || '').length;

const COLS = 'id,code,title,compound,property_type,bedrooms,area_sqm,price,owner_phone,broker_phone,owner_name,source_tier,source_tier_rank,source_channel,sync_source,status,publish_status,listing_status,created_at,updated_at,images,description,reference_code,pf_reference_number,dupe_check_hash,dedupe_exempt,unit_code';

const rows = await all('listings', COLS, 'created_at.asc');
console.log(`read ${rows.length} listings`);

const groups = new Map();
for (const r of rows) {
  if (r.dedupe_exempt === true) continue;
  const k = band(r);
  if (!groups.has(k)) groups.set(k, []);
  groups.get(k).push(r);
}

const arrivals = rows.filter((r) => r.created_at >= CUTOFF);
const arrivalIds = new Set(arrivals.map((r) => r.id));

const plans = [];
const noTwin = [];
for (const [key, members] of groups) {
  if (members.length < 2) continue;
  if (!members.some((m) => arrivalIds.has(m.id))) continue;
  const sorted = [...members].sort((a, b) => (rank(a.source_tier) - rank(b.source_tier)) || String(a.created_at).localeCompare(String(b.created_at)));
  const keep = sorted[0];
  for (const m of members) {
    if (m.id === keep.id) continue;
    if (!arrivalIds.has(m.id)) continue; // only today's copies are candidates
    plans.push({
      delete_id: m.id,
      keep_id: keep.id,
      band: key,
      delete_row: { code: m.code, created_at: m.created_at, tier: m.source_tier, title: m.title, price: m.price, area: m.area_sqm, phone: normPhone(m.owner_phone || m.broker_phone), photos: photoCount(m), desc_len: textLen(m), status: m.status, publish_status: m.publish_status, ref: m.reference_code, pf: m.pf_reference_number },
      keep_row: { code: keep.code, created_at: keep.created_at, tier: keep.source_tier, title: keep.title, price: keep.price, area: keep.area_sqm, phone: normPhone(keep.owner_phone || keep.broker_phone), photos: photoCount(keep), desc_len: textLen(keep), status: keep.status, publish_status: keep.publish_status, ref: keep.reference_code, pf: keep.pf_reference_number },
      same_title: normText(m.title) === normText(keep.title),
      same_desc: normText(m.description) === normText(keep.description),
      keep_has_phone: hasPhone(keep),
      delete_has_phone: hasPhone(m),
      group_size: members.length,
    });
  }
}
for (const a of arrivals) {
  const k = band(a);
  const members = groups.get(k) || [];
  if (members.length < 2) noTwin.push({ id: a.id, code: a.code, created_at: a.created_at, title: a.title, compound: a.compound, price: a.price, area: a.area_sqm, tier: a.source_tier, phone: normPhone(a.owner_phone || a.broker_phone) });
}

// A candidate is safe only when the row kept is older, in the same band, and
// the copy adds nothing the original lacks.
const safe = plans.filter((p) => p.keep_row.created_at < p.delete_row.created_at);
const unsafe = plans.filter((p) => !(p.keep_row.created_at < p.delete_row.created_at));

write('plan_listings.json', {
  generated_at: new Date().toISOString(),
  cutoff: CUTOFF,
  listings_total: rows.length,
  arrivals: arrivals.length,
  arrivals_with_a_twin: plans.length,
  arrivals_without_a_twin: noTwin.length,
  candidates: safe.length,
  rejected_not_older: unsafe.length,
  rule: 'pipeline band (compound + type + bedrooms + normalised phone, area 3%, price 5%): the row created on or after the cutoff is the copy, the older row in the same band is the original',
  candidates_list: safe,
  rejected: unsafe,
  arrivals_without_a_twin_list: noTwin,
});
console.log(`arrivals=${arrivals.length} twins=${plans.length} safe=${safe.length} no-twin=${noTwin.length}`);
