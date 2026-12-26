/**
 * A price that contradicts the row it sits on (RULES.md R30).
 *
 * The failure this exists for (2026-12-22): 2,434 rows carried a monthly rent
 * band on a listing whose mode is sale, and the scoring engine could not score
 * price on 228 of 380 units because of it. Nothing rejected the row: every door
 * wrote whatever number the message contained, and the contradiction only showed
 * up later, on a page a customer reads.
 *
 * The bands are policy, not valuation, and they are the same numbers the Arabic
 * parser uses to decide whether a price fits the mode it was read in
 * (packages/arabic-nlp/index.js, priceFitsMode). Two gates with two policies
 * would be worse than none: the parser would reject a row the writer accepts. A sale listing below SALE_FLOOR_EGP is a
 * monthly rent written into a sale row, not a cheap flat; a rent listing above
 * RENT_CEILING_EGP is a sale price written into a rent row; and a rent listing
 * below RENT_FLOOR_EGP (added 2026-12-26) is a number that was read wrong —
 * three rents were live on the site at 8, 8 and 6 EGP a month for 175, 160 and
 * 155 sqm. All three bands are declared here, once, so the guard can prove
 * they are not re-invented at a call site. The rent floor is the same 1,000
 * EGP the publish gate has carried since 2026-12-23, so the writer and the gate
 * cannot disagree about what an impossible rent is.
 *
 * What this deliberately does not do: refuse the 5,000,000 placeholder. That
 * number is also a plausible price for a villa, so a rule against it would
 * reject real listings; it is a data decision for Ahmed, not a shape a validator
 * can see.
 */
export const SALE_FLOOR_EGP = 500_000;
export const RENT_CEILING_EGP = 400_000;
/** Below this, a monthly rent is a misread number, not a cheap flat. */
export const RENT_FLOOR_EGP = 1_000;

export type PriceProblem = { code: string; message: string };

type Row = Record<string, unknown>;

/** The mode as the doors spell it, folded to sale or rent. */
export function modeOf(row: Row): 'sale' | 'rent' | null {
  const raw = String(row.mode ?? row.dealType ?? row.deal_type ?? '').trim().toLowerCase();
  if (!raw) return null;
  if (['sale', 'resale', 'بيع', 'sale '].includes(raw)) return 'sale';
  if (['rent', 'rental', 'إيجار', 'ايجار', 'للإيجار'].includes(raw)) return 'rent';
  return null;
}

/**
 * The reason this row's price cannot be true, or null when it can.
 * A row whose mode is not sale or rent is left alone: this rule knows only the
 * two shapes the failure came from.
 */
export function priceProblem(row: Row): PriceProblem | null {
  const mode = modeOf(row);
  if (!mode) return null;

  const raw = row.price;
  const price = typeof raw === 'number' ? raw : Number(String(raw ?? '').replace(/[^\d.-]/g, ''));
  if (!Number.isFinite(price) || price <= 0) {
    return { code: 'price_missing', message: `a ${mode} listing needs a price; got ${JSON.stringify(raw ?? null)}` };
  }

  if (mode === 'sale' && price < SALE_FLOOR_EGP) {
    return {
      code: 'rent_band_on_sale_row',
      message: `a sale listing cannot carry ${price} EGP: that is a monthly rent band (sale floor is ${SALE_FLOOR_EGP} EGP)`,
    };
  }
  if (mode === 'rent' && price < RENT_FLOOR_EGP) {
    return {
      code: 'rent_below_floor',
      message: `a rent listing cannot carry ${price} EGP a month: that is below the rent floor (${RENT_FLOOR_EGP} EGP), so the number was read wrong`,
    };
  }
  if (mode === 'rent' && price > RENT_CEILING_EGP) {
    return {
      code: 'sale_price_on_rent_row',
      message: `a rent listing cannot carry ${price} EGP: that is a sale price (rent ceiling is ${RENT_CEILING_EGP} EGP a month)`,
    };
  }
  return null;
}

export class PriceSanityError extends Error {
  readonly code: string;
  constructor(problem: PriceProblem) {
    super(problem.message);
    this.name = 'PriceSanityError';
    this.code = problem.code;
  }
}
