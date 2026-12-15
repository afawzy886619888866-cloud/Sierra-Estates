/**
 * One definition of "this row is a test, not a customer".
 *
 * A private list of IDs lived outside the repo, which protected the counts by
 * habit rather than by mechanism: the next test row nobody remembered to add
 * would be counted as a lead and could land in an audience. This is the single
 * place that decides, and every count and audience goes through it.
 *
 * Two rules, both deliberate:
 *
 *  - Rows are never deleted or hidden. A test row is evidence — it proves the
 *    intake path works — so it stays exactly where it is and is only kept out
 *    of figures and audiences.
 *  - It fails closed. A row whose name cannot be read is treated as a test,
 *    because sending a marketing message to a test row is embarrassing and
 *    skipping one costs nothing.
 */

/** The convention: a test row's name starts with this, case-insensitively. */
export const TEST_LEAD_NAME_PREFIX = 'test';

/** Every column a lead's display name has arrived in, newest first. */
const NAME_KEYS = [
  'fullName',
  'full_name',
  'clientName',
  'client_name',
  'contactName',
  'contact_name',
  'visitorName',
  'visitor_name',
  'name',
] as const;

/** The row's display name, or '' when it carries none. */
export function leadName(row: unknown): string {
  if (!row || typeof row !== 'object') return '';
  const record = row as Record<string, unknown>;
  for (const key of NAME_KEYS) {
    const value = record[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return '';
}

/**
 * True when the row is a test and must not be counted as a customer or reach an
 * audience. No name, or an unreadable one, counts as a test: fail closed.
 */
export function isTestLead(row: unknown): boolean {
  const name = leadName(row).toLowerCase();
  if (!name) return true;
  if (!name.startsWith(TEST_LEAD_NAME_PREFIX)) return false;
  // "TEST" as a word, not the first four letters of a real name: a customer
  // called Tester must stay a customer. The prefix only counts when what
  // follows it is the end of the name or a separator ("TEST - Instinct QA",
  // "test1", "test: villa").
  const rest = name.slice(TEST_LEAD_NAME_PREFIX.length);
  return rest.length === 0 || !/[a-z]/.test(rest[0]);
}

/** Split any list of lead-shaped rows into the real ones and the test ones. */
export function splitTestLeads<T extends Record<string, unknown>>(
  rows: readonly T[],
): { real: T[]; test: T[] } {
  const real: T[] = [];
  const test: T[] = [];
  for (const row of rows) (isTestLead(row) ? test : real).push(row);
  return { real, test };
}

/** How many of these rows are tests. */
export function countTestLeads(rows: readonly Record<string, unknown>[]): number {
  return rows.reduce((n, row) => (isTestLead(row) ? n + 1 : n), 0);
}
