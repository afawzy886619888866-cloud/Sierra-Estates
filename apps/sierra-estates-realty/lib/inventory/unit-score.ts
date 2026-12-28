import type { InventoryUnit } from '@/lib/inventory/types';

/**
 * THE UNIT SCORE (owner decision 2026-12-19; six components set 2026-12-22)
 * ────────────────────────────────────────────────────────────────────────
 * He asked for "an evaluation on the sheet" for whatever brings a unit in, and
 * for the public selection to pick the most valuable hundred rather than the
 * most complete hundred. This is that evaluation: 100 points, six parts, every
 * input a column we actually hold.
 *
 *   40  VALUE AGAINST THE COMPOUND — unit price/m² against the median price/m²
 *       of the same compound AND the same deal type, from our own priced rows.
 *       At or below 0.8x the median earns full marks, 1.2x earns none, and the
 *       line is straight between. Below 0.5x the row is not a bargain, it is a
 *       price error: it is left unmeasured with the ratio written in the basis.
 *       Needs a compound with at least five priced rows to have a median at all.
 *   20  LOCATION — half for a compound in the gazetteer, half for a real pin
 *       rather than a zone centroid.
 *   15  FINISHING — ultra super lux down to standard, from finishing_type.
 *   10  FURNISHING — furnished, half, unfurnished, from the furnishing column or
 *       from finishing_type, which carries both vocabularies on this data.
 *   10  AMENITIES — one fifth each, capped at five.
 *    5  LOOK AND RECENCY — photos first, then how fresh the row is.
 *
 * RECORDED DEMAND IS NOT IN THE SCORE (2026-12-22). Demand measures exposure,
 * not quality: a unit nobody has been shown scores zero demand, so weighting it
 * ranks units by how often they were already shown — a rich-get-richer loop that
 * entrenches whatever is on top and cannot be measured honestly for a listing
 * that is new.
 *
 * SOURCE IS NOT IN THE SCORE EITHER. It is a tiebreak between equal scores and
 * it is written on the row, so weighting it here would count it twice.
 *
 * NOTHING IS IMPUTED. A component with no input is measured:false and the score
 * is computed over the weight that WAS measured, rescaled to 100, with the
 * coverage reported beside it: a 65 at 0.65 coverage is not the same claim as a
 * 65 at full coverage. Below MIN_MEASURED_WEIGHT there is no number at all,
 * only the reason there is none.
 *
 * THE ONE GUARD: a unit with no price and no area cannot reach the top of the
 * list on freshness and photos alone. It can still be scored; it cannot be
 * ranked above a unit whose value we actually know.
 */

export type ScoreFlag =
  | 'no_price'
  | 'no_area'
  | 'no_compound'
  | 'thin_compound_median'
  | 'price_flagged'
  | 'price_implausible_low'
  | 'no_photo'
  | 'stale'
  | 'unknown_source';

/**
 * THE SIX COMPONENTS (decision of 2026-12-22).
 *
 * Recorded demand is deliberately absent: demand measures exposure, not
 * quality. A unit nobody has been shown scores zero demand, so a
 * demand-weighted score ranks units by how often they were already shown —
 * a rich-get-richer loop that entrenches the top and cannot be measured
 * honestly for a newly listed unit.
 *
 * Source tier is deliberately absent: it is a tiebreak between equal scores
 * and is written on the row, so weighting it here would count it twice.
 */
export const SCORE_WEIGHTS = {
  value: 40,
  location: 20,
  finishing: 15,
  furnishing: 10,
  amenities: 10,
  recency: 5,
} as const;

/** Minimum priced rows in a compound before its median means anything. */
export const MIN_COMPOUND_SAMPLE = 5;

/** Below this share of measured weight a unit gets no number at all. */
export const MIN_MEASURED_WEIGHT = 40;

export interface ScoreComponent {
  /** 0..1, or 0 when not measured — never read without `measured`. */
  points: number;
  weight: number;
  measured: boolean;
  /** Why it scored what it scored, in words an admin can argue with. */
  basis: string;
}

