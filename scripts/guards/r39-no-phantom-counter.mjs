/**
 * R39 — a counter that only ever reads zero is not a status (RULES.md).
 *
 * The failure (2026-12-22): `skippedDuplicate` was declared in `TierCounters`,
 * zeroed in `emptyCounters()`, summed into `report.totals.skipped` and read by
 * the admin summary — and never written by any code path. Every report said
 * "0 duplicates skipped" because nothing could ever have said anything else.
 * The pipeline does not skip duplicates at all: it refreshes them in place.
 *
 * The rule: a field in a zeroed counter block must be written somewhere other
 * than the zero it starts at, or it is a number that pretends to be a status.
 *
 * Narrow on purpose — it only looks at `return { … }` blocks whose every value
 * is `0`, which is what a counter block looks like. Widening it to every
 * `field: 0` in the tree flagged 36 fields, nearly all of them legitimately
 * written through a spread or a map, and a guard with 35 exceptions is a guard
 * nobody reads.
 */
import { isEntrypoint, lineOf, main, matches, readText, trackedFiles } from './lib.mjs';

export const id = 'r39-no-phantom-counter';
export const title = 'a counter in a zeroed block is written somewhere, not only initialised';

const ROOTS = ['packages/', 'apps/sierra-estates-realty/lib/'];
const COUNTER_BLOCK = /return \{\n((?:\s*[A-Za-z_$][\w$]*: 0,\n)+)\s*\};/g;

export function check() {
  const violations = [];
  for (const file of trackedFiles()) {
    if (!ROOTS.some((r) => file.startsWith(r))) continue;
    if (!/\.tsx?$/.test(file) || /(^|\/)(__tests__|__mocks__)\//.test(file) || /\.(test|spec)\./.test(file)) continue;
    const text = readText(file);
    if (!text.includes(': 0,')) continue;
    for (const block of matches(text, COUNTER_BLOCK)) {
      for (const field of matches(block.groups[1], /^\s*([A-Za-z_$][\w$]*): 0,$/gm)) {
        const name = field.groups[1];
        // A write: increment, decrement, compound assign, or a plain assign
        // (not `==`/`===`, which read).
        const written = new RegExp(`\\b${name}\\s*(?:\\+\\+|--|\\+=|-=|=[^=])`).test(text);
        if (written) continue;
        const offset = block.index + block.text.indexOf(`${name}: 0,`);
        violations.push({
          file,
          line: lineOf(text, offset),
          why: `\`${name}\` is initialised to 0 and never written anywhere — a status no code path can produce`,
        });
      }
    }
  }
  return violations;
}

if (isEntrypoint(import.meta.url)) main({ id, title, check });
