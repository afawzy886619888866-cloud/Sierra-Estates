/** Duplicate work — second read-only probe. One run answers every open question. */
import fs from 'node:fs';
import path from 'node:path';

const BASE = (process.env.SUPABASE_URL || '').replace(/\/+$/, '');
const KEY = process.env.SUPABASE_SECRET_KEY || '';
const OUT = process.env.DEDUPE_OUT || 'dedupe-out';
fs.mkdirSync(OUT, { recursive: true });
const write = (n, o) => { fs.writeFileSync(path.join(OUT, n), JSON.stringify(o, null, 2)); console.log(`wrote ${n}`); };

async function req(p, headers = {}) {
  const res = await fetch(`${BASE}${p}`, { headers: { apikey: KEY, Authorization: `Bearer ${KEY}`, Accept: 'application/json', ...headers } });
  const t = await res.text();
  let d = null; try { d = t ? JSON.parse(t) : null; } catch { d = t; }
  return { ok: res.ok, status: res.status, data: d, range: res.headers.get('content-range') };
}
async function rows(table, q = '') {
  const out = []; const PAGE = 1000;
  for (let off = 0; ; off += PAGE) {
    const r = await req(`/rest/v1/${table}?${q}${q ? '&' : ''}limit=${PAGE}&offset=${off}`);
    if (!r.ok) return { ok: false, status: r.status, error: r.data, rows: out };
    out.push(...(Array.isArray(r.data) ? r.data : []));
    if (!Array.isArray(r.data) || r.data.length < PAGE) return { ok: true, rows: out };
  }
}
async function count(table, filter = '') {
  const qs = ['select=id', filter, 'limit=1'].filter(Boolean).join('&');
  const r = await req(`/rest/v1/${table}?${qs}`, { Prefer: 'count=exact', 'Range-Unit': 'items', Range: '0-0' });
  const total = r.range ? String(r.range).split('/')[1] : null;
  return { ok: r.ok, count: total == null ? null : Number(total), status: r.status, error: r.ok ? null : r.data };
}
const digits = (v) => { let s = String(v == null ? '' : v).replace(/[^\d+]/g, ''); if (s.startsWith('+20')) s = '0' + s.slice(3); else if (s.startsWith('0020')) s = '0' + s.slice(4); else if (s.startsWith('20') && s.length === 12) s = '0' + s.slice(2); return s.replace(/\D/g, ''); };
const nm = (v) => String(v == null ? '' : v).trim().toLowerCase().replace(/\s+/g, ' ');

// 1. listings shape
const L = { host: BASE.replace(/^https?:\/\//, '') };
L.total = await count('listings');
L.max_created = await rows('listings', 'select=created_at&order=created_at.desc&limit=1');
L.today = await count('listings', 'created_at=gte.2026-12-21T22:00:00Z');
L.h24 = await count('listings', 'created_at=gte.2026-12-21T09:00:00Z');
L.newest = await rows('listings', 'select=id,code,created_at,compound,price,area_sqm,owner_phone,sync_source,source_channel,source_tier,status,publish_status,title&order=created_at.desc&limit=8');
write('q_listings_shape.json', L);

// 2. the dedupe machinery that already exists
write('q_duplicate_listing_groups.json', await rows('duplicate_listing_groups', 'select=*&limit=200'));

// 3. followups composition
const F = {};
F.total = await count('followups');
F.autotimer = await count('followups', 'title=like.Auto-timer:*');
F.not_autotimer = await count('followups', 'title=not.like.Auto-timer:*');
F.autotimer_agent_null = await count('followups', 'title=like.Auto-timer:*,agent_id=is.null');
F.autotimer_open = await count('followups', 'title=like.Auto-timer:*,status=in.(pending,in_progress,overdue)');
F.open_any = await count('followups', 'status=in.(pending,in_progress,overdue)');
F.open_agent_null = await count('followups', 'status=in.(pending,in_progress,overdue),agent_id=is.null');
const at = await rows('followups', 'select=id,lead_id,agent_id,status,due_at,created_at,reminder_sent_at,reminder_status&title=like.Auto-timer:*&order=created_at.asc');
F.autotimer_rows = at.ok ? at.rows.length : { error: at.error };
if (at.ok) {
  const byLead = new Map();
  for (const r of at.rows) byLead.set(String(r.lead_id), (byLead.get(String(r.lead_id)) || 0) + 1);
  const openByLead = new Map();
  for (const r of at.rows) if (['pending', 'in_progress', 'overdue'].includes(r.status)) openByLead.set(String(r.lead_id), (openByLead.get(String(r.lead_id)) || 0) + 1);
  F.distinct_leads_with_autotimer = byLead.size;
  F.leads_with_more_than_one_autotimer = [...byLead.values()].filter((n) => n > 1).length;
  F.surplus_rows_if_one_per_lead = at.rows.length - byLead.size;
  F.distinct_leads_with_open_autotimer = openByLead.size;
  F.open_rows = at.rows.filter((r) => ['pending', 'in_progress', 'overdue'].includes(r.status)).length;
  F.oldest = at.rows.slice(0, 3);
  F.newest = at.rows.slice(-3);
}
write('q_followups.json', F);

// 4. leads duplicates by phone
const ld = await rows('leads', 'select=id,full_name,phone,whatsapp,email,channel,source,status,stage,archived,assigned_agent_id,created_at,updated_at,external_message_id&order=created_at.asc');
const G = { ok: ld.ok, total: ld.ok ? ld.rows.length : null, error: ld.ok ? null : ld.error };
if (ld.ok) {
  const groups = new Map();
  for (const r of ld.rows) {
    const k = digits(r.phone || r.whatsapp || '');
    if (!k) continue;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(r);
  }
  const dup = [...groups.entries()].filter(([, v]) => v.length > 1);
  G.distinct_phones = groups.size;
  G.rows_with_phone = [...groups.values()].reduce((n, v) => n + v.length, 0);
  G.rows_without_phone = ld.rows.length - G.rows_with_phone;
  G.duplicate_phone_groups = dup.length;
  G.surplus_rows = dup.reduce((n, [, v]) => n + v.length - 1, 0);
  G.top_groups = dup.sort((a, b) => b[1].length - a[1].length).slice(0, 5).map(([k, v]) => ({ phone: k, n: v.length, ids: v.slice(0, 4).map((r) => r.id), names: v.slice(0, 4).map((r) => r.full_name) }));
  // name-based view for the same rows
  const nameGroups = new Map();
  for (const r of ld.rows) { const k = nm(r.full_name); if (!k) continue; if (!nameGroups.has(k)) nameGroups.set(k, []); nameGroups.get(k).push(r); }
  G.distinct_names = nameGroups.size;
  G.name_groups_with_more_than_one = [...nameGroups.values()].filter((v) => v.length > 1).length;
}
write('q_leads.json', G);

// 5. staff channels
const pf = await rows('profiles', 'select=id,full_name,role,email,phone,metadata,status&limit=100');
write('q_profiles.json', pf.ok ? { ok: true, rows: pf.rows.map((p) => ({ id: p.id, name: p.full_name, role: p.role, status: p.status, chat_id: p.metadata && (p.metadata.telegram_chat_id || p.metadata.telegramChatId) ? 'present' : 'none' })) } : pf);
