/**
 * Master plan model — the drawn atlas.
 *
 * The design is an illustrated master plan of New Cairo and the Eastern
 * Expansions: a continuous navy urban fabric on cream, gold arterial roads
 * threading through it, bilingual labels, a compass rose, a scale bar and a
 * live unit registry. No tile basemap.
 *
 * Geography is real, not decorative:
 *   - a compound with a survey polygon in lib/gis/compound-polygons is drawn
 *     from that polygon;
 *   - a compound without one is drawn as an extent around its real pin, sized
 *     by how much stock it holds, and dashed to say so;
 *   - zones are the convex hull of their member compounds, so neighbouring
 *     compounds meet and the plan reads as one city rather than islands;
 *   - every point comes from a latitude/longitude through one projection, and
 *     the frame is the extent of the inventory itself.
 */
import {
  TARGET_14_COMPOUND_POLYGONS,
  EXTENDED_COMPOUND_POLYGONS,
  NEW_CAIRO_LANDMARKS,
  type CompoundGisData,
} from '@/lib/gis/compound-polygons';
import { ATLAS_ZONES } from './compounds';
import type { AtlasLiveData, AtlasLiveUnit } from './live';

export interface Point {
  x: number;
  y: number;
}

export interface LatLng {
  lat: number;
  lng: number;
}

export interface MasterplanRegion {
  code: string;
  nameEn: string;
  nameAr: string;
  developer: string;
  zoneEn: string;
  zoneAr: string;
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
  surveyed: boolean;
  live: boolean;
}

export interface MasterplanZone {
  nameEn: string;
  nameAr: string;
  points: Point[];
}

export interface MasterplanRoad {
  id: string;
  nameEn: string;
  nameAr: string;
  path: string;
  labelAt: Point;
  major: boolean;
  /** Degrees to rotate the road's name so it runs along the corridor. */
  labelAngle: number;
}

export interface MasterplanLandmark {
  id: string;
  nameEn: string;
  nameAr: string;
  at: Point;
}

export interface MasterplanLabel {
  code: string;
  x: number;
  y: number;
  nameEn: string;
  nameAr: string;
  units: number;
  anchor: 'middle' | 'start';
  /** Parcel too small for three lines: draw name and count only. */
  compact: boolean;
}

export interface MasterplanEdgeLabel {
  nameEn: string;
  nameAr: string;
  at: Point;
}

export interface MasterplanModel {
  regions: MasterplanRegion[];
  edgeLabels: MasterplanEdgeLabel[];
  fabric: Point[][];
  zones: MasterplanZone[];
  roads: MasterplanRoad[];
  landmarks: MasterplanLandmark[];
  labels: MasterplanLabel[];
  registry: (AtlasLiveUnit & { compound: string })[];
  totals: { units: number; compounds: number; withPhotos: number };
  generatedAt: string | null;
  live: boolean;
  view: { width: number; height: number };
}

const VIEW_W = 1600;
const VIEW_H = 900;
const PAD = 92;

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

/** A compound extent drawn from its pin, in degrees, sized by stock. */
function pinExtent(lat: number, lng: number, units: number): LatLng[] {
  const radiusM = 320 + Math.min(Math.sqrt(Math.max(units, 1)) * 34, 620);
  const dLat = radiusM / 111_320;
  const dLng = radiusM / (111_320 * Math.cos((lat * Math.PI) / 180));
  const points: LatLng[] = [];
  const sides = 10;
  for (let i = 0; i < sides; i++) {
    const angle = (i / sides) * Math.PI * 2;
    const wobble = 1 + 0.09 * Math.sin(i * 2.3 + lat * 7);
    points.push({
      lat: lat + Math.sin(angle) * dLat * 0.78 * wobble,
      lng: lng + Math.cos(angle) * dLng * wobble,
    });
  }
  return points;
}

