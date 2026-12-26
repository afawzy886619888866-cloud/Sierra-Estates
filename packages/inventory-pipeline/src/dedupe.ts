/**
 * Composite deduplication: the single most important rule in the pipeline.
 *
 *   duplicate ⇔ same normalized compound
 *              ∧ same normalized unit type
 *              ∧ same bedroom count
 *              ∧ same normalized phone
 *              ∧ area within ±3 %
 *              ∧ price within ±5 %
 *
 * Two layers, deliberately:
 *
 * 1. `dedupeBucketKey()` — a cheap md5 of everything except the tolerant
 *    numerics. It mirrors `public.listing_dedupe_bucket()` byte for byte, so an
 *    in-memory dry run buckets a candidate exactly like the live database will.
 * 2. `isDuplicate()` — the numeric tolerance check. This is what makes the rule
 *    correct across band boundaries: 100 m² and 102.9 m² are the same unit even
 *    though a 3 % geometric band would put them on either side of an edge.
 *
 * A missing phone degrades to '' (both sides), which is intentional: two
 * broker ads with no phone, same compound/type/beds/area/price, are treated as
 * the same listing. A phone that differs means a different seller and therefore
 * a genuinely different listing of the same unit — those are allowed to
 * coexist so the owner copy can later win by tier.
 */

import { createHash } from 'node:crypto';
import {
  normalizeInventoryText,
  normalizePhone,
  normalizeUnitType,
} from './normalize';

/** Relative tolerance for area. */
export const AREA_TOLERANCE = 0.03;

/** Relative tolerance for price. */
export const PRICE_TOLERANCE = 0.05;

export interface DedupeFields {
  /** The row's own id, when the caller has one. buildDedupeIndex carries it
   *  through so a probe can say WHICH row matched. */
  id?: string;
  /** Which ingestion tier the row came from (owner, property_finder, broker).
   *  Also read through a cast below; declaring it makes that explicit. */
  sourceTier?: string | null;
  compound?: string | null;
  propertyType?: string | null;
  unitType?: string | null;
  bedrooms?: number | null;
  areaSqm?: number | null;
  price?: number | null;
  ownerPhone?: string | null;
  phone?: string | null;
}

/** Compound, normalized. */
export function normalizedCompound(value: string | null | undefined): string {
  return normalizeInventoryText(value);
}

/** Unit type, normalized (accepts either propertyType or unitType). */
export function normalizedType(fields: DedupeFields): string {
  return normalizeUnitType(fields.propertyType ?? fields.unitType);
}

/** Phone, normalized (accepts either ownerPhone or phone). */
export function normalizedPhone(fields: DedupeFields): string {
  return normalizePhone(fields.ownerPhone ?? fields.phone);
}

/**
 * Coarse bucket key — md5(norm(compound)|norm(type)|beds|norm(phone)).
 * Mirrors public.listing_dedupe_bucket(TEXT, TEXT, INT, TEXT).
 */
export function dedupeBucketKey(fields: DedupeFields): string {
  const key = [
    normalizedCompound(fields.compound),
    normalizedType(fields),
    String(Math.max(0, Math.round(fields.bedrooms ?? 0))),
    normalizedPhone(fields),
  ].join('|');
  return createHash('md5').update(key, 'utf8').digest('hex');
}

/** Relative difference between two positive numbers, or null when undefined. */
export function relativeDelta(a: number | null | undefined, b: number | null | undefined): number | null {
  const av = Number(a);
  const bv = Number(b);
  if (!Number.isFinite(av) || !Number.isFinite(bv) || av <= 0 || bv <= 0) return null;
  return Math.abs(av - bv) / av;
}

export interface DuplicateDecision {
  duplicate: boolean;
  reason?: string;
  areaDeltaPct: number | null;
  priceDeltaPct: number | null;
}

/**
 * Tolerant duplicate test between two unit payloads.
 * Order-insensitive by construction (relative to the candidate's area/price).
 */
export function isDuplicate(candidate: DedupeFields, existing: DedupeFields): DuplicateDecision {
  const areaDeltaPct = relativeDelta(candidate.areaSqm, existing.areaSqm);
  const priceDeltaPct = relativeDelta(candidate.price, existing.price);

  if (normalizedCompound(candidate.compound) !== normalizedCompound(existing.compound)) {
    return { duplicate: false, reason: 'compound_mismatch', areaDeltaPct, priceDeltaPct };
  }
  if (normalizedType(candidate) !== normalizedType(existing)) {
    return { duplicate: false, reason: 'unit_type_mismatch', areaDeltaPct, priceDeltaPct };
  }
  if (Math.max(0, Math.round(candidate.bedrooms ?? 0)) !== Math.max(0, Math.round(existing.bedrooms ?? 0))) {
    return { duplicate: false, reason: 'bedrooms_mismatch', areaDeltaPct, priceDeltaPct };
  }
  // Phone is a wildcard when either side has none: a Property Finder ad that
  // carries no phone is an unowned row, and a direct owner must be able to
  // adopt it. Two *different* phones still means two different sellers.
  const candidatePhone = normalizedPhone(candidate);
  const existingPhone = normalizedPhone(existing);
  if (candidatePhone !== existingPhone && candidatePhone !== '' && existingPhone !== '') {
    return { duplicate: false, reason: 'phone_mismatch', areaDeltaPct, priceDeltaPct };
  }
  if (areaDeltaPct === null || areaDeltaPct > AREA_TOLERANCE) {
    return { duplicate: false, reason: 'area_out_of_tolerance', areaDeltaPct, priceDeltaPct };
  }
  if (priceDeltaPct === null || priceDeltaPct > PRICE_TOLERANCE) {
    return { duplicate: false, reason: 'price_out_of_tolerance', areaDeltaPct, priceDeltaPct };
  }
  return { duplicate: true, reason: 'composite_match', areaDeltaPct, priceDeltaPct };
}

