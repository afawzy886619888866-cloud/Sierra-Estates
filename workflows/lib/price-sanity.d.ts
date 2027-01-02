/**
 * Types for the price-sanity rule (price-sanity.js).
 *
 * The module itself stays plain CommonJS so the workflow scripts can require
 * it directly; this declaration is what the app-side adapter imports through,
 * so the rule keeps one implementation and two consumers that agree on its
 * shape.
 */
export type PriceSanityVerdict = 'ok' | 'gate' | 'unknown';

export interface PriceSanityResult {
  verdict: PriceSanityVerdict;
  pricePerSqm: number | null;
  reason: string;
}

export const MAX_PRICE_PER_SQM_EGP: number;
export const MARKET_MEDIAN_PRICE_PER_SQM_EGP: number;

export function evaluatePriceSanity(row: {
  price?: unknown;
  areaSqm?: unknown;
  currency?: unknown;
}): PriceSanityResult;

export function buildGateHistoryEntry(input?: Record<string, unknown>): Record<string, unknown>;

export function priceGateAction(input?: {
  verdict?: PriceSanityVerdict;
  isLive?: boolean;
  priceChanged?: boolean;
  sweepExisting?: boolean;
}): 'demote' | 'list' | 'none';

/** R33 (2027-01-02): the deal-type bands, shared by the writer and every reader. */
export const SALE_FLOOR_EGP: number;
export const RENT_CEILING_EGP: number;
export const RENT_FLOOR_EGP: number;

export type DealTypeBandProblem = 'rent_band_on_sale_row' | 'rent_below_floor' | 'sale_price_on_rent_row' | null;

export function modeOf(row?: { dealType?: unknown; deal_type?: unknown; mode?: unknown }): 'sale' | 'rent' | null;

export function dealTypeBandProblem(row?: {
  price?: unknown;
  dealType?: unknown;
  deal_type?: unknown;
  mode?: unknown;
}): DealTypeBandProblem;