export interface ScoreResult {
  /** 0-100 over the measured weight, or null when too little is measured. */
  score: number | null;
  /** Measured weight / 100. A 0.65 score is a 65-point score, not a 100-point one. */
  coverage: number;
  components: {
    value: ScoreComponent;
    location: ScoreComponent;
    finishing: ScoreComponent;
    furnishing: ScoreComponent;
    amenities: ScoreComponent;
    recency: ScoreComponent;
  };
  /** Component keys that had no input. */
  unmeasured: string[];
  flags: ScoreFlag[];
  /** No price and no area: scored, but held below every unit whose value we know. */
  unrankable: boolean;
}

export type SourceKey = 'owner' | 'broker' | 'whatsapp' | 'portal' | 'sheet' | 'other';

const PORTAL_CHANNEL = /property[-_ ]?finder|dubizzle/;

export function sourceOf(channel: unknown): { key: SourceKey; labelAr: string; labelEn: string } {
  const c = String(channel ?? '').trim().toLowerCase();
  if (!c) return { key: 'other', labelAr: 'غير مسجّل', labelEn: 'unrecorded' };
  if (c.includes('whatsapp')) {
    if (c.includes('owner') || c.includes('مالك')) {
      return { key: 'owner', labelAr: 'واتساب · مالك', labelEn: 'WhatsApp · owner' };
    }
    return { key: 'whatsapp', labelAr: 'واتساب', labelEn: 'WhatsApp' };
  }
  // An owner who registered the unit himself through /easy-listing is an
  // owner, not "other". The channel records the door he came through, not a
  // different kind of source.
  if (c.includes('easy-listing') || c.includes('easy_listing')) {
    return { key: 'owner', labelAr: 'مالك · إدخال مباشر', labelEn: 'owner · easy listing' };
  }
  if (/(^|[^a-z])owners?([^a-z]|$)/.test(c) || c.includes('مالك')) {
    return { key: 'owner', labelAr: 'مالك', labelEn: 'owner' };
  }
  if (PORTAL_CHANNEL.test(c)) return { key: 'portal', labelAr: 'Property Finder', labelEn: 'Property Finder' };
  if (/(^|[^a-z])brokers?([^a-z]|$)/.test(c) || /(^|[^a-z])agents?([^a-z]|$)/.test(c) || c.includes('internal team')) {
    return { key: 'broker', labelAr: 'بروكر', labelEn: 'broker' };
  }
  if (c.includes('sheet') || c.includes('xlsx')) return { key: 'sheet', labelAr: 'شيت', labelEn: 'sheet import' };
  return { key: 'other', labelAr: String(channel ?? ''), labelEn: String(channel ?? '') };
}

/**
 * The segment the scorer reads its source points from, derived from the same
 * taxonomy. The public ranking already carries a real segment from the snapshot;
 * the studio and the sheet only have the channel, so they derive it here rather
 * than inventing a second rule. A portal row is given the broker segment on
 * purpose: it is a broker-channel row that came through a portal, and the
 * channel still says which portal.
 */
export function segmentForSource(key: SourceKey): string {
  if (key === 'owner') return 'owners_buy';
  if (key === 'broker' || key === 'portal') return 'broker_buy';
  return 'unknown';
}

const photoCount = (unit: InventoryUnit): number =>
  Math.max(unit.images?.length ?? 0, unit.img ? 1 : 0);

const num = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

const daysSince = (iso: unknown): number | null => {
  const t = Date.parse(String(iso ?? ''));
  if (!Number.isFinite(t)) return null;
  return Math.max(0, (Date.now() - t) / 86_400_000);
};

/**
 * ONE PLACE, ONE LABEL (owner instruction 2026-12-19).
 *
 * The live labels are dirty: "New Cairo", "new-cairo" and "New Cairo (General)"
 * are one place, "Mevida" is "Mivida", and some rows carry a listing title in
 * the compound column ("Luxury Villa w/ Garden & Pool for Rent in Mivida").
 * A median computed across three spellings of one place is a median of a third
 * of its rows, which makes every value score under it noise.
 *
 * This canonicalises the LABEL USED FOR THE BENCHMARK. It does not rewrite the
 * row: nothing in the database changes, and the public payload still shows the
 * label the row carries. Fixing the data itself is a separate, approved change.
 */
