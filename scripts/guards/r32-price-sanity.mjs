/**
 * R30 — a price that contradicts its own row is refused at the write.
 *
 * The failure (2026-12-22): 2,434 sale listings carried a monthly rent band and
 * nothing refused the row, because every door wrote whatever number the message
 * held. A guard on code shape would not have caught it either: the numbers were
 * data, not literals. So the check lives in the one function every listings
 * write goes through, and this guard proves the check is still there.
 *
 * What it asserts:
 *   1. the validator exists, and the bands are declared in it and nowhere else;
 *   2. every listings write helper in packages/db calls it (insert, insert many,
 *      upsert, upsert many), so a new helper that forgets it fails here;
 *   3. the helper only guards `listings`, so it cannot quietly stop applying.
 */
import { main, readText, trackedFiles, isEntrypoint } from './lib.mjs';

export const id = 'r32-price-sanity';
export const title = 'a price that contradicts its own row is refused at the write';

const MODULE = 'packages/db/lib/price-sanity.ts';
const RECORDS = 'packages/db/lib/records.ts';
const WRITERS = ['insertRecord', 'insertRecords', 'upsertRecord', 'upsertRecords'];
// A batch helper may either throw on the first bad row (assertPriceSane) or
// refuse that row and write the rest (partitionPriceSane). Both are a refusal at
// the write; the second is the one that keeps a data defect from becoming an
// outage, so the guard accepts either.
const CHECKS = ['assertPriceSane', 'partitionPriceSane'];

/**
 * A second declaration that exists for a different stage, with the reason.
 * The parser decides whether a price it just read fits the mode; the writer
 * decides whether a row may be stored. Same numbers today (400k / 500k). They
 * must converge on one module; until they do, this list is the record.
 */
const DECLARED = new Map([
  ['packages/arabic-nlp/index.js', 'the parser gate (priceFitsMode) at the read stage; same bands, must converge on packages/db/lib/price-sanity.ts'],
]);

export function check() {
  const violations = [];
  if (!trackedFiles().includes(MODULE)) {
    violations.push({ file: MODULE, line: 1, why: 'the price validator is missing; nothing refuses a rent band on a sale row' });
    return violations;
  }

  const module = readText(MODULE);
  for (const band of ['SALE_FLOOR_EGP', 'RENT_CEILING_EGP']) {
    if (!new RegExp(`export const ${band}\\b`).test(module)) {
      violations.push({ file: MODULE, line: 1, why: `${band} is not declared here any more` });
    }
  }

  for (const file of trackedFiles()) {
    if (file === MODULE || DECLARED.has(file)) continue;
    if (!/\.(ts|tsx|mjs|cjs|js)$/.test(file)) continue;
    if (/(^|\/)(node_modules|\.next)\//.test(file)) continue;
    const text = readText(file);
    for (const band of ['SALE_FLOOR_EGP', 'RENT_CEILING_EGP']) {
      if (new RegExp(`(const|let|var)\\s+${band}\\s*=`).test(text)) {
        violations.push({ file, line: 1, why: `${band} is declared again here; the band lives in ${MODULE} only` });
      }
    }
  }

  const records = readText(RECORDS);
  if (!/from '\.\/price-sanity'/.test(records)) {
    violations.push({ file: RECORDS, line: 1, why: 'the write helpers no longer import the price validator' });
  }
  if (!/function assertPriceSane\(table: string/.test(records)) {
    violations.push({ file: RECORDS, line: 1, why: 'assertPriceSane is gone: the write path no longer refuses a contradictory price' });
  }
  if (!/if \(table !== 'listings'\) return;/.test(records)) {
    violations.push({ file: RECORDS, line: 1, why: "assertPriceSane no longer keys on the 'listings' table, so it guards nothing" });
  }

  for (const writer of WRITERS) {
    const start = records.indexOf(`export async function ${writer}<`);
    if (start === -1) {
      violations.push({ file: RECORDS, line: 1, why: `${writer} is gone, so this guard cannot see its write path` });
      continue;
    }
    const body = records.slice(start, records.indexOf('\n}', start));
    if (!CHECKS.some((check) => new RegExp(`${check}\\(`).test(body))) {
      violations.push({ file: RECORDS, line: 1, why: `${writer} writes to listings without calling ${CHECKS.join(' or ')}` });
    }
  }
  return violations;
}

if (isEntrypoint(import.meta.url)) main({ id, title, check });
