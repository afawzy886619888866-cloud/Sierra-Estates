/** Find the verified backup and read the last 48h of the activity feed. */
const BASE = (process.env.SUPABASE_URL || '').replace(/\/+$/, '');
const KEY = process.env.SUPABASE_SECRET_KEY || '';
const H = { apikey: KEY, Authorization: `Bearer ${KEY}`, Accept: 'application/json' };

console.log('=== objects in inventory-snapshots ===');
for (const prefix of ['', 'listings', 'snapshots', 'backups', 'daily']) {
  const r = await fetch(`${BASE}/storage/v1/object/list/inventory-snapshots`, {
    method: 'POST',
    headers: { ...H, 'Content-Type': 'application/json' },
    body: JSON.stringify({ prefix, limit: 40, sortBy: { column: 'name', order: 'desc' } }),
  });
  const t = await r.text();
  console.log(`prefix "${prefix}": HTTP ${r.status} ${t.slice(0, 700)}`);
}

console.log('=== activities, last 48h ===');
const since = new Date(Date.now() - 48 * 3600000).toISOString();
const a = await fetch(`${BASE}/rest/v1/activities?select=id,type,actor_name,description,created_at&created_at=gte.${since}&order=created_at.desc&limit=200`, { headers: H });
const aj = await a.json();
if (Array.isArray(aj)) {
  console.log(`rows: ${aj.length}`);
  const byType = {};
  for (const x of aj) byType[x.type] = (byType[x.type] || 0) + 1;
  console.log('by type:', JSON.stringify(byType));
  for (const x of aj.slice(0, 40)) console.log(`  ${x.created_at} ${x.type} :: ${String(x.description).slice(0, 180)}`);
} else console.log('ERR', JSON.stringify(aj).slice(0, 200));

console.log('=== status_history, last 48h ===');
const s = await fetch(`${BASE}/rest/v1/status_history?select=unit_id,from_status,to_status,actor,note,created_at&created_at=gte.${since}&order=created_at.desc&limit=200`, { headers: H });
const sj = await s.json();
if (Array.isArray(sj)) {
  console.log(`rows: ${sj.length}`);
  const t = {};
  for (const x of sj) t[`${x.from_status}->${x.to_status}`] = (t[`${x.from_status}->${x.to_status}`] || 0) + 1;
  console.log('transitions:', JSON.stringify(t));
  for (const x of sj.slice(0, 10)) console.log(`  ${x.created_at} ${x.from_status}->${x.to_status} by ${x.actor}`);
} else console.log('ERR', JSON.stringify(sj).slice(0, 200));
