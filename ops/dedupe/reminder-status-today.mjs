/**
 * The four questions about lead reminders, answered from the tables in one
 * bounded pass. Read-only.
 */
const BASE = (process.env.SUPABASE_URL || '').replace(/\/+$/, '');
const KEY = process.env.SUPABASE_SECRET_KEY || '';
const H = { apikey: KEY, Authorization: `Bearer ${KEY}`, Accept: 'application/json' };

// Cairo is UTC+2 in December.
const now = new Date();
const todayStart = new Date('2026-12-22T00:00:00+02:00').toISOString();
const todayEnd = new Date('2026-12-23T00:00:00+02:00').toISOString();

async function count(label, filter) {
  const res = await fetch(`${BASE}/rest/v1/followups?select=id&limit=1&${filter}`, {
    headers: { ...H, Prefer: 'count=exact' },
  });
  const n = Number((res.headers.get('content-range') || '').split('/')[1]);
  console.log(`[count] ${label}: ${res.ok ? n : 'HTTP ' + res.status}`);
  return res.ok ? n : null;
}
async function rows(path) {
  const res = await fetch(`${BASE}/rest/v1/${path}`, { headers: H });
  const t = await res.text();
  try { return JSON.parse(t); } catch { console.log('ERR', res.status, t.slice(0, 200)); return null; }
}

const DUE = 'status=in.(pending,overdue)';
console.log(`now=${now.toISOString()} todayStart=${todayStart} todayEnd=${todayEnd}`);

console.log('=== 4. due today, and how many went out ===');
await count('due now (any owner)', `${DUE}&due_at=lt.${now.toISOString()}`);
await count('due now WITH an owner', `${DUE}&due_at=lt.${now.toISOString()}&agent_id=not.is.null`);
await count('due now WITHOUT an owner', `${DUE}&due_at=lt.${now.toISOString()}&agent_id=is.null`);
await count('due today (00:00-24:00 Cairo)', `${DUE}&due_at=gte.${todayStart}&due_at=lt.${todayEnd}`);
await count('due today WITH an owner', `${DUE}&due_at=gte.${todayStart}&due_at=lt.${todayEnd}&agent_id=not.is.null`);
await count('due today WITHOUT an owner', `${DUE}&due_at=gte.${todayStart}&due_at=lt.${todayEnd}&agent_id=is.null`);
await count('stamped as reminded today', `reminder_sent_at=gte.${todayStart}&reminder_sent_at=lt.${todayEnd}`);
await count('stamped as reminded, all time', 'reminder_sent_at=not.is.null');

console.log('=== 2. the stamps themselves ===');
const stamped = await rows(`followups?select=id,lead_id,agent_id,reminder_sent_at,reminder_status,reminder_chat_id,reminder_error&reminder_sent_at=not.is.null&order=reminder_sent_at.desc&limit=40`);
if (Array.isArray(stamped)) {
  const byTime = {};
  for (const r of stamped) {
    const k = `${r.reminder_sent_at} chat ${r.reminder_chat_id} status ${r.reminder_status}`;
    byTime[k] = (byTime[k] || 0) + 1;
  }
  console.log('stamps grouped:', JSON.stringify(byTime, null, 1));
  console.log('errors on stamped rows:', JSON.stringify(stamped.filter((r) => r.reminder_error).map((r) => r.reminder_error)));
  console.log('one row, verbatim:', JSON.stringify(stamped[0]));
}

console.log('=== 1. the send path message ids ===');
const acts = await rows(`activities?select=id,type,description,created_at&type=eq.lead_reminders_sent&order=created_at.desc&limit=10`);
console.log('lead_reminders_sent activity rows:', JSON.stringify(acts, null, 1));

console.log('=== 3. who owns what ===');
const owners = await rows(`followups?select=agent_id&${DUE}&due_at=lt.${now.toISOString()}&agent_id=not.is.null&limit=1000`);
if (Array.isArray(owners)) {
  const byAgent = {};
  for (const r of owners) byAgent[r.agent_id] = (byAgent[r.agent_id] || 0) + 1;
  console.log('due-now timers by agent (up to 1000 read):', JSON.stringify(byAgent));
}
const prof = await rows('profiles?select=id,full_name,email,role,status&id=eq.37284816-53f2-417e-9db4-a02b16992d5d');
console.log('the advisor profile:', JSON.stringify(prof));
const leadsOwned = await fetch(`${BASE}/rest/v1/leads?select=id&limit=1&assigned_agent_id=not.is.null`, { headers: { ...H, Prefer: 'count=exact' } });
const leadsUnowned = await fetch(`${BASE}/rest/v1/leads?select=id&limit=1&assigned_agent_id=is.null`, { headers: { ...H, Prefer: 'count=exact' } });
console.log('leads with an advisor:', (leadsOwned.headers.get('content-range') || '').split('/')[1], 'without:', (leadsUnowned.headers.get('content-range') || '').split('/')[1]);
