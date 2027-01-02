#!/usr/bin/env node
/**
 * The migration-number ledger, enforced.
 *
 * Three collisions in one afternoon (101, 104, 107) were not carelessness. Each
 * person picked the next number from the highest filename they could see, and
 * nobody could see an open pull request's file. So the number lives in a ledger
 * that a pull request edits in the same commit as the file, and this script is
 * what makes the ledger real rather than another document nobody reads.
 *
 * It fails when:
 *   - a migration file exists in either directory with no row in the ledger;
 *   - a ledger row names a file that is not in either directory;
 *   - two files claim one number and the rows are not marked `historical`
 *     (the nine that predate the ledger are, and renumbering them now would
 *     rewrite applied history to hide it);
 *   - the two directories disagree: a root file with no app mirror, or a mirror
 *     with no root file.
 *
 * It prints the highest number in use and the next free one.
 *
 * KNOWN GAP (2026-12-31): that "next free" is computed from the two migration
 * directories and this ledger, and NEITHER CAN SEE A NUMBER CLAIMED BY A PULL
 * REQUEST THAT HAS NOT MERGED. On 31 Dec two lanes both took 167 — this script
 * was green on both branches, and the collision only showed up when the second
 * one merged. It happened again the same day with 168.
 *
 * So the printed suggestion is a hint, not the number. The authority is the
 * live ledger in the production database:
 *
 *   select name from public.schema_migrations order by name desc limit 5;
 *
 * Read that before picking, then add the row here in the same commit as the
 * file. Do not "fix" this by trusting the folder harder: the folder was right
 * on both branches and the number was still taken.
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = 'supabase/migrations';
const APP = 'apps/sierra-estates-realty/supabase/migrations';
const LEDGER = 'supabase/MIGRATION_NUMBERS.md';

const num = (f) => {
  const m = String(f).match(/^\d{8}_(\d+)_/);
  return m ? Number(m[1]) : null;
};

function files(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((f) => f.endsWith('.sql'));
}

const root = files(ROOT);
const app = files(APP);
const all = [...new Set([...root, ...app])];

const ledger = fs.readFileSync(LEDGER, 'utf8').split('\n');
const rows = [];
for (const line of ledger) {
  const m = line.match(/^\|\s*(\d+|legacy)\s*\|\s*([^|]+?)\s*\|\s*([^|]*?)\s*\|\s*([^|]*?)\s*\|/);
  if (!m) continue;
  const file = m[2].replace(/`/g, '').replace(/\s+historical$/, '').trim();
  rows.push({ number: m[1] === 'legacy' ? null : Number(m[1]), file, state: m[4].trim(), historical: /`historical`/.test(m[2]) });
}

const problems = [];
const byFile = new Map(rows.map((r) => [r.file, r]));
for (const f of all) {
  if (!byFile.has(f)) problems.push(`${f} is a migration with no row in ${LEDGER} — add its row in the same commit`);
}
for (const r of rows) {
  if (!all.includes(r.file)) problems.push(`${LEDGER} names ${r.file}, which is not in either migration directory`);
}

const byNumber = new Map();
for (const f of all) {
  const n = num(f);
  if (n === null) continue; // legacy names carry a ledger row and no number
  if (!byNumber.has(n)) byNumber.set(n, []);
  byNumber.get(n).push(f);
}
for (const [n, group] of byNumber) {
  if (group.length < 2) continue;
  const declared = group.every((f) => byFile.get(f)?.historical);
  if (!declared) problems.push(`number ${n} is claimed by ${group.length} files (${group.join(', ')}) and is not a declared historical collision`);
}

for (const f of root) {
  if (!app.includes(f)) problems.push(`${f} has no app mirror — the Worker cannot read a repo-root path`);
}
for (const f of app) {
  if (!root.includes(f)) problems.push(`${f} is in the app mirror with no root source`);
}

const highest = Math.max(...[...byNumber.keys()], 0);
if (problems.length) {
  for (const p of problems) console.error(`FAIL ${p}`);
  console.error(`\nHighest number in use: ${highest}. Read ${LEDGER} before choosing one.`);
  process.exit(1);
}
console.log(`migrations: ${all.length} files, ${byNumber.size} numbers, highest ${highest}, next free ${highest + 1}`);
console.log(`ledger: ${rows.length} rows in ${LEDGER}`);
