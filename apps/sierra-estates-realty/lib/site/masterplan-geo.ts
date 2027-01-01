/**
 * Sierra Estates — Google Maps Calibrated Vector Cartography Engine
 *
 * Pure WGS84 isotropic projection for Greater New Cairo & Eastern Expansions.
 * - True geographic North = Up, East = Right, South = Down, West = Left.
 * - Equal km/px scale along both axes so compass bearings, road intersections,
 *   and the metric scale bar match Google Maps accurately.
 * - Compound coordinates come from Google Maps verified points
 *   (docs/COMPOUND_COORDS_CHECK.md & lib/site/data.ts).
 */

export const MAP_VIEWBOX = {
  width: 1600,
  height: 900,
} as const;

// Isotropic projection anchored at 30.03°N (cos(30.03°) ≈ 0.86576)
const ORIGIN_LNG = 31.265;
const ORIGIN_LAT = 30.148;
const KM_PER_DEG_LAT = 110.85;
const KM_PER_DEG_LNG = 96.38; // 111.32 * cos(30.03°)
export const PX_PER_KM = 26.8;
const PAD_X = 65;
const PAD_Y = 105;

export interface Point2D {
  x: number;
  y: number;
}

/**
 * Project a WGS84 [lat, lng] pair into crisp 1600x900 SVG coordinates.
 */
export function projectLatLng(lat: number, lng: number): Point2D {
  const x = PAD_X + (lng - ORIGIN_LNG) * KM_PER_DEG_LNG * PX_PER_KM;
  const y = PAD_Y + (ORIGIN_LAT - lat) * KM_PER_DEG_LAT * PX_PER_KM;
  return {
    x: Math.round(x * 10) / 10,
    y: Math.round(y * 10) / 10,
  };
}

/**
 * Haversine distance in kilometers between two WGS84 points.
 */
export function distanceKm(
  a: readonly [number, number],
  b: readonly [number, number],
): number {
  const R = 6371;
  const dLat = ((b[0] - a[0]) * Math.PI) / 180;
  const dLng = ((b[1] - a[1]) * Math.PI) / 180;
  const lat1 = (a[0] * Math.PI) / 180;
  const lat2 = (b[0] * Math.PI) / 180;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * 8-point cardinal direction from point `from` to point `to`.
 */
export function cardinalDirection(
  from: readonly [number, number],
  to: readonly [number, number],
): { en: string; ar: string; deg: number } {
  const dy = (to[0] - from[0]) * KM_PER_DEG_LAT;
  const dx = (to[1] - from[1]) * KM_PER_DEG_LNG;
  const deg = ((Math.atan2(dx, dy) * 180) / Math.PI + 360) % 360;
  const dirs = [
    { en: 'North', ar: 'شمال' },
    { en: 'North-East', ar: 'شمال شرق' },
    { en: 'East', ar: 'شرق' },
    { en: 'South-East', ar: 'جنوب شرق' },
    { en: 'South', ar: 'جنوب' },
    { en: 'South-West', ar: 'جنوب غرب' },
    { en: 'West', ar: 'غرب' },
    { en: 'North-West', ar: 'شمال غرب' },
  ];
  const idx = Math.round(deg / 45) % 8;
  return { ...dirs[idx], deg: Math.round(deg) };
}

/**
 * Build a smooth quadratic-spline SVG path from WGS84 waypoints.
 */
export function latLngsToSvgPath(
  coords: readonly (readonly [number, number])[],
  closed = false,
): string {
  if (coords.length === 0) return '';
  const pts = coords.map(([lat, lng]) => projectLatLng(lat, lng));
  if (pts.length === 1) return `M ${pts[0].x} ${pts[0].y}`;
  if (pts.length === 2) {
    return `M ${pts[0].x} ${pts[0].y} L ${pts[1].x} ${pts[1].y}${closed ? ' Z' : ''}`;
  }

  let d = `M ${pts[0].x} ${pts[0].y}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const midX = Math.round(((pts[i].x + pts[i + 1].x) / 2) * 10) / 10;
    const midY = Math.round(((pts[i].y + pts[i + 1].y) / 2) * 10) / 10;
    d += ` Q ${pts[i].x} ${pts[i].y} ${midX} ${midY}`;
  }
  const last = pts[pts.length - 1];
  d += ` L ${last.x} ${last.y}`;
  if (closed) d += ' Z';
  return d;
}

/**
 * Build a crisp architectural enclave polygon centered on a real [lat, lng] point.
 * `offsetsKm` are [eastKm, northKm] vertices around the compound center so every
 * footprint stays true to Google Maps scale and orientation.
 */
export function compoundFootprintPath(
  center: readonly [number, number],
  offsetsKm: readonly (readonly [number, number])[],
): string {
  const pts = offsetsKm.map(([eastKm, northKm]) => {
    const lat = center[0] + northKm / KM_PER_DEG_LAT;
    const lng = center[1] + eastKm / KM_PER_DEG_LNG;
    return projectLatLng(lat, lng);
  });
  if (pts.length < 3) return '';
  return (
    pts
      .map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x} ${p.y}`)
      .join(' ') + ' Z'
  );
}

