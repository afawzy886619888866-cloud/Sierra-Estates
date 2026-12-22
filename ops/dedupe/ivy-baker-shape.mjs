/**
 * The Mountain View iCity case, read once: what the sweep I built does and does
 * not see. Read-only, bounded.
 */
const BASE = (process.env.SUPABASE_URL || '').replace(/\/+$/, '');
const KEY = process.env.SUPABASE_SECRET_KEY || '';
const H = { apikey: KEY, Authorization: `Bearer ${KEY}`, Accept: 'application/json' };
const q = async (p) => {
  const r = await fetch(`${BASE}/rest/v1/${p}`, { headers: H });
  const t = await r.text();
  try { return { ok: r.ok, j: JSON.parse(t) }; } catch { return { ok: false, j: t.slice(0, 200) }; }
};
const REFS = ['PF-YEVNBV6613HTCSAS9RW2GQB0J0', 'PF-Z3724PQG9WA8F2938P1B4B9MZ8'];
const SELECT = 'id,code,ref_id,pf_reference_number,compound,location_area,price,bedrooms,bathrooms,area_sqm,photo_count,status,publish_status,availability,updated_at,source_tier,unit_code,title';

const parts = [
  `pf_reference_number=in.(${REFS.map((r) => `"${r}"`).join(',')})`,
  `code=eq.SE-PF-4B9MZ8-65K`,
  `pf_reference_number=eq.RV2C6CY5NME7K5J5W1K227A5RG`,
  `pf_reference_number=eq.121398780`,
  `ref_id=eq.121398780`,
];
const found = new Map();
for (const f of parts) {
  const r = await q(`listings?select=${SELECT}&${f}&limit=20`);
  console.log(`filter ${f}: ${r.ok ? (Array.isArray(r.j) ? r.j.length + ' row(s)' : 'non-array') : 'HTTP error ' + r.j}`);
  if (r.ok && Array.isArray(r.j)) for (const row of r.j) found.set(row.id, row);
}
const rows = [...found.values()];
console.log(`distinct rows found: ${rows.length}`);
for (const r of rows) {
  console.log(JSON.stringify({
    id: r.id, code: r.code, ref: r.pf_reference_number, compound: r.compound, area: r.location_area,
    price: r.price, beds: r.bedrooms, baths: r.bathrooms, sqm: r.area_sqm, photos: r.photo_count,
    status: r.status, publish: r.publish_status, avail: r.availability, updated: r.updated_at, tier: r.source_tier,
  }));
}
const codes = rows.map((r) => r.code).filter(Boolean);
if (codes.length) {
  const chain = await q(`listings?select=id,code&id=in.(${codes.map((c) => `"${c}"`).join(',')})&limit=50`);
  console.log('rows whose id equals one of these codes (a copy chain):', chain.ok ? JSON.stringify(chain.j) : chain.j);
}
const key = new Set(rows.map((r) => `${r.price}|${r.bedrooms}|${r.bathrooms}|${r.area_sqm}`));
console.log('distinct price/beds/baths/sqm fingerprints among these rows:', key.size, JSON.stringify([...key]));
console.log('distinct compound values:', JSON.stringify([...new Set(rows.map((r) => r.compound))]));
console.log('distinct location_area values:', JSON.stringify([...new Set(rows.map((r) => r.location_area))]));
