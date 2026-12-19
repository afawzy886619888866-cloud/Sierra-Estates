/**
 * THE PUBLISH GATE, IN ONE PLACE — mirrored, not re-implemented.
 *
 * The authority is the database trigger `listings_publish_price_sanity`
 * (supabase/migrations/20261218_071_publish_price_sanity_gate.sql). It cannot
 * be bypassed, and the grid never pretends otherwise: an edit that breaks it
 * comes back from Postgres with the trigger's own message, and that message is
 * what the row shows.
 *
 * This file exists for two narrow jobs:
 *   1. the local preview store (used to render the grid on a machine with no
 *      database credentials) applies the same rule, so the preview cannot show
 *      a write the real database would refuse;
 *   2. a test can pin the rule without a database.
 *
 * It follows the trigger exactly, including the two things that are easy to get
 * wrong: a metadata-only update to an already-publishable row is NEVER blocked,
 * and a row carrying human verification (verified_at / verified_by) outranks
 * the gate.
 */

export const PRICE_GATE_CEILING_EGP = 500_000;

/** Fields whose change makes the gate re-judge an already-publishable row. */
export const GATE_INPUT_FIELDS = ['price', 'area_sqm', 'price_currency'] as const;

export type PriceGateVerdict =
  | { blocked: false; reason: null }
  | { blocked: true; reason: string; pricePerSqm: number };

const num = (value: unknown): number => {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
};

const blank = (value: unknown): boolean =>
  value === null || value === undefined || String(value).trim() === '';

/**
 * Judge one write the way the trigger does.
 *
 * @param before the row before the write (null for an insert)
 * @param after  the row after the write
 */
export function judgePriceGate(
  before: Record<string, unknown> | null,
  after: Record<string, unknown>,
): PriceGateVerdict {
  if (String(after.publish_status ?? '') !== 'PUBLISHABLE') return { blocked: false, reason: null };

  const wasPublishable = String(before?.publish_status ?? '') === 'PUBLISHABLE';
  const priceMoved = !before || num(before.price) !== num(after.price);
  const areaMoved = !before || num(before.area_sqm) !== num(after.area_sqm);
  const currencyMoved =
    !before || String(before.price_currency ?? '') !== String(after.price_currency ?? '');
  const gateInputsMoved = priceMoved || areaMoved || currencyMoved;

  // A metadata-only update to an already-live row is never blocked.
  if (before && wasPublishable && !gateInputsMoved) return { blocked: false, reason: null };

  // Human verification outranks the gate.
  if (!blank(after.verified_at)) return { blocked: false, reason: null };
  if (!blank(after.verified_by)) return { blocked: false, reason: null };

  // Judge only what can be judged.
  const price = num(after.price);
  const area = num(after.area_sqm);
  if (price <= 0 || area <= 0) return { blocked: false, reason: null };
  if (String(after.price_currency ?? '').toUpperCase() !== 'EGP') return { blocked: false, reason: null };

  const perSqm = price / area;
  if (perSqm <= PRICE_GATE_CEILING_EGP) return { blocked: false, reason: null };

  const code = String(after.code ?? after.id ?? '(no code)');
  return {
    blocked: true,
    pricePerSqm: perSqm,
    reason:
      `publish blocked by price-sanity gate: unit ${code} is ${Math.round(price)} EGP for ` +
      `${area} sqm = ${Math.round(perSqm)} EGP/sqm, above the ${PRICE_GATE_CEILING_EGP} EGP/sqm ceiling. ` +
      'Fix the price, or set verified_by/verified_at to publish it deliberately.',
  };
}
