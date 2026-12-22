/**
 * Reminder truth (read-only) plus the 91 unowned seller leads as data.
 * Column names are taken from the live schema: followups.agent_id (not
 * assigned_agent_id) and followups has no metadata column.
 */
import fs from 'node:fs';
const OUT = process.env.DEDUPE_OUT || 'dedupe-out';
fs.mkdirSync(OUT, { recursive: true });
const BASE = (process.env.SUPABASE_URL || '').replace(/\/+$/, '');
const KEY = process.env.SUPABASE_SECRET_KEY || '';
const H = { apikey: KEY, Authorization: `Bearer ${KEY}`, Accept: 'application/json' };

async function rows(label, path) {
  const res = await fetch(`${BASE}/rest/v1/${path}`, { headers: H });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* raw */ }
  if (!res.ok) { console.log(`[${label}] HTTP ${res.status} ${text.slice(0, 250)}`); return null; }
  return json;
}
async function count(label, table, filter) {
  const res = await fetch(`${BASE}/rest/v1/${table}?select=id&limit=1${filter ? '&' + filter : ''}`, {
    headers: { ...H, Prefer: 'count=exact' },
  });
  const n = Number((res.headers.get('content-range') || '').split('/')[1]);
  console.log(`[count] ${label}: ${res.ok ? n : 'HTTP ' + res.status + ' ' + (await res.text()).slice(0, 200)}`);
  return res.ok ? n : null;
}

console.log('=== 1. the timers with no owner ===');
await count('followups total', 'followups');
await count('followups with no agent', 'followups', 'agent_id=is.null');
await count('followups with an agent', 'followups', 'agent_id=not.is.null');
const orphans = await rows('unowned timers', 'followups?select=id,lead_id,title,type,status,due_at,created_at,reminder_sent_at&agent_id=is.null&limit=3000');
if (orphans) {
  const leadIds = [...new Set(orphans.map((r) => r.lead_id).filter(Boolean))];
  console.log(`  unowned timers: ${orphans.length} across ${leadIds.length} leads`);
  let ownedLeadIds = 0;
  for (let i = 0; i < leadIds.length; i += 60) {
    const chunk = leadIds.slice(i, i + 60).map((x) => `"${x}"`).join(',');
    const l = await rows('leads for those timers', `leads?select=id,assigned_agent_id,lead_type&id=in.(${encodeURIComponent(chunk)})`);
    if (Array.isArray(l)) ownedLeadIds += l.filter((r) => r.assigned_agent_id).length;
  }
  console.log(`  of those, timers whose LEAD now has an owner: ${ownedLeadIds} leads`);
  fs.writeFileSync(`${OUT}/orphan_timers.json`, JSON.stringify({ count: orphans.length, leads: leadIds.length, leads_now_owned: ownedLeadIds }, null, 2));
}

console.log('\n=== 2. reminder_sent_at ===');
await count('followups with reminder_sent_at', 'followups', 'reminder_sent_at=not.is.null');
const stamped = await rows('stamped rows', 'followups?select=id,lead_id,title,agent_id,status,due_at,reminder_sent_at,reminder_status,reminder_chat_id,reminder_error&reminder_sent_at=not.is.null&order=reminder_sent_at.desc&limit=40');
if (stamped) for (const r of stamped.slice(0, 40)) console.log('  ', JSON.stringify(r));

console.log('\n=== 3. did anything actually go out? ===');
const q = await rows('whatsapp_queue today', `whatsapp_queue?select=id,recipient_phone,status,sent_at,twilio_message_sid,error_message,purpose,lead_id,message_body&created_at=gte.${new Date(Date.now() - 36 * 3600000).toISOString()}&order=created_at.desc&limit=40`);
if (q) { console.log(`  queue rows in the last 36h: ${q.length}`); for (const r of q.slice(0, 40)) console.log('  ', JSON.stringify(r).slice(0, 350)); }
const lm = await rows('lead_messages from sierra', 'lead_messages?select=id,lead_id,sender,text,platform,timestamp&sender=eq.sierra&order=timestamp.desc&limit=20');
if (lm) { console.log(`  sierra messages: ${lm.length}`); for (const r of lm.slice(0, 20)) console.log('  ', JSON.stringify(r).slice(0, 300)); }

console.log('\n=== 4. the 91 unowned seller leads ===');
const sellers = await rows('unowned sellers', 'leads?select=id,full_name,phone,created_at,target_compound,zone,interest,mode,source,lead_type,status,summary_notes,assigned_agent_id&lead_type=in.(seller,owner)&order=created_at.asc&limit=500');
if (sellers) {
  const unowned = sellers.filter((r) => !r.assigned_agent_id);
  console.log(`  seller/owner rows: ${sellers.length}, unowned: ${unowned.length}`);
  fs.writeFileSync(`${OUT}/unowned_sellers.json`, JSON.stringify(unowned, null, 2));
  console.log('WROTE unowned_sellers.json');
}
