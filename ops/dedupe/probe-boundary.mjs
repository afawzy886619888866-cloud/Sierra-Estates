/**
 * Customer or probe — the boundary, applied to all three tables.
 *
 * The rule is built on evidence the system itself wrote, not on names:
 *
 *  P1  the harness namespace in `source`: values beginning i<6 digits>
 *      (i221761-nonce-g95ku5, i220670-nonce-probe, i200921, ...). The test
 *      runner stamps its own run id there, so a row carrying one was created
 *      by a test run, not by a person.
 *  P2  an injection payload in the name (a' OR 1=1--, a::text$$, a%00b):
 *      someone probing the public form for injection, not a customer.
 *  P3  the harness naming convention in the name: i<6 digits> prefix, or the
 *      words probe / nonce / idem / ctl / evidence / nest.
 *  P4  a placeholder phone: digits that are all the same character.
 *
 * A row is a CUSTOMER when it has a real phone number (Egyptian mobile
 * 01[0125]xxxxxxxx, or an international number of 10+ digits that is not a
 * placeholder) and none of P1-P3.
 *
 * A row whose "phone" is a session id (GATEWAY:<uuid>, TELEGRAM:<uuid>) is
 * reported as SESSION-NO-NUMBER: not a probe on this evidence, and not a
 * customer either, because nobody can call it.
 *
 * Read only. Nothing is deleted or modified here.
 */
import fs from 'node:fs';
import path from 'node:path';
const BASE = (process.env.SUPABASE_URL || '').replace(/\/+$/, '');
const KEY = process.env.SUPABASE_SECRET_KEY || '';
const OUT = process.env.DEDUPE_OUT || 'dedupe-out';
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

const HARNESS_SOURCE = /^i\d{6}/i;
const HARNESS_NAME = /^i\d{6}|probe|nonce|idem|ctl\b|evidence|nest\b/i;
const PAYLOAD = /('|--|;|\$\$|::text|%00|\b1=1\b|\bunion\b|\bselect\b|<script)/i;
const SESSION_PHONE = /^(gateway|telegram|wa|web):/i;

const phoneKind = (p) => {
  const s = String(p || '').trim();
  if (!s) return 'empty';
  if (SESSION_PHONE.test(s)) return 'session';
  const d = s.replace(/[^\d]/g, '');
  if (!d) return 'empty';
  if (new Set(d).size === 1) return 'placeholder';
  if (/^01[0125]\d{8}$/.test(d)) return 'eg-mobile';
  if (d.length >= 10) return 'intl';
  return 'short';
};

const classifyLead = (l) => {
  const name = String(l.full_name || '');
  const source = String(l.source || '');
  const reasons = [];
  if (HARNESS_SOURCE.test(source)) reasons.push(`source=${source}`);
  if (PAYLOAD.test(name)) reasons.push('injection payload in name');
  if (HARNESS_NAME.test(name)) reasons.push('harness name');
  const pk = phoneKind(l.phone || l.whatsapp);
  if (pk === 'placeholder') reasons.push('placeholder phone');
  if (reasons.length) return { verdict: 'probe', reasons };
  if (pk === 'session') return { verdict: 'session-no-number', reasons: [`phone is a ${String(l.phone).split(':')[0]} session id`] };
  if (pk === 'eg-mobile' || pk === 'intl') return { verdict: 'customer', reasons: [pk] };
  return { verdict: 'unclear', reasons: [pk] };
};

const leads = await all('leads', 'id,full_name,phone,whatsapp,source,channel,origin_channel,created_at,archived,assigned_agent_id,contacted_at', 'created_at.asc');
const leadVerdict = new Map();
const buckets = { customer: [], probe: [], 'session-no-number': [], unclear: [] };
for (const l of leads) {
  const c = classifyLead(l);
  leadVerdict.set(String(l.id), c);
  buckets[c.verdict].push({ id: l.id, name: l.full_name, phone: l.phone, source: l.source, created_at: l.created_at, archived: l.archived, why: c.reasons });
}

const followups = await all('followups', 'id,lead_id,title,status,created_at', 'created_at.asc');
const fuProbe = followups.filter((f) => {
  const v = leadVerdict.get(String(f.lead_id));
  if (v && v.verdict === 'probe') return true;
  const t = String(f.title || '');
  return PAYLOAD.test(t) || /^i\d{6}/i.test(t) || /probe|nonce|idem/i.test(t);
});
const fuOnSession = followups.filter((f) => (leadVerdict.get(String(f.lead_id)) || {}).verdict === 'session-no-number');

const listings = await all('listings', 'id,code,title,compound,created_at,source_tier,owner_phone', 'created_at.asc');
const liProbe = listings.filter((l) => {
  const t = `${l.title || ''} ${l.compound || ''}`;
  return PAYLOAD.test(t) || /^i\d{6}/i.test(String(l.title || '')) || /probe|nonce|idem/i.test(t);
});
const liPlaceholderPhone = listings.filter((l) => phoneKind(l.owner_phone) === 'placeholder');

write('probe_boundary.json', {
  generated_at: new Date().toISOString(),
  rule: 'probe = harness run id in source, or injection payload in the name, or harness naming convention, or an all-one-digit placeholder phone. customer = real phone (Egyptian mobile or international) and none of the above. session-no-number = the "phone" is a GATEWAY/TELEGRAM session id.',
  leads: {
    total: leads.length,
    customer: buckets.customer.length,
    probe: buckets.probe.length,
    session_no_number: buckets['session-no-number'].length,
    unclear: buckets.unclear.length,
    probe_by_reason: buckets.probe.reduce((acc, r) => { for (const w of r.why) acc[w.startsWith('source=') ? 'harness source value' : w] = (acc[w.startsWith('source=') ? 'harness source value' : w] || 0) + 1; return acc; }, {}),
    distinct_harness_sources: [...new Set(buckets.probe.map((r) => r.source).filter((s) => HARNESS_SOURCE.test(String(s))))],
    probe_sample: buckets.probe.slice(0, 15),
    session_sample: buckets['session-no-number'].slice(0, 8),
    unclear_sample: buckets.unclear.slice(0, 8),
  },
  followups: {
    total: followups.length,
    on_probe_leads: fuProbe.length,
    on_session_leads: fuOnSession.length,
    sample: fuProbe.slice(0, 8).map((f) => ({ id: f.id, title: f.title, status: f.status })),
  },
  listings: {
    total: listings.length,
    probe_titled: liProbe.length,
    placeholder_phone: liPlaceholderPhone.length,
    sample: liProbe.slice(0, 8).map((l) => ({ id: l.id, title: l.title })),
  },
});
console.log(`leads customer=${buckets.customer.length} probe=${buckets.probe.length} session=${buckets['session-no-number'].length} unclear=${buckets.unclear.length} | followups on probes=${fuProbe.length} | listings probe=${liProbe.length}`);
