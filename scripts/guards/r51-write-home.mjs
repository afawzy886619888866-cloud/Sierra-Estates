/**
 * R51 — schema has one home, and the service key has a known surface.
 *
 * The owner's requirement (2026-12-28): "nobody should be able to write to the
 * database directly, there has to be a solution". A service-role key cannot be
 * made harmless by a policy in a document, so this guard holds the two halves
 * that a static check can actually hold:
 *
 *   a. DDL has one home. Every `.sql` file in the tracked tree that changes
 *      schema lives under a `supabase/migrations/` directory, and the only
 *      workflow that applies the chain is `.github/workflows/deploy-supabase.yml`
 *      (through the Management API, where the write is proved afterwards).
 *
 *   b. The service key has a known surface. Every tracked code file that reads
 *      `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_SECRET_KEY` or `SUPABASE_SERVICE_KEY`
 *      is listed in `r51-service-key-baseline.json`. That list is a ratchet, not
 *      an endorsement: a NEW file is a finding, and a listed file that no longer
 *      reads the key is a finding too, so the list can only shrink honestly.
 *
 * What this guard cannot see, and does not pretend to: who holds the key outside
 * this repository, or what the Supabase dashboard lets a person do. Narrowing the
 * key to a role that cannot change schema, and restricting the SQL editor, are
 * owner actions in Supabase - see PROJECT.md rule 10.
 */
import { trackedFiles, readText, lineOf, isTestPath } from './lib.mjs';

export const id = 'r51';
export const title = 'schema has one home and the service key has a known surface';

/** A migrations directory, anywhere in the tree. */
const MIGRATIONS_DIR = /(^|\/)supabase\/migrations\//;

/** A statement that changes schema. */
const DDL =
  /\b(?:CREATE|ALTER|DROP)\s+(?:OR\s+REPLACE\s+)?(?:TABLE|COLUMN|POLICY|TRIGGER|FUNCTION|TYPE|INDEX|SCHEMA|VIEW|SEQUENCE|EXTENSION)\b/i;

/** The one applier, and the one workflow allowed to run it. */
const APPLIER = 'apply-supabase-migrations.mjs';
const APPLIER_WORKFLOW = '.github/workflows/deploy-supabase.yml';

/** Names that carry a write-capable Supabase key. */
const KEY = /\bSUPABASE_(?:SERVICE_ROLE_KEY|SECRET_KEY|SERVICE_KEY)\b/;

const BASELINE = 'scripts/guards/r51-service-key-baseline.json';


/**
 * SQL that is not a migration, each for a reason that is not "it was easier".
 * These are mirrors and test harnesses: nothing in this repository applies them
 * to production, and a schema file that drifted from the chain is R31's finding,
 * not this rule's.
 */
const SQL_NOT_A_MIGRATION = new Map([
  ['supabase/schema.sql', 'the consolidated snapshot of the chain, kept in step with it by R31; applied by nothing'],
  ['schema.sql', 'the same snapshot at the repository root, for readers who start there'],
  ['apps/sierra-estates-realty/supabase/schema.sql', 'the app-local copy the prebuild mirrors; applied by nothing'],
  ['supabase/tests/harness.sql', 'RLS test harness: creates its schema inside a test database and rolls back'],
  ['apps/sierra-estates-realty/supabase/tests/harness.sql', 'RLS test harness, app-local copy of the same file'],
  ['packages/open-memory/packages/openmemory-py/src/openmemory/migrations/001_initial.sql', "that package's own migration, applied by that package's tool, never by this repo's chain"],
]);

/** Code, not prose. A document may name the key; a program may read it. */
const CODE = /\.(?:ts|tsx|js|mjs|cjs|mts|cts|py|gs|sh|ps1|toml|ya?ml|example)$/;

export function check() {
  const violations = [];
  const files = trackedFiles();

  // a. DDL lives under a migrations directory, and nothing else applies it.
  for (const file of files) {
    if (!file.endsWith('.sql')) continue;
    if (MIGRATIONS_DIR.test(file)) continue;
    if (SQL_NOT_A_MIGRATION.has(file)) continue;
    let text;
    try {
      text = readText(file);
    } catch {
      continue;
    }
    const m = DDL.exec(text);
    if (m) {
      violations.push({
        file,
        line: lineOf(text, m.index),
        why: `schema change outside supabase/migrations (${m[0].replace(/\s+/g, ' ').toUpperCase()})`,
      });
    }
  }

  for (const file of files) {
    if (!file.startsWith('.github/workflows/')) continue;
    if (file === APPLIER_WORKFLOW) continue;
    let text;
    try {
      text = readText(file);
    } catch {
      continue;
    }
    const m = text.indexOf(APPLIER);
    if (m !== -1) {
      violations.push({
        file,
        line: lineOf(text, m),
        why: `${APPLIER} may only be run by ${APPLIER_WORKFLOW}`,
      });
    }
  }

  // b. The service-key surface is a frozen list, checked in both directions.
  let baseline;
  try {
    baseline = JSON.parse(readText(BASELINE));
  } catch {
    return [
      ...violations,
      { file: BASELINE, line: 1, why: 'the baseline is missing or is not valid JSON, so the key surface is unknown' },
    ];
  }
  const declared = new Set(baseline.files || []);
  const found = new Set();

  for (const file of files) {
    if (!CODE.test(file)) continue;
    if (isTestPath(file)) continue;
    if (file.startsWith('scripts/guards/')) continue;
    if (file.startsWith('docs/')) continue;
    let text;
    try {
      text = readText(file);
    } catch {
      continue;
    }
    const m = KEY.exec(text);
    if (!m) continue;
    found.add(file);
    if (!declared.has(file)) {
      violations.push({
        file,
        line: lineOf(text, m.index),
        why: 'a new file reads a write-capable Supabase key; declare it in ' + BASELINE + ' only with a reason',
      });
    }
  }

  for (const file of declared) {
    if (!found.has(file)) {
      violations.push({
        file: BASELINE,
        line: 1,
        why: `${file} no longer reads a write-capable Supabase key; remove it from the baseline so the list stays true`,
      });
    }
  }

  return violations;
}
