/**
 * Atlas aggregation — pure, dependency-free, shared by two callers.
 *
 * `/atlas` used to page the whole listings table on every render (up to
 * 40,000 rows, 20 columns including the image arrays, 15 PostgREST requests,
 * 5-6.7 s measured 2026-12-18). `revalidate = 900` did not hold on this
 * deployment, so each view re-read the table. Measured on 2026-12-18 the
 * dashboard showed egress at 15.694 / 5 GB (314%) and the logs showed exactly
 * that query shape firing in bursts.
 *
 * The same reduction can be computed once a day from the inventory snapshot
 * (`scripts/inventory/snapshot-to-kv.mts` writes the result to KV) and the page
 * then reads a few kilobytes instead of the table. This module is the reduction
 * itself, kept pure so the generator and the page cannot drift apart.
 */
import { comparePriority, type PriorityTier } from '@/lib/inventory/priority';

export interface AtlasLiveUnit {
  code: string;
  title: string | null;
  price: number;
  dealType: string;
  areaSqm: number | null;
  bedrooms: number | null;
  hasPhoto: boolean;
  image: string | null;
  tier: PriorityTier;
}

export interface AtlasLiveCompound {
  name: string;
  lat: number;
  lng: number;
  units: number;
  rent: number;
  sale: number;
  minPrice: number;
  maxPrice: number;
  medianRent: number;
  medianSale: number;
  withPhotos: number;
  tiers: Record<PriorityTier, number>;
  priority: PriorityTier;
  samples: AtlasLiveUnit[];
}

export interface AtlasLiveData {
  generatedAt: string;
  totalUnits: number;
  withPhotos: number;
  compounds: AtlasLiveCompound[];
}

/** The minimum a row must carry to be aggregated. Snapshot units satisfy it. */
export interface AtlasSourceUnit {
  code?: string | null;
  title?: string | null;
  compound?: string | null;
  location?: string | null;
  price?: number | null;
  dealType?: string | null;
  area?: number | null;
  beds?: number | null;
  hasPhoto?: boolean;
  img?: string | null;
  images?: string[] | null;
  lat?: number | null;
  lng?: number | null;
  tier?: PriorityTier | null;
}

const median = (nums: number[]): number | null => {
  if (!nums.length) return null;
  const sorted = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};

export function buildAtlasLiveData(units: AtlasSourceUnit[], generatedAt = new Date().toISOString()): AtlasLiveData | null {
  const groups = new Map<string, AtlasSourceUnit[]>();
  for (const unit of units) {
    const label = String(unit.compound || unit.location || '').trim();
    if (!label) continue;
    const key = label.toLowerCase();
    const list = groups.get(key);
    if (list) list.push(unit);
    else groups.set(key, [unit]);
  }
  if (groups.size === 0) return null;

  const compounds: AtlasLiveCompound[] = [];
  for (const [, list] of groups) {
    const prices = list.map((u) => Number(u.price) || 0).filter((p) => p > 0);
    const rentPrices = list.filter((u) => String(u.dealType ?? '') === 'rent').map((u) => Number(u.price) || 0).filter((p) => p > 0);
    const salePrices = list.filter((u) => String(u.dealType ?? '') !== 'rent').map((u) => Number(u.price) || 0).filter((p) => p > 0);
    const lat = median(list.map((u) => Number(u.lat)).filter((n) => Number.isFinite(n)));
    const lng = median(list.map((u) => Number(u.lng)).filter((n) => Number.isFinite(n)));
    if (lat == null || lng == null) continue;

    const rent = list.filter((u) => String(u.dealType ?? '') === 'rent').length;
    const withPhotos = list.filter((u) => u.hasPhoto || (u.images?.length ?? 0) > 0 || u.img).length;

    const classified = list.map((u) => ({
      unit: u,
      tier: (u.tier ?? 3) as PriorityTier,
      hasPhoto: Boolean(u.hasPhoto || (u.images?.length ?? 0) > 0 || u.img),
      price: Number(u.price) || 0,
    }));

    const tiers: Record<PriorityTier, number> = { 1: 0, 2: 0, 3: 0, 4: 0 };
    for (const c of classified) tiers[c.tier] += 1;

    const samples = [...classified]
      .sort((a, b) =>
        comparePriority(
          { tier: a.tier, hasPhoto: a.hasPhoto, price: a.price, code: a.unit.code ?? '' },
          { tier: b.tier, hasPhoto: b.hasPhoto, price: b.price, code: b.unit.code ?? '' },
        ),
      )
      .slice(0, 5)
      .map((c) => ({
        code: c.unit.code || '',
        title: c.unit.title || null,
        price: c.price,
        dealType: String(c.unit.dealType ?? ''),
        areaSqm: c.unit.area ? Number(c.unit.area) : null,
        bedrooms: c.unit.beds ?? null,
        hasPhoto: c.hasPhoto,
        image: c.unit.img || c.unit.images?.[0] || null,
        tier: c.tier,
      }));

    compounds.push({
      name: String(list[0].compound || list[0].location || '').trim(),
      lat,
      lng,
      units: list.length,
      rent,
      sale: list.length - rent,
      minPrice: prices.length ? Math.min(...prices) : 0,
      maxPrice: prices.length ? Math.max(...prices) : 0,
      medianRent: median(rentPrices) ?? 0,
      medianSale: median(salePrices) ?? 0,
      withPhotos,
      tiers,
      priority: (Math.min(...classified.map((c) => c.tier)) as PriorityTier) || 3,
      samples,
    });
  }

  compounds.sort((a, b) => {
    if (a.priority !== b.priority) return a.priority - b.priority;
    if (a.tiers[1] !== b.tiers[1]) return b.tiers[1] - a.tiers[1];
    return b.units - a.units;
  });

  return {
    generatedAt,
    totalUnits: compounds.reduce((sum, c) => sum + c.units, 0),
    withPhotos: compounds.reduce((sum, c) => sum + c.withPhotos, 0),
    compounds,
  };
}
