import { compoundMedians, scoreUnit, segmentForSource, sourceOf, type ScoreFlag } from '@/lib/inventory/unit-score';
import type { InventoryUnit } from '@/lib/inventory/types';

/**
 * THE SCORE, ON A RAW LISTING ROW (owner instruction 2026-12-19).
 *
 * The studio and the compound sheet read public.listings directly, not the
 * public snapshot, so they do not hold an InventoryUnit. This maps a listing row
 * onto the fields the scorer actually reads, and nothing else: the score itself
 * is `scoreUnit`, unchanged, and the source points come from the one shared
 * taxonomy in lib/inventory/unit-score.ts.
 *
 * Read-only. Nothing here writes, reorders a selection, or changes a ranking.
 */

/** The listing columns the scorer needs. */
export interface ScoreInputRow {
  price?: number | null;
  area_sqm?: number | null;
  compound?: string | null;
  location_area?: string | null;
  city?: string | null;
  deal_type?: string | null;
  images?: unknown;
  img?: unknown;
  source_channel?: string | null;
  finishing_type?: string | null;
  furnishing_status?: string | null;
  amenities?: unknown;
  updated_at?: string | null;
}

/** What a caller shows in a score cell. `null` means "no score", which is
 *  displayed as words, never as a zero: a zero reads as a bad unit rather than
 *  one we cannot evaluate. */
export interface ScoredListing {
  /** null when the unit cannot be evaluated at all. */
  score: number | null;
  /** Every reason the number is what it is. Shown, not swallowed. */
  flags: ScoreFlag[];
  /** True when the compound median behind the value points came from fewer than
   *  five priced rows. The cell must say so: a number that looks exact and is
   *  not is worse than no number. */
  thinSample: boolean;
}

/** Maps a listing row onto the unit shape `scoreUnit` reads. Every other
 *  InventoryUnit field is irrelevant to the score and is filled with a
 *  placeholder under a cast, so a type change cannot silently alter the number. */
function asScoringUnit(row: ScoreInputRow): InventoryUnit {
  const channel = row.source_channel ?? null;
  const source = sourceOf(channel);
  const images = Array.isArray(row.images) ? (row.images as string[]) : undefined;
  return {
    id: '',
    code: null,
    compound: row.compound ?? undefined,
    location: row.location_area || row.city || '',
    mode: String(row.deal_type ?? '').toLowerCase() === 'rent' ? 'rent' : 'sale',
    status: 'available',
    zone: '',
    lat: 0,
    lng: 0,
    beds: null,
    area: typeof row.area_sqm === 'number' ? row.area_sqm : null,
    price: typeof row.price === 'number' ? row.price : 0,
    dealType: row.deal_type ?? null,
    images,
    img: typeof row.img === 'string' ? row.img : undefined,
    segment: segmentForSource(source.key),
    sourceChannel: channel ?? undefined,
    // The score reads these three (2026-12-22). Without them a row scored here
    // would lose 35 of the hundred to the site's score for the same unit, and
    // the sheet would disagree with the page about the same flat.
    finishing: row.finishing_type ?? undefined,
    furnishing: row.furnishing_status ?? undefined,
    amenities: Array.isArray(row.amenities) ? (row.amenities as string[]) : [],
    updatedAt: row.updated_at ?? null,
  } as unknown as InventoryUnit;
}

/** Medians from a set of rows. Callers pass the widest set they hold: the sheet
 *  passes its whole compound, the studio passes the priced rows it fetched for
 *  the compounds on the page. */
export function mediansFromRows(rows: ScoreInputRow[]): Map<string, number> {
  return compoundMedians(rows.map(asScoringUnit));
}

/** The score and its flags for one row. */
export function scoreOf(row: ScoreInputRow, medians: Map<string, number>): ScoredListing {
  const result = scoreUnit(asScoringUnit(row), { medians });
  const flags = result.flags;
  const evaluable = !(flags.includes('no_price') && flags.includes('no_area')) && (result.score ?? 0) > 0;
  return {
    score: evaluable ? result.score : null,
    flags,
    thinSample: flags.includes('thin_compound_median'),
  };
}
