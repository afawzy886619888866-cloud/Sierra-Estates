/**
 * Did the 13:25 run send anything about a timer whose lead has no advisor?
 * Read-only. Also re-reads the brief line's inputs.
 */
const BASE = (process.env.SUPABASE_URL || '').replace(/\/+$/, '');
const KEY = process.env.SUPABASE_SECRET_KEY || '';
const H = { apikey: KEY, Authorization: `Bearer ${KEY}`, Accept: 'application/json' };

// The lead-timers cron fires at :25 past every third hour, in UTC.
// 12:00Z is a safe floor for the 12:25Z run (14:25 Cairo).
const since = '2026-12-22T12:00:00+00:00';
const stamped = await fetch(`${BASE}/rest/v1/followups?select=id,lead_id,agent_id,reminder_sent_at,reminder_chat_id,reminder_status&reminder_sent_at=gte.${encodeURIComponent(since)}&order=reminder_sent_at.desc&limit=200`, { headers: H }).then((r) => r.json());
console.log(`timers stamped since ${since}: ${Array.isArray(stamped) ? stamped.length : 'ERROR ' + JSON.stringify(stamped).slice(0, 200)}`);
if (Array.isArray(stamped) && stamped.length) {
  const leadIds = [...new Set(stamped.map((r) => r.lead_id).filter(Boolean))];
  let unowned = 0;
  for (let i = 0; i < leadIds.length; i += 40) {
    const chunk = leadIds.slice(i, i + 40).map((x) => `"${x}"`).join(',');
    const leads = await fetch(`${BASE}/rest/v1/leads?select=id,assigned_agent_id&id=in.(${encodeURIComponent(chunk)})`, { headers: H }).then((r) => r.json());
    if (Array.isArray(leads)) unowned += leads.filter((l) => !l.assigned_agent_id).length;
  }
  console.log(`distinct leads behind those stamps: ${leadIds.length}; of them with NO advisor: ${unowned}`);
  console.log('sample:', JSON.stringify(stamped.slice(0, 3)));
}

const act = await fetch(`${BASE}/rest/v1/activities?select=id,type,description,created_at&type=eq.lead_reminders_sent&order=created_at.desc&limit=3`, { headers: H }).then((r) => r.json());
console.log('newest reminder activity rows:', Array.isArray(act) ? JSON.stringify(act) : JSON.stringify(act).slice(0, 200));

const all = await fetch(`${BASE}/rest/v1/followups?select=id&limit=1`, { headers: { ...H, Prefer: 'count=exact' } });
console.log('timers total:', (all.headers.get('content-range') || '').split('/')[1]);
