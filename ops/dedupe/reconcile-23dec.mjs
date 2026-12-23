/**
 * Reconciliation for 2026-12-23: what exists now, what could have recorded a
 * deletion, and where a verified backup might live. Read-only.
 */
const BASE = (process.env.SUPABASE_URL || '').replace(/\/+$/, '');
const KEY = process.env.SUPABASE_SECRET_KEY || '';
const H = { apikey: KEY, Authorization: `Bearer ${KEY}`, Accept: 'application/json' };

async function cnt(label, path) {
  const r = await fetch(`${BASE}/rest/v1/${path}`, { headers: { ...H, Prefer: 'count=exact' } });
  const n = (r.headers.get('content-range') || '').split('/')[1];
  console.log(`[count] ${label}: ${r.ok ? n : 'ERR ' + r.status + ' ' + (await r.text()).slice(0, 120)}`);
  return r.ok ? Number(n) : null;
}
async function rows(label, path, n = 5) {
  const r = await fetch(`${BASE}/rest/v1/${path}`, { headers: H });
  const t = await r.text();
  if (!r.ok) { console.log(`[${label}] ERR ${r.status} ${t.slice(0, 160)}`); return null; }
  const j = JSON.parse(t);
  console.log(`[${label}] ${Array.isArray(j) ? j.length : '?'} row(s)`);
  if (Array.isArray(j)) for (const x of j.slice(0, n)) console.log(`  ${JSON.stringify(x).slice(0, 320)}`);
  return j;
}

const spec = await fetch(`${BASE}/rest/v1/`, { headers: { ...H, Accept: 'application/openapi+json' } }).then((r) => r.json()).catch(() => null);
const defs = spec ? (spec.definitions || spec.components?.schemas || {}) : {};
const names = Object.keys(defs);
console.log('tables matching audit/history/backup/archive/deleted/log:', JSON.stringify(names.filter((t) => /audit|histor|backup|archive|delet|snapshot|_log$|logs$/i.test(t))));
console.log('viewings columns:', JSON.stringify(defs.viewings ? Object.keys(defs.viewings.properties || {}) : null));
console.log('client_followup_plans columns:', JSON.stringify(defs.client_followup_plans ? Object.keys(defs.client_followup_plans.properties || {}) : null));

console.log('=== storage buckets ===');
const b = await fetch(`${BASE}/storage/v1/bucket`, { headers: H });
console.log(`HTTP ${b.status} ${(await b.text()).slice(0, 400)}`);

console.log('=== current counts ===');
await cnt('listings', 'listings?select=id');
await cnt('leads', 'leads?select=id');
await cnt('viewings', 'viewings?select=id');
await cnt('client_followup_plans', 'client_followup_plans?select=id');

console.log('=== viewings, all of them ===');
await rows('viewings', 'viewings?select=*&limit=20', 20);

console.log('=== client_followup_plans, newest ===');
await rows('plans newest', 'client_followup_plans?select=*&limit=5', 5);

console.log('=== listings: distinct status / publish_status / tier in a sample ===');
const sample = await rows('listings sample', 'listings?select=id,status,publish_status,source_tier,updated_at&limit=1000', 2);
if (Array.isArray(sample)) {
  const uniq = (k) => [...new Set(sample.map((r) => String(r[k] ?? 'null')))];
  console.log('  status values seen:', JSON.stringify(uniq('status')));
  console.log('  publish_status values seen:', JSON.stringify(uniq('publish_status')));
  console.log('  source_tier values seen:', JSON.stringify(uniq('source_tier')));
  for (const v of uniq('status')) await cnt(`listings status=${v}`, `listings?select=id&status=eq.${encodeURIComponent(v)}`);
}
