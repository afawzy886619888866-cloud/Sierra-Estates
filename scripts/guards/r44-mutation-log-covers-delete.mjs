/**
 * R44 — a delete or an archive leaves a row behind, or it does not happen
 * (RULES.md).
 *
 * The failure (2026-12-23, 04:56 EET): comparing the daily snapshots of 22 Dec
 * and 23 Dec showed 1,958 listings gone. 121 were a cleanup that can name
 * itself. 76 carry another lane's shape. 1,761 rows created 2026-09-27, already
 * archived, were physically deleted inside the window, and the database cannot
 * say who took them: status_history holds zero archived transitions and
 * audit_logs holds no delete events. Same night, 9 viewings and 3,300 followups
 * went with deleted leads, also unlogged.
 *
 * The rule has two halves and this guard holds the static one:
 *
 *   1. static (here): the mutation log exists, it refuses UPDATE/DELETE/TRUNCATE
 *      by trigger, and every table a lead delete can reach carries the delete
 *      trigger. A new FK child of leads fails this guard until someone adds it
 *      to the migration's covered list, which is the whole point: the gap that
 *      cost 1,761 rows was a table nobody was watching.
 *   2. runtime (scripts/mutation-log-probe.mjs): asks the database itself
 *      whether the triggers are present and enabled.
 */
import { isEntrypoint, lineOf, main, matches, readText, trackedFiles } from './lib.mjs';

export const id = 'r44-mutation-log-covers-delete';
export const title = 'every delete and archive leaves a row in an append-only log';

const MIGRATION = 'supabase/migrations/20261223_123_mutation_log.sql';
const SCHEMA = 'supabase/schema.sql';
const PROBE = 'scripts/mutation-log-probe.mjs';
const WORKFLOW = '.github/workflows/mutation-log-guard.yml';

/** Tables in schema.sql that reference public.leads(id), with the line they do it on. */
function leadChildren(schemaText) {
  const found = new Map();
  let table = null;
  schemaText.split('\n').forEach((line, i) => {
    const created = line.match(/CREATE TABLE IF NOT EXISTS public\.(\w+)/);
    if (created) table = created[1];
    if (/REFERENCES public\.leads\(id\)/.test(line) && table) {
      if (!found.has(table)) found.set(table, i + 1);
    }
  });
  return found;
}

/** The covered list, read out of the migration's DO block. */
function coveredTables(migrationText) {
  const block = migrationText.match(/covered TEXT\[\] := ARRAY\[([\s\S]*?)\];/);
  if (!block) return null;
  return matches(block[1], /'([a-z_]+)'/g).map((m) => m.groups[1]);
}

export function check() {
  const violations = [];
  const files = new Set(trackedFiles());

  for (const [file, why] of [
    [MIGRATION, 'the mutation log and its triggers do not exist, so a delete can still happen with no record'],
    [PROBE, 'nothing asks the database whether the triggers are present and enabled'],
    [WORKFLOW, 'nothing runs the probe, so the check could not fail'],
  ]) {
    if (!files.has(file)) violations.push({ file, line: 1, why });
  }
  if (violations.length) return violations;

  const migration = readText(MIGRATION);
  const covered = coveredTables(migration);
  if (!covered) {
    violations.push({ file: MIGRATION, line: 1, why: 'the covered-table list is missing, so coverage cannot be checked' });
    return violations;
  }

  // The log itself must refuse mutation, in the database, not by convention.
  for (const [needle, why] of [
    ['CREATE TABLE IF NOT EXISTS public.mutation_log', 'the append-only log table is not created'],
    ['mutation_log_append_only', 'nothing refuses UPDATE/DELETE on the log, so the record can be rewritten'],
    ['BEFORE TRUNCATE ON public.mutation_log', 'a truncate would erase the record without a trace'],
    ['REVOKE UPDATE, DELETE, TRUNCATE, INSERT ON public.mutation_log', 'application roles keep write rights on the log'],
    ['SECURITY DEFINER', 'the trigger cannot write the log under the caller\'s rights, so a delete would fail or skip it'],
  ]) {
    if (!migration.includes(needle)) violations.push({ file: MIGRATION, line: 1, why });
  }

  const schema = readText(SCHEMA);
  const children = leadChildren(schema);
  const coveredSet = new Set(covered);

  // Every table a lead delete can reach must carry the trigger, because a
  // cascade only fires triggers that exist on the child.
  for (const [table, line] of children) {
    if (!coveredSet.has(table)) {
      violations.push({
        file: SCHEMA,
        line,
        why: `public.${table} references public.leads(id) but has no mutation trigger: a lead delete removes its rows with no record (R44)`,
      });
    }
  }

  // A name in the list that is not a table silently skips (to_regclass is null),
  // which is a gap that reads as coverage.
  const known = new Set([...children.keys(), 'leads', 'listings']);
  for (const table of covered) {
    if (!known.has(table)) {
      violations.push({
        file: MIGRATION,
        line: lineOf(migration, migration.indexOf(`'${table}'`)),
        why: `'${table}' is in the covered list but is not a table in schema.sql, so the trigger is silently skipped`,
      });
    }
  }

  return violations;
}

if (isEntrypoint(import.meta.url)) main({ id, title, check });
