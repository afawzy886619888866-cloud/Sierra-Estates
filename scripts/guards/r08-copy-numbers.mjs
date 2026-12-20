/**
 * R8 — product copy states only what the data says (RULES.md).
 *
 * The failures: the home page claimed "1,900 verified listings" while the page
 * itself contradicted it, a properties page claimed every unit was verified
 * before publication, and a hero billboard claimed "500+ partner agencies".
 * A thousands-grouped number in copy is a claim nobody measured. Counts come
 * from the data, in code.
 */
import { lineOf, main, matches, readText, trackedFiles, isEntrypoint } from './lib.mjs';

export const id = 'r08-copy-numbers';
export const title = 'no written-down count in site copy';

/** JSX text: between a tag close and the next tag open, with no expression in it. */
const JSX_TEXT_NUMBER = />([^<>{}]*\b\d{1,3}(?:,\d{3})+\b[^<>{}]*)</g;

const SITE_COPY = /^apps\/sierra-estates-realty\/(app\/\(site\)|components\/site)\/.*\.tsx$/;

export function check() {
  const violations = [];
  for (const file of trackedFiles()) {
    if (!SITE_COPY.test(file)) continue;
    const text = readText(file);
    for (const m of matches(text, JSX_TEXT_NUMBER)) {
      violations.push({
        file,
        line: lineOf(text, m.index),
        why: `count written into copy: ${m.groups[1].trim().slice(0, 60)}`,
      });
    }
  }
  return violations;
}

if (isEntrypoint(import.meta.url)) main({ id, title, check });
