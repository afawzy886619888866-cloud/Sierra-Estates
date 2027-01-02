/**
 * The price-sanity rule, for the public read paths.
 *
 * The rule itself lives in exactly one place: `workflows/lib/price-sanity.js`,
 * which the sheets import has used since 2026-12-18 and which the database
 * trigger `guard_publish_price_sanity()` mirrors with the same ceiling. This file is a typed adapter, not a second copy — if the ceiling
 * ever moves it moves in the shared module and every reader follows.
 *
 * Why the public read paths need it at all: the publish gate decides what is
 * ALLOWED to be published, but a row that was already PUBLISHABLE when the gate
 * arrived stays published (the migration says so deliberately, and fixing those
 * rows is the owner's decision). So the detail route and the grid feed have to
 * judge the row they are about to serve, or a direct link keeps serving
 * 700,000,000 EGP for 38 sqm.
 */
import 'server-only';
import {
  MAX_PRICE_PER_SQM_EGP,
  evaluatePriceSanity,
} from '../../../../workflows/lib/price-sanity.js';
// R33 (2027-01-02): the deal-type bands live in exactly one place - the writer's
// module - and every reader asks it. Declaring the numbers a second time here is
// what __tests__/r32 refuses, and rightly: a reader with its own copy of "what is
// impossible" drifts from the writer it is supposed to agree with.
import { priceProblem } from '../../../../packages/db/lib/price-sanity';
import { RENT_FLOOR_EGP, isRentBelowFloor } from '@/lib/inventory/rent-floor';

export { MAX_PRICE_PER_SQM_EGP, evaluatePriceSanity, priceProblem };
export { RENT_FLOOR_EGP, isRentBelowFloor };

/** What the rule says about one row, as the read paths consume it. */
export type PriceSanityVerdict = 'ok' | 'gate' | 'unknown';

/**
 * True when the row carries a price per square metre above the ceiling.
 *
 * `unknown` — no usable price, no area, or a currency that is not EGP — is
 * never treated as impossible here: those rows are a different defect and the
 * rule refuses to guess about them.
 */
export function isPriceImpossible(row: {
  price?: unknown;
  areaSqm?: unknown;
  currency?: unknown;
}): boolean {
  const { verdict } = evaluatePriceSanity(row) as { verdict: PriceSanityVerdict };
  return verdict === 'gate';
}

/**
 * Every price rule a public surface applies to the row it is about to serve.
 *
 * Two rules, both about the number itself: the per-sqm ceiling above, and the
 * rent floor (R32, 1,000 EGP a month). They are separate rules with separate
 * modules, and every public read applies both — the detail route, the property
 * page, the grid feed and the sitemap. Keeping one entry point is what stops a
 * new surface from picking up half the rule, which is how six sub-floor rents
 * stayed reachable by direct link after the gate that refuses them landed.
 */
export function isPriceRefused(row: {
  price?: unknown;
  areaSqm?: unknown;
  currency?: unknown;
  mode?: unknown;
  dealType?: unknown;
  deal_type?: unknown;
  priceCurrency?: unknown;
  price_currency?: unknown;
}): boolean {
  // THE DEAL-TYPE BANDS JOIN THE NUMBER RULES (2027-01-02). A price that cannot
  // belong to its deal type is as impossible as a price that cannot belong to
  // its area, and until now nothing on a public read path tested it: five
  // Mivida apartments at 60,000-120,000 EGP were served as "For Sale" because a
  // tiny sale price is not an impossible price per square metre. The writer has
  // refused that shape since 2026-12-23; the readers did not.
  return isPriceImpossible(row) || isRentBelowFloor(row) || priceProblem(row as Record<string, unknown>) !== null;
}
