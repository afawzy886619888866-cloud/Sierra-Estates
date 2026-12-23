#!/usr/bin/env node
/**
 * verify-cases.mjs — check the golden answers against the rules that already
 * exist in this repository.
 *
 * This is the honesty check on the eval set, not on a model. It runs the real
 * code over each case where a real rule exists, and prints one of:
 *
 *   agree     the repository's own rule produces the golden answer
 *   DISAGREE  the repository produces something else. Either the case encodes
 *             a fix the code has not made yet (cases marked
 *             "encodes": "intended_behavior"), or the case is wrong.
 *   no-rule   no code rule exists for this stage; the golden answer rests on
 *             the written rule in the case (shown for a human to read)
 *
 * Run it after touching any case, and after touching arabic-nlp or the dedupe
 * rule. Requires Node 22+ (for --experimental-strip-types) and no installs.
 *
 *   node evals/brain-golden/verify-cases.mjs
 */
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..', '..');
const require = createRequire(join(REPO, 'package.json'));
const arabicNlp = require(join(REPO, 'packages/arabic-nlp/index.js'));

const cases = readFileSync(join(HERE, 'cases.jsonl'), 'utf8')
  .split('\n').filter(Boolean).map((l) => JSON.parse(l));

// ── the dedupe rule lives in TypeScript; run a copy with the import extension
//    fixed so plain `node --experimental-strip-types` can load it. Nothing in
//    the repository is modified.
const workDir = mkdtempSync(join(tmpdir(), 'brain-golden-'));
const src = join(REPO, 'packages/inventory-pipeline/src');
for (const f of ['normalize.ts', 'dedupe.ts']) {
  writeFileSync(join(workDir, f), readFileSync(join(src, f), 'utf8'));
}
const dedupePath = join(workDir, 'dedupe.ts');
writeFileSync(dedupePath, readFileSync(dedupePath, 'utf8').replace(/from '\.\/normalize'/, "from './normalize.ts'"));

const runner = join(workDir, 'run.mjs');
writeFileSync(runner, `
import { readFileSync } from 'node:fs';
import { isDuplicate } from './dedupe.ts';
const jobs = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const out = jobs.map(({ a, b }) => {
  const shape = (r) => ({ compound: r.compound, unitType: r.unit_type, bedrooms: r.bedrooms,
    areaSqm: r.area_sqm, price: r.price_egp, ownerPhone: r.phone });
  if (!(Number(a.area_sqm) > 0) || !(Number(a.price_egp) > 0) || !(Number(b.area_sqm) > 0) || !(Number(b.price_egp) > 0)) {
    return { duplicate: false, reason: 'not_fingerprintable' };
  }
  const d = isDuplicate(shape(a), shape(b));
  return { duplicate: d.duplicate, reason: d.reason };
});
console.log(JSON.stringify(out));
`);

const jobsFile = join(workDir, 'jobs.json');
const dedupeCases = cases.filter((c) => c.stage === 'dedupe');
writeFileSync(jobsFile, JSON.stringify(dedupeCases.map((c) => c.input)));
const dedupeOut = JSON.parse(execFileSync('node', ['--experimental-strip-types', runner, jobsFile], { encoding: 'utf8' }));

// ── compare ────────────────────────────────────────────────────────────────
let agree = 0, disagree = 0, noRule = 0;
const rows = [];

for (const c of cases) {
  let repo = null;
  if (c.stage === 'mode') {
    const r = arabicNlp.preFilterArabicListing(c.input.raw_text);
    repo = { mode: r.mode ?? null, price_egp: r.priceEgp ?? null, area_sqm: r.areaSqm ?? null };
  } else if (c.stage === 'dedupe') {
    repo = dedupeOut[dedupeCases.indexOf(c)];
  }

  if (!repo) {
    noRule++;
    rows.push({ id: c.id, verdict: 'no-rule', detail: c.rule });
    continue;
  }

  const diffs = Object.entries(repo).filter(([k, v]) => {
    const exp = c.expect[k];
    if (exp === undefined) return false;
    if (typeof exp === 'number' && typeof v === 'number') return Math.abs(exp - v) > 0.5;
    return exp !== v;
  });

  if (diffs.length === 0) {
    agree++;
    rows.push({ id: c.id, verdict: 'agree' });
  } else {
    disagree++;
    rows.push({
      id: c.id,
      verdict: 'DISAGREE',
      encodes: c.encodes,
      repo_says: repo,
      golden_says: Object.fromEntries(diffs.map(([k]) => [k, c.expect[k]])),
    });
  }
}

for (const r of rows) {
  if (r.verdict === 'agree') {
    console.log(`agree     ${r.id}`);
  } else if (r.verdict === 'no-rule') {
    console.log(`no-rule   ${r.id.padEnd(10)} ${r.detail}`);
  } else {
    console.log(`DISAGREE  ${r.id.padEnd(10)} [${r.encodes}] repo=${JSON.stringify(r.repo_says)} golden=${JSON.stringify(r.golden_says)}`);
  }
}

const intended = rows.filter((r) => r.verdict === 'DISAGREE' && r.encodes === 'intended_behavior').length;
const suspicious = rows.filter((r) => r.verdict === 'DISAGREE' && r.encodes !== 'intended_behavior').length;

console.log('\n' + '─'.repeat(60));
console.log(`cases: ${cases.length}   agree: ${agree}   disagree: ${disagree}   no-rule: ${noRule}`);
console.log(`  of the disagreements, ${intended} are cases that encode a fix the code has not made yet`);
console.log(`  and ${suspicious} need a human look (a current-behaviour case the code does not reproduce)`);
process.exit(suspicious === 0 ? 0 : 1);
