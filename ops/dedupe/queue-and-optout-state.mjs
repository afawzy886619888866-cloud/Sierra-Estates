/** Read-only: where "Via Group DM" comes from, and what the opt-out tables hold. */
const BASE = (process.env.SUPABASE_URL || '').replace(/\/+$/, '');
const KEY = process.env.SUPABASE_SECRET_KEY || '';
const H = { apikey: KEY, Authorization: `Bearer ${KEY}`, Accept: 'application/json' };
const get = async (p) => { const r = await fetch(`${BASE}/rest/v1/${p}`, { headers: H }); const t = await r.text(); try { return { ok: r.ok, s: r.status, j: JSON.parse(t) }; } catch { return { ok: r.ok, s: r.status, t: t.slice(0, 200) }; } };
const cnt = async (label, p) => { const r = await fetch(`${BASE}/rest/v1/${p}`, { headers: { ...H, Prefer: 'count=exact' } }); console.log(`[count] ${label}: ${(r.headers.get('content-range') || '').split('/')[1]}`); };

const spec = await fetch(`${BASE}/rest/v1/`, { headers: { ...H, Accept: 'application/openapi+json' } }).then((r) => r.json());
const defs = spec.definitions || spec.components?.schemas || {};
for (const t of ['suppressed_numbers', 'opt_out', 'listings']) {
  console.log(`${t} columns: ${JSON.stringify(defs[t] ? Object.keys(defs[t].properties || {}) : null)}`);
}

console.log('=== the placeholder in inventory ===');
await cnt('listings with owner_phone = Via Group DM', `listings?select=id&owner_phone=eq.${encodeURIComponent('Via Group DM')}`);
await cnt('listings with owner_phone ilike %group dm%', `listings?select=id&owner_phone=ilike.*group%20dm*`);
const sample = await get(`listings?select=id,code,owner_phone,broker_phone,owner_name&owner_phone=ilike.*group%20dm*&limit=5`);
console.log('sample:', JSON.stringify(sample.j).slice(0, 400));

console.log('=== queue shapes now ===');
// WITHDRAWN: this line counted pending rows whose number does not contain the
// digit 0, which is not the same as a number with no digits. It produced the
// "401 pending with no digits" figure that was reported and then withdrawn.
// Do not reinstate it: a real check needs the digits stripped, which PostgREST
// cannot do, so count in code rather than with a filter.
await cnt('queue rows pending', 'whatsapp_queue?select=id&status=eq.pending');
await cnt('queue rows with recipient_phone = Via Group DM (any status)', `whatsapp_queue?select=id&recipient_phone=eq.${encodeURIComponent('Via Group DM')}`);

console.log('=== the opt-out tables ===');
await cnt('opt_out rows', 'opt_out?select=phone_normalized');
await cnt('suppressed_numbers rows', 'suppressed_numbers?select=digits');
const sup = await get('suppressed_numbers?select=*&limit=10');
console.log('suppressed sample:', JSON.stringify(sup.j).slice(0, 600));
const oo = await get('opt_out?select=*&limit=5');
console.log('opt_out sample:', JSON.stringify(oo.j).slice(0, 400));