/** Direct Google Maps URLs using exact verified WGS84 coordinates. */
export function googleMapsPlaceUrl(lat: number, lng: number): string {
  return `https://www.google.com/maps/search/?api=1&query=${lat.toFixed(6)},${lng.toFixed(6)}`;
}

export function googleMapsDirectionsUrl(lat: number, lng: number): string {
  return `https://www.google.com/maps/dir/?api=1&destination=${lat.toFixed(6)},${lng.toFixed(6)}`;
}

export interface MasterplanLandmark {
  id: string;
  nameEn: string;
  nameAr: string;
  shortEn: string;
  lat: number;
  lng: number;
}

/** Central geographic anchor: American University in Cairo (AUC) New Cairo Campus. */
export const AUC_HUB: MasterplanLandmark = {
  id: 'auc',
  nameEn: 'American University in Cairo (AUC)',
  nameAr: 'الجامعة الأمريكية بالقاهرة',
  shortEn: 'AUC',
  lat: 30.0192,
  lng: 31.50365,
};

export interface ArterialRoad {
  id: string;
  nameEn: string;
  nameAr: string;
  tier: 'highway' | 'primary' | 'secondary';
  waypoints: readonly (readonly [number, number])[];
  labelAnchor: readonly [number, number];
  labelAngle?: number;
}

/**
 * Real Greater New Cairo arterial highway & spine trajectories traced from Google Maps.
 */
