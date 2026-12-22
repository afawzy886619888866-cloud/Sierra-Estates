/**
 * The leads cleanup — plan only. Names every row that would go, and why.
 *
 * The rule is the boundary agreed on 2026-12-22 (evidence the system wrote, not
 * a guess at a name):
 *   P1  source begins i<six digits>      the harness stamped its own run id
 *   P2  an injection payload in the name (narrow: "or 1=1", --, $$, ::text, %00, <script, union select)
 *   P3  the harness naming convention    name begins i<six digits>
 *   P4  a phone that is one repeated digit
 *
 * A row is DELETED only when it matches one of those. Everything else is HELD
 * and named with its reason:
 *   session-no-number   the "phone" is a GATEWAY:/TELEGRAM: session id
 *   no-phone            no phone and no other signal
 *   ambiguous           matches a probe shape but is really bad data (a username in the phone field)
 *
 * This run writes nothing. It records, for every row it proposes to delete, how
 * many followup rows hang off it, because deleting a lead may take its timers
 * with it (or refuse to move) and that must be known before the delete runs.
 */
import fs from 'node:fs';
import path from 'node:path';
const BASE = (process.env.SUPABASE_URL || '').replace(/\/+$/, '');
const KEY = process.env.SUPABASE_SECRET_KEY || '';
const OUT = process.env.DEDUPE_OUT || 'dedupe-out';
const MODE = (process.env.WHAT || 'plan').trim();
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
const HS = /^i\d{6}/i;
const PAY = /\bor\s+1\s*=\s*1\b|\band\s+1\s*=\s*1\b|--|\$\$|::text|%00|<script|\bunion\s+select\b/i;
const SP = /^(gateway|telegram|wa|web):/i;
const phoneKind = (p) => {
  const s = String(p || '').trim();
  if (!s) return 'empty';
  if (SP.test(s)) return 'session';
  const dg = s.replace(/[^\d]/g, '');
  if (!dg) return 'not-a-number';
  if (new Set(dg).size === 1) return 'placeholder';
  if (/^01[0125]\d{8}$/.test(dg)) return 'eg-mobile';
  if (dg.length >= 10) return 'intl';
  return 'short';
};

const leads = await all('leads', 'id,full_name,phone,source,channel,origin_channel,created_at,archived,assigned_agent_id,contacted_at,summary_notes', 'created_at.asc');
const followups = await all('followups', 'id,lead_id,title,status', 'created_at.asc');
const messages = await all('lead_messages', 'id,lead_id', 'created_at.asc');
const fuByLead = new Map();
for (const f of followups) fuByLead.set(String(f.lead_id), (fuByLead.get(String(f.lead_id)) || 0) + 1);
const msgByLead = new Map();
for (const m of messages) msgByLead.set(String(m.lead_id), (msgByLead.get(String(m.lead_id)) || 0) + 1);

const verdict = (l) => {
  const name = String(l.full_name || '');
  const source = String(l.source || '');
  const reasons = [];
  if (HS.test(source)) reasons.push(`harness source ${source}`);
  if (HS.test(name)) reasons.push('harness name');
  if (PAY.test(name)) reasons.push('injection payload in name');
  const pk = phoneKind(l.phone);
  if (pk === 'placeholder') reasons.push('placeholder phone');
  if (reasons.length) {
    // A phone field holding a username is bad data, not a probe.
    if (pk === 'not-a-number') return { verdict: 'ambiguous', reasons: [...reasons, 'phone is not a number'] };
    return { verdict: 'probe', reasons };
  }
  if (pk === 'session') return { verdict: 'session', reasons: [`phone is a ${String(l.phone).split(':')[0]} session id`] };
  if (pk === 'empty' || pk === 'short') return { verdict: 'no-phone', reasons: [`phone ${pk}`] };
  return { verdict: 'customer', reasons: [pk] };
};

