/**
 * ONE MONEY RULE FOR THE WHOLE CONSOLE
 *
 * Owner direction 2026-12-18, after seeing "EGP ٢٥٬٠٠٠٬٠٠٠" next to Latin
 * letters: money reads in Western digits with one thousands separator, never
 * Arabic-Indic digits, in both languages. A zero price renders as a dash with
 * an explanation, because a real zero and an unrecorded price must not look the
 * same on a page he prices from.
 *
 * Why a module and not a formatter per page: the console had four rules at once
 * (en-US, en-EG, ar-EG, and bare toLocaleString() which follows the browser's
 * locale). Every new screen invented its own. Import from here instead, so the
 * next page cannot drift.
 */

/** What a price that was never recorded looks like. */
export const MONEY_UNKNOWN = '—';

const GROUPED = new Intl.NumberFormat('en-US', {
  maximumFractionDigits: 0,
  useGrouping: true,
});

const GROUPED_1 = new Intl.NumberFormat('en-US', {
  maximumFractionDigits: 1,
  useGrouping: true,
});

/** A number a person would read as money: finite and greater than zero. */
export function moneyValue(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n)) return null;
  return n > 0 ? n : null;
}

/** "EGP 25,000,000", or "—" when the price was never recorded. */
export function formatMoney(value: unknown, currency = 'EGP'): string {
  const n = moneyValue(value);
  if (n === null) return MONEY_UNKNOWN;
  return `${currency} ${GROUPED.format(n)}`;
}

/** The tooltip that goes with MONEY_UNKNOWN, and nothing when there is a price. */
export function moneyTitle(value: unknown, label = 'Price'): string | undefined {
  return moneyValue(value) === null ? `${label} not recorded` : undefined;
}

/** "EGP 4,250/m²" for a rate, same rule, one decimal allowed. */
export function formatRate(value: unknown, currency = 'EGP', per = 'm²'): string {
  const n = moneyValue(value);
  if (n === null) return MONEY_UNKNOWN;
  return `${currency} ${GROUPED_1.format(n)}/${per}`;
}

/** Counts and quantities: Western digits, same separator, both languages. */
export function formatCount(value: unknown): string {
  if (value === null || value === undefined || value === '') return MONEY_UNKNOWN;
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n)) return MONEY_UNKNOWN;
  return GROUPED.format(n);
}
