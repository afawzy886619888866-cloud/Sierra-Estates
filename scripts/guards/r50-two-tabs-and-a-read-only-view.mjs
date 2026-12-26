/**
 * R50 — the workbook is two tabs, and the second one is read-only (RULES.md).
 *
 * The workbook is being cut from 29 tabs to two: `Master_Inventory` holds every
 * unit, and `Available` is a QUERY over it. Two things make that cut hold, and
 * both are static enough to check:
 *
 *   a. Nothing writes into the view. It is a formula in A3; a `values.update`
 *      aimed at it replaces the formula and the view is gone, with no error
 *      anywhere — the tab just stops being a view.
 *
 *   b. No writer creates a tab it cannot find. Six writers did (ensureSheetTab,
 *      the station's ensureTab, workflows 12 and 14, the bound script's
 *      writeLog_, two Apps Script engines). Deleting 27 tabs while those are
 *      armed means the next tick of any of them puts its tab back, and the
 *      workbook un-migrates itself quietly.
 *
 * BASELINE. The Apps Script forks that still insert a sheet are named below. They
 * are copies of projects whose tab vocabulary is not this workbook's, and they
 * should be retired rather than ported; a guard that reddens main for inherited
 * debt makes a real break indistinguishable from the debt. Removing a line from
 * this list is how the debt gets paid: the violation comes back and has to be
 * fixed or re-declared.
 *
 * Not checked here, because a static check cannot see it: whether a writer that
 * passes the allowlist actually runs with creation enabled. That is the runtime
 * half and it is asserted in the tests beside each writer.
 */
import { trackedFiles, readText, lineOf, isTestPath } from './lib.mjs';

export const id = 'r50';
export const title = 'the workbook is two tabs and the view tab is never written to';

/** The second tab, as it appears in A1 notation: 'Available'!A3, `${VIEW_TAB}!A1`. */
const VIEW_TAB_REF = /(?:['"]Available['"]|\$\{[A-Za-z0-9_.]*VIEW[A-Za-z0-9_.]*\})\s*!/;

/** Calls that change a sheet. A range that names the view makes one of these fatal. */
const WRITE_CALL =
  /\.(?:append|update|clear)\s*\(|appendRow\s*\(|setValues?\s*\(|setFormula\s*\(|batchUpdate\s*\(|deleteSheet\s*\(|insertSheet\s*\(|addSheet\b/;

/** Files allowed to create a tab, each for a reason that is not "it was easier". */
const CREATE_ALLOWED = new Map([
  [
    'apps/sierra-estates-realty/lib/server/google-sheets-rest.ts',
    'transport: the batchUpdate passthrough the callers use; it has no opinion about tabs',
  ],
  [
    'workflows/lib/sheets-http.js',
    'transport: the same passthrough for the workflow scripts',
  ],
  [
    'apps/sierra-estates-realty/lib/services/GoogleSheetsV4Service.ts',
    'holds addSheet behind EnsureTabOptions.allowCreate, which defaults to false',
  ],
  [
    'scripts/ops/write-sunday-list.mjs',
    'builds the separate Sunday-list workbook, after refusing any sheet not titled for it',
  ],
]);

/** Inherited debt: Apps Script forks that still insert their own tabs. */
const CREATE_BASELINE = new Map([
  ['scripts/google-apps-script/GoogleAppsScript_SierraEstates_OS.gs', 'fork; retire rather than port'],
  ['scripts/google-apps-script/apps-script-easy-listing.gs', 'fork; retire rather than port'],
  ['scripts/google_apps_script_master_v6.1.gs', 'fork; retire rather than port'],
  ['tools/easy-listing/apps-script-easy-listing.gs', 'fork; retire rather than port'],
  ['tools/sierra-estate-scripts/GoogleAppsScript_SierraEstates_MasterInventory_v7.gs', 'copy of the v7 fork; retire rather than port'],
]);

/** Comments describe calls; they do not make them. Blank them, keep the newlines. */
function stripComments(text) {
  return text
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
    .replace(/(^|[^:])\/\/[^\n]*/g, (m, p1) => p1 + ' '.repeat(m.length - p1.length));
}

const SOURCE = /\.(ts|tsx|js|jsx|mjs|cjs|gs|py)$/;

export function check() {
  const violations = [];
  const files = trackedFiles().filter(
    (f) =>
      SOURCE.test(f) &&
      !isTestPath(f) &&
      !f.startsWith('docs/') &&
      // A guard quotes the call it forbids; it is not making the call.
      !f.startsWith('scripts/guards/'),
  );

  for (const file of files) {
    const text = stripComments(readText(file));

    // (a) a write aimed at the view tab
    for (const match of text.matchAll(new RegExp(WRITE_CALL.source, 'g'))) {
      const line = lineOf(text, match.index);
      const lines = text.split('\n');
      // The range may be built on the line above the call.
      const window = [lines[line - 1], lines[line], lines[line + 1]].filter(Boolean).join(' ');
      if (VIEW_TAB_REF.test(window)) {
        violations.push({
          file,
          line,
          why: `writes into the view tab ("Available" is a QUERY over Master_Inventory, not a table)`,
        });
      }
    }

    // (b) a writer that creates a tab
    const creates = /insertSheet\s*\(|addSheet\b/;
    if (creates.test(text) && !CREATE_ALLOWED.has(file) && !CREATE_BASELINE.has(file)) {
      const idx = text.search(creates);
      violations.push({
        file,
        line: lineOf(text, idx),
        why: 'creates a sheet tab; a missing tab is an error to report, not a tab to insert',
      });
    }
  }

  return violations;
}
