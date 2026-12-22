/**
 * r43 — the TypeScript and SQL normalizers must agree, including on Arabic.
 *
 * WHY. `normalizeInventoryText` (packages/inventory-pipeline/src/normalize.ts)
 * and `public.norm_inventory_text` (Supabase) are the same function written
 * twice: the TypeScript one decides what the pipeline thinks, the SQL one
 * decides what `dedupe_bucket` stores. If they disagree, the pipeline buckets a
 * candidate one way and the database buckets the row another, and the duplicate
 * that exists is invisible to both.
 *
 * WHAT WENT WRONG. Both used `[^a-z0-9]`, so both deleted every Arabic letter.
 * A compound written in Arabic normalized to the empty string and the row had no
 * identity at all. On 2026-12-22 the research sweep's units were refused 2 of 2
 * with "no dedupe fingerprint" — the parenthesis empty, because only the
 * language was missing.
 *
 * HOW THIS CHECKS. It reads the character class out of each implementation,
 * applies both to the same fixtures, and fails when they disagree or when either
 * one drops a letter of a non-Latin script.
 */
import { readFileSync, readdirSync } from 'node:fs';

const TS_FILE = 'packages/inventory-pipeline/src/normalize.ts';
const SQL_DIR = 'supabase/migrations';

const FIXTURES = [
  { input: 'وايت ريزدنس', expectNonEmpty: true },
  { input: 'جولدن سكوير', expectNonEmpty: true },
  { input: 'النرجس الجديدة', expectNonEmpty: true },
  { input: 'Mivida', expectNonEmpty: true },
  { input: '  Palm   Hills  ', expectNonEmpty: true },
];

/**
 * The SQL class is a quoted literal, and it may itself contain brackets
 * (`[^[:alnum:]]+`), so a naive `[^\]]+` stops inside the POSIX class and the
 * guard would read the wrong thing — or fall back to an older migration and
 * compare the new TypeScript against the old SQL. The literal is matched
 * non-greedily up to its closing `]+'` instead.
 */
const classFrom = (text) => {
  const m = text.match(/'\[\^(.+?)\]\+\s*'/);
  return m ? m[1] : null;
};

/**
 * PostgreSQL has no `\p{...}` escape, so the SQL side spells the same rule with
 * the POSIX class `[:alnum:]`. Map it to the Unicode property class before the
 * fixtures are compared: comparing the literal class strings would fail on two
 * spellings of one rule, and comparing nothing would let them drift.
 */
const asJsClass = (classBody) =>
  classBody
    .replace(/\[:alnum:\]/g, '\\p{L}\\p{N}')
    .replace(/\[:alpha:\]/g, '\\p{L}')
    .replace(/\[:digit:\]/g, '\\p{N}');

const normalizer = (classBody) => (value) =>
  String(value ?? '')
    .toLowerCase()
    .replace(new RegExp(`[^${asJsClass(classBody)}]+`, 'gu'), ' ')
    .replace(/\s+/g, ' ')
    .trim();

export function check() {
  const violations = [];

  const ts = readFileSync(TS_FILE, 'utf8');
  const tsMatch = ts.match(/\.replace\(\/\[\^([^\]]+)\]\+\/([a-z]*)/);
  if (!tsMatch) {
    violations.push({ file: TS_FILE, line: 1, why: 'the normalize replace is not in the shape this guard reads' });
    return violations;
  }
  const tsClass = tsMatch[1];

  // The newest definition wins: migrations apply in name order, so the last
  // CREATE OR REPLACE of norm_inventory_text is what the database runs.
  let sqlClass = null;
  let sqlFile = null;
  for (const name of readdirSync(SQL_DIR).filter((n) => n.endsWith('.sql')).sort()) {
    const body = readFileSync(`${SQL_DIR}/${name}`, 'utf8');
    const at = body.indexOf('FUNCTION public.norm_inventory_text');
    if (at < 0) continue;
    const hit = classFrom(body.slice(at));
    if (hit) {
      sqlClass = hit;
      sqlFile = `${SQL_DIR}/${name}`;
    }
  }
  if (!sqlClass) {
    violations.push({ file: SQL_DIR, line: 1, why: 'no definition of public.norm_inventory_text could be read' });
    return violations;
  }

  if (asJsClass(tsClass) !== asJsClass(sqlClass)) {
    violations.push({
      file: TS_FILE,
      line: 1,
      why: `the TypeScript class [^${tsClass}] and the SQL class [^${sqlClass}] (${sqlFile}) disagree, so the pipeline and the database bucket the same unit differently`,
    });
  }

  const tsNorm = normalizer(tsClass);
  const sqlNorm = normalizer(sqlClass);
  for (const fixture of FIXTURES) {
    const a = tsNorm(fixture.input);
    const b = sqlNorm(fixture.input);
    if (a !== b) {
      violations.push({ file: TS_FILE, line: 1, why: `"${fixture.input}" normalizes to "${a}" in TypeScript and "${b}" in SQL` });
    }
    if (fixture.expectNonEmpty && !a) {
      violations.push({ file: TS_FILE, line: 1, why: `"${fixture.input}" normalizes to the empty string, so it has no identity to dedupe on` });
    }
  }

  return violations;
}

export const id = 'r43-normalizer-parity';
export const title = 'the TypeScript and SQL normalizers agree, including on Arabic';
