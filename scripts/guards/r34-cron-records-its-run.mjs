/**
 * R34 — a cron route that answers success has written the run it answered for.
 *
 * The failure (2026-12-22): the research sweep exited 0 with no run_id. Nothing
 * in the response was false; nothing was recorded either, so a green answer and
 * a run that never happened looked the same from outside.
 */
import { main, readText, trackedFiles, isEntrypoint } from './lib.mjs';

export const id = 'r34-cron-records-its-run';
export const title = 'a cron that answers success has written its run';

const RUN_WRITE = /\b(markRunStarted|recordAutomationRun|dispatchedRunId|heartbeatRun|touchRun|closeHandoffRun|recordAutomationFailure)\s*\(/;
/**
 * A response that NAMES a run. This is the sharp edge of the failure: the
 * research sweep answered with a run id it never wrote, so the caller believed a
 * run existed. Routes that answer success without claiming a run are a wider gap
 * (seven of them today) and are recorded in docs/RULES-GAPS.md rather than
 * asserted here, because each needs a decision about where its outcome lives.
 */
const NAMES_A_RUN = /\b(run_id|runId)\b/;
const SUCCESS = /NextResponse\.json\(\s*\{[^}]*\b(ok|success)\s*:\s*true/s;

/**
 * Routes whose run id comes from the work itself, not from a dispatcher run.
 */
const DECLARED = new Map([
  ['apps/sierra-estates-realty/app/(en)/api/cron/client-followup/route.ts', 'echoes the id buildDailyPlan minted for its own plan row; there is no dispatcher run to write'],
]);

export function check() {
  const violations = [];
  for (const file of trackedFiles()) {
    if (!/^apps\/sierra-estates-realty\/app\/api\/cron\/[^/]+\/route\.[cm]?[jt]s$/.test(file)) continue;
    const text = readText(file);
    if (!SUCCESS.test(text) || !NAMES_A_RUN.test(text)) continue;
    if (DECLARED.has(file)) continue;
    if (RUN_WRITE.test(text)) continue;
    violations.push({
      file,
      line: 1,
      why: 'answers success naming a run it never wrote: the caller believes a run exists and nothing can show it',
    });
  }
  return violations;
}

if (isEntrypoint(import.meta.url)) main({ id, title, check });
