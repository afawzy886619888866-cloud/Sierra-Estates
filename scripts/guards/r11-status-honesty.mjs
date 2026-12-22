/**
 * R11 — a status a person reads must say what happened (RULES.md).
 *
 * The failure (2026-12-20): automation_runs allowed only success | failed |
 * skipped, so a run that was in flight was written as `skipped` with the real
 * reason buried in summary.reason = 'in_flight'. The board showed a skipped run
 * for a job that was running right now.
 *
 * The fix has two halves that must agree, and this guard is what stops them
 * drifting apart:
 *   1. the code opens a row with `status: 'in_flight'` (and keeps a declared,
 *      explained fallback to the old shape for databases without the DDL), and
 *   2. a migration exists that adds `in_flight` to the CHECK.
 * The workaround may still exist in exactly one place, and it must still say
 * why it is there.
 */
import { main, matches, readText, productCode, trackedFiles, isEntrypoint } from './lib.mjs';

export const id = 'r11-status-honesty';
export const title = 'an in-flight run says in_flight, and the DDL that allows it exists';

const OWNER = 'apps/sierra-estates-realty/lib/server/automation-run.ts';
const SKIPPED_INSERT = /status\s*:\s*['"]skipped['"]/;
const IN_FLIGHT_INSERT = /status\s*:\s*(IN_FLIGHT_STATUS|openingStatus)\b/;
/**
 * The opening status may be overridden by the caller (a handed-off job opens as
 * handed_off), so the literal is not always `status: IN_FLIGHT_STATUS`. What has
 * to stay true is that the DEFAULT is in_flight: `openingStatus` must be
 * `start.status ?? IN_FLIGHT_STATUS` and the insert must use it.
 */
const OPENING_STATUS_DEFAULTS_TO_IN_FLIGHT =
  /const\s+openingStatus\s*=\s*start\.status\s*\?\?\s*IN_FLIGHT_STATUS\b/;
/** The DDL that adds the status must be in the tree, unapplied is fine. */
const MIGRATION = /supabase\/migrations\/\d+_.*automation_runs.*\.sql$/;

export function check() {
  const violations = [];

  // 1. Nobody else writes a `skipped` row to this ledger.
  for (const file of productCode()) {
    if (file === OWNER) continue;
    const text = readText(file);
    if (!/automation_runs|RUNS_TABLE/.test(text)) continue;
    for (const m of matches(text, SKIPPED_INSERT)) {
      const window = text.slice(Math.max(0, m.index - 600), m.index + 200);
      if (!/automation_runs|RUNS_TABLE/.test(window)) continue;
      violations.push({
        file,
        line: 1,
        why: 'writes status skipped to automation_runs outside automation-run.ts — the one explained use is there',
      });
    }
  }

  const owner = readText(OWNER);

  // 2. The code opens the row as in_flight. Either the literal, or an opening
  //    status the caller may override — and then the default must be in_flight.
  const opensInFlight =
    /status\s*:\s*IN_FLIGHT_STATUS\b/.test(owner) ||
    (IN_FLIGHT_INSERT.test(owner) && OPENING_STATUS_DEFAULTS_TO_IN_FLIGHT.test(owner));
  if (!opensInFlight) {
    violations.push({
      file: OWNER,
      line: 1,
      why: "markRunStarted no longer opens the row with status: IN_FLIGHT_STATUS — an in-flight run is being recorded as something else",
    });
  }

  // 3. The fallback for a database without the DDL stays declared and explained.
  // The fallback may choose between reasons (handed_off vs in_flight), so the
  // literal is no longer `reason: IN_FLIGHT_REASON` on its own. What must stay
  // true is that the fallback's summary still carries IN_FLIGHT_REASON.
  if (!/in_flight/.test(owner) || !/summary:\s*\{\s*reason:[^}]*IN_FLIGHT_REASON/.test(owner)) {
    violations.push({
      file: OWNER,
      line: 1,
      why: 'the fallback that writes summary.reason = in_flight is gone — a database without migration 079 would reject the insert and open no row at all',
    });
  }
  if (!/migration 079/i.test(owner)) {
    violations.push({
      file: OWNER,
      line: 1,
      why: 'the fallback no longer names migration 079 — a workaround nobody can date is a workaround nobody can remove',
    });
  }

  // 4. The DDL that makes in_flight legal exists in the tree. The table's
  //    original migration does not mention it; the one that adds it must.
  const migrations = trackedFiles().filter((file) => MIGRATION.test(file));
  const addsInFlight = migrations.find((file) => /in_flight/.test(readText(file)));
  if (migrations.length === 0) {
    violations.push({
      file: 'supabase/migrations',
      line: 1,
      why: 'no migration for automation_runs exists at all',
    });
  } else if (!addsInFlight) {
    violations.push({
      file: migrations[migrations.length - 1],
      line: 1,
      why: 'no automation_runs migration adds in_flight to the status CHECK — the code writes a status the CHECK rejects',
    });
  }

  return violations;
}

if (isEntrypoint(import.meta.url)) main({ id, title, check });
