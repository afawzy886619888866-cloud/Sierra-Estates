/**
 * Customer or probe? The evidence pass.
 *
 * Dumps every column of the unowned leads plus the facts that separate a real
 * person from our own test traffic:
 *   · the phone, and whether it is a real number or a placeholder
 *   · the channel/source/via/origin_channel it arrived through
 *   · external_message_id (TELEGRAM:<id>, GATEWAY:<id>, WA:<id>) — a real
 *     transport id is a real session
 *   · how many messages the row has in lead_messages, and whether any came
 *     from the person rather than from us
 *   · how many followups hang off it
 *   · the exact creation second, because a probe run creates a cluster of rows
 *     within the same second
 *
 * Read only.
 */
import fs from 'node:fs';
import path from 'node:path';
const BASE = (process.env.SUPABASE_URL || '').replace(/\/+$/, '');
const KEY = process.env.SUPABASE_SECRET_KEY || '';
const OUT = process.env.DEDUPE_OUT || 'dedupe-out';
fs.mkdirSync(OUT, { recursive: true });
const write = (n, o) => { fs.writeFileSync(path.join(OUT, n), JSON.stringify(o, null, 2)); console.log(`wrote ${n}`); };
async function all(table, select, order, extra = '') {
  const out = [];
  for (let off = 0; ; off += 1000) {
    const res = await fetch(`${BASE}/rest/v1/${table}?select=${select}&order=${order}&limit=1000&offset=${off}${extra}`, {
      headers: { apikey: KEY, Authorization: `Bearer ${KEY}`, Accept: 'application/json' },
    });
    const d = await res.json();
    if (!Array.isArray(d)) throw new Error(`${table}: ${JSON.stringify(d).slice(0, 200)}`);
    out.push(...d);
    if (d.length < 1000) return out;
  }
}
const now = new Date();
const leads = await all('leads', '*', 'created_at.asc');
const messages = await all('lead_messages', 'id,lead_id,sender,platform,created_at', 'created_at.asc');
const followups = await all('followups', 'id,lead_id,status,title', 'created_at.asc');

const msgByLead = new Map();
for (const m of messages) {
  const k = String(m.lead_id);
  if (!msgByLead.has(k)) msgByLead.set(k, { total: 0, inbound: 0, outbound: 0, platforms: new Set() });
  const e = msgByLead.get(k);
  e.total += 1;
  const s = String(m.sender || '').toLowerCase();
  if (s.includes('user') || s.includes('lead') || s.includes('customer') || s === 'in') e.inbound += 1; else e.outbound += 1;
  if (m.platform) e.platforms.add(String(m.platform));
}
const fuByLead = new Map();
for (const f of followups) fuByLead.set(String(f.lead_id), (fuByLead.get(String(f.lead_id)) || 0) + 1);

const rows = leads.map((l) => {
  const m = msgByLead.get(String(l.id)) || { total: 0, inbound: 0, outbound: 0, platforms: new Set() };
  return {
    id: l.id,
    name: l.full_name,
    phone: l.phone,
    whatsapp: l.whatsapp,
    email: l.email,
    channel: l.channel,
    source: l.source,
    via: l.via,
    origin_channel: l.origin_channel,
    mode: l.mode,
    lead_type: l.lead_type,
    external_message_id: l.external_message_id,
    pf_lead_id: l.pf_lead_id,
    status: l.status,
    stage: l.stage,
    assigned: l.assigned_agent_id,
    archived: l.archived,
    created_at: l.created_at,
    contacted_at: l.contacted_at,
    interaction_count: l.interaction_count,
    target_compound: l.target_compound,
    interest: l.interest,
    metadata: l.metadata,
    messages_total: m.total,
    messages_inbound: m.inbound,
    messages_outbound: m.outbound,
    message_platforms: [...m.platforms],
    followups: fuByLead.get(String(l.id)) || 0,
  };
});

// creation clusters: how many leads share the same second
const bySecond = new Map();
for (const r of rows) {
  const k = String(r.created_at).slice(0, 19);
  bySecond.set(k, (bySecond.get(k) || 0) + 1);
}
const clusters = [...bySecond.entries()].filter(([, n]) => n >= 3).sort((a, b) => b[1] - a[1]).slice(0, 20);

write('customer_or_probe.json', {
  generated_at: now.toISOString(),
  leads_total: rows.length,
  clusters_of_three_or_more_in_one_second: clusters,
  rows,
});
console.log(`rows=${rows.length} clusters=${clusters.length}`);
