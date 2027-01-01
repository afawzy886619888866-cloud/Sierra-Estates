#!/usr/bin/env node
/**
 * Why do 79 catalogue cards 404 on /api/listings/<id> and /property/<id>?
 *
 * Reads the 91 ids (79 failing + 12 resolving PF controls) straight from the
 * listings table with the public anon key and prints, per row, the fields each
 * gate reads, then a split. Read-only: no writes, no secrets in the output.
 */
import { readFileSync } from 'node:fs';

const URL_BASE = (process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL || '').replace(/\/+$/, '');
const KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY || '';
if (!URL_BASE || !KEY) { console.error('no supabase url/key in env'); process.exit(1); }

const ids = readFileSync(new URL('./probe-404-ids.txt', import.meta.url), 'utf8').trim().split('\n').map((s) => s.trim()).filter(Boolean);
const COLS = 'id,code,sbr_code,ref_id,publish_status,status,availability,publish_to_client,price,price_currency,area_sqm,deal_type,img,images';
const headers = { apikey: KEY, authorization: `Bearer ${KEY}`, accept: 'application/json' };

async function page(path) {
  const res = await fetch(`${URL_BASE}/rest/v1/${path}`, { headers });
  if (!res.ok) throw new Error(`${path} -> ${res.status} ${(await res.text()).slice(0, 200)}`);
  return res.json();
}

const rows = [];
for (let i = 0; i < ids.length; i += 20) {
  const chunk = ids.slice(i, i + 20);
  rows.push(...await page(`listings?select=${COLS}&id=in.(${chunk.join(',')})`));
}

const GONE = ['sold', 'rented', 'withdrawn', 'let', 'unavailable'];
const seen = new Set(rows.map((r) => r.id));
const missing = ids.filter((id) => !seen.has(id));

const urlSafe = (c) => { const v = String(c ?? '').trim(); return !!v && /^[A-Za-z0-9._-]+$/.test(v) && !/^(unit|test|dummy|sample|placeholder|temp)(-|_)/i.test(v); };
const clientPub = (r) => { const v = r.publish_to_client; return v !== false && v !== 'false'; };
const gone = (r) => [r.status, r.availability].some((v) => GONE.includes(String(v ?? '').trim().toLowerCase()));
const photo = (r) => {
  const vals = [r.img, ...(Array.isArray(r.images) ? r.images : typeof r.images === 'string' ? [r.images] : [])];
  const out = new Set();
  for (const v of vals) {
    if (typeof v !== 'string') continue;
    for (const item of v.split(/\s*\|\s*|[\r\n]+/)) {
      try {
        const u = new URL(item.trim());
        if (u.protocol !== 'https:' || /\s/.test(item.trim()) || !u.hostname.includes('.')) continue;
        if (u.hostname.toLowerCase().endsWith('.supabase.co')) continue; // dropped by photo-links
        out.add(u.href);
      } catch { /* not a url */ }
    }
  }
  return out.size > 0;
};

const gates = {
  row_missing: (r) => false,
  publish_status: (r) => r.publish_status !== 'PUBLISHABLE',
  status: (r) => !['active', 'available'].includes(String(r.status ?? '').trim().toLowerCase()),
  client_switch: (r) => !clientPub(r),
  code: (r) => !urlSafe(r.code || r.sbr_code || r.ref_id || r.id),
  gone: (r) => gone(r),
  photo: (r) => !photo(r),
};

const tally = {};
const multi = [];
for (const r of rows) {
  const failed = Object.entries(gates).filter(([, f]) => f(r)).map(([k]) => k);
  for (const k of failed) tally[k] = (tally[k] || 0) + 1;
  if (failed.length > 1) multi.push({ id: r.id, code: r.code, failed });
  if (failed.length === 0) tally.all_pass = (tally.all_pass || 0) + 1;
}

console.log('rows_read', rows.length, 'ids_requested', ids.length, 'ids_missing', missing.length);
console.log('gate_tally', JSON.stringify(tally));
console.log('multi_fail', JSON.stringify(multi));
console.log('missing_ids', JSON.stringify(missing));
for (const r of rows) {
  const failed = Object.entries(gates).filter(([, f]) => f(r)).map(([k]) => k);
  console.log('ROW', JSON.stringify({
    id: r.id, code: r.code, ps: r.publish_status, st: r.status, av: r.availability,
    ptc: r.publish_to_client, price: r.price, cur: r.price_currency, area: r.area_sqm,
    dt: r.deal_type, img: String(r.img ?? '').slice(0, 90), nimg: Array.isArray(r.images) ? r.images.length : 0,
    failed,
  }));
}