/** Monotone-chain convex hull, so a zone reads as one filled body. */
function convexHull(points: LatLng[]): LatLng[] {
  if (points.length < 3) return points;
  const pts = [...points].sort((a, b) => (a.lng === b.lng ? a.lat - b.lat : a.lng - b.lng));
  const cross = (o: LatLng, a: LatLng, b: LatLng) =>
    (a.lng - o.lng) * (b.lat - o.lat) - (a.lat - o.lat) * (b.lng - o.lng);
  const lower: LatLng[] = [];
  for (const p of pts) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
    lower.push(p);
  }
  const upper: LatLng[] = [];
  for (let i = pts.length - 1; i >= 0; i--) {
    const p = pts[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
    upper.push(p);
  }
  upper.pop();
  lower.pop();
  return lower.concat(upper);
}

/** Push a hull outward from its centre so neighbouring zones meet. */
function expandHull(hull: LatLng[], factor = 1.07): LatLng[] {
  if (hull.length < 3) return hull;
  const cLat = hull.reduce((s, p) => s + p.lat, 0) / hull.length;
  const cLng = hull.reduce((s, p) => s + p.lng, 0) / hull.length;
  return hull.map((p) => ({
    lat: cLat + (p.lat - cLat) * factor,
    lng: cLng + (p.lng - cLng) * factor,
  }));
}

/** A solid, slightly larger copy of a shape about its own centre. */
function inflate(shape: LatLng[], factor: number): LatLng[] {
  if (shape.length < 3) return shape;
  const cLat = shape.reduce((s, p) => s + p.lat, 0) / shape.length;
  const cLng = shape.reduce((s, p) => s + p.lng, 0) / shape.length;
  return shape.map((p) => ({
    lat: cLat + (p.lat - cLat) * factor,
    lng: cLng + (p.lng - cLng) * factor,
  }));
}

const centroidOf = (points: Point[]): Point => ({
  x: points.reduce((s, p) => s + p.x, 0) / points.length,
  y: points.reduce((s, p) => s + p.y, 0) / points.length,
});

export const toPath = (points: Point[]) =>
  points.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ') + ' Z';

/**
 * Arterial roads on the real corridors the design names. Straight segments
 * between shared junctions, so the network visibly connects and crosses the
 * way a road map does.
 */
const J = {
  ringNorth: [30.104, 31.322] as [number, number],
  suezWest: [30.104, 31.322] as [number, number],
  middleEast: [30.098, 31.512] as [number, number],
  suezEast: [30.086, 31.712] as [number, number],
  middleSouth: [30.03, 31.44] as [number, number],
  ainNorth: [30.03, 31.44] as [number, number],
  ringSouth: [29.962, 31.432] as [number, number],
};