const KNOWN_COMPOUNDS = [
  'new cairo', 'al rehab', 'madinaty', 'uptown cairo', 'cairo festival city',
  'mountain view icity', 'galleria moon valley', 'hyde park', 'mivida',
  'lake view residence', 'oriana', 'eastown', 'fifth square', 'el shorouk',
  'mountain view hyde park', 'swan lake', 'village west', 'azzar', 'the address',
  'azad', 'zed east', 'mokattam', 'sukna', 'palm hills new cairo',
];

export function canonicalCompound(raw: unknown): string {
  let label = String(raw ?? '').toLowerCase().trim();
  if (!label) return '';
  // Drop bracketed qualifiers: "(general)", "(new cairo)".
  label = label.replace(/\([^)]*\)/g, ' ');
  label = label.replace(/[\u2013\u2014_\/|,\-]+/g, ' ').replace(/\s+/g, ' ').trim();
  // A title in the compound column: if a known compound appears inside it, that
  // compound is the place. Longest match first so "mountain view hyde park"
  // beats "hyde park".
  const candidates = [...KNOWN_COMPOUNDS].sort((a, b) => b.length - a.length);
  for (const known of candidates) {
    if (label === known) return known;
  }
  if (label.length > 40 || /\b(for rent|for sale|apartment|villa|twin house|chalet)\b/.test(label)) {
    for (const known of candidates) {
      if (label.includes(known)) return known;
    }
  }
  // Spelling drift we know about.
  if (label === 'mevida' || label === 'mivida compound') return 'mivida';
  return label;
}

/** Median price per m² for each compound, from the rows we hold. Only compounds
 *  with at least MIN_COMPOUND_SAMPLE priced-and-measured rows get an entry:
 *  a median of two rows is not a benchmark. */
export function compoundMedians(units: InventoryUnit[]): Map<string, number> {
  // ONE BENCHMARK PER PLACE AND DEAL TYPE, not per place. "New Cairo" holds
  // sale villas at 10-25M and rentals at 50-75k a month in the same bucket; a
  // median across both compares a sale to a rent and makes every sale look
  // 200x over the market. The key is compound|sale or compound|rent.
  const buckets = new Map<string, number[]>();
  for (const unit of units) {
    const label = canonicalCompound(unit.compound ?? unit.location);
    const price = num(unit.price);
    const area = num(unit.area);
    if (!label || price <= 0 || area <= 0) continue;
    const deal = String(unit.dealType ?? '').toLowerCase() === 'rent' ? 'rent' : 'sale';
    const perSqm = price / area;
    const key = `${label}|${deal}`;
    const list = buckets.get(key);
    if (list) list.push(perSqm);
    else buckets.set(key, [perSqm]);
  }
  const medians = new Map<string, number>();
  for (const [label, values] of buckets) {
    if (values.length < MIN_COMPOUND_SAMPLE) continue;
    values.sort((a, b) => a - b);
    const mid = Math.floor(values.length / 2);
    medians.set(label, values.length % 2 ? values[mid] : (values[mid - 1] + values[mid]) / 2);
  }
  return medians;
}

const FURNISHING_WORDS = ['furnished', 'fully furnished', 'half furnished', 'semi furnished', 'unfurnished'];

/** Finishing vocabulary. Returns null when the value is really a furnishing word
 *  or is not a finishing value at all — the column carries both. */
function finishingPoints(raw: unknown): { points: number; basis: string } | null {
  const v = String(raw ?? '').toLowerCase().trim();
  if (!v || v === 'unknown') return null;
  if (FURNISHING_WORDS.includes(v)) return null; // route to furnishing, not here
  if (v.includes('ultra super lux')) return { points: 1.0, basis: `finishing_type = ${raw}` };
  if (v.includes('super lux')) return { points: 0.85, basis: `finishing_type = ${raw}` };
  if (v.includes('fully finished') || v === 'finished') return { points: 0.7, basis: `finishing_type = ${raw}` };
  if (v.includes('semi finished') || v.includes('half finished')) return { points: 0.45, basis: `finishing_type = ${raw}` };
  if (v.includes('standard')) return { points: 0.3, basis: `finishing_type = ${raw}` };
  return { points: 0.4, basis: `finishing_type = ${raw} (unmapped value)` };
}

