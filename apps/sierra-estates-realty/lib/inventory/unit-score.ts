import type { InventoryUnit } from '@/lib/inventory/types';

/**
 * THE UNIT SCORE (owner decision, approved 2026-12-19)
 * ────────────────────────────────────────────────────
 * He asked for "an evaluation on the sheet" for whatever brings a unit in, and
 * for the public selection to pick the most valuable hundred rather than the
 * most complete hundred. This is that evaluation: 100 points, six parts, every
 * input a column we actually hold.
 *
 *   30  VALUE AGAINST THE COMPOUND — unit price/m² vs the median price/m² of
 *       the same compound, computed from our own priced rows. 20% under the
 *       median earns 30, at the median 15, 20% over 0. Needs a compound with
 *       at least five priced rows to have a median at all.
 *   25  RECORDED DEMAND — log-scaled from client_matches (saved 3, viewed 2,
 *       sent 1, rejected -2), client_interactions (1), viewings (2). No
 *       recorded demand scores 0 and says so; it is the sales to-do list, not
 *       a penalty invented here.
 *   15  PHOTOS — 0 → 0, 1-2 → 8, 3-9 → 12, 10+ → 15.
 *   10  FRESHNESS — full inside 7 days, sliding to 0 at 60.
 *   10  COMPLETENESS — 2 each for price, area, bedrooms, compound, photos.
 *   10  SOURCE — owner 10, WhatsApp-owner 8, broker 3, portal 1, sheet or
 *       unrecorded 0.
 *
 * NOTHING IS IMPUTED. A missing input contributes zero and raises a named
 * flag, and the caller must show both the number and the flags, so a unit that
 * scored 35 because we know three things cannot be mistaken for a unit that
 * scored 35 because it is poor.
 *
 * THE ONE GUARD: a unit with no price and no area cannot reach the top of the
 * list on freshness and source alone. It can still be scored; it cannot be
 * ranked above a unit whose value we actually know.
 */

export type ScoreFlag =
  | 'no_price'
  | 'no_area'
  | 'no_compound'
  | 'thin_compound_median'
  | 'no_demand_recorded'
  | 'no_photo'
  | 'stale'
  | 'unknown_source';

export interface ScoreDemand {
  matchesSaved?: number;
  matchesViewed?: number;
  matchesSent?: number;
  matchesRejected?: number;
  interactions?: number;
  viewings?: number;
}

export interface ScoreBreakdown {
  value: number;
  demand: number;
  photos: number;
  freshness: number;
  completeness: number;
  source: number;
}

export interface ScoreResult {
  /** 0-100, rounded to one decimal. */
  score: number;
  breakdown: ScoreBreakdown;
  flags: ScoreFlag[];
  /** True when the unit has neither a price nor an area: it may be scored, but
   *  it is held below every unit whose value we know. */
  unrankable: boolean;
  /** Demand inputs actually used, for the sheet's breakdown column. */
  demandUsed: number;
}

export const SCORE_WEIGHTS = {
  value: 30,
  demand: 25,
  photos: 15,
  freshness: 10,
  completeness: 10,
  source: 10,
} as const;

/** Minimum priced rows in a compound before its median means anything. */
export const MIN_COMPOUND_SAMPLE = 5;

/**
 * WHERE A UNIT CAME FROM — one definition, three callers.
 *
 * The studio, the compound sheet and the ranking all have to agree on this or
 * the same unit scores differently in two places. The labels are the owner's
 * own words: an owner, a broker, WhatsApp (its own category because he asked to
 * see those units as WhatsApp), Property Finder named rather than folded into
 * broker so nobody calls a portal row our own sourcing, a sheet import, and the
 * honest remainder.
 *
 * Moved here 2026-12-19 from the studio route, which held the only copy.
 */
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
 * purpose: `sourcePoints` then reads its channel and awards the portal's 1
 * point, which is exactly what the ranking does with the same row.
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

function sourcePoints(unit: InventoryUnit): { points: number; flag?: ScoreFlag } {
  const segment = String(unit.segment ?? '');
  const channel = String((unit as { sourceChannel?: string }).sourceChannel ?? '').toLowerCase();
  if (segment === 'owners_rent' || segment === 'owners_buy') {
    // WhatsApp-owner is an owner unit but not a direct one: 8, not 10.
    return { points: channel.includes('whatsapp') ? 8 : SCORE_WEIGHTS.source };
  }
  if (segment === 'broker_rent' || segment === 'broker_buy') {
    return { points: channel.includes('property') || channel.includes('dubizzle') ? 1 : 3 };
  }
  return { points: 0, flag: 'unknown_source' };
}

