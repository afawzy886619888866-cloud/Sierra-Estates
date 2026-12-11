/**
 * Master plan model — the drawn atlas.
 *
 * The design is an illustrated master plan of New Cairo and the Eastern
 * Expansions: navy compound regions on cream, gold arterial roads, bilingual
 * labels, a compass rose, a scale bar and a live unit registry. No tile
 * basemap.
 *
 * Geography is real, not decorative:
 *   - a compound with a survey polygon in lib/gis/compound-polygons is drawn
 *     from that polygon;
 *   - a compound without one is drawn as a region around its real pin, sized
 *     by how much stock it holds, and marked as a region rather than a survey;
 *   - every point on the sheet comes from a latitude/longitude through one
 *     projection, so relative positions and distances are honest.
 */
import {
  TARGET_14_COMPOUND_POLYGONS,
  EXTENDED_COMPOUND_POLYGONS,
  NEW_CAIRO_LANDMARKS,
  type CompoundGisData,
} from '@/lib/gis/compound-polygons';
import type { AtlasLiveData, AtlasLiveUnit } from './live';

export interface Point {
  x: number;
  y: number;
}

export interface MasterplanRegion {
  code: string;
  nameEn: string;
  nameAr: string;
  developer: string;
  points: Point[];
  labelAt: Point;
  units: number;
  rent: number;
  sale: number;
  withPhotos: number;
  medianSale: number;
  medianRent: number;
  tiers: Record<1 | 2 | 3 | 4, number>;
  priority: 1 | 2 | 3 | 4;
  /** True when the shape is the compound's own polygon, false when drawn from its pin. */
  surveyed: boolean;
  /** True when the compound has live stock. */
  live: boolean;
}

export interface MasterplanRoad {
  id: string;
  nameEn: string;
  nameAr: string;
  path: string;
  labelAt: Point;
  major: boolean;
}

export interface MasterplanLandmark {
  id: string;
  nameEn: string;
  nameAr: string;
  at: Point;
}

export interface MasterplanModel {
  regions: MasterplanRegion[];
  roads: MasterplanRoad[];
  landmarks: MasterplanLandmark[];
  registry: (AtlasLiveUnit & { compound: string })[];
  totals: { units: number; compounds: number; withPhotos: number };
  generatedAt: string | null;
  live: boolean;
}

const VIEW_W = 1600;
const VIEW_H = 900;
const PAD = 70;

/** New Cairo + Eastern Expansions, the frame the design draws. */
const BOUNDS = { minLat: 29.94, maxLat: 30.12, minLng: 31.28, maxLng: 31.72 };

const project = (lat: number, lng: number): Point => {
  const midLat = (BOUNDS.minLat + BOUNDS.maxLat) / 2;
  const kx = Math.cos((midLat * Math.PI) / 180);
  const spanX = (BOUNDS.maxLng - BOUNDS.minLng) * kx;
  const spanY = BOUNDS.maxLat - BOUNDS.minLat;
  const scale = Math.min((VIEW_W - PAD * 2) / spanX, (VIEW_H - PAD * 2) / spanY);
  const offsetX = (VIEW_W - spanX * scale) / 2;
  const offsetY = (VIEW_H - spanY * scale) / 2;
  return {
    x: offsetX + (lng - BOUNDS.minLng) * kx * scale,
    y: offsetY + (BOUNDS.maxLat - lat) * scale,
  };
};

