/** Leads nobody owns: how many, how old, and how many already have an open timer. */
import fs from 'node:fs';
import path from 'node:path';
const BASE = (process.env.SUPABASE_URL || '').replace(/\/+$/, '');
const KEY = process.env.SUPABASE_SECRET_KEY || '';
const OUT = process.env.DEDUPE_OUT || 'dedupe-out';
fs.mkdirSync(OUT, { recursive: true });
const write = (n, o) => { fs.writeFileSync(path.join(OUT, n), JSON.stringify(o, null, 2)); console.log(`wrote ${n}`); };
async function all(table, select, order) {
  const out = [];
  for (let off = 0; ; off += 1000) {
    const res = await fetch(`${BASE}/rest/v1/${table}?select=${select}&order=${order}&limit=1000&offset=${off}`, {
      headers: { apikey: KEY, Authorization: `Bearer ${KEY}`, Accept: 'application/json' },
    });
    const d = await res.json();
    if (!Array.isArray(d)) throw new Error(`${table}: ${JSON.stringify(d).slice(0, 200)}`);
    out.push(...d);
    if (d.length < 1000) return out;
  }
}
const now = new Date();
const leads = await all('leads', 'id,full_name,phone,assigned_agent_id,created_at,status,stage,archived,contacted_at', 'created_at.asc');
const live = leads.filter((l) => l.archived !== true);
const unowned = live.filter((l) => !l.assigned_agent_id);
const ageDays = (l) => Math.floor((now - new Date(l.created_at)) / 86400000);
const bucket = (d) => (d <= 1 ? '0-1 day' : d <= 7 ? '2-7 days' : d <= 30 ? '8-30 days' : d <= 90 ? '31-90 days' : 'over 90 days');
const buckets = {};
for (const l of unowned) buckets[bucket(ageDays(l))] = (buckets[bucket(ageDays(l))] || 0) + 1;
const followups = await all('followups', 'id,lead_id,status,title', 'due_at.asc');
const openTimers = new Set(followups.filter((f) => ['pending', 'overdue'].includes(f.status)).map((f) => String(f.lead_id)));
write('unowned_leads.json', {
  leads_total: leads.length,
  live_leads: live.length,
  unowned_leads: unowned.length,
  unowned_with_open_timer: unowned.filter((l) => openTimers.has(String(l.id))).length,
  unowned_never_contacted: unowned.filter((l) => !l.contacted_at).length,
  age_spread: buckets,
  oldest_five: unowned.slice(0, 5).map((l) => ({ id: l.id, name: l.full_name, created_at: l.created_at, status: l.status, stage: l.stage })),
});
console.log(`unowned=${unowned.length} of ${live.length}`);
