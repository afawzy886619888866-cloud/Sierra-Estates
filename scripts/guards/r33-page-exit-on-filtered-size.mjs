/**
 * R33 — a paging loop's exit test is the raw page size (RULES.md).
 *
 * The failure: /api/inventory paged 1,000 rows at a time up to a 5,000-row
 * budget and dropped each page's price-gated rows before appending it. It then
 * decided "that was the last page" from the length of the FILTERED array, so a
 * single gated row in the newest page ended the read after 1,000 of the 5,000
 * rows — and the owner's public selection was ranked over a fifth of its budget
 * while the code said otherwise. 2026-12-22.
 *
 * R5 next door asks whether a limited read is filtered for a population
 * predicate. This asks the different question that bug raised: does a loop
 * decide it has reached the end of the table from a number the gate changed?
 *
 * The rule, in one sentence: end-of-data is a short page from the source, never
 * a page that a filter thinned.
 */
import { endOfBlock, isEntrypoint, lineOf, main, matches, readText, serverCode } from './lib.mjs';

export const id = 'r33-page-exit-on-filtered-size';
export const title =
  "a paging loop's exit test is the raw page size, never the size of a filtered array";

/** `data.length < PAGE`, `rows.length !== pageSize`, `page.length <= BATCH` … */
const PAGE_EXIT =
  /\b([A-Za-z_$][\w$]*)\.length\s*(?:<|<=|!==|===|<|>)\s*(?:[A-Z][A-Z0-9_]*|pageSize|page_size|PAGE_SIZE|PAGE|page|limit|LIMIT)\b/;

/** Evidence that this file actually pages a source, so we are not policing a
 *  plain array length. */
const PAGING = /\.range\s*\(|\+=\s*(?:[A-Z][A-Z0-9_]*|pageSize|PAGE)\b|\.offset\s*\(/;

/** Function names in this file whose return value passes through `.filter(`. */
function functionsReturningAFilteredArray(text) {
  const names = new Set();
  const decls = [
    /(?:export\s+)?(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\([^)]*\)[^{]*\{/g,
    /(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*(?::[^=;{]*)?=>\s*\{/g,
  ];
  for (const re of decls) {
    for (const m of matches(text, re)) {
      const open = text.indexOf('{', m.index + m.text.length - 1);
      if (open === -1) continue;
      const close = endOfBlock(text, open);
      if (close === -1) continue;
      const body = text.slice(open, close + 1);
      if (/\.filter\s*\(/.test(body)) names.add(m.groups[1]);
    }
  }
  return names;
}

/** The nearest assignment to `name` BEFORE `at`, as its right-hand-side text.
 *  Scoped to the loop that is asking the question: the same name in another
 *  method of the file says nothing about this one. */
function assignmentBefore(text, name, at, window = 120) {
  const re = new RegExp(`(?:const|let|var)\\s+${name}\\b[^=;]*=|(?<![.\\w$])${name}\\s*=(?!=)`, 'g');
  const floor = text.lastIndexOf('\n', at - window * 60);
  let best = null;
  for (const m of matches(text.slice(Math.max(0, floor)), re)) {
    const index = Math.max(0, floor) + m.index;
    if (index >= at) break;
    best = index;
  }
  if (best === null) return '';
  const end = text.indexOf(';', best);
  return text.slice(best, end === -1 ? best + 300 : end);
}

export function check() {
  const violations = [];
  for (const file of serverCode()) {
    const text = readText(file);
    if (!text.includes('.filter(') || !PAGING.test(text)) continue;
    const filteredFns = functionsReturningAFilteredArray(text);
    const cache = new Map();
    const isFiltered = (name, at) => {
      const key = `${name}@${at}`;
      if (cache.has(key)) return cache.get(key);
      const rhs = assignmentBefore(text, name, at);
      const hit =
        /\.filter\s*\(/.test(rhs) ||
        [...filteredFns].some((fn) => new RegExp(`await\\s+${fn}\\s*\\(`).test(rhs));
      cache.set(key, hit);
      return hit;
    };
    for (const re of [PAGE_EXIT]) {
      for (const m of matches(text, re)) {
        const name = m.groups[1];
        if (!isFiltered(name, m.index)) continue;
        const line = lineOf(text, m.index);
        // The line itself, for the report — a guard that cannot be argued with
        // is a guard nobody trusts.
        const source = text.split('\n')[line - 1].trim().slice(0, 140);
        violations.push({
          file,
          line,
          why:
            `\`${name}\` decides the end of a paged read, but its value is a filtered array — ` +
            `a page the filter thinned is not the last page (${source})`,
        });
      }
    }
  }
  return violations;
}

if (isEntrypoint(import.meta.url)) main({ id, title, check });
