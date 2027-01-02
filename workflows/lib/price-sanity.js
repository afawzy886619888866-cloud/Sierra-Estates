'use strict';
/**
 * Price-sanity gate for sheet-sourced listings (2026-12-18).
 *
 * Why this exists: two Al Rehab resales (REH-S-2120 at 650,000,000 EGP for
 * 127 sqm and REH-S-2227 at 870,300,170 EGP for 103 sqm) were live on the
 * public grid. The Master_Inventory sheet itself carries those digits
 * (raw_data.sheet_price_raw "650000000" / "870300170"), and nothing in the
 * import tested a price against its area, so whatever the sheet said went
 * straight to the map. This is the missing test.
 *
 * The rule is deliberately narrow, because a gate that guesses is worse than
 * no gate:
 *
 *   • It only fires when there is a usable price AND a usable area AND the
 *     row's currency is explicitly EGP. Price-per-sqm is the only signal that
 *     separates "expensive" from "impossible", and it does not exist without
 *     an area.
 *   • A row with no area is NOT dropped and NOT gated. It is `unknown`, which
 *     is honest: a 468-row population of 100M+ units with no area at all is a
 *     different defect (missing area) and needs its own rule, not this one.
 *   • A row whose currency is not EGP (or is unlabeled, which the sheet sync
 *     preserves as NULL rather than assuming) is `unknown` too. Converting
 *     USD to EGP to test a ceiling would fabricate the number the gate is
 *     meant to protect.
 *
 * Threshold: 500,000 EGP/sqm. The measured Cairo market median on 2026-12-17
 * was 54,622 EGP/sqm over 1,127 publishable sale/resale rows (p75 78,125), so
 * this fires at roughly 9x the median and 6x p75. It is a ceiling for
 * impossible data, not a price model: a genuinely exceptional unit stays
 * under it, and a unit that trips it is worth a human look before the public
 * sees it.
 */

/** Rows above this price per square metre are held for review. */
const MAX_PRICE_PER_SQM_EGP = 500_000;

/** Reference point for the human-readable reason (17 Dec 2026 recompute). */
const MARKET_MEDIAN_PRICE_PER_SQM_EGP = 54_622;

const fmt = (n) => Math.round(Number(n) || 0).toLocaleString('en-US');

/**
 * Classify one row.
 *
 * @param {{price?: unknown, areaSqm?: unknown, currency?: unknown}} row
 * @returns {{verdict: 'ok'|'gate'|'unknown', pricePerSqm: number|null, reason: string}}
 */
function evaluatePriceSanity({ price, areaSqm, currency } = {}) {
  const p = Number(price);
  const a = Number(areaSqm);
  const cur = currency == null ? '' : String(currency).trim().toUpperCase();

  if (!Number.isFinite(p) || p <= 0) {
    return { verdict: 'unknown', pricePerSqm: null, reason: 'no usable price' };
  }
  if (!Number.isFinite(a) || a <= 0) {
    return {
      verdict: 'unknown',
      pricePerSqm: null,
      reason: 'no usable area — a price-per-sqm ceiling cannot be applied (missing-area rows need their own rule)',
    };
  }
  if (cur !== 'EGP') {
    return {
      verdict: 'unknown',
      pricePerSqm: null,
      reason: `currency ${cur || '(unlabeled)'} is not EGP — no conversion is guessed`,
    };
  }

  const ppm = p / a;
  if (ppm > MAX_PRICE_PER_SQM_EGP) {
    return {
      verdict: 'gate',
      pricePerSqm: Math.round(ppm),
      reason:
        `price-sanity gate: ${fmt(p)} EGP for ${a} sqm (${fmt(ppm)} EGP/sqm, ` +
        `~${(ppm / MARKET_MEDIAN_PRICE_PER_SQM_EGP).toFixed(0)}x the ${fmt(MARKET_MEDIAN_PRICE_PER_SQM_EGP)} EGP/sqm market median) ` +
        '— re-verify the source price before publishing',
    };
  }
  return { verdict: 'ok', pricePerSqm: Math.round(ppm), reason: '' };
}

/**
 * The status_history entry written when this gate holds a row back. Same shape
 * the two Al Rehab rows were quarantined with on 2026-12-18, so every gated
 * row is logged the same way: what changed, from what to what, the price and
 * area at the time, and why.
 */
