/**
 * R11 — a status a person reads must say what happened (RULES.md). OPEN.
 *
 * The failure is still live: automation_runs allows only success | failed |
 * skipped, so a run that is in flight is written as `skipped` with the real
 * reason buried in summary.reason = 'in_flight'. The board therefore shows a
 * skipped run for a job that is running right now. Fixing it needs a DDL
 * change, so this guard holds the line instead: the workaround may exist in
 * exactly one place, and it must keep its explanation.
 */
import { main, matches, readText, productCode, isEntrypoint } from './lib.mjs';

export const id = 'r11-status-honesty';
export const title = 'the in-flight "skipped" workaround lives in one explained place';

const OWNER = 'apps/sierra-estates-realty/lib/server/automation-run.ts';
const SKIPPED_INSERT = /status\s*:\s*'skipped'/;

export function check() {
  const violations = [];
  for (const file of productCode()) {
    if (file === OWNER) continue;
    const text = readText(file);
    // Only the ledger this rule is about: automation_runs. A skipped queue row
    // somewhere else is a different fact with a different meaning.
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
  if (!SKIPPED_INSERT.test(owner)) {
    violations.push({ file: OWNER, line: 1, why: 'the in-flight row is gone; R11 and the DDL note need updating in the same commit' });
  }
  if (!/in_flight/.test(owner)) {
    violations.push({ file: OWNER, line: 1, why: 'the in-flight reason is gone — a skipped row would carry no reason at all' });
  }
  return violations;
}

if (isEntrypoint(import.meta.url)) main({ id, title, check });