export const ARTERIAL_ROADS: readonly ArterialRoad[] = [
  {
    id: 'suez-road',
    nameEn: 'SUEZ–CAIRO DESERT ROAD',
    nameAr: 'طريق القاهرة – السويس الصحراوي',
    tier: 'highway',
    waypoints: [
      [30.072, 31.340],
      [30.074, 31.402],
      [30.079, 31.455],
      [30.088, 31.520],
      [30.102, 31.585],
      [30.114, 31.655],
      [30.116, 31.735],
    ],
    labelAnchor: [30.114, 31.585],
    labelAngle: -10,
  },
  {
    id: 'cairo-ring-road',
    nameEn: 'CAIRO RING ROAD',
    nameAr: 'الطريق الدائري',
    tier: 'highway',
    waypoints: [
      [30.118, 31.412],
      [30.075, 31.400],
      [30.036, 31.392],
      [30.002, 31.386],
      [29.974, 31.376],
      [29.958, 31.330],
    ],
    labelAnchor: [30.036, 31.384],
    labelAngle: -80,
  },
  {
    id: 'middle-ring-road',
    nameEn: 'MIDDLE RING ROAD',
    nameAr: 'الطريق الدائري الأوسطي',
    tier: 'highway',
    waypoints: [
      [30.122, 31.608],
      [30.082, 31.615],
      [30.042, 31.610],
      [30.002, 31.592],
      [29.972, 31.568],
      [29.954, 31.530],
      [29.946, 31.470],
    ],
    labelAnchor: [30.025, 31.613],
    labelAngle: -78,
  },
  {
    id: 'ain-sokhna-road',
    nameEn: 'AIN SOKHNA ROAD',
    nameAr: 'طريق العين السخنة',
    tier: 'highway',
    waypoints: [
      [29.974, 31.360],
      [29.964, 31.425],
      [29.955, 31.490],
      [29.950, 31.565],
      [29.947, 31.655],
      [29.945, 31.735],
    ],
    labelAnchor: [29.945, 31.535],
    labelAngle: 3,
  },
  {
    id: 'north-90th',
    nameEn: 'NORTH 90TH STREET',
    nameAr: 'شارع التسعين الشمالي',
    tier: 'primary',
    waypoints: [
      [30.026, 31.404],
      [30.032, 31.448],
      [30.042, 31.488],
      [30.046, 31.528],
      [30.036, 31.555],
      [30.020, 31.568],
    ],
    labelAnchor: [30.047, 31.498],
    labelAngle: -5,
  },
  {
    id: 'south-90th',
    nameEn: 'SOUTH 90TH STREET',
    nameAr: 'شارع التسعين الجنوبي',
    tier: 'primary',
    waypoints: [
      [30.026, 31.404],
      [30.022, 31.452],
      [30.018, 31.503],
      [30.008, 31.535],
      [29.992, 31.556],
      [29.980, 31.578],
    ],
    labelAnchor: [30.020, 31.456],
    labelAngle: 6,
  },
  {
    id: 'gamal-abdel-nasser',
    nameEn: 'GAMAL ABDEL NASSER AXIS',
    nameAr: 'محور جمال عبد الناصر',
    tier: 'secondary',
    waypoints: [
      [30.012, 31.430],
      [30.007, 31.485],
      [29.998, 31.528],
      [29.976, 31.545],
    ],
    labelAnchor: [30.003, 31.472],
    labelAngle: 12,
  },
  {
    id: 'youssef-el-sebai',
    nameEn: 'YOUSSEF EL SEBAI AXIS',
    nameAr: 'محور يوسف السباعي',
    tier: 'secondary',
    waypoints: [
      [30.079, 31.495],
      [30.056, 31.504],
      [30.036, 31.503],
      [30.019, 31.504],
    ],
    labelAnchor: [30.048, 31.506],
    labelAngle: -88,
  },
  {
    id: 'bin-zayed-axis',
    nameEn: 'BIN ZAYED AXIS → NEW CAPITAL',
    nameAr: 'محور بن زايد ← العاصمة الإدارية',
    tier: 'primary',
    waypoints: [
      [30.020, 31.568],
      [30.022, 31.612],
      [30.025, 31.675],
      [30.028, 31.735],
    ],
    labelAnchor: [30.029, 31.662],
    labelAngle: -3,
  },
];

export type EnclaveTone = 'navy' | 'teal' | 'gold' | 'slate';

export interface MasterplanCompound {
  id: string;
  /** Exact name matching HZDATA.compounds / catalog query */
  catalogName: string;
  nameEn: string;
  nameAr: string;
  developerEn: string;
  zoneEn: string;
  zoneAr: string;
  lat: number;
  lng: number;
  googleVerified: boolean;
  tone: EnclaveTone;
  featured?: boolean;
  /** Polygon offsets in [eastKm, northKm] around [lat, lng] */
  footprintKm: readonly (readonly [number, number])[];
  /** Optional label offset in SVG px to guarantee zero overlap in dense Golden Square */
  labelOffset?: readonly [number, number];
}

/**
 * 25 flagship New Cairo & Eastern Expansions compounds at their real Google Maps coordinates.
 * Coordinates match docs/COMPOUND_COORDS_CHECK.md (second pass 2026-12-16) and Google Maps.
 */
