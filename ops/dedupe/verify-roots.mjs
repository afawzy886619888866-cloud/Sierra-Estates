/** Verify the rows that were kept: they must still exist, with their photos and text. */
import fs from 'node:fs';
import path from 'node:path';
const BASE = (process.env.SUPABASE_URL || '').replace(/\/+$/, '');
const KEY = process.env.SUPABASE_SECRET_KEY || '';
const OUT = process.env.DEDUPE_OUT || 'dedupe-out';
const RAW = (process.env.IDS || '').trim();
const IDS = /^[0-9a-f-]{36}(,[0-9a-f-]{36})*$/.test(RAW) ? RAW.split(',').map((s) => s.trim()).filter(Boolean) : [];
fs.mkdirSync(OUT, { recursive: true });
const write = (n, o) => { fs.writeFileSync(path.join(OUT, n), JSON.stringify(o, null, 2)); console.log(`wrote ${n}`); };
async function req(p) {
  const res = await fetch(`${BASE}${p}`, { headers: { apikey: KEY, Authorization: `Bearer ${KEY}`, Accept: 'application/json' } });
  const t = await res.text(); let d = null; try { d = t ? JSON.parse(t) : null; } catch { d = t; }
  return { ok: res.ok, status: res.status, data: d, range: res.headers.get('content-range') };
}
const photoCount = (r) => {
  const i = r.images;
  if (Array.isArray(i)) return i.filter(Boolean).length;
  if (typeof i === 'string') { try { const p = JSON.parse(i); return Array.isArray(p) ? p.length : (i ? 1 : 0); } catch { return i ? 1 : 0; } }
  return 0;
};
const found = [];
for (let i = 0; i < IDS.length; i += 50) {
  const chunk = IDS.slice(i, i + 50);
  const r = await req(`/rest/v1/listings?select=id,code,title,compound,price,area_sqm,owner_phone,created_at,images,description,status,publish_status,source_tier&id=in.(${chunk.map((x) => `"${x}"`).join(',')})`);
  if (r.ok) found.push(...r.data);
}
const total = await fetch(`${BASE}/rest/v1/listings?select=id&limit=1`, { headers: { apikey: KEY, Authorization: `Bearer ${KEY}`, Prefer: 'count=exact', 'Range-Unit': 'items', Range: '0-0' } }).then((r) => ({ range: r.headers.get('content-range') }));
write('verify_roots.json', {
  requested: IDS.length,
  found: found.length,
  missing: IDS.filter((id) => !found.some((f) => f.id === id)),
  listings_total_now: total.range ? String(total.range).split('/')[1] : null,
  rows: found.map((f) => ({ id: f.id, code: f.code, created_at: f.created_at, title: f.title, compound: f.compound, price: f.price, area: f.area_sqm, phone: f.owner_phone, photos: photoCount(f), desc_len: String(f.description || '').length, status: f.status, publish_status: f.publish_status, tier: f.source_tier })),
});
console.log(`roots found ${found.length}/${IDS.length} total_now=${total.range}`);
