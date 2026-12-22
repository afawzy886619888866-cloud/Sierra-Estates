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

export { MAX_PRICE_PER_SQM_EGP, evaluatePriceSanity };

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
