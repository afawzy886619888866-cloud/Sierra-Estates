/** Two reminders to the same lead inside two hours? Read-only, bounded. */
const BASE = (process.env.SUPABASE_URL || '').replace(/\/+$/, '');
const KEY = process.env.SUPABASE_SECRET_KEY || '';
const H = { apikey: KEY, Authorization: `Bearer ${KEY}`, Accept: 'application/json' };

async function all(path) {
  const out = [];
  for (let off = 0; ; off += 1000) {
    const r = await fetch(`${BASE}/rest/v1/${path}&limit=1000&offset=${off}`, { headers: H });
    const d = await r.json();
    if (!Array.isArray(d)) { console.log('ERR', r.status, JSON.stringify(d).slice(0, 200)); return out; }
    out.push(...d);
    if (d.length < 1000) return out;
  }
}

const now = Date.now();
const d7 = new Date(now - 7 * 86400000).toISOString();
const d48 = new Date(now - 2 * 86400000).toISOString();

const stamps = await all('followups?select=id,lead_id,reminder_sent_at,reminder_chat_id,agent_id&reminder_sent_at=not.is.null&order=reminder_sent_at.asc');
console.log(`filter: followups?reminder_sent_at=not.is.null -> ${stamps.length} stamped row(s)`);
const acts = await all('activities?select=id,description,created_at&type=eq.lead_reminders_sent&order=created_at.asc');
console.log(`filter: activities?type=eq.lead_reminders_sent -> ${acts.length} row(s)`);

function pairs(rows, sinceIso) {
  const byLead = new Map();
  for (const r of rows) {
    if (!r.reminder_sent_at || r.reminder_sent_at < sinceIso || !r.lead_id) continue;
    if (!byLead.has(r.lead_id)) byLead.set(r.lead_id, []);
    byLead.get(r.lead_id).push(r);
  }
  const hits = [];
  for (const [lead, list] of byLead) {
    list.sort((a, b) => a.reminder_sent_at.localeCompare(b.reminder_sent_at));
    for (let i = 1; i < list.length; i += 1) {
      const gapMin = (Date.parse(list[i].reminder_sent_at) - Date.parse(list[i - 1].reminder_sent_at)) / 60000;
      if (gapMin <= 120) hits.push({ lead, a: list[i - 1], b: list[i], gap_minutes: Math.round(gapMin) });
    }
  }
  return { leads: byLead.size, hits };
}

for (const [label, since] of [['last 7 days', d7], ['last 48 hours', d48]]) {
  const res = pairs(stamps, since);
  console.log(`${label}: distinct leads stamped ${res.leads}; leads with two stamps within 2h: ${res.hits.length}`);
  for (const h of res.hits) {
    console.log(`  HIT ${JSON.stringify({ lead: h.lead, first: h.a.reminder_sent_at, second: h.b.reminder_sent_at, gap_minutes: h.gap_minutes, rows: [h.a.id, h.b.id], chat: h.a.reminder_chat_id })}`);
  }
}
console.log('activity rows:', JSON.stringify(acts.map((a) => ({ id: a.id, at: a.created_at, d: a.description.slice(0, 120) }))));