export const MASTERPLAN_COMPOUNDS: readonly MasterplanCompound[] = [
  {
    id: 'uptown-cairo',
    catalogName: 'Uptown Cairo',
    nameEn: 'UPTOWN CAIRO',
    nameAr: 'أب تاون كايرو',
    developerEn: 'Emaar Misr',
    zoneEn: 'Mokattam Hills',
    zoneAr: 'هضبة المقطم',
    lat: 30.02638,
    lng: 31.29015,
    googleVerified: true,
    tone: 'teal',
    footprintKm: [
      [-1.5, 1.0], [1.4, 1.2], [1.8, -0.3], [0.9, -1.4], [-1.3, -1.1],
    ],
  },
  {
    id: 'taj-city',
    catalogName: 'Taj City',
    nameEn: 'TAJ CITY',
    nameAr: 'تاج سيتي',
    developerEn: 'MNHD',
    zoneEn: 'Suez Rd × Ring Rd',
    zoneAr: 'طريق السويس × الدائري',
    lat: 30.068367,
    lng: 31.406569,
    googleVerified: true,
    tone: 'teal',
    footprintKm: [
      [-1.2, 0.7], [1.3, 0.8], [1.5, -0.6], [-0.9, -0.8],
    ],
  },
  {
    id: 'cairo-festival-city',
    catalogName: 'Cairo Festival City',
    nameEn: 'CAIRO FESTIVAL CITY',
    nameAr: 'كايرو فيستيفال سيتي',
    developerEn: 'Al-Futtaim Group',
    zoneEn: 'Ring Road Gateway',
    zoneAr: 'مدخل الطريق الدائري',
    lat: 30.032864,
    lng: 31.410012,
    googleVerified: true,
    tone: 'teal',
    featured: true,
    footprintKm: [
      [-1.2, 0.9], [1.4, 1.0], [1.5, -0.8], [-1.1, -0.9],
    ],
  },
  {
    id: 'katameya-heights',
    catalogName: 'Katameya Heights',
    nameEn: 'KATAMEYA HEIGHTS',
    nameAr: 'قطامية هايتس',
    developerEn: 'Katameya Group',
    zoneEn: 'Katameya / Ring Rd',
    zoneAr: 'القطامية / الدائري',
    lat: 29.99554,
    lng: 31.40553,
    googleVerified: true,
    tone: 'navy',
    featured: true,
    footprintKm: [
      [-1.3, 0.8], [1.4, 0.9], [1.5, -0.9], [-1.1, -0.9],
    ],
  },
  {
    id: 'stone-residence',
    catalogName: 'Stone Residence',
    nameEn: 'STONE RESIDENCE',
    nameAr: 'ستون ريزيدنس',
    developerEn: 'Rooya Group',
    zoneEn: 'Ring Road South',
    zoneAr: 'الدائري الجنوبي',
    lat: 29.978769,
    lng: 31.383504,
    googleVerified: true,
    tone: 'slate',
    footprintKm: [
      [-1.0, 0.6], [1.0, 0.6], [0.9, -0.6], [-1.0, -0.5],
    ],
    labelOffset: [-12, 22],
  },
  {
    id: 'swan-lake',
    catalogName: 'Swan Lake Residence',
    nameEn: 'SWAN LAKE',
    nameAr: 'سوان ليك ريزيدنس',
    developerEn: 'Hassan Allam',
    zoneEn: 'Suez Road Corridor',
    zoneAr: 'محور طريق السويس',
    lat: 30.057954,
    lng: 31.442615,
    googleVerified: true,
    tone: 'navy',
    footprintKm: [
      [-1.3, 0.8], [1.5, 0.9], [1.4, -0.7], [-1.1, -0.7],
    ],
  },
  {
    id: 'arabella',
    catalogName: 'Arabella',
    nameEn: 'ARABELLA',
    nameAr: 'أرابيلا',
    developerEn: 'Arabella Group',
    zoneEn: 'Gamal Abdel Nasser Axis',
    zoneAr: 'محور جمال عبد الناصر',
    lat: 29.9915,
    lng: 31.4319,
    googleVerified: true,
    tone: 'slate',
    footprintKm: [
      [-1.0, 0.6], [1.1, 0.6], [1.0, -0.6], [-0.9, -0.6],
    ],
  },
  {
    id: 'district-5',
    catalogName: 'District 5',
    nameEn: 'DISTRICT 5',
    nameAr: 'ديستريكت 5',
    developerEn: 'Marakez',
    zoneEn: 'Ain Sokhna Axis',
    zoneAr: 'محور العين السخنة',
    lat: 29.95633,
    lng: 31.45057,
    googleVerified: true,
    tone: 'teal',
    footprintKm: [
      [-1.3, 0.7], [1.4, 0.6], [1.2, -0.7], [-1.2, -0.6],
    ],
  },
  {
    id: 'the-waterway',
    catalogName: 'The Waterway',
    nameEn: 'THE WATERWAY',
    nameAr: 'ذا ووتر واي',
    developerEn: 'The Waterway Developments',
    zoneEn: 'North 90th Spine',
    zoneAr: 'محور التسعين الشمالي',
    lat: 30.041309,
    lng: 31.477102,
    googleVerified: true,
    tone: 'slate',
    footprintKm: [
      [-0.9, 0.6], [0.9, 0.6], [1.0, -0.5], [-0.9, -0.5],
    ],
  },
  {
    id: 'stei8ht',
    catalogName: 'STEI8HT',
    nameEn: 'STEI8HT',
    nameAr: 'ستييت',
    developerEn: 'LMD',
    zoneEn: 'Suez Road North',
    zoneAr: 'طريق السويس',
    lat: 30.08043,
    lng: 31.48095,
    googleVerified: true,
    tone: 'teal',
    footprintKm: [
      [-1.2, 0.6], [1.3, 0.7], [1.2, -0.6], [-1.1, -0.5],
    ],
  },
  {
    id: 'al-rehab',
    catalogName: 'Al Rehab',
    nameEn: 'EL REHAB CITY',
    nameAr: 'مدينة الرحاب',
    developerEn: 'Talaat Moustafa Group',
    zoneEn: 'Suez Road Corridor',
    zoneAr: 'محور طريق السويس',
    lat: 30.064626,
    lng: 31.488175,
    googleVerified: true,
    tone: 'navy',
    featured: true,
    footprintKm: [
      [-1.8, 1.1], [2.1, 1.2], [2.0, -1.0], [-1.7, -1.0],
    ],
  },
  {
    id: 'eastown',
    catalogName: 'Eastown',
    nameEn: 'EASTOWN',
    nameAr: 'إيستاون',
    developerEn: 'SODIC',
    zoneEn: 'AUC / South 90th',
    zoneAr: 'الجامعة الأمريكية / التسعين الجنوبي',
    lat: 30.01491,
    lng: 31.51461,
    googleVerified: true,
    tone: 'slate',
    footprintKm: [
      [-0.7, 0.5], [0.8, 0.5], [0.8, -0.5], [-0.7, -0.5],
    ],
    labelOffset: [4, -18],
  },
  {
    id: 'katameya-dunes',
    catalogName: 'Katameya Dunes',
    nameEn: 'KATAMEYA DUNES',
    nameAr: 'قطامية ديونز',
    developerEn: 'Katameya Group',
    zoneEn: 'South AUC / Katameya',
    zoneAr: 'جنوب الجامعة الأمريكية',
    lat: 30.00519,
    lng: 31.51603,
    googleVerified: true,
    tone: 'teal',
    footprintKm: [
      [-1.0, 0.6], [1.0, 0.5], [0.9, -0.7], [-1.0, -0.6],
    ],
    labelOffset: [-24, 24],
  },
  {
    id: 'fifth-square',
    catalogName: 'Fifth Square',
    nameEn: 'FIFTH SQUARE',
    nameAr: 'فيفت سكوير (المراسم)',
    developerEn: 'Al Marasem',
    zoneEn: 'Golden Square North',
    zoneAr: 'شمال المربع الذهبي',
    lat: 30.04834,
    lng: 31.53702,
    googleVerified: true,
    tone: 'teal',
    footprintKm: [
      [-1.0, 0.6], [1.1, 0.6], [1.0, -0.6], [-0.9, -0.6],
    ],
  },
  {
    id: 'lake-view',
    catalogName: 'Lake View Residence',
    nameEn: 'LAKE VIEW',
    nameAr: 'ليك فيو ريزيدنس',
    developerEn: 'El Hazek',
    zoneEn: 'Golden Square',
    zoneAr: 'المربع الذهبي',
    lat: 30.02642,
    lng: 31.537982,
    googleVerified: true,
    tone: 'teal',
    footprintKm: [
      [-0.7, 0.5], [0.7, 0.5], [0.7, -0.5], [-0.7, -0.5],
    ],
    labelOffset: [-18, -18],
  },
  {
    id: 'villette',
    catalogName: 'Villette',
    nameEn: 'SODIC VILLETTE',
    nameAr: 'سوديك فيليت',
    developerEn: 'SODIC',
    zoneEn: 'Golden Square',
    zoneAr: 'المربع الذهبي',
    lat: 30.02632,
    lng: 31.548734,
    googleVerified: true,
    tone: 'gold',
    featured: true,
    footprintKm: [
      [-1.0, 0.8], [1.2, 0.8], [1.1, -0.7], [-0.9, -0.7],
    ],
    labelOffset: [22, -16],
  },
  {
    id: 'mivida',
    catalogName: 'Mivida',
    nameEn: 'MIVIDA',
    nameAr: 'ميفيدا إعمار',
    developerEn: 'Emaar Misr',
    zoneEn: 'Golden Square / South 90th',
    zoneAr: 'المربع الذهبي / التسعين الجنوبي',
    lat: 30.00559,
    lng: 31.53618,
    googleVerified: true,
    tone: 'navy',
    featured: true,
    footprintKm: [
      [-1.0, 0.7], [1.1, 0.7], [1.0, -0.7], [-1.0, -0.6],
    ],
    labelOffset: [0, 4],
  },
  {
    id: 'mv-hyde-park',
    catalogName: 'Mountain View Hyde Park',
    nameEn: 'MV HYDE PARK',
    nameAr: 'ماونتن فيو هايد بارك',
    developerEn: 'Mountain View',
    zoneEn: 'Golden Square South',
    zoneAr: 'جنوب المربع الذهبي',
    lat: 29.9922,
    lng: 31.5486,
    googleVerified: true,
    tone: 'navy',
    footprintKm: [
      [-0.9, 0.6], [0.9, 0.5], [0.9, -0.6], [-0.8, -0.5],
    ],
    labelOffset: [-10, 4],
  },
  {
    id: 'hyde-park',
    catalogName: 'Hyde Park',
    nameEn: 'HYDE PARK',
    nameAr: 'هايد بارك',
    developerEn: 'Hyde Park Developments',
    zoneEn: 'South 90th / Middle Ring',
    zoneAr: 'التسعين الجنوبي / الأوسطي',
    lat: 29.97391,
    lng: 31.54497,
    googleVerified: true,
    tone: 'teal',
    featured: true,
    footprintKm: [
      [-1.4, 0.8], [1.5, 0.9], [1.3, -0.9], [-1.3, -0.8],
    ],
  },
  {
    id: 'zed-east',
    catalogName: 'Zed East',
    nameEn: 'ZED EAST',
    nameAr: 'زد إيست',
    developerEn: 'Ora Developers',
    zoneEn: 'South 90th × Middle Ring',
    zoneAr: 'التسعين الجنوبي × الأوسطي',
    lat: 29.98631,
    lng: 31.56494,
    googleVerified: true,
    tone: 'navy',
    footprintKm: [
      [-1.0, 0.7], [1.2, 0.6], [1.1, -0.7], [-0.9, -0.6],
    ],
    labelOffset: [22, 6],
  },
  {
    id: 'el-patio-oro',
    catalogName: 'El Patio Oro',
    nameEn: 'EL PATIO ORO',
    nameAr: 'إل باتيو أورو',
    developerEn: 'La Vista',
    zoneEn: 'Golden Square East',
    zoneAr: 'شرق المربع الذهبي',
    lat: 30.02332,
    lng: 31.59167,
    googleVerified: true,
    tone: 'slate',
    footprintKm: [
      [-1.0, 0.6], [1.1, 0.6], [1.0, -0.6], [-0.9, -0.6],
    ],
  },
  {
    id: 'palm-hills-nc',
    catalogName: 'Palm Hills New Cairo',
    nameEn: 'PALM HILLS',
    nameAr: 'بالم هيلز القاهرة الجديدة',
    developerEn: 'Palm Hills Developments',
    zoneEn: 'Eastern Expansions',
    zoneAr: 'التوسعات الشرقية',
    lat: 30.0536,
    lng: 31.59396,
    googleVerified: true,
    tone: 'navy',
    featured: true,
    footprintKm: [
      [-1.4, 0.9], [1.5, 0.9], [1.4, -0.8], [-1.3, -0.8],
    ],
  },
  {
    id: 'mv-icity',
    catalogName: 'Mountain View iCity',
    nameEn: 'MOUNTAIN VIEW iCITY',
    nameAr: 'ماونتن فيو آي سيتي',
    developerEn: 'Mountain View',
    zoneEn: 'Eastern Expansions',
    zoneAr: 'التوسعات الشرقية',
    lat: 30.07333,
    lng: 31.60084,
    googleVerified: true,
    tone: 'teal',
    featured: true,
    footprintKm: [
      [-1.4, 0.8], [1.5, 0.9], [1.4, -0.8], [-1.3, -0.7],
    ],
  },
  {
    id: 'green-square',
    catalogName: 'Green Square',
    nameEn: 'GREEN SQUARE',
    nameAr: 'جرين سكوير',
    developerEn: 'Al Ahly Sabbour',
    zoneEn: 'Mostakbal City',
    zoneAr: 'مدينة المستقبل',
    lat: 30.04782,
    lng: 31.63533,
    googleVerified: true,
    tone: 'slate',
    footprintKm: [
      [-1.1, 0.7], [1.2, 0.7], [1.1, -0.7], [-1.0, -0.6],
    ],
  },
  {
    id: 'bloomfields',
    catalogName: 'Bloomfields',
    nameEn: 'BLOOMFIELDS',
    nameAr: 'بلومفيلدز',
    developerEn: 'Tatweer Misr',
    zoneEn: 'Mostakbal City',
    zoneAr: 'مدينة المستقبل',
    lat: 30.06953,
    lng: 31.64722,
    googleVerified: true,
    tone: 'navy',
    footprintKm: [
      [-1.2, 0.8], [1.3, 0.8], [1.2, -0.7], [-1.1, -0.7],
    ],
    labelOffset: [-12, -2],
  },
  {
    id: 'la-mirada',
    catalogName: 'La Mirada',
    nameEn: 'LA MIRADA',
    nameAr: 'لا ميرادا',
    developerEn: 'Inertia',
    zoneEn: 'Mostakbal City',
    zoneAr: 'مدينة المستقبل',
    lat: 30.07073,
    lng: 31.65552,
    googleVerified: true,
    tone: 'teal',
    footprintKm: [
      [-0.8, 0.5], [1.1, 0.6], [1.0, -0.6], [-0.8, -0.5],
    ],
    labelOffset: [42, 18],
  },
  {
    id: 'madinaty',
    catalogName: 'Madinaty',
    nameEn: 'MADINATY',
    nameAr: 'مدينتي',
    developerEn: 'Talaat Moustafa Group',
    zoneEn: 'Suez Road East',
    zoneAr: 'طريق السويس الشرقي',
    lat: 30.095602,
    lng: 31.634931,
    googleVerified: true,
    tone: 'navy',
    featured: true,
    footprintKm: [
      [-2.5, 1.3], [2.4, 1.4], [2.6, -1.2], [-2.1, -1.3],
    ],
  },
  {
    id: 'sarai',
    catalogName: 'Sarai',
    nameEn: 'SARAI',
    nameAr: 'سراي',
    developerEn: 'MNHD',
    zoneEn: 'Suez Rd / New Capital',
    zoneAr: 'طريق السويس / العاصمة الإدارية',
    lat: 30.0937,
    lng: 31.70614,
    googleVerified: true,
    tone: 'teal',
    featured: true,
    footprintKm: [
      [-1.5, 1.1], [1.7, 1.0], [1.5, -1.1], [-1.4, -1.0],
    ],
  },
];