const ROADS: {
  id: string;
  nameEn: string;
  nameAr: string;
  major: boolean;
  angle?: number;
  waypoints: [number, number][];
}[] = [
  {
    id: 'suez',
    nameEn: 'Suez Road',
    nameAr: 'طريق السويس',
    major: true,
    waypoints: [J.suezWest, [30.101, 31.42], J.middleEast, [30.08, 31.618]],
  },
  {
    id: 'ring',
    nameEn: 'Cairo Ring Road',
    nameAr: 'الطريق الدائري',
    major: true,
    waypoints: [J.ringNorth, [30.06, 31.325], [30.02, 31.345], [29.985, 31.382], J.ringSouth],
  },
  {
    id: 'middle-ring',
    nameEn: 'Middle Ring Road',
    nameAr: 'الطريق الدائري الأوسطي',
    major: true,
    waypoints: [J.ringSouth, [29.99, 31.452], J.middleSouth, J.middleEast, [30.112, 31.578]],
  },
  {
    id: 'ain-sokhna',
    nameEn: 'Ain Sokhna Road',
    nameAr: 'طريق العين السخنة',
    major: true,
    waypoints: [J.ainNorth, [29.992, 31.512], [29.972, 31.556], [29.958, 31.596]],
  },
  {
    id: 'n90',
    nameEn: 'North 90th Street',
    nameAr: 'التسعين الشمالي',
    major: false,
    waypoints: [[30.086, 31.452], [30.058, 31.472], [30.03, 31.492], [30.004, 31.512]],
  },
  {
    id: 's90',
    nameEn: 'South 90th Street',
    nameAr: 'التسعين الجنوبي',
    major: false,
    waypoints: [[30.05, 31.472], [30.022, 31.5], [29.995, 31.526], [29.966, 31.55]],
  },
  {
    id: 'nasser',
    nameEn: 'Gamal Abdel Nasser Axis',
    nameAr: 'محور جمال عبد الناصر',
    major: false,
    waypoints: [[30.074, 31.418], [30.04, 31.452], [30.006, 31.49], [29.968, 31.522]],
  },
  {
    id: 'east-axis',
    nameEn: 'Eastern Axis',
    nameAr: 'المحور الشرقي',
    major: false,
    angle: -58,
    waypoints: [[30.09, 31.36], [30.065, 31.42], [30.045, 31.47]],
  },
  {
    id: 'mohamed-nasser',
    nameEn: 'Mohamed Nasser Axis',
    nameAr: 'محور محمد ناصر',
    major: false,
    angle: -74,
    waypoints: [[30.058, 31.462], [30.03, 31.482], [30.002, 31.502], [29.974, 31.52]],
  },
  {
    id: 'regional',
    nameEn: 'Regional Ring Road',
    nameAr: 'الطريق الإقليمي',
    major: true,
    angle: -72,
    waypoints: [[30.12, 31.556], [30.07, 31.592], [30.02, 31.624], [29.96, 31.652]],
  },
];

/** Quadratic smoothing through the waypoints, so a road bends instead of kinking. */
function smoothPath(points: Point[]): string {
  if (points.length < 2) return '';
  if (points.length === 2) {
    return `M${points[0].x.toFixed(1)},${points[0].y.toFixed(1)} L${points[1].x.toFixed(1)},${points[1].y.toFixed(1)}`;
  }
  let d = `M${points[0].x.toFixed(1)},${points[0].y.toFixed(1)}`;
  for (let i = 1; i < points.length - 1; i++) {
    const cur = points[i];
    const next = points[i + 1];
    const mx = (cur.x + next.x) / 2;
    const my = (cur.y + next.y) / 2;
    d += ` Q${cur.x.toFixed(1)},${cur.y.toFixed(1)} ${mx.toFixed(1)},${my.toFixed(1)}`;
  }
  const last = points[points.length - 1];
  d += ` L${last.x.toFixed(1)},${last.y.toFixed(1)}`;
  return d;
}

interface RawRegion {
  code: string;
  nameEn: string;
  nameAr: string;
  developer: string;
  shape: LatLng[];
  surveyed: boolean;
  units: number;
  rent: number;
  sale: number;
  withPhotos: number;
  medianSale: number;
  medianRent: number;
  tiers: Record<1 | 2 | 3 | 4, number>;
  priority: 1 | 2 | 3 | 4;
}

