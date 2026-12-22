/**
 * Duplicate leads — archive, never delete.
 *
 * RULE (approved 22 Dec): two lead rows are the same person when their phone
 * numbers are the same after normalisation to the Egyptian national form, AND
 * the names match, OR one of the two names is empty. The oldest row is kept.
 * Every later row in the group is archived (archived = true), never deleted, so
 * its messages, timers and notes stay attached to a row that still exists.
 *
 * HELD, not archived: a duplicate that carries its own followups or messages is
 * reported instead of archived. Merging two conversations is a separate job;
 * hiding one behind an archive flag is not the same as merging it.
 *
 * MODE=plan writes the plan; MODE=apply archives and writes before/after counts.
 */
import fs from 'node:fs';
import path from 'node:path';

const BASE = (process.env.SUPABASE_URL || '').replace(/\/+$/, '');
const KEY = process.env.SUPABASE_SECRET_KEY || '';
const OUT = process.env.DEDUPE_OUT || 'dedupe-out';
const MODE = (process.env.WHAT || 'plan').trim();
fs.mkdirSync(OUT, { recursive: true });
const write = (n, o) => { fs.writeFileSync(path.join(OUT, n), JSON.stringify(o, null, 2)); console.log(`wrote ${n}`); };

async function req(p, init = {}) {
  const res = await fetch(`${BASE}${p}`, {
    ...init,
    headers: { apikey: KEY, Authorization: `Bearer ${KEY}`, Accept: 'application/json', 'Content-Type': 'application/json', ...(init.headers || {}) },
  });
  const t = await res.text(); let d = null; try { d = t ? JSON.parse(t) : null; } catch { d = t; }
  return { ok: res.ok, status: res.status, data: d };
}
async function all(table, select, order, extra = '') {
  const out = [];
  for (let off = 0; ; off += 1000) {
    const r = await req(`/rest/v1/${table}?select=${select}&order=${order}&limit=1000&offset=${off}${extra}`);
    if (!r.ok) throw new Error(`${table}: ${r.status} ${JSON.stringify(r.data).slice(0, 300)}`);
    out.push(...r.data);
    if (r.data.length < 1000) return out;
  }
}
const normPhone = (v) => {
  let d = String(v == null ? '' : v).replace(/[^0-9]/g, '');
  if (d.length === 13 && d.startsWith('20')) d = d.slice(2);
  else if (d.length === 12 && d.startsWith('20')) d = d.slice(2);
  if (d.length === 11 && d.startsWith('01')) return d;
  if (d.length === 10 && d.startsWith('1')) return '0' + d;
  return d;
};
const normName = (v) => String(v == null ? '' : v).trim().toLowerCase().replace(/\s+/g, ' ');

const leads = await all('leads', 'id,full_name,phone,whatsapp,email,status,stage,archived,assigned_agent_id,created_at,interaction_count,contacted_at', 'created_at.asc');
const followups = await all('followups', 'id,lead_id', 'created_at.asc');
const messages = await all('lead_messages', 'id,lead_id', 'created_at.asc');
const hasWork = new Set();
for (const f of followups) if (f.lead_id) hasWork.add(String(f.lead_id));
for (const m of messages) if (m.lead_id) hasWork.add(String(m.lead_id));

const groups = new Map();
for (const l of leads) {
  const k = normPhone(l.phone || l.whatsapp || '');
  if (!k) continue;
  if (!groups.has(k)) groups.set(k, []);
  groups.get(k).push(l);
}

const toArchive = [];
const held = [];
const differentPerson = [];
const sample = [];
for (const [phone, members] of groups) {
  if (members.length < 2) continue;
  const sorted = [...members].sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
  const keep = sorted[0];
  for (const m of sorted.slice(1)) {
    if (m.archived === true) continue;
    const sameName = normName(m.full_name) === normName(keep.full_name);
    const oneEmpty = !normName(m.full_name) || !normName(keep.full_name);
    if (!sameName && !oneEmpty) { differentPerson.push({ phone, keep_id: keep.id, keep_name: keep.full_name, row_id: m.id, row_name: m.full_name }); continue; }
    const rec = { phone, keep_id: keep.id, keep_name: keep.full_name, keep_created: keep.created_at, archive_id: m.id, archive_name: m.full_name, archive_created: m.created_at, same_name: sameName, one_empty: oneEmpty, has_work: hasWork.has(String(m.id)) };
    if (sample.length < 10) sample.push(rec);
    if (rec.has_work) { held.push(rec); continue; }
    toArchive.push(rec);
  }
}

const before = { total: leads.length, archived: leads.filter((l) => l.archived === true).length, live: leads.filter((l) => l.archived !== true).length };

write('plan_leads.json', {
  generated_at: new Date().toISOString(),
  rule: 'same phone after normalisation (Egyptian national form) AND (same name OR one name empty); the oldest row is kept, later rows are archived, never deleted. A duplicate that already has its own followups or messages is held, not archived.',
  before,
  duplicate_groups: [...groups.values()].filter((v) => v.length > 1).length,
  to_archive: toArchive.length,
  held_with_own_history: held.length,
  different_person_same_phone: differentPerson.length,
  sample_ten: sample,
  archive_list: toArchive,
  held_list: held,
  different_person_list: differentPerson.slice(0, 50),
});
console.log(`before=${JSON.stringify(before)} to_archive=${toArchive.length} held=${held.length} different=${differentPerson.length}`);

if (MODE !== 'apply') { write('apply_leads.json', { mode: 'plan', archived: 0 }); process.exit(0); }

let archived = 0;
const failures = [];
for (const rec of toArchive) {
  const r = await req(`/rest/v1/leads?id=eq.${encodeURIComponent(rec.archive_id)}`, {
    method: 'PATCH',
    headers: { Prefer: 'return=representation' },
    body: JSON.stringify({ archived: true, updated_at: new Date().toISOString() }),
  });
  if (r.ok && Array.isArray(r.data) && r.data.length === 1) archived += 1;
  else failures.push({ id: rec.archive_id, status: r.status, error: r.data });
}

const afterRows = await all('leads', 'id,archived', 'created_at.asc');
const after = { total: afterRows.length, archived: afterRows.filter((l) => l.archived === true).length, live: afterRows.filter((l) => l.archived !== true).length };
write('apply_leads.json', { mode: 'apply', before, after, archived_this_run: archived, failures, sample_ten: sample });
console.log(`archived=${archived} after=${JSON.stringify(after)} failures=${failures.length}`);
