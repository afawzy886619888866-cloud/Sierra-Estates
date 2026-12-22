/**
 * R9 — one canonical backend, named in one place (RULES.md).
 *
 * The failure: on 2026-12-19 the scheduled jobs were pointed at a second
 * Supabase project while the app and .env.example named the first, so work
 * landed in a database nobody was reading. Every project ref in the repo must
 * be the canonical one, or a declared exception with a reason.
 */
import { lineOf, main, matches, readText, trackedFiles, isEntrypoint } from './lib.mjs';

export const id = 'r09-single-backend';
export const title = 'one Supabase project ref, or a declared exception';

/**
 * The live project, established 2026-12-20: this is the one taking writes.
 * The guard's job is to stop a THIRD ref appearing, and to keep every
 * remaining mention of the old one in the declared list below.
 */
const CANONICAL = 'tyubilswpgmyjiaiyogh';

/** Refs that may appear elsewhere, and why. */
const EXCEPTIONS = new Map([
  [
    'gaxfqcietzoonlmatiot',
    'the old project: operator scripts, Apps Script engines and historical documents still name it — ' +
      'every occurrence is listed in docs/SUPABASE_PROJECT_REFS.md; retargeting the live ones is OPEN, see RULES.md R9',
  ],
  ['example', 'the placeholder CI uses so a build can run without credentials'],
]);

const REF = /https:\/\/([a-z0-9]{20})\.supabase\.co/g;

export function check() {
  const violations = [];
  for (const file of trackedFiles()) {
    if (!/\.(ts|tsx|js|mjs|cjs|json|yml|yaml|md|sql|toml|example)$/.test(file)) continue;
    if (/(^|\/)(node_modules|pnpm-lock\.yaml)\//.test(file)) continue;
    let text;
    try {
      text = readText(file);
    } catch {
      continue;
    }
    for (const m of matches(text, REF)) {
      const ref = m.groups[1];
      if (ref === CANONICAL || EXCEPTIONS.has(ref)) continue;
      violations.push({ file, line: lineOf(text, m.index), why: `undeclared Supabase project ${ref}` });
    }
  }
  const env = readText('.env.example');
  if (!env.includes(CANONICAL)) {
    violations.push({ file: '.env.example', line: 1, why: `.env.example does not name the canonical project ${CANONICAL}` });
  }
  return violations;
}

if (isEntrypoint(import.meta.url)) main({ id, title, check });