export function buildMasterplan(live: AtlasLiveData | null): MasterplanModel {
  const liveByName = new Map<string, AtlasLiveData['compounds'][number]>();
  for (const c of live?.compounds ?? []) {
    liveByName.set(norm(c.name), c);
    const alias = ALIASES[norm(c.name)];
    if (alias) liveByName.set(alias, c);
  }

  const raw: RawRegion[] = [];
  const drawn = new Set<string>();

  // 1. Surveyed compounds, drawn from their own polygons.
  for (const gis of Object.values(ALL_GIS)) {
    const hit = liveByName.get(norm(gis.nameEn));
    raw.push({
      code: gis.code,
      nameEn: gis.nameEn,
      nameAr: gis.nameAr,
      developer: gis.developer,
      shape: gis.polygon.map(([lat, lng]) => ({ lat, lng })),
      surveyed: true,
      units: hit?.units ?? 0,
      rent: hit?.rent ?? 0,
      sale: hit?.sale ?? 0,
      withPhotos: hit?.withPhotos ?? 0,
      medianSale: hit?.medianSale ?? 0,
      medianRent: hit?.medianRent ?? 0,
      tiers: hit?.tiers ?? { 1: 0, 2: 0, 3: 0, 4: 0 },
      priority: hit?.priority ?? 4,
    });
    drawn.add(norm(gis.nameEn));
  }

  // 2. Live compounds without a survey, drawn from their pin.
  for (const c of live?.compounds ?? []) {
    const key = norm(c.name);
    if (drawn.has(key) || ALIASES[key] === '' || gisFor(c.name)) continue;
    if (/^new cairo$/i.test(c.name.trim())) continue;
    // Placeholders that are not places ("Unknown", test rows) stay off the sheet.
    if (/^(unknown|test|n\/a|none)$/i.test(c.name.trim())) continue;
    // The plan covers New Cairo and the Eastern Expansions.
    if (c.lat < 29.9 || c.lat > 30.15 || c.lng < 31.2 || c.lng > 31.8) continue;
    raw.push({
      code: key.replace(/\s+/g, '-'),
      nameEn: c.name,
      nameAr: c.name,
      developer: '',
      shape: pinExtent(c.lat, c.lng, c.units),
      surveyed: false,
      units: c.units,
      rent: c.rent,
      sale: c.sale,
      withPhotos: c.withPhotos,
      medianSale: c.medianSale,
      medianRent: c.medianRent,
      tiers: c.tiers,
      priority: c.priority,
    });
    drawn.add(key);
  }

  // 3. Frame: the inventory's own extent, so the plan fills the sheet.
  const allPoints = raw.flatMap((r) => r.shape);
  // Percentile edges, not absolute min/max: one compound on the far eastern
  // edge should not stretch the whole sheet into empty paper.
  const pct = (values: number[], q: number) => {
    const sorted = [...values].sort((a, b) => a - b);
    return sorted[Math.min(sorted.length - 1, Math.max(0, Math.floor(q * (sorted.length - 1))))];
  };
  const minLat = pct(allPoints.map((p) => p.lat), 0.02);
  const maxLat = pct(allPoints.map((p) => p.lat), 0.98);
  const minLng = pct(allPoints.map((p) => p.lng), 0.02);
  const maxLng = pct(allPoints.map((p) => p.lng), 0.98);
  const padLat = (maxLat - minLat) * 0.06;
  const padLng = (maxLng - minLng) * 0.06;
  const bounds = {
    minLat: minLat - padLat,
    maxLat: maxLat + padLat,
    minLng: minLng - padLng,
    maxLng: maxLng + padLng,
  };

  const midLat = (bounds.minLat + bounds.maxLat) / 2;
  const kx = Math.cos((midLat * Math.PI) / 180);
  const spanX = (bounds.maxLng - bounds.minLng) * kx;
  const spanY = bounds.maxLat - bounds.minLat;
  // The reference sheet holds the whole plan inside the frame, with the
  // surrounding cities named on the margin. So the fit is contain, not cover:
  // the entire inventory has to be visible, nothing runs off the edge.
  const scale = Math.min((VIEW_W - PAD * 2) / spanX, (VIEW_H - PAD * 2) / spanY);
  // Centre on the bounding box so the frame is symmetric like the reference.
  const cLat = (bounds.minLat + bounds.maxLat) / 2;
  const cLng = (bounds.minLng + bounds.maxLng) / 2;
  const offsetX = VIEW_W / 2 - (cLng - bounds.minLng) * kx * scale;
  const offsetY = VIEW_H / 2 - (bounds.maxLat - cLat) * scale;
  const project = (lat: number, lng: number): Point => ({
    x: offsetX + (lng - bounds.minLng) * kx * scale,
    y: offsetY + (bounds.maxLat - lat) * scale,
  });

  // 4. Zone bodies: the hull of a zone's compounds, expanded so zones meet.
  const zoneOf = (r: RawRegion): { nameEn: string; nameAr: string } => {
    const c = centroidOf(r.shape.map((p) => project(p.lat, p.lng)));
    let best = ATLAS_ZONES[0];
    let bestD = Infinity;
    for (const z of ATLAS_ZONES) {
      const zp = project(z.lat, z.lng);
      const d = Math.hypot(zp.x - c.x, zp.y - c.y);
      if (d < bestD) {
        bestD = d;
        best = z;
      }
    }
    return { nameEn: best.nameEn, nameAr: best.nameAr };
  };

  const zoneMembers = new Map<string, { nameAr: string; shapes: LatLng[] }>();
  for (const r of raw) {
    const z = zoneOf(r);
    const entry = zoneMembers.get(z.nameEn) || { nameAr: z.nameAr, shapes: [] };
    entry.shapes.push(...r.shape);
    zoneMembers.set(z.nameEn, entry);
  }

  // A zone needs at least three compounds to read as a body; with one or two
  // the hull is a coarse triangle that looks like a drawing error, and the
  // parcels' own dilation already joins them.
  const zones: MasterplanZone[] = [...zoneMembers.entries()]
    .filter(([, entry]) => entry.shapes.length >= 3)
    .map(([nameEn, entry]) => ({
      nameEn,
      nameAr: entry.nameAr,
      points: expandHull(convexHull(entry.shapes)).map((p) => project(p.lat, p.lng)),
    }));

  const regions: MasterplanRegion[] = raw
    .map((r) => {
      const points = r.shape.map((p) => project(p.lat, p.lng));
      const zone = zoneOf(r);
      return {
        code: r.code,
        nameEn: r.nameEn,
        nameAr: r.nameAr,
        developer: r.developer,
        zoneEn: zone.nameEn,
        zoneAr: zone.nameAr,
        points,
        labelAt: centroidOf(points),
        units: r.units,
        rent: r.rent,
        sale: r.sale,
        withPhotos: r.withPhotos,
        medianSale: r.medianSale,
        medianRent: r.medianRent,
        tiers: r.tiers,
        priority: r.priority,
        surveyed: r.surveyed,
        live: r.units > 0,
      };
    })
    .sort((a, b) => {
      if (a.priority !== b.priority) return a.priority - b.priority;
      if (a.units !== b.units) return b.units - a.units;
      return a.nameEn.localeCompare(b.nameEn);
    });

  // 5. Labels: a name only goes on a parcel that can hold it. The sheet is
  // drawn to scale, so a compound whose own shape is 40px wide cannot carry
  // three lines of type without spilling over its neighbours. Those stay
  // unlabelled on the sheet and are read from the panel on hover instead.
  const aucPin = NEW_CAIRO_LANDMARKS.find((l) => l.id === 'auc');
  const aucPoint = aucPin ? project(aucPin.coords[0], aucPin.coords[1]) : null;

  const placed: { x1: number; y1: number; x2: number; y2: number }[] = [];
  const labels: MasterplanLabel[] = [];
  // The reference sets its names as free-standing type over the fabric, not
  // clipped to the parcel outline, so a label may be wider than its compound.
  // Only label-on-label collisions are avoided.
  const candidates = regions
    .filter((r) => r.units > 0)
    .map((r) => {
      const xs = r.points.map((p) => p.x);
      const ys = r.points.map((p) => p.y);
      const w = Math.max(...xs) - Math.min(...xs);
      const h = Math.max(...ys) - Math.min(...ys);
      return { region: r, w, h };
    })
    .sort((a, b) => b.region.units - a.region.units);

  for (const { region, w, h } of candidates) {
    if (labels.length >= 26) break;
    const compact = w < 104 || h < 62;
    const textW = Math.max(region.nameEn.length * (compact ? 7.2 : 8.0), 52);
    const boxH = compact ? 26 : 40;
    if (
      region.labelAt.x - textW / 2 < 46 ||
      region.labelAt.x + textW / 2 > VIEW_W - 46 ||
      region.labelAt.y < 60 ||
      region.labelAt.y > VIEW_H - 46
    ) {
      continue;
    }
    const box = {
      x1: region.labelAt.x - textW / 2 - 14,
      y1: region.labelAt.y - 20,
      x2: region.labelAt.x + textW / 2 + 14,
      y2: region.labelAt.y - 20 + boxH + 8,
    };
    // Keep the AUC centrepiece clear, as the reference does.
    const nearCentre = aucPoint
      ? Math.hypot(region.labelAt.x - aucPoint.x, region.labelAt.y - aucPoint.y) < 168
      : Math.hypot(region.labelAt.x - VIEW_W / 2, region.labelAt.y - VIEW_H / 2) < 96;
    const overlaps = nearCentre || placed.some(
      (p) => box.x1 < p.x2 && box.x2 > p.x1 && box.y1 < p.y2 && box.y2 > p.y1
    );
    if (overlaps) continue;
    placed.push(box);
    labels.push({
      code: region.code,
      x: region.labelAt.x,
      y: region.labelAt.y,
      nameEn: region.nameEn,
      nameAr: region.nameAr,
      units: region.units,
      anchor: 'middle',
      compact,
    });
  }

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
      labelAngle: r.angle ?? 0,
    };
  });

  const landmarks: MasterplanLandmark[] = NEW_CAIRO_LANDMARKS.map((l) => ({
    id: l.id,
    nameEn: l.nameEn,
    nameAr: l.nameAr,
    at: project(l.coords[0], l.coords[1]),
  }));

  // 6. Registry: the highest-priority live rows, one per unit code.
  const registry: (AtlasLiveUnit & { compound: string })[] = [];
  const seen = new Set<string>();
  for (const c of live?.compounds ?? []) {
    for (const u of c.samples) {
      if (!u.code || seen.has(u.code)) continue;
      // The card prints real asking prices; corrupt rows (a 12bn "rent") and
      // placeholder zeros would make it nonsense, so they stay out of it.
      const floor = u.dealType === 'rent' ? 2_000 : 300_000;
      if (!(u.price >= floor)) continue;
      if (u.code.length > 16) continue;
      seen.add(u.code);
      registry.push({ ...u, compound: c.name });
      if (registry.length >= 60) break;
    }
    if (registry.length >= 60) break;
  }

  // 7. Cities around the plan, placed from their real coordinates. The design
  // names them at the edge of the sheet; they carry no inventory of their own.
  const edgeLabels: MasterplanEdgeLabel[] = [
    { nameEn: 'El Shorouk City', nameAr: 'مدينة الشروق', lat: 30.148, lng: 31.63 },
    { nameEn: 'Mostakbal City', nameAr: 'مدينة المستقبل', lat: 30.02, lng: 31.71 },
    { nameEn: 'Madinaty', nameAr: 'مدينتي', lat: 30.108, lng: 31.635 },
    { nameEn: 'New Administrative Capital', nameAr: 'العاصمة الإدارية', lat: 30.005, lng: 31.735 },
    { nameEn: 'Katameya', nameAr: 'قطامية', lat: 29.955, lng: 31.44 },
  ].map((l) => ({ nameEn: l.nameEn, nameAr: l.nameAr, at: project(l.lat, l.lng) }));

  return {
    regions,
    edgeLabels,
    // The reference draws one continuous urban mass, not islands. The zone
    // hulls are drawn first and the parcels inflated over them, so the fills
    // meet instead of leaving cream gaps between compounds.
    fabric: [
      ...zones.map((z) => z.points),
      ...raw.map((r) => inflate(r.shape, 1.34).map((p) => project(p.lat, p.lng))),
    ],
    zones,
    roads,
    landmarks,
    labels,
    registry,
    totals: {
      units: live?.totalUnits ?? 0,
      compounds: regions.filter((r) => r.units > 0).length,
      withPhotos: live?.withPhotos ?? 0,
    },
    generatedAt: live?.generatedAt ?? null,
    live: Boolean(live),
    view: { width: VIEW_W, height: VIEW_H },
  };
}
