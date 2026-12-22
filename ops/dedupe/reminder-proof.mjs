/** The activity rows that carry Telegram's own message ids for lead reminders. */
const BASE = (process.env.SUPABASE_URL || '').replace(/\/+$/, '');
const KEY = process.env.SUPABASE_SECRET_KEY || '';
const H = { apikey: KEY, Authorization: `Bearer ${KEY}`, Accept: 'application/json' };
const res = await fetch(`${BASE}/rest/v1/activities?select=id,type,actor_name,description,created_at&type=eq.lead_reminders_sent&order=created_at.desc&limit=10`, { headers: H });
console.log(`activities HTTP ${res.status}`);
const rows = await res.json();
if (Array.isArray(rows)) {
  console.log(`rows: ${rows.length}`);
  for (const r of rows) console.log(JSON.stringify(r));
} else console.log(JSON.stringify(rows).slice(0, 300));
