/**
 * Merge live inventory with the curated atlas registry.
 *
 * The curated list (compounds.ts) carries what a database row cannot: the
 * Arabic name, the developer, the zone, and a Google-checked pin. The live
 * read carries what the curated list never had: how many units actually exist.
 * Pins are keyed by compound name, curated first, live second, and a compound
 * that only exists in the database still gets a pin so its units appear.
 */
import { ATLAS_COMPOUNDS, type AtlasCompound, type AtlasZone, type Confidence } from './compounds';
import type { AtlasLiveCompound, AtlasLiveData } from './live';

export interface AtlasPin {
  code: string;
  nameEn: string;
  nameAr: string;
  developerEn: string;
  developerAr: string;
  zoneEn: string;
  zoneAr: string;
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
  tiers: Record<1 | 2 | 3 | 4, number>;
  priority: 1 | 2 | 3 | 4;
  confidence: Confidence;
  kind: 'compound' | 'zone' | 'city';
  noteEn?: string;
  noteAr?: string;
  live: boolean;
  samples: AtlasLiveCompound['samples'];
}

const norm = (s: string) =>
  String(s || '')
    .toLowerCase()
    .replace(/[()\-–—.,]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/** Names the sheet and the database spell differently. */
const ALIASES: Record<string, string> = {
  'al rehab': 'el rehab city',
  'rehab': 'el rehab city',
  'sodic villette': 'sodic villette',
  'villette': 'sodic villette',
  'new cairo': '',
  'new cairo general': '',
  'mountain view hyde park': 'mountain view hyde park',
  'hyde park': 'mountain view hyde park',
  'lake view residence': 'lake view',
  'palm hills': 'palm hills new cairo',
  'palm hills new cairo': 'palm hills new cairo',
  'cairo festival city': 'cairo festival city',
  'oran festival city': 'cairo festival city',
  'oriana festival city': 'cairo festival city',
  'fifth square': 'el marasem fifth square',
  'el marasem fifth square': 'el marasem fifth square',
  'katameya heights': 'katameya heights',
  'madinaty': 'madinaty',
  'mostakbal city': 'mostakbal city',
  'sarai': 'sarai',
  'taj city': 'taj city',
  'uptown cairo': 'uptown cairo',
  'mivida': 'mivida',
  'sodic east': 'sodic east',
  'eastown': 'eastown',
};

function curatedIndex(): Map<string, AtlasCompound> {
  const index = new Map<string, AtlasCompound>();
  for (const c of ATLAS_COMPOUNDS) {
    index.set(norm(c.nameEn), c);
    if (c.registryId) index.set(norm(c.registryId), c);
  }
  return index;
}

export interface AtlasView {
  pins: AtlasPin[];
  zones: AtlasZone[];
  totals: { compounds: number; zones: number; units: number; withPhotos: number };
  source: 'live' | 'curated';
  generatedAt: string | null;
}

export function buildAtlasView(live: AtlasLiveData | null): AtlasView {
  const curated = curatedIndex();
  const pins: AtlasPin[] = [];
  const usedCurated = new Set<string>();

  const liveCompounds = live?.compounds ?? [];
  for (const l of liveCompounds) {
    const key = norm(l.name);
    const alias = ALIASES[key];
    const match = curated.get(key) || (alias ? curated.get(alias) : undefined);
    if (match) usedCurated.add(match.code);
    pins.push({
      code: match ? match.code : key.replace(/\s+/g, '-'),
      nameEn: match?.nameEn || l.name,
      nameAr: match?.nameAr || l.name,
      developerEn: match?.developerEn || '',
      developerAr: match?.developerAr || '',
      zoneEn: match?.zoneEn || '',
      zoneAr: match?.zoneAr || match?.zoneEn || '',
      // A Google-checked curated pin beats a median of stored rows.
      lat: match && match.confidence !== 'estimated' ? match.lat : l.lat,
      lng: match && match.confidence !== 'estimated' ? match.lng : l.lng,
      units: l.units,
      rent: l.rent,
      sale: l.sale,
      minPrice: l.minPrice,
      maxPrice: l.maxPrice,
      medianRent: l.medianRent,
      medianSale: l.medianSale,
      withPhotos: l.withPhotos,
      tiers: l.tiers,
      priority: l.priority,
      confidence: match?.confidence || 'medium',
      kind: match?.kind || 'compound',
      noteEn: match?.noteEn,
      noteAr: match?.noteAr,
      live: true,
      samples: l.samples,
    });
  }

  // Curated compounds with no units today stay on the map at zero: the map is
  // a city reference, and a compound that exists but has no stock is different
  // from a compound nobody has heard of.
  for (const c of ATLAS_COMPOUNDS) {
    if (usedCurated.has(c.code)) continue;
    pins.push({
      code: c.code,
      nameEn: c.nameEn,
      nameAr: c.nameAr,
      developerEn: c.developerEn,
      developerAr: c.developerAr,
      zoneEn: c.zoneEn,
      zoneAr: c.zoneAr,
      lat: c.lat,
      lng: c.lng,
      units: 0,
      rent: 0,
      sale: 0,
      minPrice: 0,
      maxPrice: 0,
      medianRent: 0,
      medianSale: 0,
      withPhotos: 0,
      tiers: { 1: 0, 2: 0, 3: 0, 4: 0 },
      priority: 4,
      confidence: c.confidence,
      kind: c.kind,
      noteEn: c.noteEn,
      noteAr: c.noteAr,
      live: false,
      samples: [],
    });
  }

  const zoneMap = new Map<string, AtlasPin[]>();
  for (const p of pins) {
    if (p.kind === 'zone' || !p.zoneEn) continue;
    const list = zoneMap.get(p.zoneEn) || [];
    list.push(p);
    zoneMap.set(p.zoneEn, list);
  }
  const zones: AtlasZone[] = [...zoneMap.entries()].map(([nameEn, list]) => {
    const lat = list.reduce((s, p) => s + p.lat, 0) / list.length;
    const lng = list.reduce((s, p) => s + p.lng, 0) / list.length;
    const spread = Math.max(
      ...list.map((p) =>
        Math.hypot((p.lat - lat) * 111, (p.lng - lng) * 111 * Math.cos((lat * Math.PI) / 180))
      )
    );
    return {
      nameEn,
      nameAr: list[0].zoneAr || nameEn,
      lat,
      lng,
      radius: Math.max(1600, spread * 1000 * 1.25),
      members: list.map((p) => p.code),
    };
  });

  return {
    pins,
    zones,
    totals: {
      compounds: pins.filter((p) => p.units > 0).length,
      zones: zones.length,
      units: live?.totalUnits ?? 0,
      withPhotos: live?.withPhotos ?? 0,
    },
    source: live ? 'live' : 'curated',
    generatedAt: live?.generatedAt ?? null,
  };
}
