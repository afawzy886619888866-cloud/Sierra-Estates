/**
 * THE INTAKE RULE (owner decision, 2026-12-28 morning)
 * ────────────────────────────────────────────────────
 * "أي وحدة بتدخل بصورها ومواصفاتها كاملة، مش صور بس" — every unit comes in
 * with its photos AND its full specs, not photos alone.
 *
 * The publish gate already refused a row with no photo, no size, no price, no
 * contact and no compound. What it did not refuse was a row with all of those
 * and nothing else: on 2026-12-28 the public surface carried 182 units, and 99
 * of them answered '?' to the bedroom box on their own detail page. A photo and
 * a price is not a listing a client can decide on, and it is not what he agreed
 * to this morning.
 *
 * WHAT IS ASKED HERE, AND WHY SO LITTLE
 *
 *   photos    the card has no other content without one, and the surface
 *             already refuses a unit that has none (lib/inventory/public-
 *             surface.ts). It was optional at the intake, which is how a unit
 *             reached the review queue looking finished.
 *   bedrooms  the spec a client asks for first, printed on the card beside the
 *             area, and the one the detail page fills with '?'.
 *
 * WHAT IS NOT ASKED, AND THE MEASUREMENT BEHIND IT
 *
 *   type      the master sheet — the reference everyone is told to use — has no
 *             type column, and the sync has never written property_type. Asking
 *             for it would hold back every sheet-sourced unit at once. The
 *             detail page falls back to "وحدة عقارية" and still names the
 *             compound, so the unit reads.
 *   bathrooms one row in four hundred on the sheet carries a bathroom count.
 *   price     the owner's decision of 2026-12-20 stands: a unit with no price is
 *             not a wrong unit, its price is "on request", and the card says so.
 *   floor, finishing, furnishing, description, coordinates, amenities
 *             the page renders each of these only when present, and none of
 *             them changes whether the unit can be shown. Blocking a unit for a
 *             field the site does not need is the defect this module must not
 *             introduce.
 *
 * This module answers "what is missing at the door". Whether a unit may be on
 * the site is public.listings_publish_gate()'s question, and the two must agree:
 * every gap here is a gate reason too (no_photo, no_bedrooms).
 */

/** The two things a unit may not come in without. */
export type IntakeGap = 'photos' | 'bedrooms';

/** What a person calls each gap, in Arabic, at the door. */
export const INTAKE_GAP_LABEL_AR: Record<IntakeGap, string> = {
  photos: 'صور الوحدة',
  bedrooms: 'عدد غرف النوم',
};

/** What a person calls each gap in English, for the form that is English. */
export const INTAKE_GAP_LABEL_EN: Record<IntakeGap, string> = {
  photos: 'unit photos',
  bedrooms: 'bedroom count',
};

export interface IntakeSpecInput {
  /** How many photos the submission actually carries. */
  photos?: number | null;
  /** The bedroom count as typed; 0 and null are the same answer. */
  bedrooms?: number | string | null;
}

function toCount(value: number | string | null | undefined): number {
  const n = Number(value ?? 0);
  return Number.isFinite(n) ? n : 0;
}

/**
 * The gaps in a submission, in the order they are listed above.
 *
 * Empty means the unit may go in. A caller must not treat a non-empty result as
 * "the unit is bad" — it is the list to show the person adding it, in Arabic,
 * at the moment they add it.
 */
export function intakeGaps(input: IntakeSpecInput): IntakeGap[] {
  const gaps: IntakeGap[] = [];
  if (toCount(input.photos) <= 0) gaps.push('photos');
  if (toCount(input.bedrooms) <= 0) gaps.push('bedrooms');
  return gaps;
}

/** "صور الوحدة وعدد غرف النوم" — Arabic list, joined the way Arabic joins. */
export function intakeGapListAr(gaps: readonly IntakeGap[]): string {
  const labels = gaps.map((gap) => INTAKE_GAP_LABEL_AR[gap]);
  if (labels.length <= 1) return labels[0] ?? '';
  return `${labels.slice(0, -1).join('، ')} و${labels[labels.length - 1]}`;
}

/** "unit photos and bedroom count" — the same list in English. */
export function intakeGapListEn(gaps: readonly IntakeGap[]): string {
  const labels = gaps.map((gap) => INTAKE_GAP_LABEL_EN[gap]);
  if (labels.length <= 1) return labels[0] ?? '';
  return `${labels.slice(0, -1).join(', ')} and ${labels[labels.length - 1]}`;
}

/**
 * The sentence shown when a submission is refused at the door.
 *
 * Arabic first because the people adding units read Arabic; the English line
 * follows because /add-listing is an English page and a message a person
 * cannot read is the silent failure this rule exists to end.
 */
export function intakeRefusalAr(gaps: readonly IntakeGap[]): string {
  return `الوحدة مش هتتحفظ من غير صورها ومواصفاتها الكاملة. ناقص: ${intakeGapListAr(gaps)}. زوّد الناقص وابعت تاني.`;
}

export function intakeRefusalEn(gaps: readonly IntakeGap[]): string {
  return `A unit is not saved without its photos and its full specs. Missing: ${intakeGapListEn(gaps)}. Add them and send again.`;
}
