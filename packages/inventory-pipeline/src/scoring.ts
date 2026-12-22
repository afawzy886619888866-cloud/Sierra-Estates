/**
 * Broker scoring and the top-50 cap.
 *
 * The broker tier is deliberately a *selection*, not an import. Every run
 * scores the broker pool on two axes and keeps only the best 50:
 *
 *   value     — how the asking price per m² compares with the compound's
 *               automated valuation model (AVM) benchmark. A unit priced below
 *               its compound benchmark is a better lead; one priced far above
 *               it is not, and is ranked down rather than rejected.
 *   complete  — how much of the record a client would actually need. A missing
 *               price or area is fatal (it cannot be scored at all); missing
 *               photos, floor, finishing or a phone cost points but do not
 *               disqualify.
 *
 * The final score is 0-100 and is written to `listings.ai_score`, which is
 * already the column the public feed sorts on and the AI Engine reads.
 */

import { parseArea, parseBedrooms, parsePrice } from './normalize';

export interface BrokerCandidate {
  compound?: string | null;
  propertyType?: string | null;
  unitType?: string | null;
  bedrooms?: number | null;
  areaSqm?: number | null;
  price?: number | null;
  ownerPhone?: string | null;
  phone?: string | null;
  images?: string[] | null;
  floorNumber?: number | null;
  finishingType?: string | null;
  title?: string | null;
  description?: string | null;
  externalId?: string;
}

/** Compound → benchmark EGP per m². */
export type AvmBenchmarks = Record<string, number>;

export interface BrokerScore {
  score: number;
  valueScore: number;
  completenessScore: number;
  pricePerSqm: number;
  benchmarkPricePerSqm: number | null;
  benchmarkDeltaPct: number | null;
  /** Fatal reason the candidate cannot be ranked at all. */
  disqualified: string | null;
  missing: string[];
}

export const BROKER_TOP_N = 50;

/** Weight of value vs completeness in the final score. */
const VALUE_WEIGHT = 0.6;
const COMPLETENESS_WEIGHT = 0.4;

/** Score a single broker candidate. Never throws; a bad row scores low. */
export function scoreBrokerCandidate(
  candidate: BrokerCandidate,
  benchmarks: AvmBenchmarks,
): BrokerScore {
  const compound = String(candidate.compound ?? '').trim();
  const area = parseArea(candidate.areaSqm);
  const price = parsePrice(candidate.price);
  const pricePerSqm = area > 0 ? price / area : 0;

  const missing: string[] = [];
  if (!compound) missing.push('compound');
  if (!(area > 0)) missing.push('area');
  if (!(price > 0)) missing.push('price');
  if (!(parseBedrooms(candidate.bedrooms) > 0) && parseBedrooms(candidate.bedrooms) !== 0) {
    missing.push('bedrooms');
  }
  if (!String(candidate.ownerPhone ?? candidate.phone ?? '').trim()) missing.push('phone');
  if (!candidate.images || candidate.images.length === 0) missing.push('photos');
  if (candidate.floorNumber == null) missing.push('floor');
  if (!String(candidate.finishingType ?? '').trim()) missing.push('finishing');

  // Fatal: a unit with no price or no area has no price/m² and therefore no
  // value judgement. It goes to the review queue, not the top 50.
  if (!compound || !(area > 0) || !(price > 0)) {
    return {
      score: 0,
      valueScore: 0,
      completenessScore: 0,
      pricePerSqm,
      benchmarkPricePerSqm: null,
      benchmarkDeltaPct: null,
      disqualified: missing.filter((m) => ['compound', 'area', 'price'].includes(m)).join(','),
      missing,
    };
  }

  const benchmark = benchmarks[compound.toLowerCase()] ?? null;

  // Value: 100 when at or below the compound benchmark, falling linearly to 0
  // at +40 %. Unknown benchmark scores a neutral 50 — the unit is neither
  // penalised nor rewarded for a benchmark nobody has produced yet.
  let valueScore = 50;
  let benchmarkDeltaPct: number | null = null;
  if (benchmark != null && benchmark > 0) {
    benchmarkDeltaPct = (pricePerSqm - benchmark) / benchmark;
    if (benchmarkDeltaPct <= 0) {
      valueScore = 100;
    } else {
      valueScore = Math.max(0, 100 * (1 - benchmarkDeltaPct / 0.4));
    }
  }

  // Completeness: each present field earns its share of 100.
  const present = Math.max(0, 7 - missing.length);
  const completenessScore = (present / 7) * 100;

  const score = Math.round(
    VALUE_WEIGHT * valueScore + COMPLETENESS_WEIGHT * completenessScore,
  );

  return {
    score,
    valueScore: Math.round(valueScore),
    completenessScore: Math.round(completenessScore),
    pricePerSqm: Math.round(pricePerSqm),
    benchmarkPricePerSqm: benchmark,
    benchmarkDeltaPct:
      benchmarkDeltaPct == null ? null : Math.round(benchmarkDeltaPct * 10000) / 10000,
    disqualified: null,
    missing,
  };
}

export interface RankedBroker {
  candidate: BrokerCandidate;
  score: BrokerScore;
  rank: number;
}

/**
 * Score the whole pool and keep the best N.
 * Ordering: score desc, then price/m² asc (cheaper per metre wins a tie), then
 * more photos, then newer title presence — all deterministic so a re-run with
 * the same input produces the same 50.
 */
/**
 * Score and rank a set of candidates, disqualified ones dropped.
 *
 * Split out of `selectTopBrokerUnits` so a caller that reads the pool in pages
 * can rank each page with this exact comparator instead of re-implementing it —
 * a second copy of the sort would be a second definition of "the best 50".
 */
export function rankBrokerCandidates(
  candidates: BrokerCandidate[],
  benchmarks: AvmBenchmarks,
): RankedBroker[] {
  return candidates
    .map((candidate) => ({ candidate, score: scoreBrokerCandidate(candidate, benchmarks) }))
    .filter((r) => r.score.disqualified == null)
    .sort((a, b) => {
      if (b.score.score !== a.score.score) return b.score.score - a.score.score;
      if (a.score.pricePerSqm !== b.score.pricePerSqm) return a.score.pricePerSqm - b.score.pricePerSqm;
      const aPhotos = a.candidate.images?.length ?? 0;
      const bPhotos = b.candidate.images?.length ?? 0;
      if (bPhotos !== aPhotos) return bPhotos - aPhotos;
      return String(a.candidate.title ?? '').localeCompare(String(b.candidate.title ?? ''));
    })
    .map((entry, i) => ({ ...entry, rank: i + 1 }));
}

export function selectTopBrokerUnits(
  candidates: BrokerCandidate[],
  benchmarks: AvmBenchmarks,
  topN: number = BROKER_TOP_N,
): { selected: RankedBroker[]; rejected: RankedBroker[] } {
  const ranked = rankBrokerCandidates(candidates, benchmarks);

  return {
    selected: ranked.slice(0, Math.max(0, topN)),
    rejected: ranked.slice(Math.max(0, topN)),
  };
}