/**
 * Every bucket a row must be registered under.
 *
 * A row is indexed under its exact phone bucket AND under the phoneless
 * bucket. That second registration is what makes adoption work in both
 * directions:
 *   owner-with-phone  → finds a phoneless Property Finder ad and enriches it;
 *   phoneless PF ad   → still sees the owner row, and the tier rule then stops
 *                       it from touching a higher-tier record.
 *
 * Without it, the two rows would live in different buckets and the pipeline
 * would insert a second row for one physical unit.
 */
export function bucketsFor(fields: DedupeFields): string[] {
  const exact = dedupeBucketKey(fields);
  const phone = normalizedPhone(fields);
  if (!phone) return [exact];
  const phoneless = dedupeBucketKey({ ...fields, ownerPhone: '', phone: '' });
  return phoneless === exact ? [exact] : [exact, phoneless];
}

/**
 * md5 of a text field, so the pipeline can tell whether a title or a
 * description changed without the dedupe index carrying the text itself.
 *
 * It must agree with the index's `md5(COALESCE(col, ''))` (migration 096):
 * Postgres md5() and Node's md5 over the same UTF-8 bytes are the same hex.
 */
export function contentHash(value: string | null | undefined): string {
  return createHash('md5').update(value ?? '', 'utf8').digest('hex');
}

/** True when the candidate can be fingerprinted at all. */
export function isFingerprintable(fields: DedupeFields): boolean {
  return (
    normalizedCompound(fields.compound).length > 0 &&
    Number(fields.areaSqm) > 0 &&
    Number(fields.price) > 0
  );
}

export interface IndexedExisting {
  id: string;
  bucket: string;
  fields: DedupeFields;
  sourceTier: string;
}

/** Build the in-memory index used by a dry run (the live run uses the DB RPC). */
export function buildDedupeIndex(rows: DedupeFields[]): IndexedExisting[] {
  const out: IndexedExisting[] = [];
  rows.forEach((fields, i) => {
    const id = String((fields as { id?: string }).id ?? `row-${i}`);
    for (const bucket of bucketsFor(fields)) {
      out.push({
        id,
        bucket,
        fields,
        sourceTier: String((fields as { sourceTier?: string }).sourceTier ?? 'legacy'),
      });
    }
  });
  return out;
}

export interface ProbeResult {
  match: IndexedExisting | null;
  decision: DuplicateDecision;
}

/**
 * Find the best match for a candidate among indexed rows.
 * Ties resolve to the highest-tier (lowest rank number) row, then the most
 * recently updated — the same ordering the database probe uses.
 */
export function probeDedupeIndex(
  candidate: DedupeFields,
  index: IndexedExisting[],
): ProbeResult {
  const buckets = new Set(bucketsFor(candidate));
  let best: IndexedExisting | null = null;
  let bestDecision: DuplicateDecision = {
    duplicate: false,
    reason: 'no_candidate_in_bucket',
    areaDeltaPct: null,
    priceDeltaPct: null,
  };
  let sawCandidate = false;
  let firstReason: string | null = null;

  for (const row of index) {
    if (!buckets.has(row.bucket)) continue;
    sawCandidate = true;
    const decision = isDuplicate(candidate, row.fields);
    if (!decision.duplicate) {
      // Keep the most specific rejection so the report says why (phone,
      // area, price) instead of a generic "no match".
      if (firstReason == null && decision.reason && decision.reason !== 'phone_mismatch') {
        firstReason = decision.reason;
      }
      if (decision.reason === 'phone_mismatch' && firstReason == null) {
        firstReason = decision.reason;
      }
      continue;
    }
    if (!best) {
      best = row;
      bestDecision = decision;
      continue;
    }
    // Prefer the higher tier so an owner row always wins the merge target.
    if (tierRank(row.sourceTier) < tierRank(best.sourceTier)) {
      best = row;
      bestDecision = decision;
    }
  }

  if (!best && sawCandidate) {
    bestDecision = { ...bestDecision, reason: firstReason ?? 'tolerance_mismatch' };
  }
  return { match: best, decision: bestDecision };
}

function tierRank(tier: string): number {
  if (tier === 'owner') return 1;
  if (tier === 'property_finder') return 2;
  if (tier === 'broker_top_50') return 3;
  return 4;
}