export function scoreUnit(
  unit: InventoryUnit,
  ctx: { medians?: Map<string, number>; demand?: ScoreDemand } = {},
): ScoreResult {
  const flags: ScoreFlag[] = [];
  const price = num(unit.price);
  const area = num(unit.area);
  const photos = photoCount(unit);
  const breakdown: ScoreBreakdown = { value: 0, demand: 0, photos: 0, freshness: 0, completeness: 0, source: 0 };

  // 30 — value against the compound.
  const label = canonicalCompound(unit.compound ?? unit.location);
  if (!label) flags.push('no_compound');
  if (price <= 0) flags.push('no_price');
  if (area <= 0) flags.push('no_area');
  if (price > 0 && area > 0 && label) {
    const deal = String(unit.dealType ?? '').toLowerCase() === 'rent' ? 'rent' : 'sale';
    const median = ctx.medians?.get(`${label}|${deal}`);
    if (!median || median <= 0) {
      flags.push('thin_compound_median');
    } else {
      const ratio = price / area / median; // 1 = at the median
      // 0.8 → full 30, 1.0 → 15, 1.2 → 0, clamped both ends.
      const scaled = (1.2 - ratio) / 0.4;
      breakdown.value = Math.max(0, Math.min(1, scaled)) * SCORE_WEIGHTS.value;
    }
  }

  // 25 — recorded demand, log-scaled.
  const d = ctx.demand;
  if (d) {
    const weighted =
      (d.matchesSaved ?? 0) * 3 +
      (d.matchesViewed ?? 0) * 2 +
      (d.matchesSent ?? 0) * 1 +
      (d.matchesRejected ?? 0) * -2 +
      (d.interactions ?? 0) * 1 +
      (d.viewings ?? 0) * 2;
    const n = Math.max(0, weighted);
    if (n === 0) flags.push('no_demand_recorded');
    // ln(1+n)/ln(11): n=1 ≈ 0.42, n=5 ≈ 0.75, n=10 = 1.
    breakdown.demand = Math.min(1, Math.log(1 + n) / Math.log(11)) * SCORE_WEIGHTS.demand;
  } else {
    flags.push('no_demand_recorded');
  }

  // 15 — photos.
  if (photos === 0) flags.push('no_photo');
  breakdown.photos = photos === 0 ? 0 : photos <= 2 ? 8 : photos <= 9 ? 12 : SCORE_WEIGHTS.photos;

  // 10 — freshness.
  const age = daysSince(unit.updatedAt);
  if (age === null) {
    flags.push('stale');
  } else if (age <= 7) {
    breakdown.freshness = SCORE_WEIGHTS.freshness;
  } else if (age < 60) {
    breakdown.freshness = SCORE_WEIGHTS.freshness * (1 - (age - 7) / 53);
  } else {
    flags.push('stale');
  }

  // 10 — completeness, two points each.
  if (price > 0) breakdown.completeness += 2;
  if (area > 0) breakdown.completeness += 2;
  if (num(unit.beds) > 0) breakdown.completeness += 2;
  if (label) breakdown.completeness += 2;
  if (photos > 0) breakdown.completeness += 2;

  // 10 — source.
  const src = sourcePoints(unit);
  breakdown.source = src.points;
  if (src.flag) flags.push(src.flag);

  const total =
    breakdown.value +
    breakdown.demand +
    breakdown.photos +
    breakdown.freshness +
    breakdown.completeness +
    breakdown.source;

  return {
    score: Math.round(total * 10) / 10,
    breakdown: {
      value: Math.round(breakdown.value * 10) / 10,
      demand: Math.round(breakdown.demand * 10) / 10,
      photos: breakdown.photos,
      freshness: Math.round(breakdown.freshness * 10) / 10,
      completeness: breakdown.completeness,
      source: breakdown.source,
    },
    flags,
    unrankable: !(price > 0) && !(area > 0),
    demandUsed: d ? 1 : 0,
  };
}

/** Scores every unit against the medians computed from the same set. */
export function scoreUnits(
  units: InventoryUnit[],
  demandByUnit?: Map<string, ScoreDemand>,
): Map<string, ScoreResult> {
  const medians = compoundMedians(units);
  const out = new Map<string, ScoreResult>();
  for (const unit of units) {
    out.set(String(unit.id), scoreUnit(unit, { medians, demand: demandByUnit?.get(String(unit.id)) }));
  }
  return out;
}

/** One line for the sheet: the number, then the parts, then the flags. */
export function scoreCell(result: ScoreResult): string {
  const b = result.breakdown;
  const parts = `value ${b.value} · demand ${b.demand} · photos ${b.photos} · fresh ${b.freshness} · complete ${b.completeness} · source ${b.source}`;
  const flags = result.flags.length ? ` | ${result.flags.join(', ')}` : '';
  return `${result.score} (${parts})${flags}`;
}
