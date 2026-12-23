/**
 * R44 runtime check — ask the database whether the mutation log is actually
 * covering the tables it claims to cover.
 *
 * The static guard (scripts/guards/r44-mutation-log-covers-delete.mjs) reads the
 * migration and the schema. This reads the live database, because a migration
 * that is written but not applied, or a trigger that someone disabled, is
 * exactly the state that produced 1,761 unlogged deletions on 2026-12-23.
 *
 * Fails (exit 1) when:
 *   - mutation_log_coverage() does not exist  -> migration 123 is not applied;
 *   - a protected table is missing from the answer;
 *   - any table is missing its delete, archive or truncate trigger, or has one
 *     disabled.
 *
 * Reports (does not fail) the newest log rows, so the reader can see it working.
 *
 * Env: SUPABASE_URL, SUPABASE_SECRET_KEY (or SUPABASE_SERVICE_ROLE_KEY).
 */
const BASE = (process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || '').replace(/\/+$/, '');
const KEY = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || '';

const EXPECTED = [
  'leads', 'listings', 'deals', 'proposals', 'viewing_appointments', 'whatsapp_queue',
  'viewings', 'viewing_feedback', 'concierge_selections', 'followups', 'contracts',
  'vouchers', 'lead_messages', 'sales',
];

if (!BASE || !KEY) { console.error('::error::missing SUPABASE_URL / SUPABASE_SECRET_KEY'); process.exit(1); }
const H = { apikey: KEY, Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' };

const res = await fetch(`${BASE}/rest/v1/rpc/mutation_log_coverage`, { method: 'POST', headers: H, body: '{}' });
if (!res.ok) {
  const body = await res.text();
  console.error(`::error::mutation_log_coverage() is not callable (${res.status}). Migration 123 is not applied, so a delete still leaves no record. ${body.slice(0, 200)}`);
  process.exit(1);
}
const rows = await res.json();
if (!Array.isArray(rows)) {
  console.error(`::error::unexpected answer from mutation_log_coverage: ${JSON.stringify(rows).slice(0, 200)}`);
  process.exit(1);
}

const byTable = new Map(rows.map((r) => [String(r.table_name), r]));
const problems = [];
for (const table of EXPECTED) {
  const r = byTable.get(table);
  if (!r) { problems.push(`${table}: not in the database at all (or not protected)`); continue; }
  for (const key of ['has_delete', 'has_archive', 'has_truncate', 'all_enabled']) {
    if (r[key] !== true) problems.push(`${table}: ${key} = ${r[key]}`);
  }
}

let sample = [];
try {
  const s = await fetch(`${BASE}/rest/v1/mutation_log?select=occurred_at,table_name,op,row_id,actor&order=occurred_at.desc&limit=5`, { headers: H });
  if (s.ok) sample = await s.json();
} catch { /* sample is informational only */ }

console.log(`protected tables answering: ${rows.length} of ${EXPECTED.length} expected`);
if (sample.length) {
  console.log('newest log rows:');
  for (const r of sample) console.log(`  ${r.occurred_at}  ${r.table_name}  ${r.op}  ${r.row_id ?? '-'}  ${r.actor ?? '-'}`);
} else {
  console.log('newest log rows: none yet');
}

if (problems.length) {
  for (const p of problems) console.error(`::error::R44 ${p}`);
  process.exit(1);
}
console.log('R44 ok: every protected table has its delete, archive and truncate triggers enabled');
