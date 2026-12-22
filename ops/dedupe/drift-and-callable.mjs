/**
 * Two questions, both answered from production, read-only:
 *   1. Does 20261120_052 actually exist in the database, and what does the
 *      ledger say about it?
 *   2. Of the customer backlog, how many rows can actually be rung?
 */
import fs from 'node:fs';
import crypto from 'node:crypto';

const BASE = (process.env.SUPABASE_URL || '').replace(/\/+$/, '');
const KEY = process.env.SUPABASE_SECRET_KEY || '';
const H = { apikey: KEY, Authorization: `Bearer ${KEY}`, Accept: 'application/json' };

async function probe(label, path, init = {}) {
  const res = await fetch(`${BASE}/rest/v1/${path}`, { ...init, headers: { ...H, ...(init.headers || {}) } });
  const body = (await res.text()).slice(0, 220).replace(/\s+/g, ' ');
  console.log(`[probe] ${label}: HTTP ${res.status} ${body}`);
  return { status: res.status, body };
}

console.log('=== 1. does the 052 DDL exist in production? ===');
await probe('listing_waiting_list (table)', 'listing_waiting_list?select=id&limit=1');
await probe('whatsapp_station_groups (table)', 'whatsapp_station_groups?select=id&limit=1');
await probe('match_waiting_list_gemini (rpc)', 'rpc/match_waiting_list_gemini', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: '{}',
});
await probe('control: a table that certainly exists', 'leads?select=id&limit=1');

console.log('=== 2. what does the ledger say? ===');
const ledgerRes = await fetch(
  `${BASE}/rest/v1/schema_migrations?select=name,checksum,applied_at&order=applied_at.desc`,
  { headers: H },
);
const ledger = await ledgerRes.json();
console.log(`[ledger] HTTP ${ledgerRes.status}, rows: ${Array.isArray(ledger) ? ledger.length : 'n/a'}`);
if (Array.isArray(ledger)) {
  const row = ledger.find((r) => String(r.name).includes('052_listing_waiting_list'));
  console.log('[ledger] row for 052:', JSON.stringify(row ?? null));
  console.log('[ledger] newest three:', JSON.stringify(ledger.slice(0, 3)));
  const repo = 'supabase/migrations/20261120_052_listing_waiting_list.sql';
  const raw = fs.readFileSync(repo, 'utf8').replace(/\r\n/g, '\n');
  const sum = crypto.createHash('sha256').update(raw).digest('hex').slice(0, 16);
  console.log(`[ledger] repo file checksum now: ${sum}`);
  console.log(`[ledger] ledger checksum:      ${row ? row.checksum : '(no row)'}`);
  console.log(`[ledger] same file, as applied? ${row && row.checksum === sum ? 'yes' : 'NO - the repo file differs from what was applied'}`);
}

console.log('=== 3. how much of the customer backlog can be rung? ===');
const FILTER =
  'status=eq.new&archived=not.is.true&or=(lead_type.is.null,lead_type.not.in.(seller,owner))&full_name=not.ilike.test*';
const res = await fetch(
  `${BASE}/rest/v1/leads?select=id,phone,full_name,created_at,source&limit=2000&${FILTER}`,
  { headers: H },
);
const rows = await res.json();
if (!Array.isArray(rows)) throw new Error(JSON.stringify(rows).slice(0, 300));
const digits = (p) => String(p || '').replace(/[^0-9]/g, '');
const blank = rows.filter((r) => !String(r.phone || '').trim());
const short = rows.filter((r) => String(r.phone || '').trim() && digits(r.phone).length < 7);
const callable = rows.filter((r) => digits(r.phone).length >= 7);
const phones = new Map();
for (const r of callable) {
  const k = digits(r.phone).slice(-9);
  phones.set(k, (phones.get(k) || 0) + 1);
}
const dupes = [...phones.entries()].filter(([, n]) => n > 1);
const bySource = {};
for (const r of blank) bySource[r.source || '(none)'] = (bySource[r.source || '(none)'] || 0) + 1;
console.log(JSON.stringify({
  backlog_customers: rows.length,
  with_a_phone: callable.length,
  blank_phone: blank.length,
  phone_too_short_to_dial: short.length,
  distinct_phones: phones.size,
  repeated_phone_numbers: dupes.length,
  repeated_rows: dupes.reduce((a, [, n]) => a + n, 0),
  blank_phone_by_source: bySource,
  oldest_blank: blank.slice().sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)))[0]?.created_at ?? null,
  newest_blank: blank.slice().sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))[0]?.created_at ?? null,
}, null, 2));
