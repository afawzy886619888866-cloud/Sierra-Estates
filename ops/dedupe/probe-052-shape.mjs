/**
 * Settle 052 properly: the table exists, so the question is whether production
 * has the shape the repo file describes (columns) and the RPC it creates.
 * The earlier RPC probe called it with no arguments, which PostgREST answers
 * 404 for even when the function exists with a different signature, so this
 * calls it with the signature the file declares.
 */
const BASE = (process.env.SUPABASE_URL || '').replace(/\/+$/, '');
const KEY = process.env.SUPABASE_SECRET_KEY || '';
const H = { apikey: KEY, Authorization: `Bearer ${KEY}`, Accept: 'application/json' };

const EXPECTED = ['id', 'code', 'source', 'group_name', 'broker_name', 'broker_phone_masked',
  'raw_message', 'extracted', 'status', 'dedup_hash', 'listing_id', 'rag_text', 'embedding',
  'created_at', 'updated_at', 'approved_at', 'approved_by'];

console.log('=== columns production actually has ===');
const spec = await fetch(`${BASE}/rest/v1/`, { headers: { ...H, Accept: 'application/openapi+json' } });
console.log(`openapi HTTP ${spec.status}`);
const doc = await spec.json();
const defs = doc.definitions || doc.components?.schemas || {};
const lwl = defs.listing_waiting_list;
const got = lwl ? Object.keys(lwl.properties || {}) : null;
console.log('listing_waiting_list columns:', JSON.stringify(got));
if (got) {
  console.log('missing from production:', JSON.stringify(EXPECTED.filter((c) => !got.includes(c))));
  console.log('extra in production:', JSON.stringify(got.filter((c) => !EXPECTED.includes(c))));
}
const ws = defs.whatsapp_station_groups;
console.log('whatsapp_station_groups columns:', JSON.stringify(ws ? Object.keys(ws.properties || {}) : null));

console.log('=== the RPC, called with the signature the file declares ===');
const vec = new Array(768).fill(0);
const rpc = await fetch(`${BASE}/rest/v1/rpc/match_waiting_list_gemini`, {
  method: 'POST',
  headers: { ...H, 'Content-Type': 'application/json' },
  body: JSON.stringify({ query_embedding: vec, match_threshold: 0.5, match_count: 5 }),
});
console.log(`match_waiting_list_gemini HTTP ${rpc.status} ${(await rpc.text()).slice(0, 300)}`);

console.log('=== control: another embedding RPC ===');
const ctl = await fetch(`${BASE}/rest/v1/rpc/match_listings_gemini`, {
  method: 'POST',
  headers: { ...H, 'Content-Type': 'application/json' },
  body: JSON.stringify({ query_embedding: vec, match_threshold: 0.5, match_count: 1 }),
});
console.log(`match_listings_gemini HTTP ${ctl.status} ${(await ctl.text()).slice(0, 200)}`);
