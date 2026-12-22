/**
 * R31 — the migrations the Worker bundles are the migrations in the repository.
 *
 * The failure (2026-12-22, this morning): the app carries a byte-for-byte copy of
 * `supabase/migrations` at `apps/sierra-estates-realty/supabase/migrations`,
 * because repo-root paths are unreachable inside the Worker bundle. A file that
 * exists at the root and not in the copy is a migration the deploy never sees:
 * main went red and every deploy stopped for two hours because of one.
 *
 * The rule: the two trees are the same set of files with the same bytes. A
 * missing copy is a red build that names the file; a copy with no source at the
 * root is a stray that would be applied and could not be traced.
 */
import { main, readText, trackedFiles, isEntrypoint } from './lib.mjs';

/** git lists a tracked file that was deleted from the tree; that is missing, not a crash. */
function readOrNull(path) {
  try {
    return readText(path);
  } catch {
    return null;
  }
}

export const id = 'r31-migrations-mirror';
export const title = 'every root migration has a byte-identical copy in the app';

const ROOT = 'supabase/migrations/';
const MIRROR = 'apps/sierra-estates-realty/supabase/migrations/';

export function check() {
  const violations = [];
  const tracked = trackedFiles();
  const rootFiles = tracked.filter((f) => f.startsWith(ROOT) && f.endsWith('.sql')).map((f) => f.slice(ROOT.length));
  const mirrorFiles = new Set(
    tracked.filter((f) => f.startsWith(MIRROR) && f.endsWith('.sql')).map((f) => f.slice(MIRROR.length)),
  );

  for (const name of rootFiles) {
    const mirrorText = mirrorFiles.has(name) ? readOrNull(MIRROR + name) : null;
    if (mirrorText === null) {
      violations.push({
        file: MIRROR + name,
        line: 1,
        why: `missing: ${ROOT}${name} exists and the app copy does not, so the deploy never sees this migration`,
      });
      continue;
    }
    if (readOrNull(ROOT + name) !== mirrorText) {
      violations.push({
        file: MIRROR + name,
        line: 1,
        why: `differs from ${ROOT}${name}: the bundled copy is not the migration in the repository`,
      });
    }
  }

  const rootSet = new Set(rootFiles);
  for (const name of mirrorFiles) {
    if (!rootSet.has(name)) {
      violations.push({
        file: MIRROR + name,
        line: 1,
        why: `no source at ${ROOT}${name}: a bundled migration with no repository file cannot be traced`,
      });
    }
  }
  return violations;
}

if (isEntrypoint(import.meta.url)) main({ id, title, check });