function furnishingPoints(unit: InventoryUnit): { points: number; basis: string } | null {
  const own = String(unit.furnishing ?? '').toLowerCase().trim();
  const finishing = String((unit as { finishing?: string }).finishing ?? '').toLowerCase().trim();
  // finishing_type carries furnishing words on this data; accept them there.
  const v = own && own !== 'unknown' ? own : FURNISHING_WORDS.includes(finishing) ? finishing : '';
  if (!v) return null;
  if (v.includes('unfurnished')) return { points: 0.3, basis: `furnishing = ${v}` };
  if (v.includes('half furnished') || v.includes('semi furnished')) return { points: 0.6, basis: `furnishing = ${v}` };
  if (v.includes('furnished')) return { points: 1.0, basis: `furnishing = ${v}` };
  return { points: 0.4, basis: `furnishing = ${v} (unmapped value)` };
}

export function scoreUnit(
  unit: InventoryUnit,
  ctx: { medians?: Map<string, number> } = {},
): ScoreResult {
  const flags: ScoreFlag[] = [];
  const price = num(unit.price);
  const area = num(unit.area);
  const photos = photoCount(unit);
  const label = canonicalCompound(unit.compound ?? unit.location);
  const deal = String(unit.dealType ?? '').toLowerCase() === 'rent' ? 'rent' : 'sale';

  // 40 — price against the same compound and the same deal type.
  let value: ScoreComponent = { points: 0, weight: SCORE_WEIGHTS.value, measured: false, basis: 'no price' };
  if (price <= 0) flags.push('no_price');
  else if (area <= 0) { flags.push('no_area'); value.basis = 'no area — price/sqm cannot be tested'; }
  else if (!label) { flags.push('no_compound'); value.basis = 'no compound'; }
  else {
    const median = ctx.medians?.get(`${label}|${deal}`);
    if (!median || median <= 0) {
      flags.push('thin_compound_median');
      value.basis = `no ${deal} benchmark for ${label} (needs ${MIN_COMPOUND_SAMPLE} priced rows)`;
    } else {
      const ratio = price / area / median;
      if (ratio < 0.5) {
        // A unit at 3% of its compound's price is a data error, not a bargain.
        flags.push('price_implausible_low');
        value.basis = `EGP/sqm ${Math.round(price / area)} is ${ratio.toFixed(2)}x the ${label} median ${Math.round(median)} — not scored`;
      } else {
        const points = ratio <= 0.8 ? 1 : ratio <= 1.2 ? (1.2 - ratio) / 0.4 : 0;
        value = {
          points: Math.max(0, Math.min(1, points)),
          weight: SCORE_WEIGHTS.value,
          measured: true,
          basis: `EGP/sqm ${Math.round(price / area)} vs ${label} median ${Math.round(median)} (${ratio.toFixed(2)}x)`,
        };
      }
    }
  }

  // 20 — location: a real compound plus a real pin.
  const inGazetteer = KNOWN_COMPOUNDS.includes(label);
  const hasPin = Number.isFinite(unit.lat) && Number.isFinite(unit.lng) && (unit.lat !== 0 || unit.lng !== 0) && !unit.approxLocation;
  const location: ScoreComponent = {
    points: (inGazetteer ? 0.5 : 0) + (hasPin ? 0.5 : 0),
    weight: SCORE_WEIGHTS.location,
    measured: inGazetteer || hasPin,
    basis: `${inGazetteer ? 'compound in gazetteer' : 'compound not in gazetteer'}; ${hasPin ? 'pin present' : unit.approxLocation ? 'approximate pin only' : 'no pin'}`,
  };

  // 15 / 10 — finishing and furnishing, split explicitly from one dirty column.
  const fin = finishingPoints((unit as { finishing?: string }).finishing);
  const finishing: ScoreComponent = fin
    ? { points: fin.points, weight: SCORE_WEIGHTS.finishing, measured: true, basis: fin.basis }
    : { points: 0, weight: SCORE_WEIGHTS.finishing, measured: false, basis: 'no finishing value' };
  const fur = furnishingPoints(unit);
  const furnishing: ScoreComponent = fur
    ? { points: fur.points, weight: SCORE_WEIGHTS.furnishing, measured: true, basis: fur.basis }
    : { points: 0, weight: SCORE_WEIGHTS.furnishing, measured: false, basis: 'no furnishing value' };

  // 10 — amenities.
  const amenityCount = Array.isArray(unit.amenities) ? unit.amenities.filter(Boolean).length : 0;
  const amenities: ScoreComponent = amenityCount > 0
    ? { points: Math.min(amenityCount, 5) / 5, weight: SCORE_WEIGHTS.amenities, measured: true, basis: `${amenityCount} amenities` }
    : { points: 0, weight: SCORE_WEIGHTS.amenities, measured: false, basis: 'no amenities recorded' };

  // 5 — look and recency: documentation first, then how fresh the row is.
  if (photos === 0) flags.push('no_photo');
  const age = daysSince(unit.updatedAt);
  if (age === null || age > 90) flags.push('stale');
  const recencyPoints =
    0.6 * (Math.min(photos, 10) / 10) +
    0.4 * (age === null ? 0.2 : age <= 7 ? 1 : age <= 30 ? 0.7 : age <= 90 ? 0.4 : 0.2);
  const recency: ScoreComponent = {
    points: recencyPoints,
    weight: SCORE_WEIGHTS.recency,
    measured: true,
    basis: `${photos} photos; updated ${age === null ? 'unknown' : `${Math.round(age)} days ago`}`,
  };

  const components = { value, location, finishing, furnishing, amenities, recency };
  const entries = Object.entries(components) as [string, ScoreComponent][];
  const measuredWeight = entries.filter(([, c]) => c.measured).reduce((n, [, c]) => n + c.weight, 0);
  const earned = entries.filter(([, c]) => c.measured).reduce((n, [, c]) => n + c.weight * c.points, 0);
  const unmeasured = entries.filter(([, c]) => !c.measured).map(([k]) => k);

  const coverage = measuredWeight / 100;
  const score = measuredWeight < MIN_MEASURED_WEIGHT
    ? null
    : Math.round((earned / measuredWeight) * 1000) / 10;

  return {
    score,
    coverage,
    components,
    unmeasured,
    flags,
    unrankable: !(price > 0) && !(area > 0),
  };
}

