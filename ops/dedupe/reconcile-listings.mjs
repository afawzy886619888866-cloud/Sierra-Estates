/** Were the other lane's rows archived or deleted? Read-only. */
const BASE = (process.env.SUPABASE_URL || '').replace(/\/+$/, '');
const KEY = process.env.SUPABASE_SECRET_KEY || '';
const H = { apikey: KEY, Authorization: `Bearer ${KEY}`, Accept: 'application/json' };
async function cnt(label, path) {
  const r = await fetch(`${BASE}/rest/v1/${path}`, { headers: { ...H, Prefer: 'count=exact' } });
  console.log(`[count] ${label}: ${r.ok ? (r.headers.get('content-range') || '').split('/')[1] : 'ERR ' + r.status}`);
}
console.log('=== sale-at-a-rent-price shape: archived or deleted? ===');
await cnt('deal_type=sale & price < 200000 (any status)', 'listings?select=id&deal_type=eq.sale&price=lt.200000');
await cnt('  status=archived', 'listings?select=id&deal_type=eq.sale&price=lt.200000&status=eq.archived');
await cnt('  status=active', 'listings?select=id&deal_type=eq.sale&price=lt.200000&status=eq.active');
await cnt('  status=off-market', 'listings?select=id&deal_type=eq.sale&price=lt.200000&status=eq.off-market');
console.log('=== listing status totals ===');
for (const s of ['archived', 'off-market', 'active', 'pending', 'available', 'pending_verification']) {
  await cnt(`listings status=${s}`, `listings?select=id&status=eq.${s}`);
}
console.log('=== last 24h ===');
const since = new Date(Date.now() - 24 * 3600000).toISOString();
await cnt(`updated_at >= ${since}`, `listings?select=id&updated_at=gte.${since}`);
await cnt('  archived and updated in that window', `listings?select=id&updated_at=gte.${since}&status=eq.archived`);
console.log('=== the two surviving viewings: do their leads still exist? ===');
for (const lead of ['69c96697-91f0-46de-bd97-3815424ad392', 'e7d4f97b-a9f9-4e83-bcd0-0b8b37a7f9bf']) {
  const r = await fetch(`${BASE}/rest/v1/leads?select=id,full_name,created_at&id=eq.${lead}`, { headers: H });
  const j = await r.json();
  console.log(`  lead ${lead}: ${Array.isArray(j) && j.length ? JSON.stringify(j[0]).slice(0, 200) : 'MISSING (deleted)'}`);
}
