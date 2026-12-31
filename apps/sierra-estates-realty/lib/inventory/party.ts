/**
 * Who a unit came from — one rule, one place.
 *
 * Owner instruction 2026-12-18: anything whose source or owner field says
 * owner, or the Arabic مالك, or any equivalent of it in either language, counts
 * as an owner unit. Do not use a source_channel whitelist as the primary test.
 *
 * So the primary test is now TEXT, case-insensitive, over every party-bearing
 * field a caller has: owner / owners / owner's / مالك / المالك / المالكين.
 * A broker test exists too, but only as the second question — a row that says
 * owner anywhere wins, because that is the rule the owner gave.
 *
 * Both the public inventory producer (app/(en)/api/inventory/route.ts, whose
 * `segments` block feeds the site) and the admin units studio call this, so the
 * two can never disagree about what an owner unit is. Changing the rule means
 * changing this file.
 */

/** The owner vocabulary, both languages. Word-ish boundaries keep "owner" out of unrelated words. */
const OWNER_PATTERNS: RegExp[] = [
  /(^|[^a-z])owners?([^a-z]|$)/i,
  /(^|[^a-z])owner'?s([^a-z]|$)/i,
  /مالك/,
  /المالك/,
];

/** The broker vocabulary. Checked only after the owner test fails. */
const BROKER_PATTERNS: RegExp[] = [
  /(^|[^a-z])brokers?([^a-z]|$)/i,
  /(^|[^a-z])agents?([^a-z]|$)/i,
  /property[_\s-]?finder/i,
  /dubizzle/i,
  /بروكر/,
  /وسيط/,
];

const asText = (values: unknown[]): string =>
  values
    .filter((value) => value !== null && value !== undefined)
    .map((value) => String(value))
    .join(' ')
    .toLowerCase();

/** True when any of the given fields says owner, in either language. */
export function isOwnerText(...values: unknown[]): boolean {
  const text = asText(values);
  if (!text) return false;
  return OWNER_PATTERNS.some((re) => re.test(text));
}

/** True when any of the given fields says broker, in either language. */
export function isBrokerText(...values: unknown[]): boolean {
  const text = asText(values);
  if (!text) return false;
  return BROKER_PATTERNS.some((re) => re.test(text));
}

export type UnitParty = 'owner' | 'broker' | 'unknown';

/**
 * The classification, in the owner's order: owner text first, then broker text,
 * then unknown. Never a whitelist, never a guess.
 */
export function classifyParty(...values: unknown[]): UnitParty {
  if (isOwnerText(...values)) return 'owner';
  if (isBrokerText(...values)) return 'broker';
  return 'unknown';
}