/**
 * Ranking comparator. Relevance first; a unit with no score is ordered after
 * every scored unit, never treated as zero — a missing number must not read as
 * a bad unit. Ties break on id so a rebuild does not reshuffle the list.
 */
export function compareByScore(
  a: { unit: InventoryUnit; score: ScoreResult },
  b: { unit: InventoryUnit; score: ScoreResult },
): number {
  if (a.score.unrankable !== b.score.unrankable) return a.score.unrankable ? 1 : -1;
  if (a.score.score === null && b.score.score !== null) return 1;
  if (b.score.score === null && a.score.score !== null) return -1;
  if (a.score.score !== b.score.score) return (b.score.score ?? 0) - (a.score.score ?? 0);
  return String(a.unit.id).localeCompare(String(b.unit.id));
}

/** Scores every unit against the medians computed from the same set. */
export function scoreUnits(units: InventoryUnit[]): Map<string, ScoreResult> {
  const medians = compoundMedians(units);
  const out = new Map<string, ScoreResult>();
  for (const unit of units) out.set(String(unit.id), scoreUnit(unit, { medians }));
  return out;
}

/** One line for the sheet: the number, its coverage, the parts, then what is missing. */
export function scoreCell(result: ScoreResult): string {
  if (result.score === null) return `no score (${Math.round(result.coverage * 100)} of 100 weight measured: ${result.unmeasured.join(', ')})`;
  const parts = Object.entries(result.components)
    .map(([k, c]) => `${k} ${c.measured ? Math.round(c.points * c.weight * 10) / 10 : '—'}`)
    .join(' · ');
  const missing = result.unmeasured.length ? ` | unmeasured: ${result.unmeasured.join(', ')}` : '';
  return `${result.score}/100 over ${Math.round(result.coverage * 100)}% of weight (${parts})${missing}`;
}
