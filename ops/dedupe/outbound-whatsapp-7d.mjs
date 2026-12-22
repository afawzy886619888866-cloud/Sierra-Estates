/**
 * What reached a client on WhatsApp in the last 7 days.
 *
 * Two earlier attempts timed out: filtering or ordering whatsapp_queue by
 * created_at scans 22k rows and the statement dies (57014). This version reads
 * only through the status column, one small question at a time, and discovers
 * which tables exist first instead of assuming.
 */
const BASE = (process.env.SUPABASE_URL || '').replace(/\/+$/, '');
const KEY = process.env.SUPABASE_SECRET_KEY || '';
const H = { apikey: KEY, Authorization: `Bearer ${KEY}`, Accept: 'application/json' };
const since = new Date(Date.now() - 7 * 86400000).toISOString();
console.log(`window start (7d): ${since}`);

const spec = await fetch(`${BASE}/rest/v1/`, { headers: { ...H, Accept: 'application/openapi+json' } }).then((r) => r.json()).catch(() => null);
const defs = spec ? (spec.definitions || spec.components?.schemas || {}) : {};
const wa = Object.keys(defs).filter((t) => /whats|message|conversation|outreach|inbox/i.test(t));
console.log('tables that could hold a send:', JSON.stringify(wa));
for (const t of wa) console.log(`  ${t}: ${JSON.stringify(Object.keys(defs[t].properties || {}))}`);

async function probe(label, path) {
  const r = await fetch(`${BASE}/rest/v1/${path}`, { headers: H });
  const t = await r.text();
  if (!r.ok) { console.log(`[${label}] ERR ${r.status} ${t.slice(0, 160)}`); return null; }
  try {
    const j = JSON.parse(t);
    console.log(`[${label}] ${Array.isArray(j) ? j.length + ' row(s)' : 'object'}`);
    if (Array.isArray(j) && j.length) console.log(`[${label}] newest: ${JSON.stringify(j[0])}`);
    return j;
  } catch { console.log(`[${label}] unparseable`); return null; }
}

console.log('=== whatsapp_queue, by status only ===');
await probe('sent-state, newest by sent_at', 'whatsapp_queue?select=id,status,sent_at,created_at,twilio_message_sid,direction,recipient_phone&status=in.(sent,delivered,read)&order=sent_at.desc&limit=10');
await probe('pending, newest by created_at', 'whatsapp_queue?select=id,status,created_at,direction&status=eq.pending&order=created_at.desc&limit=5');
await probe('expired, newest by created_at', 'whatsapp_queue?select=id,status,created_at&status=eq.expired&order=created_at.desc&limit=5');
await probe('cancelled, newest by created_at', 'whatsapp_queue?select=id,status,created_at&status=eq.cancelled&order=created_at.desc&limit=5');

console.log('=== counts by status (count only, no rows) ===');
for (const s of ['pending', 'sent', 'delivered', 'read', 'expired', 'cancelled', 'failed', 'queued', 'processing', 'suppressed']) {
  const r = await fetch(`${BASE}/rest/v1/whatsapp_queue?select=id&limit=1&status=eq.${s}`, { headers: { ...H, Prefer: 'count=exact' } });
  console.log(`  status=${s}: ${r.ok ? (r.headers.get('content-range') || '').split('/')[1] : 'ERR ' + r.status}`);
}
