/** Where a deletion could be recorded: audit_logs, listing_change_log, status_history, sync_log. */
const BASE = (process.env.SUPABASE_URL || '').replace(/\/+$/, '');
const KEY = process.env.SUPABASE_SECRET_KEY || '';
const H = { apikey: KEY, Authorization: `Bearer ${KEY}`, Accept: 'application/json' };
async function cnt(label, path) {
  const r = await fetch(`${BASE}/rest/v1/${path}`, { headers: { ...H, Prefer: 'count=exact' } });
  console.log(`[count] ${label}: ${r.ok ? (r.headers.get('content-range') || '').split('/')[1] : 'ERR ' + r.status}`);
}
async function rows(label, path, n = 6) {
  const r = await fetch(`${BASE}/rest/v1/${path}`, { headers: H });
  const t = await r.text();
  if (!r.ok) { console.log(`[${label}] ERR ${r.status} ${t.slice(0, 200)}`); return null; }
  const j = JSON.parse(t);
  console.log(`[${label}] ${Array.isArray(j) ? j.length : '?'} row(s)`);
  if (Array.isArray(j)) for (const x of j.slice(0, n)) console.log(`  ${JSON.stringify(x).slice(0, 300)}`);
  return j;
}
const spec = await fetch(`${BASE}/rest/v1/`, { headers: { ...H, Accept: 'application/openapi+json' } }).then((r) => r.json());
const defs = spec.definitions || spec.components?.schemas || {};
for (const t of ['audit_logs', 'listing_change_log', 'status_history', 'sync_log', 'orchestration_history']) {
  console.log(`${t} columns: ${JSON.stringify(defs[t] ? Object.keys(defs[t].properties || {}) : null)}`);
}
console.log('=== buckets (full) ===');
const b = await fetch(`${BASE}/storage/v1/bucket`, { headers: H }).then((r) => r.json());
console.log(JSON.stringify(b));

console.log('=== audit_logs ===');
await cnt('audit_logs total', 'audit_logs?select=*');
await rows('audit_logs newest', 'audit_logs?select=*&limit=10', 10);
console.log('=== listing_change_log ===');
await cnt('listing_change_log total', 'listing_change_log?select=*');
await rows('listing_change_log newest', 'listing_change_log?select=*&limit=10', 10);
console.log('=== status_history ===');
await cnt('status_history total', 'status_history?select=*');
await rows('status_history newest', 'status_history?select=*&limit=10', 10);
console.log('=== sync_log ===');
await cnt('sync_log total', 'sync_log?select=*');
await rows('sync_log newest', 'sync_log?select=*&limit=6', 6);
