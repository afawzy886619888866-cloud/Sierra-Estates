/**
 * R8 — product copy states only what the data says (RULES.md).
 *
 * The failures: the home page claimed "1,900 verified listings" while the page
 * itself contradicted it, a properties page claimed every unit was verified
 * before publication, and a hero billboard claimed "500+ partner agencies".
 * A thousands-grouped number in copy is a claim nobody measured. Counts come
 * from the data, in code.
 *
 * Two things this must not do, both learned on 2026-12-21 when main added a
 * comment to CompoundsPage.tsx that quotes the figures the page used to print:
 * a comment is not copy, and TypeScript between two tags is not JSX text. The
 * scan therefore blanks comments first, and a candidate span may not contain
 * the punctuation of code (a statement, a type argument, an array or a call
 * argument) — only prose.
 */
import { lineOf, main, matches, readText, trackedFiles, isEntrypoint } from './lib.mjs';

export const id = 'r08-copy-numbers';
export const title = 'no written-down count in site copy';

/** JSX text: between a tag close and the next tag open, with no expression and no code in it. */
const JSX_TEXT_NUMBER = />([^<>{};=[\]]*\b\d{1,3}(?:,\d{3})+\b[^<>{};=[\]]*)</g;

const SITE_COPY = /^apps\/sierra-estates-realty\/(app\/\(site\)|components\/site)\/.*\.tsx$/;

/** Replace every comment with spaces, keeping every offset and newline in place. */
function blankComments(text) {
  let out = text;
  const blank = (s) => s.replace(/[^\n]/g, ' ');
  out = out.replace(/\/\*[\s\S]*?\*\//g, blank);
  out = out.replace(/(^|[^:'"`\\])\/\/[^\n]*/g, (m, lead) => lead + blank(m.slice(lead.length)));
  return out;
}

export function check() {
  const violations = [];
  for (const file of trackedFiles()) {
    if (!SITE_COPY.test(file)) continue;
    const text = blankComments(readText(file));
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
