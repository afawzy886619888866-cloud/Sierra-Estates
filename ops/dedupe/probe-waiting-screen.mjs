/**
 * The exact query the admin waiting-list screen runs, with the same key the
 * app's admin client uses. If this returns 200 with an empty list, production
 * can serve the screen and "not provisioned" is not a missing table.
 */
const BASE = (process.env.SUPABASE_URL || '').replace(/\/+$/, '');
const KEY = process.env.SUPABASE_SECRET_KEY || '';
const H = { apikey: KEY, Authorization: `Bearer ${KEY}`, Accept: 'application/json' };

const select = 'id,code,source,group_name,broker_name,broker_phone_masked,extracted,status,listing_id,rag_text,created_at,approved_at';
const url = `${BASE}/rest/v1/listing_waiting_list?select=${encodeURIComponent(select)}&order=created_at.desc&limit=100`;
const res = await fetch(url, { headers: H });
const body = await res.text();
console.log(`screen select: HTTP ${res.status} ${body.slice(0, 200)}`);

const cnt = await fetch(`${BASE}/rest/v1/listing_waiting_list?select=status`, { headers: H });
const cntBody = await cnt.text();
console.log(`count query:   HTTP ${cnt.status} ${cntBody.slice(0, 200)}`);

const g = await fetch(`${BASE}/rest/v1/whatsapp_station_groups?select=group_name,active&limit=5`, { headers: H });
console.log(`station groups: HTTP ${g.status} ${(await g.text()).slice(0, 300)}`);
