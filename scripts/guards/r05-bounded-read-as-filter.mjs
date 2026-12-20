/**
 * R5 — a bounded read is not a filter (RULES.md).
 *
 * The failure: /api/cron/lead-timers read the newest 500 leads and then asked
 * which of them were stale. A lead older than the 500th could never be found,
 * so it never got its timer — and the dedupe that read the newest 500 followups
 * minted 38,303 duplicate rows for 944 leads. A window is a page, never the
 * population a predicate runs over.
 */
import { lineOf, main, matches, readText, serverCode, isEntrypoint } from './lib.mjs';

export const id = 'r05-bounded-read-as-filter';
export const title = 'a limited read is never filtered for age or staleness';

const BOUNDED_READ = /\blistRecords\s*(?:<[^>]*>)?\s*\(/;
const LIMIT = /\blimit\s*:\s*\d/;
/** Predicates that ask a question about the whole population. */
const POPULATION_PREDICATE = /\b(Date|now|stale|Stale|older|age|days|expired|isLeadStale|isStale)\b/;

export function check() {
  const violations = [];
  for (const file of serverCode()) {
    const text = readText(file);
    if (!text.includes('listRecords')) continue;
    const lines = text.split('\n');
    for (const m of matches(text, BOUNDED_READ)) {
      const callEnd = text.indexOf(';', m.index);
      if (callEnd === -1) continue;
      const call = text.slice(m.index, callEnd);
      if (!LIMIT.test(call)) continue;
      // The variable the rows land in.
      const before = text.slice(Math.max(0, m.index - 120), m.index);
      const assign = before.match(/(?:const|let|var)\s+([A-Za-z0-9_]+)\s*=\s*(?:await\s+)?$/);
      if (!assign) continue;
      const variable = assign[1];
      const after = lines.slice(lineOf(text, callEnd) - 1, lineOf(text, callEnd) + 40).join('\n');
      const filterAt = after.indexOf(`${variable}.filter(`);
      if (filterAt === -1) continue;
      const filterCall = after.slice(filterAt, after.indexOf(');', filterAt) + 2);
      if (POPULATION_PREDICATE.test(filterCall)) {
        violations.push({
          file,
          line: lineOf(text, m.index),
          why: `\`${variable}\` is read with a limit and then filtered for age/staleness — the rows outside the window can never match`,
        });
      }
    }
  }
  return violations;
}

if (isEntrypoint(import.meta.url)) main({ id, title, check });
