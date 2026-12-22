/** What actually reached a client on WhatsApp in the last 7 days. Read-only. */
const BASE = (process.env.SUPABASE_URL || '').replace(/\/+$/, '');
const KEY = process.env.SUPABASE_SECRET_KEY || '';
const H = { apikey: KEY, Authorization: `Bearer ${KEY}`, Accept: 'application/json' };
const since = new Date(Date.now() - 7 * 86400000).toISOString();
console.log(`window start (7d): ${since}`);

async function all(path, label) {
  const out = [];
  for (let off = 0; ; off += 1000) {
    const r = await fetch(`${BASE}/rest/v1/${path}&limit=1000&offset=${off}`, { headers: H });
    const d = await r.json();
    if (!Array.isArray(d)) { console.log(`[${label}] ERR ${r.status} ${JSON.stringify(d).slice(0, 200)}`); return out; }
    out.push(...d);
    if (d.length < 1000) return out;
  }
}
const day = (iso) => (iso ? iso.slice(0, 10) : 'none');
const tally = (rows, fn) => rows.reduce((a, r) => { const k = fn(r); a[k] = (a[k] || 0) + 1; return a; }, {});

// 1. the queue
const q = await all(`whatsapp_queue?select=id,status,sent_at,created_at,twilio_message_sid,direction,purpose,recipient_phone&created_at=gte.${since}&order=created_at.asc`, 'queue');
console.log(`whatsapp_queue rows created in window: ${q.length}`);
console.log('  by direction:', JSON.stringify(tally(q, (r) => r.direction || 'null')));
console.log('  by status:', JSON.stringify(tally(q, (r) => r.status || 'null')));
console.log('  by day (created):', JSON.stringify(tally(q, (r) => day(r.created_at))));
const outbound = q.filter((r) => r.direction === 'outbound');
const sentRows = outbound.filter((r) => ['sent', 'delivered', 'read'].includes(String(r.status)));
console.log(`  outbound: ${outbound.length}; of those in a sent state: ${sentRows.length}`);
console.log('  sent-state by day:', JSON.stringify(tally(sentRows, (r) => day(r.sent_at || r.created_at))));
console.log('  sent-state rows WITH a twilio_message_sid:', sentRows.filter((r) => r.twilio_message_sid).length);
console.log('  sent-state rows WITHOUT any provider id:', sentRows.filter((r) => !r.twilio_message_sid).length);
console.log('  any row with a twilio_message_sid at all:', q.filter((r) => r.twilio_message_sid).length);

// 2. the message log the app writes for a lead
const lm = await all(`lead_messages?select=id,lead_id,sender,platform,timestamp,text&timestamp=gte.${since}&order=timestamp.asc`, 'lead_messages');
console.log(`lead_messages rows in window: ${lm.length}`);
console.log('  by sender:', JSON.stringify(tally(lm, (r) => r.sender || 'null')));
console.log('  by platform:', JSON.stringify(tally(lm, (r) => r.platform || 'null')));
console.log('  by day:', JSON.stringify(tally(lm, (r) => day(r.timestamp))));
const sierra = lm.filter((r) => r.sender === 'sierra');
console.log(`  outbound (sender=sierra): ${sierra.length}`);

// 3. the approved first reply, by its own opening words
const OPENING = 'شكراً لتواصلك مع Sierra Estates';
const approved = lm.filter((r) => String(r.text || '').includes(OPENING));
console.log(`  rows whose text contains the approved first-reply opening: ${approved.length}`);
if (approved.length) {
  console.log('  last one:', JSON.stringify({ id: approved[approved.length - 1].id, lead: approved[approved.length - 1].lead_id, at: approved[approved.length - 1].timestamp, platform: approved[approved.length - 1].platform }));
}
const qApproved = q.filter((r) => String(r.purpose || '').toLowerCase().includes('first') || String(r.purpose || '').toLowerCase().includes('greet'));
console.log(`  queue rows with purpose mentioning first/greeting: ${qApproved.length}`, JSON.stringify(tally(qApproved, (r) => r.status)));
