/**
 * The publish gate's reason codes, in Arabic, in one place.
 *
 * public.listings_publish_gate() writes two arrays onto every row it judges:
 *
 *   reasons      — English sentences, for a person reading a reply
 *   reason_codes — the machine codes those sentences came from
 *
 * The admin review queue reads the codes. A sentence is what a reply needs; a
 * code is what a reviewer needs, because "no photo" is a different job from
 * "no size" and a page that says one when the database said the other sends
 * someone to fix the wrong thing.
 *
 * One map, one place. A code the gate can emit is one line here, and
 * __tests__/gate-reasons.test.ts fails when the SQL function returns a code
 * this map has no label for — so the map cannot quietly fall behind the gate.
 *
 * Codes are the ones in supabase/migrations/20261223_126_publish_gate_v2.sql:
 * listings_publish_gate() for the first fifteen, and the trigger for
 * sold_marker. title_is_code arrived with 20261226_154, and no_bedrooms with
 * 20261228_159 — the owner's rule that a unit does not publish on its photos
 * alone.
 */
export const GATE_REASON_LABELS_AR: Record<string, string> = {
  no_code: 'مفيش كود',
  no_compound: 'مفيش كومباوند',
  compound_unresolved: 'الكومباوند مش معروف',
  no_size: 'مفيش مساحة',
  no_price: 'مفيش سعر',
  placeholder_price: 'سعر افتراضي ٥٬٠٠٠٬٠٠٠',
  price_scale_sale: 'سعر إيجار على صف بيع',
  price_scale_rent: 'سعر إيجار بره المدى',
  no_photo: 'مفيش صورة',
  no_bedrooms: 'مفيش عدد غرف النوم',
  title_is_code: 'العنوان هو كود الوحدة',
  no_contact: 'مفيش تليفون مالك',
  placeholder_contact: 'تليفون افتراضي',
  repeated_contact: 'تليفون بأرقام مكررة',
  unusable_contact: 'تليفون مش صالح',
  duplicate_live: 'كود مكرر لوحدة منشورة',
  sold_marker: 'مكتوب عليه اتباع',
};

/** The part of listings.publish_gate this reads. */
interface PublishGateShape {
  reason_codes?: unknown;
  reasonCodes?: unknown;
}

/**
 * The codes the gate wrote on a row, or [] when it wrote none.
 *
 * Rows reach the admin through two read paths: the raw jsonb column
 * (reason_codes) and a camelCase record (reasonCodes). Both are read here so
 * the caller never has to know which one it got.
 */
export function gateReasonCodes(publishGate: unknown): string[] {
  if (!publishGate || typeof publishGate !== 'object') return [];
  const gate = publishGate as PublishGateShape;
  const raw = gate.reason_codes ?? gate.reasonCodes;
  if (!Array.isArray(raw)) return [];
  return raw.map((code) => String(code ?? '').trim()).filter(Boolean);
}

/**
 * Arabic labels for those codes, in the gate's own order.
 *
 * A code nobody has labelled yet is shown as itself rather than dropped: an
 * unknown reason on screen is a fact, a hidden one is a lie.
 */
export function gateReasonLabelsAr(codes: readonly string[]): string[] {
  return codes.map((code) => GATE_REASON_LABELS_AR[code] ?? code);
}