function buildGateHistoryEntry({ price, areaSqm, pricePerSqm, currency = 'EGP', from = 'PUBLISHABLE', at, by } = {}) {
  const p = Number(price);
  const a = Number(areaSqm);
  return {
    at: at || new Date().toISOString(),
    by: by || 'price-sanity gate (workflows/08-units-sync)',
    ...(from ? { from } : {}),
    to: 'REVIEW_REQUIRED',
    note: evaluatePriceSanity({ price: p, areaSqm: a, currency }).reason,
    price_at_gate: p,
    area_sqm: a,
    price_per_sqm: pricePerSqm ?? Math.round(p / a),
  };
}

/**
 * What the gate does with one row on the IMPORT's update path.
 *
 * The sheets sync is data ingestion and must never undo a human decision, so
 * the default is to leave publish_status alone. Two cases override that, and
 * they are the whole point of the gate:
 *
 *   'demote' — the row is live with an impossible price and this run brought a
 *              new price in (or the operator turned the sweep on). Left alone,
 *              this is exactly how REH-S-2120 and REH-S-2227 stayed on the map.
 *   'list'   — the row is already live with an impossible price that did not
 *              change in this run: the existing backlog. It is reported, never
 *              demoted as a side effect of a sync; that is one decision for the
 *              owner, taken once, not a surprise spread across a nightly run.
 *
 * @returns {'demote'|'list'|'none'}
 */
function priceGateAction({ verdict, isLive, priceChanged, sweepExisting = false } = {}) {
  if (verdict !== 'gate' || !isLive) return 'none';
  if (priceChanged || sweepExisting) return 'demote';
  return 'list';
}


/**
 * The deal-type bands: a price that cannot belong to the deal it sits on
 * (2027-01-02, R33).
 *
 * The failure this exists for: five Mivida apartments were live as SALES at
 * 60,000-120,000 EGP for 148-208 sqm - 288 to 649 EGP per sqm against a 54,622
 * median - and the price-per-sqm ceiling above never fires on them, because a
 * tiny price is not an impossible price per square metre. They are monthly
 * rents on sale rows, and every public surface served them as "For Sale".
 *
 * The same three numbers the writer has used since 2026-12-23 (and that
 * packages/db/lib/price-sanity.ts declares for the write path):
 *   - a SALE below SALE_FLOOR_EGP is a monthly rent written into a sale row
 *   - a RENT above RENT_CEILING_EGP is a sale price written into a rent row
 *   - a RENT below RENT_FLOOR_EGP is a number that was read wrong
 *
 * The two declarations are kept equal by __tests__/price-sanity.test.ts; a
 * reader and a writer that disagree about what is impossible is worse than one
 * of them being wrong.
 */
const SALE_FLOOR_EGP = 500_000;
const RENT_CEILING_EGP = 400_000;
const RENT_FLOOR_EGP = 1_000;

/** Fold the mode as the doors spell it to sale or rent. */
function modeOf(row = {}) {
  const raw = String(row.dealType ?? row.deal_type ?? row.mode ?? '').trim().toLowerCase();
  if (!raw) return null;
  if (['sale', 'resale', 'بيع', 'sale '].includes(raw)) return 'sale';
  if (['rent', 'rental', 'إيجار', 'ايجار', 'للإيجار'].includes(raw)) return 'rent';
  return null;
}

/**
 * The reason this row's price cannot belong to its deal type, or null.
 * A row whose mode is neither sale nor rent is left alone: this rule knows only
 * the two shapes the failure came from.
 */
function dealTypeBandProblem(row = {}) {
  const mode = modeOf(row);
  if (!mode) return null;
  const price = Number(String(row.price ?? '').replace(/[^\d.-]/g, ''));
  if (!Number.isFinite(price) || price <= 0) return null;
  if (mode === 'sale' && price < SALE_FLOOR_EGP) return 'rent_band_on_sale_row';
  if (mode === 'rent' && price < RENT_FLOOR_EGP) return 'rent_below_floor';
  if (mode === 'rent' && price > RENT_CEILING_EGP) return 'sale_price_on_rent_row';
  return null;
}

module.exports = {
  MAX_PRICE_PER_SQM_EGP,
  SALE_FLOOR_EGP,
  RENT_CEILING_EGP,
  RENT_FLOOR_EGP,
  modeOf,
  dealTypeBandProblem,
  MARKET_MEDIAN_PRICE_PER_SQM_EGP,
  evaluatePriceSanity,
  buildGateHistoryEntry,
  priceGateAction,
};
