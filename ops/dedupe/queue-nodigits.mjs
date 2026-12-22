/**
 * The 3,793 queue rows with no digits at all. Read-only.
 * What they are, where they came from, and whether a number can be recovered.
 */
const BASE = (process.env.SUPABASE_URL || '').replace(/\/+$/, '');
const KEY = process.env.SUPABASE_SECRET_KEY || '';
const H = { apikey: KEY, Authorization: `Bearer ${KEY}`, Accept: 'application/json' };
const q = async (path) => {
  const res = await fetch(`${BASE}/rest/v1/${path}`, { headers: H });
  const t = await res.text();
  try { return JSON.parse(t); } catch { console.log('ERR', res.status, t.slice(0, 200)); return null; }
};
const FILTER = `error_message=like.*digits: none*`;

const rows = await q(`whatsapp_queue?select=*&${FILTER}&limit=1000`);
console.log(`rows fetched: ${Array.isArray(rows) ? rows.length : 'n/a'}`);
if (Array.isArray(rows) && rows.length) {
  console.log('sample row:', JSON.stringify(rows[0]).slice(0, 900));
  const by = (k) => rows.reduce((a, r) => { const v = String(r[k] ?? '(null)'); a[v] = (a[v] || 0) + 1; return a; }, {});
  console.log('by status:', JSON.stringify(by('status')));
  console.log('by purpose:', JSON.stringify(by('purpose')));
  console.log('by direction:', JSON.stringify(by('direction')));
  console.log('by message_type:', JSON.stringify(by('message_type')));
  console.log('created_at range:', rows.map((r) => r.created_at).sort()[0], '->', rows.map((r) => r.created_at).sort().slice(-1)[0]);
  console.log('recipient_phone values:', JSON.stringify(by('recipient_phone')).slice(0, 300));
  console.log('with lead_id:', rows.filter((r) => r.lead_id).length, 'with unit_id:', rows.filter((r) => r.unit_id).length, 'with owner_negotiation_id:', rows.filter((r) => r.owner_negotiation_id).length);
  console.log('with recipient_name:', rows.filter((r) => (r.recipient_name || '').trim()).length);
  // can a number be recovered from the lead?
  const leadIds = [...new Set(rows.map((r) => r.lead_id).filter(Boolean))];
  console.log('distinct leads:', leadIds.length);
  let recoverable = 0; let leadMissing = 0; const seen = new Map();
  for (let i = 0; i < leadIds.length; i += 40) {
    const chunk = leadIds.slice(i, i + 40).map((x) => `"${x}"`).join(',');
    const leads = await q(`leads?select=id,phone,full_name&id=in.(${encodeURIComponent(chunk)})`);
    if (Array.isArray(leads)) for (const l of leads) seen.set(l.id, l);
  }
  for (const r of rows) {
    const l = r.lead_id ? seen.get(r.lead_id) : null;
    const digits = String(l?.phone || '').replace(/[^0-9]/g, '');
    if (digits.length >= 10) recoverable += 1;
    else if (!l) leadMissing += 1;
  }
  console.log(`recoverable from the lead's phone: ${recoverable}; lead missing or lead has no usable phone: ${rows.length - recoverable} (of which lead not found: ${leadMissing})`);
  const bodies = rows.slice(0, 5).map((r) => ({ purpose: r.purpose, name: r.recipient_name, body: String(r.message_body || '').slice(0, 120), meta: JSON.stringify(r.metadata).slice(0, 160) }));
  console.log('five bodies:', JSON.stringify(bodies, null, 1));
}
// totals across the whole table for context
for (const [label, f] of [
  ['all rows', ''],
  ['archived no-digits', `&${FILTER}`],
  ['pending now', '&status=eq.pending'],
  ['expired total', '&status=eq.expired'],
]) {
  const res = await fetch(`${BASE}/rest/v1/whatsapp_queue?select=id&limit=1${f}`, { headers: { ...H, Prefer: 'count=exact' } });
  console.log(`[count] ${label}: ${(res.headers.get('content-range') || '').split('/')[1]}`);
}