const deleteList = [];
const holdList = [];
const customers = [];
for (const l of leads) {
  const v = verdict(l);
  const row = {
    id: l.id, name: l.full_name, phone: l.phone, source: l.source, origin_channel: l.origin_channel,
    created_at: l.created_at, archived: l.archived, assigned: !!l.assigned_agent_id,
    followups: fuByLead.get(String(l.id)) || 0, messages: msgByLead.get(String(l.id)) || 0,
    why: v.reasons,
  };
  if (v.verdict === 'probe') deleteList.push(row);
  else if (v.verdict === 'customer') customers.push(row);
  else holdList.push({ ...row, hold: v.verdict });
}

write('leads_cleanup_plan.json', {
  generated_at: new Date().toISOString(),
  rule: 'delete only a row that matches a probe signature the system itself wrote (harness source id, harness name, injection payload, single-digit phone). Everything else is held and named with its reason.',
  totals: {
    leads: leads.length,
    proposed_delete: deleteList.length,
    held: holdList.length,
    customers: customers.length,
    followups_owned_by_proposed_deletes: deleteList.reduce((n, r) => n + r.followups, 0),
    messages_owned_by_proposed_deletes: deleteList.reduce((n, r) => n + r.messages, 0),
  },
  delete_list: deleteList,
  hold_list: holdList,
});
console.log(`leads=${leads.length} delete=${deleteList.length} hold=${holdList.length} customers=${customers.length} timers_on_deletes=${deleteList.reduce((n, r) => n + r.followups, 0)}`);

if (MODE !== 'apply') { write('leads_cleanup_result.json', { mode: 'plan', deleted: 0 }); process.exit(0); }

// APPLY: delete one row first and measure what happens to its followups, then
// the rest. If the first delete takes timers with it, stop: that is a decision
// for a human, not a side effect of a cleanup.
const results = [];
const ordered = [...deleteList].sort((a, b) => a.followups - b.followups);
for (let i = 0; i < ordered.length; i++) {
  const r = ordered[i];
  const before = await fetch(`${BASE}/rest/v1/followups?select=id&lead_id=eq.${encodeURIComponent(r.id)}&limit=1`, {
    headers: { apikey: KEY, Authorization: `Bearer ${KEY}`, Prefer: 'count=exact', 'Range-Unit': 'items', Range: '0-0' },
  }).then((x) => Number(String(x.headers.get('content-range') || '*/0').split('/')[1]));
  const del = await fetch(`${BASE}/rest/v1/leads?id=eq.${encodeURIComponent(r.id)}`, {
    method: 'DELETE',
    headers: { apikey: KEY, Authorization: `Bearer ${KEY}`, Accept: 'application/json', Prefer: 'return=representation' },
  });
  const body = await del.json().catch(() => null);
  const removed = Array.isArray(body) ? body.length : 0;
  const after = await fetch(`${BASE}/rest/v1/followups?select=id&lead_id=eq.${encodeURIComponent(r.id)}&limit=1`, {
    headers: { apikey: KEY, Authorization: `Bearer ${KEY}`, Prefer: 'count=exact', 'Range-Unit': 'items', Range: '0-0' },
  }).then((x) => Number(String(x.headers.get('content-range') || '*/0').split('/')[1]));
  results.push({ id: r.id, name: r.name, removed, followups_before: before, followups_after: after, status: del.status });
  if (i === 0 && before > 0 && after < before) {
    write('leads_cleanup_result.json', {
      mode: 'apply', stopped_after_first: true,
      why: 'deleting a lead took its followups with it; that is a decision, not a cleanup',
      first: results[0], results,
    });
    console.log('STOPPED: the first delete cascaded into followups');
    process.exit(0);
  }
}
const remaining = await fetch(`${BASE}/rest/v1/leads?select=id&limit=1`, {
  headers: { apikey: KEY, Authorization: `Bearer ${KEY}`, Prefer: 'count=exact', 'Range-Unit': 'items', Range: '0-0' },
}).then((x) => Number(String(x.headers.get('content-range') || '*/0').split('/')[1]));
write('leads_cleanup_result.json', { mode: 'apply', deleted: results.filter((r) => r.removed === 1).length, leads_remaining: remaining, results });
console.log(`deleted=${results.filter((r) => r.removed === 1).length} leads_remaining=${remaining}`);
