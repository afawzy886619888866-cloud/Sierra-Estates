/**
 * R32's rent floor, read on the public path (2026-12-27).
 *
 * The number lives in exactly one place: `packages/db/lib/price-sanity.ts`,
 * beside the write gate that refuses a rent below 1,000 EGP and the publish
 * gate that holds the row. This module is the read-side reader of the same
 * constant, not a second copy — if the floor moves, it moves there.
 *
 * Why a read path needs it at all. The publish gate only judges a row when
 * something writes to it, and a row written straight to PUBLISHABLE (the
 * promote path does that) never asks the gate, so `publish_status` alone is not
 * evidence that the price is possible. Measured on the live site 2026-12-27
 * 02:52 EET: six rent rows at 4, 5, 6, 8, 8 and 50 EGP a month answered 200 on
 * /api/listings/{id} and /property/{code}, and all six were in /sitemap.xml.
 *
 * What it refuses: a row whose deal mode is rent and whose price is below
 * RENT_FLOOR_EGP. Nothing else. The per-sqm ceiling, the sale band, the photo
 * rule and the freshness clock are separate rules with their own readers.
 *
 * Currency: the floor is EGP, so a rent priced in another currency — or with no
 * currency at all — is never compared against it. That is the same refusal to
 * guess the ceiling already makes, and it keeps a real 800 USD rent from being
 * read as 800 EGP. A missing or zero price is a different defect, left to the
 * gate.
 */
// Imported by path from the module that declares them, for two reasons the
// package specifier cannot satisfy at once. The package root pulls the whole
// database client in, and the suites that mock '@sierra-estates/db' (the detail
// reader's own among them) would hand this module an empty object instead of
// the rule. A subpath import ('@sierra-estates/db/lib/price-sanity') reads
// correctly under Next and jest but does not resolve in the snapshot job, which
// runs the builder under tsx — that failed the 2026-12-27 03:40Z run with
// "Cannot find module". The same relative import the price adapter beside this
// module already uses for workflows/lib/price-sanity.js is the one spelling all
// three resolve.
import { RENT_FLOOR_EGP, modeOf } from '../../../../packages/db/lib/price-sanity';

export { RENT_FLOOR_EGP };

/** One row, spelled any of the ways the public readers carry it. */
export interface RentFloorRow {
  price?: unknown;
  mode?: unknown;
  dealType?: unknown;
  deal_type?: unknown;
  currency?: unknown;
  priceCurrency?: unknown;
  price_currency?: unknown;
}

export function isRentBelowFloor(row: RentFloorRow): boolean {
  const mode = modeOf({ mode: row.mode, dealType: row.dealType, deal_type: row.deal_type });
  if (mode !== 'rent') return false;

  const rawCurrency = row.currency ?? row.priceCurrency ?? row.price_currency;
  const currency = rawCurrency == null ? '' : String(rawCurrency).trim().toUpperCase();
  if (currency !== 'EGP') return false;

  const rawPrice = row.price;
  const price =
    typeof rawPrice === 'number' ? rawPrice : Number(String(rawPrice ?? '').replace(/[^\d.-]/g, ''));
  if (!Number.isFinite(price) || price <= 0) return false;

  return price < RENT_FLOOR_EGP;
}
