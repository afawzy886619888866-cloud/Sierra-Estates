/** Last three questions: the newest real send, the conversation log, the outreach log. */
const BASE = (process.env.SUPABASE_URL || '').replace(/\/+$/, '');
const KEY = process.env.SUPABASE_SECRET_KEY || '';
const H = { apikey: KEY, Authorization: `Bearer ${KEY}`, Accept: 'application/json' };
const since = new Date(Date.now() - 7 * 86400000).toISOString();
console.log(`window start (7d): ${since}`);

async function probe(label, path) {
  const r = await fetch(`${BASE}/rest/v1/${path}`, { headers: H });
  const t = await r.text();
  if (!r.ok) { console.log(`[${label}] ERR ${r.status} ${t.slice(0, 160)}`); return null; }
  try {
    const j = JSON.parse(t);
    console.log(`[${label}] ${Array.isArray(j) ? j.length + ' row(s)' : 'object'}`);
    if (Array.isArray(j)) for (const row of j.slice(0, 5)) console.log(`  ${JSON.stringify(row).slice(0, 300)}`);
    return j;
  } catch { console.log(`[${label}] unparseable`); return null; }
}
async function cnt(label, path) {
  const r = await fetch(`${BASE}/rest/v1/${path}`, { headers: { ...H, Prefer: 'count=exact' } });
  console.log(`[count] ${label}: ${r.ok ? (r.headers.get('content-range') || '').split('/')[1] : 'ERR ' + r.status}`);
}

console.log('=== sends that carry a real sent_at ===');
await probe('sent rows WITH sent_at, newest', 'whatsapp_queue?select=id,status,sent_at,created_at,direction,recipient_phone,twilio_message_sid,purpose&status=eq.sent&sent_at=not.is.null&order=sent_at.desc&limit=5');
await cnt('sent rows with sent_at in the last 7 days', `whatsapp_queue?select=id&status=eq.sent&sent_at=gte.${since}`);
await cnt('sent rows with sent_at NULL', 'whatsapp_queue?select=id&status=eq.sent&sent_at=is.null');

console.log('=== the app conversation log ===');
await probe('whatsapp_conversations newest', 'whatsapp_conversations?select=phone_number,last_active,created_at&order=last_active.desc&limit=5');
await cnt('conversations active in the last 7 days', `whatsapp_conversations?select=phone_number&last_active=gte.${since}`);

console.log('=== the outreach runner log ===');
await probe('owner_outreach_log newest', 'owner_outreach_log?select=id,phone,dry_run,sent_at,created_at,direction&order=created_at.desc&limit=5');
await cnt('outreach rows with dry_run=false in the last 7 days', `owner_outreach_log?select=id&dry_run=eq.false&created_at=gte.${since}`);
