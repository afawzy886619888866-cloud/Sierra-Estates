/**
 * What reached a client on WhatsApp in the last 7 days, read without a scan.
 *
 * The first attempt filtered whatsapp_queue on created_at >= now-7d and the
 * statement timed out (57014): that column is not indexed for this shape and
 * the table is 22k rows. So this reads the newest rows by index order instead
 * and reports the newest timestamp, which answers the same question: if the
 * newest row predates the window, nothing was queued inside it.
 */
const BASE = (process.env.SUPABASE_URL || '').replace(/\/+$/, '');
const KEY = process.env.SUPABASE_SECRET_KEY || '';
const H = { apikey: KEY, Authorization: `Bearer ${KEY}`, Accept: 'application/json' };
const since = new Date(Date.now() - 7 * 86400000).toISOString();
console.log(`window start (7d): ${since}`);

async function get(path, label) {
  const r = await fetch(`${BASE}/rest/v1/${path}`, { headers: H });
  const t = await r.text();
  if (!r.ok) { console.log(`[${label}] ERR ${r.status} ${t.slice(0, 200)}`); return null; }
  try { return JSON.parse(t); } catch { console.log(`[${label}] unparseable`); return null; }
}

const q = await get('whatsapp_queue?select=id,status,sent_at,created_at,direction,twilio_message_sid,purpose,recipient_phone&order=created_at.desc&limit=50', 'queue newest');
if (Array.isArray(q)) {
  console.log(`[queue] newest rows read: ${q.length}`);
  console.log(`[queue] newest created_at: ${q[0]?.created_at ?? 'none'}`);
  console.log(`[queue] oldest of those:  ${q[q.length - 1]?.created_at ?? 'none'}`);
  const inWindow = q.filter((r) => r.created_at >= since);
  console.log(`[queue] of those, created inside the window: ${inWindow.length}`);
  const tally = (rows, fn) => rows.reduce((a, r) => { const k = fn(r); a[k] = (a[k] || 0) + 1; return a; }, {});
  console.log('[queue] newest rows by status:', JSON.stringify(tally(q, (r) => r.status || 'null')));
  console.log('[queue] newest rows by direction:', JSON.stringify(tally(q, (r) => r.direction || 'null')));
  console.log('[queue] newest rows carrying a twilio_message_sid:', q.filter((r) => r.twilio_message_sid).length);
  const sent = q.filter((r) => ['sent', 'delivered', 'read'].includes(String(r.status)));
  console.log('[queue] newest rows in a sent state:', sent.length, 'newest sent_at:', sent.map((r) => r.sent_at).filter(Boolean).sort().slice(-1)[0] ?? 'none');
}

const lm = await get('lead_messages?select=id,lead_id,sender,platform,timestamp,text&order=timestamp.desc&limit=50', 'lead_messages newest');
if (Array.isArray(lm)) {
  console.log(`[lead_messages] newest rows read: ${lm.length}`);
  console.log(`[lead_messages] newest timestamp: ${lm[0]?.timestamp ?? 'none'}`);
  const tally = (rows, fn) => rows.reduce((a, r) => { const k = fn(r); a[k] = (a[k] || 0) + 1; return a; }, {});
  console.log('[lead_messages] by sender:', JSON.stringify(tally(lm, (r) => r.sender || 'null')));
  console.log('[lead_messages] by platform:', JSON.stringify(tally(lm, (r) => r.platform || 'null')));
  const inWindow = lm.filter((r) => String(r.timestamp || '') >= since);
  console.log(`[lead_messages] inside the window: ${inWindow.length}`);
  const OPENING = 'شكراً لتواصلك مع Sierra Estates';
  const approved = lm.filter((r) => String(r.text || '').includes(OPENING));
  console.log(`[lead_messages] rows containing the approved first-reply opening (newest 50): ${approved.length}`);
  if (approved.length) console.log('[lead_messages] newest approved:', JSON.stringify({ id: approved[0].id, lead: approved[0].lead_id, at: approved[0].timestamp, platform: approved[0].platform }));
  console.log('[lead_messages] newest sierra text (first 120 chars):', JSON.stringify(String(lm.find((r) => r.sender === 'sierra')?.text || '').slice(0, 120)));
}