const norm = (s: string) =>
  String(s || '')
    .toLowerCase()
    .replace(/[()\-–—.,]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const ALL_GIS: Record<string, CompoundGisData> = {
  ...EXTENDED_COMPOUND_POLYGONS,
  ...TARGET_14_COMPOUND_POLYGONS,
};

const GIS_INDEX: Map<string, CompoundGisData> = (() => {
  const index = new Map<string, CompoundGisData>();
  for (const entry of Object.values(ALL_GIS)) {
    index.set(norm(entry.nameEn), entry);
    index.set(norm(entry.nameAr), entry);
    index.set(norm(entry.code), entry);
    for (const alias of entry.aliases || []) index.set(norm(alias), entry);
  }
  return index;
})();

const ALIASES: Record<string, string> = {
  'al rehab': 'el rehab city',
  rehab: 'el rehab city',
  'lake view residence': 'lake view',
  'palm hills': 'palm hills new cairo',
  'oran festival city': 'cairo festival city',
  'oriana festival city': 'cairo festival city',
  'fifth square': 'el marasem fifth square',
  'hyde park': 'mountain view hyde park',
  'new cairo general': '',
  'new cairo': '',
};

function gisFor(name: string): CompoundGisData | undefined {
  const key = norm(name);
  return GIS_INDEX.get(key) || GIS_INDEX.get(ALIASES[key] || '');
}

/** A region drawn from a pin: an ellipse sized by stock, in metres on the sheet. */
function pinRegion(lat: number, lng: number, units: number): Point[] {
  const center = project(lat, lng);
  const radius = 26 + Math.min(Math.sqrt(Math.max(units, 1)) * 2.6, 46);
  const ry = radius * 0.72;
  const points: Point[] = [];
  const sides = 9;
  for (let i = 0; i < sides; i++) {
    const angle = (i / sides) * Math.PI * 2;
    const wobble = 1 + 0.08 * Math.sin(i * 2.1);
    points.push({
      x: center.x + Math.cos(angle) * radius * wobble,
      y: center.y + Math.sin(angle) * ry * wobble,
    });
  }
  return points;
}

const centroidOf = (points: Point[]): Point => ({
  x: points.reduce((s, p) => s + p.x, 0) / points.length,
  y: points.reduce((s, p) => s + p.y, 0) / points.length,
});

const toPath = (points: Point[]) =>
  points.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ') + ' Z';

/**
 * Arterial roads, as waypoints on the real corridors. These are the lines the
 * design names; they run through the coordinates the compounds actually sit on.
 */
const ROADS: { id: string; nameEn: string; nameAr: string; major: boolean; waypoints: [number, number][] }[] = [
  {
    id: 'suez',
    nameEn: 'Suez Road',
    nameAr: 'طريق السويس',
    major: true,
    waypoints: [
      [30.118, 31.32],
      [30.112, 31.42],
      [30.105, 31.52],
      [30.098, 31.62],
      [30.09, 31.72],
    ],
  },
  {
    id: 'ring',
    nameEn: 'Cairo Ring Road',
    nameAr: 'الطريق الدائري',
    major: true,
    waypoints: [
      [30.115, 31.30],
      [30.075, 31.315],
      [30.035, 31.33],
      [29.995, 31.36],
      [29.965, 31.41],
    ],
  },
  {
    id: 'middle-ring',
    nameEn: 'Middle Ring Road',
    nameAr: 'الطريق الدائري الأوسطي',
    major: true,
    waypoints: [
      [29.955, 31.47],
      [29.99, 31.45],
      [30.03, 31.44],
      [30.07, 31.45],
      [30.10, 31.50],
      [30.115, 31.58],
    ],
  },
  {
    id: 'ain-sokhna',
    nameEn: 'Ain Sokhna Road',
    nameAr: 'طريق العين السخنة',
    major: true,
    waypoints: [
      [30.02, 31.46],
      [29.995, 31.53],
      [29.975, 31.6],
      [29.955, 31.68],
    ],
  },
  {
    id: 'n90',
    nameEn: 'North 90th Street',
    nameAr: 'التسعين الشمالي',
    major: false,
    waypoints: [
      [30.09, 31.47],
      [30.06, 31.485],
      [30.03, 31.5],
      [30.0, 31.515],
    ],
  },
  {
    id: 's90',
    nameEn: 'South 90th Street',
    nameAr: 'التسعين الجنوبي',
    major: false,
    waypoints: [
      [30.05, 31.5],
      [30.02, 31.515],
      [29.99, 31.53],
      [29.96, 31.55],
    ],
  },
  {
    id: 'nasser',
    nameEn: 'Gamal Abdel Nasser Axis',
    nameAr: 'محور جمال عبد الناصر',
    major: false,
    waypoints: [
      [30.075, 31.42],
      [30.04, 31.46],
      [30.0, 31.5],
      [29.965, 31.53],
    ],
  },
];

/** A smooth path through the projected waypoints. */
function smoothPath(points: Point[]): string {
  if (points.length < 2) return '';
  let d = `M${points[0].x.toFixed(1)},${points[0].y.toFixed(1)}`;
  for (let i = 1; i < points.length; i++) {
    const prev = points[i - 1];
    const cur = points[i];
    const midX = (prev.x + cur.x) / 2;
    const midY = (prev.y + cur.y) / 2;
    d += ` Q${prev.x.toFixed(1)},${prev.y.toFixed(1)} ${midX.toFixed(1)},${midY.toFixed(1)}`;
    if (i === points.length - 1) d += ` T${cur.x.toFixed(1)},${cur.y.toFixed(1)}`;
  }
  return d;
}

export function buildMasterplan(live: AtlasLiveData | null): MasterplanModel {
  const liveByName = new Map<string, AtlasLiveData['compounds'][number]>();
  for (const c of live?.compounds ?? []) {
    liveByName.set(norm(c.name), c);
    const alias = ALIASES[norm(c.name)];
    if (alias) liveByName.set(alias, c);
  }

  const regions: MasterplanRegion[] = [];
  const drawn = new Set<string>();

  // 1. Every surveyed compound gets its own shape, whether or not it has stock.
  for (const gis of Object.values(ALL_GIS)) {
    const liveHit = liveByName.get(norm(gis.nameEn));
    const points = gis.polygon.map(([lat, lng]) => project(lat, lng));
    regions.push({
      code: gis.code,
      nameEn: gis.nameEn,
      nameAr: gis.nameAr,
      developer: gis.developer,
      points,
      labelAt: centroidOf(points),
      units: liveHit?.units ?? 0,
      rent: liveHit?.rent ?? 0,
      sale: liveHit?.sale ?? 0,
      withPhotos: liveHit?.withPhotos ?? 0,
      medianSale: liveHit?.medianSale ?? 0,
      medianRent: liveHit?.medianRent ?? 0,
      tiers: liveHit?.tiers ?? { 1: 0, 2: 0, 3: 0, 4: 0 },
      priority: liveHit?.priority ?? 4,
      surveyed: true,
      live: Boolean(liveHit?.units),
    });
    drawn.add(norm(gis.nameEn));
  }

  // 2. Live compounds the GIS registry does not know are drawn from their pin.
  for (const c of live?.compounds ?? []) {
    const key = norm(c.name);
    if (drawn.has(key) || ALIASES[key] === '' || gisFor(c.name)) continue;
    // City-wide buckets ("New Cairo") are not a place on a master plan.
    if (/^new cairo$/i.test(c.name.trim())) continue;
    // The plan covers New Cairo and the Eastern Expansions. Inventory in the
    // North Coast or Sahel is real but belongs on another sheet, and one point
    // outside the frame would stretch the whole drawing.
    if (c.lat < 29.9 || c.lat > 30.15 || c.lng < 31.2 || c.lng > 31.8) continue;
    const points = pinRegion(c.lat, c.lng, c.units);
    regions.push({
      code: key.replace(/\s+/g, '-'),
      nameEn: c.name,
      nameAr: c.name,
      developer: '',
      points,
      labelAt: centroidOf(points),
      units: c.units,
      rent: c.rent,
      sale: c.sale,
      withPhotos: c.withPhotos,
      medianSale: c.medianSale,
      medianRent: c.medianRent,
      tiers: c.tiers,
      priority: c.priority,
      surveyed: false,
      live: true,
    });
    drawn.add(key);
  }

  regions.sort((a, b) => {
    if (a.priority !== b.priority) return a.priority - b.priority;
    if (a.units !== b.units) return b.units - a.units;
    return a.nameEn.localeCompare(b.nameEn);
  });

  const roads: MasterplanRoad[] = ROADS.map((r) => {
    const pts = r.waypoints.map(([lat, lng]) => project(lat, lng));
    const mid = pts[Math.floor(pts.length / 2)];
    return {
      id: r.id,
      nameEn: r.nameEn,
      nameAr: r.nameAr,
      path: smoothPath(pts),
      labelAt: { x: mid.x, y: mid.y - 12 },
      major: r.major,
    };
  });

  const landmarks: MasterplanLandmark[] = NEW_CAIRO_LANDMARKS.map((l) => ({
    id: l.id,
    nameEn: l.nameEn,
    nameAr: l.nameAr,
    at: project(l.coords[0], l.coords[1]),
  }));

  // The registry: live rows, already ordered by tier upstream, flattened here
  // with the compound attached so the panel reads like the design's table.
  // The panel shows a readable slice of the book, not the whole table: the
  // highest-priority rows first, one row per unit code.
  const registry: (AtlasLiveUnit & { compound: string })[] = [];
  const seen = new Set<string>();
  for (const c of live?.compounds ?? []) {
    for (const u of c.samples) {
      if (!u.code || seen.has(u.code)) continue;
      seen.add(u.code);
      registry.push({ ...u, compound: c.name });
      if (registry.length >= 60) break;
    }
    if (registry.length >= 60) break;
  }

  return {
    regions,
    roads,
    landmarks,
    registry,
    totals: {
      units: live?.totalUnits ?? 0,
      compounds: regions.filter((r) => r.units > 0).length,
      withPhotos: live?.withPhotos ?? 0,
    },
    generatedAt: live?.generatedAt ?? null,
    live: Boolean(live),
  };
}

export const MASTERPLAN_VIEW = { width: VIEW_W, height: VIEW_H };
export { toPath, project };
