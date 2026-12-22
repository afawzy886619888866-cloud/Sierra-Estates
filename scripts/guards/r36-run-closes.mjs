/**
 * R36 — a run that opens a row closes it.
 *
 * The failure (2026-12-22): finishRun ran out of budget and wrote nothing, so a
 * run that started never reported an end. The row sat in_flight until the
 * killed-run sweep guessed, which is a guess standing in for a fact.
 */
import { main, readText, trackedFiles, isEntrypoint } from './lib.mjs';

export const id = 'r36-run-closes';
export const title = 'a file that opens a run row also closes it';

const OPENS = /\bmarkRunStarted\s*\(/;
const CLOSES = /\b(closeHandoffRun|recordAutomationRun|recordAutomationFailure)\s*\(/;

export function check() {
  const violations = [];
  for (const file of trackedFiles()) {
    if (!/\.(ts|tsx|mjs|cjs|js)$/.test(file)) continue;
    if (/(^|\/)(node_modules|\.next)\//.test(file)) continue;
    if (/(^|\/)(__tests__|fixtures?)\//.test(file)) continue;
    const text = readText(file);
    if (!OPENS.test(text)) continue;
    if (CLOSES.test(text)) continue;
    violations.push({
      file,
      line: 1,
      why: 'opens a run row and never closes it: a started run with no end is left for the killed-run sweep to guess at',
    });
  }
  return violations;
}

if (isEntrypoint(import.meta.url)) main({ id, title, check });
