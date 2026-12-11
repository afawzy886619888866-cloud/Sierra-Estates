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

export interface AtlasLiveUnit {
  code: string;
  title: string | null;
  price: number;
  dealType: string;
  areaSqm: number | null;
  bedrooms: number | null;
  hasPhoto: boolean;
  image: string | null;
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
  avgPrice: number;
  withPhotos: number;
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
        .select('code,title,compound,location_area,city,deal_type,price,area_sqm,bedrooms,latitude,longitude,images,img,updated_at')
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
      const lat = median(list.map((r) => Number(r.latitude)).filter((n) => Number.isFinite(n)));
      const lng = median(list.map((r) => Number(r.longitude)).filter((n) => Number.isFinite(n)));
      if (lat == null || lng == null) continue;
      const rent = list.filter((r) => r.deal_type === 'rent').length;
      const withPhotos = list.filter((r) => (r.images?.length ?? 0) > 0 || r.img).length;
      const samples = list
        .filter((r) => (r.images?.length ?? 0) > 0 || r.img)
        .slice(0, 4)
        .map((r) => ({
          code: r.code || '',
          title: r.title || null,
          price: Number(r.price) || 0,
          dealType: r.deal_type || '',
          areaSqm: r.area_sqm ? Number(r.area_sqm) : null,
          bedrooms: r.bedrooms ?? null,
          hasPhoto: true,
          image: r.img || r.images?.[0] || null,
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
        avgPrice: prices.length ? Math.round(prices.reduce((a, b) => a + b, 0) / prices.length) : 0,
        withPhotos,
        samples,
      });
    }

    compounds.sort((a, b) => b.units - a.units);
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
