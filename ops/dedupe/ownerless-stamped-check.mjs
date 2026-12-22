/**
 * Did any timer on an ownerless lead get reminded, before or after the change?
 * Reads through lead_id (indexed), not through reminder_sent_at (not indexed:
 * that filter timed out at 57014).
 */
const BASE = (process.env.SUPABASE_URL || '').replace(/\/+$/, '');
const KEY = process.env.SUPABASE_SECRET_KEY || '';
const H = { apikey: KEY, Authorization: `Bearer ${KEY}`, Accept: 'application/json' };
const now = new Date().toISOString();

const unowned = await fetch(`${BASE}/rest/v1/leads?select=id&assigned_agent_id=is.null&limit=1000`, { headers: H }).then((r) => r.json());
console.log(`leads with no advisor: ${Array.isArray(unowned) ? unowned.length : JSON.stringify(unowned).slice(0, 200)}`);
const ids = (Array.isArray(unowned) ? unowned : []).map((r) => r.id);

let dueTotal = 0;
let dueStamped = 0;
const stampedRows = [];
const byStatus = {};
for (let i = 0; i < ids.length; i += 40) {
  const chunk = ids.slice(i, i + 40).map((x) => `"${x}"`).join(',');
  const r = await fetch(
    `${BASE}/rest/v1/followups?select=id,lead_id,status,due_at,reminder_sent_at,reminder_chat_id,reminder_status&lead_id=in.(${encodeURIComponent(chunk)})&status=in.(pending,overdue)&due_at=lt.${now}&limit=1000`,
    { headers: H },
  );
  const d = await r.json();
  if (!Array.isArray(d)) { console.log(`chunk ${i}: ERR ${r.status} ${JSON.stringify(d).slice(0, 160)}`); continue; }
  dueTotal += d.length;
  for (const row of d) {
    byStatus[row.status] = (byStatus[row.status] || 0) + 1;
    if (row.reminder_sent_at) { dueStamped += 1; stampedRows.push(row); }
  }
}
console.log(`timers due now on ownerless leads: ${dueTotal} (by status ${JSON.stringify(byStatus)})`);
console.log(`of those, ever stamped as reminded: ${dueStamped}`);
if (stampedRows.length) console.log('stamped ownerless rows:', JSON.stringify(stampedRows.slice(0, 10)));

const owned = await fetch(`${BASE}/rest/v1/followups?select=id&status=in.(pending,overdue)&due_at=lt.${now}&agent_id=not.is.null&limit=1`, { headers: { ...H, Prefer: 'count=exact' } });
console.log(`timers due now WITH an owner: ${(owned.headers.get('content-range') || '').split('/')[1]}`);
