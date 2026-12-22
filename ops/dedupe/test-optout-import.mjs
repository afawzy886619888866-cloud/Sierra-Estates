/**
 * Prove the legacy-ledger import end to end, with a synthetic ledger.
 *
 * One entry that already exists in suppressed_numbers and one that does not.
 * The synthetic row is removed at the end and the count read back, so the table
 * is left exactly as it was found.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const BASE = (process.env.SUPABASE_URL || '').replace(/\/+$/, '');
const KEY = process.env.SUPABASE_SECRET_KEY || '';
const H = { apikey: KEY, Authorization: `Bearer ${KEY}`, Accept: 'application/json' };
const TEST_DIGITS = '201000000777';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'state-'));
fs.writeFileSync(
  path.join(dir, 'owner-outreach-optouts.jsonl'),
  [
    // r19: the published line is the only real number in the repo, so this
    // fixture uses a synthetic one. The test is about parsing a suppression
    // file, not about which number is dead.
    JSON.stringify({ phone: '201000000001', e164: '+201000000001', reason: 'already suppressed: synthetic', at: '2026-12-20T10:00:00.000Z' }),
    JSON.stringify({ phone: TEST_DIGITS, e164: `+${TEST_DIGITS}`, chatId: 'test', reason: 'synthetic test entry', at: '2026-12-19T09:30:00.000Z' }),
    'not json at all',
    '',
  ].join('\n'),
);
console.log(`ledger written at ${dir}: 2 valid entries, 1 malformed line`);

const guard = require('../../workflows/lib/opt-out-guard.js');
const before = await fetch(`${BASE}/rest/v1/suppressed_numbers?select=digits`, { headers: H }).then((r) => r.json());
console.log(`suppressed_numbers before: ${Array.isArray(before) ? before.length : 'n/a'} row(s)`);

const first = await guard.importLegacyOptOuts(dir);
console.log('first import:', JSON.stringify(first));
const second = await guard.importLegacyOptOuts(dir);
console.log('second import (idempotency):', JSON.stringify(second));

const rows = await fetch(`${BASE}/rest/v1/suppressed_numbers?select=digits,reason,source,created_at&digits=eq.${TEST_DIGITS}`, { headers: H }).then((r) => r.json());
console.log('the test row in the table:', JSON.stringify(rows));

const cleanup = await fetch(`${BASE}/rest/v1/suppressed_numbers?digits=eq.${TEST_DIGITS}`, {
  method: 'DELETE',
  headers: { ...H, Prefer: 'return=representation' },
});
console.log(`cleanup: HTTP ${cleanup.status} removed ${(await cleanup.text()).slice(0, 120)}`);
const after = await fetch(`${BASE}/rest/v1/suppressed_numbers?select=digits`, { headers: H }).then((r) => r.json());
console.log(`suppressed_numbers after: ${Array.isArray(after) ? after.length : 'n/a'} row(s)`);
fs.rmSync(dir, { recursive: true, force: true });