/**
 * Subtle urban cadastre street grid lines (architectural texture anchored to real New Cairo districts).
 */
export const URBAN_CADASTRE_PATHS: readonly (readonly (readonly [number, number])[])[] = [
  // Fifth Settlement internal grid (between Ring Rd and AUC)
  [[30.048, 31.425], [30.048, 31.485]],
  [[30.036, 31.420], [30.036, 31.490]],
  [[30.015, 31.420], [30.015, 31.495]],
  [[30.002, 31.425], [30.002, 31.498]],
  [[29.985, 31.430], [29.985, 31.510]],
  [[30.055, 31.435], [29.985, 31.435]],
  [[30.060, 31.460], [29.980, 31.460]],
  [[30.058, 31.482], [29.985, 31.482]],
  // Golden Square internal streets
  [[30.042, 31.520], [29.985, 31.520]],
  [[30.045, 31.545], [29.980, 31.545]],
  [[30.045, 31.568], [29.985, 31.568]],
  [[30.032, 31.512], [30.032, 31.585]],
  [[30.012, 31.512], [30.012, 31.582]],
  // Mostakbal City & Eastern Expansions internal grid
  [[30.082, 31.630], [30.035, 31.630]],
  [[30.085, 31.658], [30.038, 31.658]],
  [[30.062, 31.612], [30.062, 31.685]],
  [[30.045, 31.612], [30.045, 31.680]],
];
