/**
 * Atlas live inventory — what the map is actually made of.
 *
 * The atlas used to plot a hand-written list of 19 compounds with unit counts
 * read from a static registry file, so most of the real inventory could never
 * appear on it. This module reads the same publish-gated listings table that
 * feeds /api/inventory and reduces it to one row per compound, which is what
 * the map needs to draw a pin and print a count.
 *
 * Publish gate: only status = 'active' and publish_status = 'PUBLISHABLE' rows
 * are read, exactly like the public inventory endpoint. Nothing here widens
 * what the public may see.
 *
 * Failure is not silent: when the read fails the caller gets null and the page
 * falls back to the curated list, marked as such.
 */
import { getSupabase } from '@sierra-estates/db';
import { comparePriority, priorityTier, type PriorityTier } from '@/lib/inventory/priority';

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
  /**
   * Median, not mean, and split by deal type. A handful of corrupt prices in
   * the table (a 300,000,000,000 EGP "sale" row, rent figures written into the
   * sale column) move a mean by an order of magnitude; a median ignores them.
   * Averaging monthly rents together with sale prices is meaningless anyway.
   */
  medianRent: number;
  medianSale: number;
  withPhotos: number;
  /** Units per display tier: 1 owners-available, 2 premium brokers, 3 rest, 4 unavailable. */
  tiers: Record<PriorityTier, number>;
  /** Best (lowest) tier present, used to order the compound list. */
  priority: PriorityTier;
  samples: AtlasLiveUnit[];
}

export interface AtlasLiveData {
  generatedAt: string;
  totalUnits: number;
  withPhotos: number;
  compounds: AtlasLiveCompound[];
}

const PAGE = 1000;
const MAX_ROWS = 40_000;

const median = (nums: number[]): number | null => {
  if (!nums.length) return null;
  const sorted = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};

export async function loadAtlasInventory(): Promise<AtlasLiveData | null> {
  try {
    const supabase = getSupabase();
    const rows: any[] = [];

    for (let from = 0; from < MAX_ROWS; from += PAGE) {
      const { data, error } = await supabase
        .from('listings')
        .select('code,title,compound,location_area,city,deal_type,price,area_sqm,bedrooms,latitude,longitude,images,img,updated_at,source_channel,tag,featured,owner_type,status,availability')
        .eq('status', 'active')
        .eq('publish_status', 'PUBLISHABLE')
        .order('updated_at', { ascending: false })
        .range(from, from + PAGE - 1);
      if (error) throw new Error(error.message);
      rows.push(...(data ?? []));
      if ((data ?? []).length < PAGE) break;
    }
    if (!rows.length) return null;

    const groups = new Map<string, any[]>();
    for (const row of rows) {
      const label = (row.compound || row.location_area || '').trim();
      if (!label) continue;
      const key = label.toLowerCase();
      const list = groups.get(key);
      if (list) list.push(row);
      else groups.set(key, [row]);
    }

    const compounds: AtlasLiveCompound[] = [];
    for (const [, list] of groups) {
      const prices = list.map((r) => Number(r.price) || 0).filter((p) => p > 0);
      const rentPrices = list
        .filter((r) => r.deal_type === 'rent')
        .map((r) => Number(r.price) || 0)
        .filter((p) => p > 0);
      const salePrices = list
        .filter((r) => r.deal_type !== 'rent')
        .map((r) => Number(r.price) || 0)
        .filter((p) => p > 0);
      const lat = median(list.map((r) => Number(r.latitude)).filter((n) => Number.isFinite(n)));
      const lng = median(list.map((r) => Number(r.longitude)).filter((n) => Number.isFinite(n)));
      if (lat == null || lng == null) continue;
      const rent = list.filter((r) => r.deal_type === 'rent').length;
      const withPhotos = list.filter((r) => (r.images?.length ?? 0) > 0 || r.img).length;

      // Display priority (owner's instruction, 11 Dec 2026): owners with
      // available units, then premium brokers, then the rest. Samples are the
      // top rows under that order — photographed ones lead inside a tier, but
      // an unphotographed unit still shows rather than leaving the panel empty.
      const classified = list.map((r) => {
        const hasPhoto = (r.images?.length ?? 0) > 0 || Boolean(r.img);
        const tier = priorityTier({
          tag: r.tag,
          featured: r.featured,
          status: r.status,
          availability: r.availability,
          published: true,
          ownerType: r.owner_type,
          sourceChannel: r.source_channel,
        });
        return { row: r, tier, hasPhoto, price: Number(r.price) || 0 };
      });

      const tiers: Record<PriorityTier, number> = { 1: 0, 2: 0, 3: 0, 4: 0 };
      for (const c of classified) tiers[c.tier] += 1;

      const samples = [...classified]
        .sort((a, b) =>
          comparePriority(
            { tier: a.tier, hasPhoto: a.hasPhoto, price: a.price, code: a.row.code },
            { tier: b.tier, hasPhoto: b.hasPhoto, price: b.price, code: b.row.code }
          )
        )
        .slice(0, 5)
        .map((c) => ({
          code: c.row.code || '',
          title: c.row.title || null,
          price: c.price,
          dealType: c.row.deal_type || '',
          areaSqm: c.row.area_sqm ? Number(c.row.area_sqm) : null,
          bedrooms: c.row.bedrooms ?? null,
          hasPhoto: c.hasPhoto,
          image: c.row.img || c.row.images?.[0] || null,
          tier: c.tier,
        }));
      compounds.push({
        name: (list[0].compound || list[0].location_area || '').trim(),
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

    // Compounds whose stock is mostly owner-supplied and available lead.
    compounds.sort((a, b) => {
      if (a.priority !== b.priority) return a.priority - b.priority;
      if (a.tiers[1] !== b.tiers[1]) return b.tiers[1] - a.tiers[1];
      return b.units - a.units;
    });
    return {
      generatedAt: new Date().toISOString(),
      totalUnits: compounds.reduce((sum, c) => sum + c.units, 0),
      withPhotos: compounds.reduce((sum, c) => sum + c.withPhotos, 0),
      compounds,
    };
  } catch {
    return null;
  }
}
