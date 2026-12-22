/**
 * The three questions about lead reminders, answered from production, read-only.
 * Every number below is a count or a row read from the table, not a plan.
 */
const BASE = (process.env.SUPABASE_URL || '').replace(/\/+$/, '');
const KEY = process.env.SUPABASE_SECRET_KEY || '';
const H = { apikey: KEY, Authorization: `Bearer ${KEY}`, Accept: 'application/json' };

async function q(label, path) {
  const res = await fetch(`${BASE}/rest/v1/${path}`, { headers: H });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* keep raw */ }
  console.log(`\n[${label}] HTTP ${res.status}`);
  if (!res.ok) console.log('  error:', text.slice(0, 300));
  return { ok: res.ok, status: res.status, json, text, headers: res.headers };
}
async function count(label, table, filter) {
  const res = await fetch(`${BASE}/rest/v1/${table}?select=id&limit=1${filter ? '&' + filter : ''}`, {
    headers: { ...H, Prefer: 'count=exact' },
  });
  const range = res.headers.get('content-range') || '';
  const n = Number(range.split('/')[1]);
  console.log(`[count] ${label}: ${res.ok ? n : 'HTTP ' + res.status + ' ' + (await res.text()).slice(0, 200)}`);
  return res.ok ? n : null;
}

console.log('=== schema, as production has it ===');
const spec = await fetch(`${BASE}/rest/v1/`, { headers: { ...H, Accept: 'application/openapi+json' } });
const doc = await spec.json();
const defs = doc.definitions || doc.components?.schemas || {};
for (const t of ['followups', 'whatsapp_queue', 'lead_messages']) {
  console.log(`${t}: ${JSON.stringify(defs[t] ? Object.keys(defs[t].properties || {}) : null)}`);
}

console.log('\n=== 1. are the unowned lead timers assigned now? ===');
await count('followups total', 'followups');
await count('followups with no owner', 'followups', 'assigned_agent_id=is.null');
await count('followups with an owner', 'followups', 'assigned_agent_id=not.is.null');
await count('default-owner assignments (metadata flag)', 'followups', 'metadata->>default_owner=eq.true');
const unowned = await q('unowned followups, sample 20', 'followups?select=id,lead_id,title,status,due_at,assigned_agent_id,reminder_sent_at,metadata&assigned_agent_id=is.null&limit=20');
if (unowned.json) console.log('  rows:', unowned.json.length);

console.log('\n=== 2. does sending stamp reminder_sent_at? ===');
await count('followups with reminder_sent_at set', 'followups', 'reminder_sent_at=not.is.null');
await count('followups without reminder_sent_at', 'followups', 'reminder_sent_at=is.null');
const stamped = await q('rows where reminder_sent_at is set', 'followups?select=id,lead_id,title,status,due_at,assigned_agent_id,reminder_sent_at,updated_at&reminder_sent_at=not.is.null&order=reminder_sent_at.desc&limit=20');
if (stamped.json) for (const r of stamped.json.slice(0, 20)) console.log('  ', JSON.stringify(r));

console.log('\n=== 3. has a reminder actually gone out? ===');
await count('whatsapp_queue rows today', 'whatsapp_queue', `sent_at=gte.${new Date(Date.now() - 86400000).toISOString()}`);
const sent = await q('whatsapp_queue, recent sends', 'whatsapp_queue?select=*&order=created_at.desc&limit=10');
if (sent.json && Array.isArray(sent.json)) {
  for (const r of sent.json) console.log('  ', JSON.stringify(r).slice(0, 400));
}
const lm = await q('lead_messages from sierra, recent', 'lead_messages?select=*&sender=eq.sierra&order=timestamp.desc&limit=10');
if (lm.json && Array.isArray(lm.json)) {
  for (const r of lm.json) console.log('  ', JSON.stringify(r).slice(0, 400));
}
