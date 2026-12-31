/**
 * R54 — a column a rule reads is in the query that feeds it (RULES.md).
 *
 * On 30 Dec the snapshot builder stopped selecting published_at and
 * reconfirmed_at. The mapper then set listedAt to null on every unit, and
 * isListingExpired fails open on an undated row by design, so the catalogue kept
 * every unit the detail read refuses: /api/listings/count said 181, the sitemap
 * listed those 181, and 145 of them answered 404.
 *
 * Nothing failed, because a column that is not selected is not an error in
 * PostgREST - it is an absent field. The contract is the list, and this guard
 * holds the two columns the freshness rule cannot work without.
 */
import { readText } from './lib.mjs';

export const id = 'r54';
export const title = 'the columns the freshness rule reads are in the select list';

const BUILDER = 'scripts/inventory/snapshot-to-kv.mts';

/** Columns isListingExpired needs. Named here because the rule reads them. */
const DATE_COLUMNS = ['published_at', 'reconfirmed_at'];

export function check() {
  const violations = [];
  const text = readText(BUILDER);

  const start = text.indexOf('const COLUMNS');
  if (start === -1) {
    violations.push({
      file: BUILDER,
      line: 1,
      why: 'the select list (const COLUMNS) is gone: this guard cannot tell what the read asks for',
    });
    return violations;
  }
  const end = text.indexOf(';', start);
  const columns = text.slice(start, end === -1 ? undefined : end);

  for (const column of DATE_COLUMNS) {
    if (!columns.includes(column)) {
      violations.push({
        file: BUILDER,
        line: 1,
        why: `${column} is not selected, and the freshness rule reads it: an unselected column is null, and a null date fails open`,
      });
    }
  }

  if (!/isListingExpired/.test(text)) {
    violations.push({
      file: BUILDER,
      line: 1,
      why: 'the freshness rule is no longer called here; if it moved, move these columns and this guard with it',
    });
  }

  return violations;
}
