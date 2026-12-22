/** The unowned leads as a call list: name, compound, status, days since arrival. */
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
const leads = await all('leads', 'id,full_name,phone,target_compound,status,stage,created_at,assigned_agent_id,archived,contacted_at,budget_max,budget_currency,interest', 'created_at.asc');
const live = leads.filter((l) => l.archived !== true && !l.assigned_agent_id);
const days = (l) => Math.floor((now - new Date(l.created_at)) / 86400000);
const row = (l) => ({
  id: l.id,
  name: l.full_name || '',
  phone: l.phone || '',
  compound: l.target_compound || '',
  status: l.status || '',
  stage: l.stage || '',
  days: days(l),
  arrived: String(l.created_at).slice(0, 10),
  budget: [l.budget_max, l.budget_currency].filter(Boolean).join(' '),
  interest: l.interest || '',
  contacted: l.contacted_at ? 'yes' : 'no',
});
const band = live.filter((l) => { const d = days(l); return d >= 31 && d <= 90; });
write('call_list.json', {
  generated_at: now.toISOString(),
  unowned_total: live.length,
  band_31_90: band.length,
  band_rows: band.map(row),
  all_unowned: live.map(row),
});
console.log(`unowned=${live.length} band=${band.length}`);
