/** Were the sale-at-rent rows archived, and when? Read-only. */
const BASE = (process.env.SUPABASE_URL || '').replace(/\/+$/, '');
const KEY = process.env.SUPABASE_SECRET_KEY || '';
const H = { apikey: KEY, Authorization: `Bearer ${KEY}`, Accept: 'application/json' };
async function cnt(label, path) {
  const r = await fetch(`${BASE}/rest/v1/${path}`, { headers: { ...H, Prefer: 'count=exact' } });
  console.log(`[count] ${label}: ${r.ok ? (r.headers.get('content-range') || '').split('/')[1] : 'ERR ' + r.status}`);
}
const day = (s) => String(s || '').slice(0, 10);
const since24 = new Date(Date.now() - 24 * 3600000).toISOString();
const since48 = new Date(Date.now() - 48 * 3600000).toISOString();

console.log('=== sale & price<200000, archived, by when last touched ===');
await cnt('archived sale rows updated >= 24h', `listings?select=id&deal_type=eq.sale&price=lt.200000&status=eq.archived&updated_at=gte.${since24}`);
await cnt('archived sale rows updated >= 48h', `listings?select=id&deal_type=eq.sale&price=lt.200000&status=eq.archived&updated_at=gte.${since48}`);
const arch = await fetch(`${BASE}/rest/v1/listings?select=id,updated_at,created_at&deal_type=eq.sale&price=lt.200000&status=eq.archived&limit=1000`, { headers: H }).then((r) => r.json());
if (Array.isArray(arch)) {
  const byDay = {};
  for (const r of arch) byDay[day(r.updated_at)] = (byDay[day(r.updated_at)] || 0) + 1;
  console.log(`archived sale rows sampled: ${arch.length}; by updated_at day:`, JSON.stringify(byDay));
}
console.log('=== all archived listings by updated_at day (sample) ===');
const allArch = await fetch(`${BASE}/rest/v1/listings?select=id,updated_at&status=eq.archived&limit=1000`, { headers: H }).then((r) => r.json());
if (Array.isArray(allArch)) {
  const byDay = {};
  for (const r of allArch) byDay[day(r.updated_at)] = (byDay[day(r.updated_at)] || 0) + 1;
  console.log(`archived sampled: ${allArch.length}; by day:`, JSON.stringify(byDay));
}
console.log('=== status_history transitions into archived ===');
await cnt('status_history to_status=archived total', 'status_history?select=id&to_status=eq.archived');
await cnt('status_history to_status=archived last 48h', `status_history?select=id&to_status=eq.archived&created_at=gte.${since48}`);
const sh = await fetch(`${BASE}/rest/v1/status_history?select=unit_id,from_status,to_status,actor,created_at&to_status=eq.archived&order=created_at.desc&limit=10`, { headers: H }).then((r) => r.json());
if (Array.isArray(sh)) for (const x of sh.slice(0, 10)) console.log(`  ${x.created_at} ${x.from_status}->${x.to_status} by ${x.actor} unit ${x.unit_id}`);
console.log('=== listings arithmetic ===');
await cnt('listings total', 'listings?select=id');
await cnt('listings status=archived', 'listings?select=id&status=eq.archived');
await cnt('listings created in last 48h', `listings?select=id&created_at=gte.${since48}`);
