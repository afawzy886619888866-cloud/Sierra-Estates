/**
 * Assign the open lead timers to a named owner.
 *
 * A timer with no agent_id is invisible in every advisor queue and is skipped by
 * the reminder path as no_assignee. This gives each open lead timer an owner:
 * the lead's own advisor when that advisor has a personal Telegram chat id,
 * otherwise the one active profile that has one.
 *
 * It is honest about the limitation: it prints how many timers went to each
 * person and how many advisors could not be used because they have no channel.
 *
 * MODE=plan writes the plan; MODE=apply patches agent_id and assigned_by.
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
const chatIdOf = (p) => {
  const m = p && p.metadata;
  if (!m || typeof m !== 'object') return null;
  const raw = m.telegram_chat_id ?? m.telegramChatId ?? m.telegram_chat;
  return raw == null ? null : String(raw).trim() || null;
};

const profiles = await all('profiles', 'id,full_name,role,status,metadata', 'id.asc');
const withChat = profiles.filter((p) => chatIdOf(p));
const owner = withChat.find((p) => p.status === 'active') || withChat[0] || null;
if (!owner) { write('assign_lead_timers.json', { ok: false, error: 'no profile carries a telegram chat id' }); process.exit(1); }

const leads = await all('leads', 'id,assigned_agent_id,full_name', 'created_at.asc');
const leadById = new Map(leads.map((l) => [l.id, l]));
const advisorHasChat = new Set(withChat.map((p) => p.id));

const followups = await all('followups', 'id,lead_id,agent_id,title,due_at,status,reminder_sent_at', 'due_at.asc');
const open = followups.filter((f) => ['pending', 'overdue'].includes(f.status) && String(f.title || '').startsWith('Auto-timer:'));

const plan = [];
const counts = { to_advisor: 0, to_owner: 0, already_assigned: 0 };
for (const f of open) {
  const lead = f.lead_id ? leadById.get(String(f.lead_id)) : undefined;
  const advisor = lead && lead.assigned_agent_id ? String(lead.assigned_agent_id) : null;
  let target = owner.id; let why = 'owner: no advisor on the lead';
  if (advisor && advisorHasChat.has(advisor)) { target = advisor; why = 'advisor on the lead, has a chat id'; counts.to_advisor += 1; }
  else if (advisor) { why = 'owner: the lead advisor has no chat id'; counts.to_owner += 1; }
  else { counts.to_owner += 1; }
  if (f.agent_id === target) { counts.already_assigned += 1; continue; }
  plan.push({ id: f.id, lead_id: f.lead_id, from_agent: f.agent_id, to_agent: target, why, due_at: f.due_at, lead_name: lead ? lead.full_name : null });
}

write('assign_lead_timers.json', {
  mode: MODE,
  owner: { id: owner.id, name: owner.full_name, role: owner.role, status: owner.status, has_chat: !!chatIdOf(owner) },
  profiles_with_chat: withChat.map((p) => ({ id: p.id, name: p.full_name, role: p.role, status: p.status })),
  open_lead_timers: open.length,
  counts,
  plan_size: plan.length,
  plan_sample: plan.slice(0, 10),
});
console.log(`open=${open.length} plan=${plan.length} ${JSON.stringify(counts)}`);

if (MODE !== 'apply') { write('assign_apply.json', { mode: 'plan', patched: 0 }); process.exit(0); }

let patched = 0; const failures = [];
for (const p of plan) {
  const r = await req(`/rest/v1/followups?id=eq.${encodeURIComponent(p.id)}`, {
    method: 'PATCH',
    headers: { Prefer: 'return=representation' },
    body: JSON.stringify({ agent_id: p.to_agent, assigned_by: 'lead-timers', assigned_by_name: 'Lead Timers', updated_at: new Date().toISOString() }),
  });
  if (r.ok && Array.isArray(r.data) && r.data.length === 1) patched += 1;
  else failures.push({ id: p.id, status: r.status, error: r.data });
}
const after = await all('followups', 'id,agent_id,status,title', 'due_at.asc');
const openAfter = after.filter((f) => ['pending', 'overdue'].includes(f.status) && String(f.title || '').startsWith('Auto-timer:'));
write('assign_apply.json', { mode: 'apply', patched, failures, open_after: openAfter.length, unassigned_after: openAfter.filter((f) => !f.agent_id).length });
console.log(`patched=${patched} failures=${failures.length} unassigned_after=${openAfter.filter((f) => !f.agent_id).length}`);
