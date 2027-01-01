/**
 * Is this listing a rent, a sale, or neither?
 *
 * WHY (2027-01-01). A unit page decided it with one line:
 *
 *   const mode = u.mode === 'rent' || u.dealType === 'rent' ? 'rent' : 'sale';
 *
 * Anything that was not exactly 'rent' became a SALE - a missing field, a
 * 'resale', a 'furnished_rent', a shape that carries only purpose: 'for-rent'.
 * The page then printed a sale badge, called a monthly figure an "advertised
 * total sale price", and ran the finance and ROI calculator on purchase numbers.
 * On unit INV-341BF94B82C4 (Mivida, 96,000 EGP) that is what a client read.
 *
 * Meanwhile the catalogue asked a different question of the same row
 * (effectiveDealMode: a price below the rent ceiling is a rent whatever the row
 * says), so the card said "96,000 EGP / mo" and the page it opened said "for
 * sale". Two rules, one row, two answers, and the customer caught in between.
 *
 * The rule here is the one both surfaces should share: say what the row says,
 * and when the row and the price scale disagree, say UNKNOWN rather than pick
 * the answer that happens to be convenient. A price with no confirmed offer
 * type is shown with no transaction claimed and no finance calculator, because
 * a calculator on an unknown transaction is a number invented twice.
 */

export type OfferType = 'rent' | 'sale' | 'unknown';

import { RENT_SCALE_CEILING } from './properties-contract';

/** The same ceiling the catalogue reclassifies with, imported so the two rules
 *  cannot drift apart again. */
export { RENT_SCALE_CEILING };

const RENT_WORDS = new Set(['rent', 'rental', 'furnished_rent', 'for-rent', 'for rent', 'إيجار']);
const SALE_WORDS = new Set(['sale', 'resale', 'for-sale', 'for sale', 'بيع']);

function word(value: unknown): string {
  return String(value ?? '').trim().toLowerCase();
}

/**
 * The offer type of a listing, or 'unknown' when the row does not say or says
 * something the price contradicts.
 *
 * `mode` and `dealType` are two spellings of the same fact in different shapes;
 * whichever names one is taken, and a shape that names none is unknown - not
 * sale.
 */
export function offerTypeOf({ mode, dealType, price }: { mode?: unknown; dealType?: unknown; price?: unknown }): OfferType {
  const named = [word(mode), word(dealType)].filter(Boolean);
  const rent = named.some((v) => RENT_WORDS.has(v));
  const sale = named.some((v) => SALE_WORDS.has(v));
  const value = Number(price) || 0;

  // The row says rent: that is an answer, and a rent price is not a sale price.
  if (rent && !sale) return 'rent';
  // The row says sale and the price is a sale-scale number: an answer.
  if (sale && !rent) return value > 0 && value < RENT_SCALE_CEILING ? 'unknown' : 'sale';
  // Both or neither: the row does not settle it.
  if (rent && sale) return 'unknown';
  // Nothing named it. The price scale may still suggest a rent, but a suggestion
  // is not a claim about the transaction, so it stays unknown.
  return 'unknown';
}

/** True only when the transaction is confirmed, for gating a calculator. */
export function hasConfirmedOfferType(type: OfferType): boolean {
  return type === 'rent' || type === 'sale';
}
