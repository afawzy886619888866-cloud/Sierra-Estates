/**
 * The rest of the "Via Group DM" rows in whatsapp_queue.
 *
 * Migration 097 archived the 3,793 that were pending with no digits. The same
 * sentence is on more rows in other statuses. A row whose recipient is a
 * sentence can never send, whatever its status, so it is archived the same way:
 * status expired, the same error wording, nothing deleted, and the count read
 * back. Plan first, then apply, then read back.
 *
 * Read-only when DRY=1.
 */
const BASE = (process.env.SUPABASE_URL || '').replace(/\/+$/, '');
const KEY = process.env.SUPABASE_SECRET_KEY || '';
const H = { apikey: KEY, Authorization: `Bearer ${KEY}`, Accept: 'application/json' };
const DRY = process.env.DRY === '1';
const PLACEHOLDER = 'Via Group DM';
const REASON = 'unusable recipient number - archived 2026-12-22 by status, not deleted (digits: none)';

async function count(filter) {
  const res = await fetch(`${BASE}/rest/v1/whatsapp_queue?select=id&limit=1&${filter}`, {
    headers: { ...H, Prefer: 'count=exact' },
  });
  return { n: Number((res.headers.get('content-range') || '').split('/')[1]), ok: res.ok, status: res.status };
}
async function statusBreakdown(filter) {
  const rows = [];
  for (let off = 0; ; off += 1000) {
    const res = await fetch(`${BASE}/rest/v1/whatsapp_queue?select=id,status&${filter}&limit=1000&offset=${off}`, { headers: H });
    const d = await res.json();
    if (!Array.isArray(d)) return { error: JSON.stringify(d).slice(0, 200), rows };
    rows.push(...d);
    if (d.length < 1000) return { rows };
  }
}

const ph = `recipient_phone=eq.${encodeURIComponent(PLACEHOLDER)}`;
console.log('=== plan ===');
const all = await count(ph);
console.log(`rows with the placeholder, any status: ${all.n}`);
const breakdown = await statusBreakdown(ph);
if (breakdown.error) { console.log('breakdown failed:', breakdown.error); process.exit(1); }
const byStatus = {};
for (const r of breakdown.rows) byStatus[r.status] = (byStatus[r.status] || 0) + 1;
console.log('by status:', JSON.stringify(byStatus));

const SENDABLE = ['pending', 'queued', 'processing', 'sending'];
const targets = breakdown.rows.filter((r) => SENDABLE.includes(r.status));
console.log(`still in a sendable status: ${targets.length}`);

if (DRY) {
  console.log('DRY=1: nothing written.');
  process.exit(0);
}
if (!targets.length) { console.log('nothing to archive'); process.exit(0); }

let archived = 0;
for (let i = 0; i < targets.length; i += 100) {
  const chunk = targets.slice(i, i + 100).map((r) => r.id);
  const filter = `id=in.(${encodeURIComponent(chunk.map((x) => `"${x}"`).join(','))})&status=in.(${SENDABLE.join(',')})`;
  const res = await fetch(`${BASE}/rest/v1/whatsapp_queue?${filter}`, {
    method: 'PATCH',
    headers: { ...H, 'Content-Type': 'application/json', Prefer: 'return=representation' },
    body: JSON.stringify({ status: 'expired', error_message: REASON, updated_at: new Date().toISOString() }),
  });
  if (!res.ok) { console.log(`PATCH failed at ${i}: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`); continue; }
  const rows = await res.json();
  archived += Array.isArray(rows) ? rows.length : 0;
}
console.log(`archived: ${archived}`);

console.log('=== read-back ===');
const after = await statusBreakdown(ph);
const byStatusAfter = {};
for (const r of after.rows) byStatusAfter[r.status] = (byStatusAfter[r.status] || 0) + 1;
console.log('by status after:', JSON.stringify(byStatusAfter));
const expiredWithReason = await count(`error_message=eq.${encodeURIComponent(REASON)}`);
console.log(`rows carrying that exact reason now: ${expiredWithReason.n} (was 3,793 before this run)`);
const stillSendable = await count(`${ph}&status=in.(${SENDABLE.join(',')})`);
console.log(`still sendable with the placeholder: ${stillSendable.n}`);
const pending = await count('status=eq.pending');
console.log(`queue pending overall: ${pending.n}`);
