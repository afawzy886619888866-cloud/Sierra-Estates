/** Prove the reminder: which rows were stamped, with what chat id and when. */
import fs from 'node:fs';
import path from 'node:path';
const BASE = (process.env.SUPABASE_URL || '').replace(/\/+$/, '');
const KEY = process.env.SUPABASE_SECRET_KEY || '';
const OUT = process.env.DEDUPE_OUT || 'dedupe-out';
fs.mkdirSync(OUT, { recursive: true });
const write = (n, o) => { fs.writeFileSync(path.join(OUT, n), JSON.stringify(o, null, 2)); console.log(`wrote ${n}`); };
async function req(p, headers = {}) {
  const res = await fetch(`${BASE}${p}`, { headers: { apikey: KEY, Authorization: `Bearer ${KEY}`, Accept: 'application/json', ...headers } });
  const t = await res.text(); let d = null; try { d = t ? JSON.parse(t) : null; } catch { d = t; }
  return { ok: res.ok, status: res.status, data: d, range: res.headers.get('content-range') };
}
const count = async (table, filter = '') => {
  const qs = ['select=id', filter, 'limit=1'].filter(Boolean).join('&');
  const r = await req(`/rest/v1/${table}?${qs}`, { Prefer: 'count=exact', 'Range-Unit': 'items', Range: '0-0' });
  return { ok: r.ok, count: r.range ? Number(String(r.range).split('/')[1]) : null };
};
const stamped = await req('/rest/v1/followups?select=id,lead_id,agent_id,title,due_at,status,reminder_sent_at,reminder_status,reminder_chat_id&reminder_sent_at=not.is.null&order=reminder_sent_at.desc&limit=50');
const acts = await req('/rest/v1/activities?select=id,type,description,created_at&type=eq.lead_timers_run&order=created_at.desc&limit=5');
write('verify_reminders.json', {
  stamped_total: await count('followups', 'reminder_sent_at=not.is.null'),
  open_lead_timers: await count('followups', 'title=like.Auto-timer:*,status=in.(pending,overdue)'),
  open_unstamped: await count('followups', 'title=like.Auto-timer:*,status=in.(pending,overdue),reminder_sent_at=is.null'),
  stamped_rows: stamped.ok ? stamped.data : stamped,
  lead_timer_runs: acts.ok ? acts.data : acts,
});
console.log('done');
