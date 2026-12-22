import { COMPOUND_CATALOG } from '@/lib/site/compound-catalog';

/**
 * THE compound source of truth, derived from the online inventory sheet.
 *
 * Built on 22 Dec 2026 from `data/online-sheet-units.json` (2580 units, 66 distinct
 * compound strings). Each coordinate is either a point the repo already held and a
 * real source agreed with, or the point the source returned where the stored one was
 * wrong. Nothing here is estimated: a compound with no trustworthy point carries
 * `lat: null` and a `flag` saying why, and the map draws no pin for it.
 *
 * The `source` field on every row is the evidence for that coordinate. `previous`
 * keeps the old point and how far off it was, so a moved pin can be audited.
 *
 * Do not add a coordinate to this file without a source. `lib/atlas/compounds.ts`,
 * `components/Maps/compounds-data.ts` and `HZDATA.compounds` still exist for the
 * pages that read them, but this file is the list the home map draws.
 */

export type CompoundGroup = 'new-cairo' | 'west-cairo' | 'developer';

export interface SourceCompound {
  name: string;
  nameAr?: string;
  /** Units in the online sheet for this compound. */
  units: number;
  group: CompoundGroup;
  /** null means: no trustworthy point, so no pin. Never a guess. */
  lat: number | null;
  lng: number | null;
  verified: boolean;
  /** The evidence for the coordinate, or the reason there is none. */
  source: string | null;
  /** Set when a pin was moved: the old point and how far off it was. */
  previous?: { lat: number; lng: number; wasOffByM: number; previousSource: string };
  /** Why this compound is listed but not pinned, or why it sits outside New Cairo. */
  flag?: string | null;
}

/** Strings in the sheet that are not compounds. Kept so they are not counted again. */
export const NOT_COMPOUNDS: Record<string, string> = {
  'New Cairo': 'city label, not a compound',
  'Sodic': 'developer label, not a compound',
  'Zaid': 'West Cairo, not New Cairo',
  'other': 'placeholder value',
  'eypet hose elkurfenl': 'not a compound',
  'banfcg': 'not a compound',
  'new-capital': 'not New Cairo',
  '14 cairo vetsveal -altgmoo alkames': 'not a compound',
  'Bussiness Center Tower A-Dubi -Media City-Floor No.20-Apart No.2007-Business Bay': 'a Dubai office address, not a New Cairo compound',
  '9 El Shikh Salama El Rady St-Moharam Bek': 'a street address in Moharam Bek, not a compound',
  'New Cairo (Prime)': 'city label',
  'Fifth Settlement': 'district label',
  'SODIC East': 'developer area label, not one compound - needs his call',
  'New Administrative Capital': 'not New Cairo',
  'Sheikh Zayed': 'West Cairo, not New Cairo',
  'New Capital': 'not New Cairo',
  'Sheikh Zayed, typical': 'West Cairo, not New Cairo',
  'Mountain View': 'developer label, three compounds share it',
  '5th Settlement': 'district label',
  'Katameya': 'district label',
};

export const SHEET_COMPOUNDS: SourceCompound[] = [
  { name: 'Mivida', nameAr: 'ميفيدا', units: 381, group: 'new-cairo', lat: 30.0075005, lng: 31.5398548, verified: true, source: 'stored (atlas/high), OSM agrees within 281 m' },
  { name: 'Eastown', nameAr: 'إيستاون', units: 239, group: 'new-cairo', lat: 30.01491, lng: 31.51461, verified: true, source: 'stored (compounds-data/gps), OSM agrees within 301 m' },
  { name: 'Al Rehab', nameAr: 'الرحاب', units: 182, group: 'new-cairo', lat: 30.066271, lng: 31.485601, verified: true, source: 'Wikipedia article "Al Rehab" coordinates (en.wikipedia.org/wiki/Al_Rehab), 22 Dec 2026', previous: { lat: 30.0608, lng: 31.4936, wasOffByM: 981, previousSource: 'stored (compounds-data)' } },
  { name: 'Madinaty', nameAr: 'مدينتي', units: 141, group: 'new-cairo', lat: 30.0956019, lng: 31.6349305, verified: true, source: 'stored (atlas/high), OSM agrees within 525 m' },
  { name: 'Hyde Park', nameAr: 'هايد بارك', units: 122, group: 'new-cairo', lat: 29.97391, lng: 31.54497, verified: true, source: 'stored (compounds-data/gps), OSM agrees within 1064 m' },
  { name: 'Lake View Residence', nameAr: 'ليك فيو', units: 113, group: 'new-cairo', lat: 30.0244139, lng: 31.5383001, verified: true, source: 'OSM (neighbourhood: Lake View Residence Compound, القاهرة, مصر)', previous: { lat: 30.0225, lng: 31.4812, wasOffByM: 5501, previousSource: 'compounds-data/gps' } },
  { name: 'Villette', nameAr: 'فيليت', units: 105, group: 'new-cairo', lat: 30.01728, lng: 31.549, verified: true, source: 'stored (compounds-data/gps), OSM agrees within 784 m' },
  { name: 'Uptown Cairo', nameAr: 'أب تاون كايرو', units: 67, group: 'new-cairo', lat: 30.02638, lng: 31.29015, verified: true, source: 'stored (compounds-data/gps), OSM agrees within 1408 m' },
  { name: 'Cairo Festival City', nameAr: 'كايرو فيستيفال سيتي', units: 60, group: 'new-cairo', lat: 30.027025, lng: 31.4118, verified: true, source: 'Wikipedia article "Cairo Festival City" coordinates (en.wikipedia.org/wiki/Cairo_Festival_City), 22 Dec 2026', previous: { lat: 30.0328642, lng: 31.4100122, wasOffByM: 671, previousSource: 'stored (compounds-data)' } },
  { name: 'Fifth Square', nameAr: 'فيفث سكوير', units: 51, group: 'new-cairo', lat: 30.04834, lng: 31.53702, verified: true, source: 'stored (compounds-data/gps), OSM agrees within 305 m' },
  { name: '90 Avenue', nameAr: '90 أفينيو', units: 18, group: 'new-cairo', lat: 30.02472, lng: 31.49183, verified: true, source: 'stored (compounds-data/gps), OSM agrees within 192 m' },
  { name: 'Galleria Moon Valley', nameAr: 'جاليريا مون فالي', units: 13, group: 'new-cairo', lat: 30.02, lng: 31.55, verified: true, source: 'stored (compounds-data/gps), OSM agrees within 1079 m' },
  { name: 'Oriana', units: 12, group: 'new-cairo', lat: null, lng: null, verified: false, source: null, flag: 'no source found it, so no pin' },
  { name: 'The Waterway', nameAr: 'ذا ووتر واي', units: 10, group: 'new-cairo', lat: null, lng: null, verified: false, source: null, flag: 'no source found it, so no pin' },
  { name: 'El Shorouk City', units: 9, group: 'new-cairo', lat: 30.1491507, lng: 31.6291954, verified: true, source: 'OSM (residential: مدينة الشروق, الشروق, القاهرة, مصر)', previous: { lat: 30.128, lng: 31.62, wasOffByM: 2513, previousSource: 'data.ts/HZDATA' } },
  { name: 'Midtown', units: 8, group: 'new-cairo', lat: 30.015, lng: 31.515, verified: true, source: 'stored (compound-stats), OSM agrees within 1386 m' },
  { name: 'Katameya Dunes', units: 7, group: 'new-cairo', lat: 30.004072, lng: 31.5146266, verified: true, source: 'stored (compounds-data), and OSM reverse-geocodes that point inside the area named "كمبوند قطامية ديونز" - nominatim, 22 Dec 2026' },
  { name: 'Al Narges', nameAr: 'النرجس', units: 4, group: 'new-cairo', lat: null, lng: null, verified: false, source: null, flag: 'no source found it, so no pin' },
  { name: 'Palm Hills New Cairo', nameAr: 'بالم هيلز', units: 3, group: 'new-cairo', lat: 30.0194949, lng: 31.4930201, verified: true, source: 'OSM (neighbourhood: بالم هيلز, أحياء اللوتس, القاهرة, مصر)', previous: { lat: 30.0583724, lng: 31.6020535, wasOffByM: 11351, previousSource: 'atlas/high' } },
  { name: 'Al Banafsaj', nameAr: 'البنفسج', units: 3, group: 'new-cairo', lat: null, lng: null, verified: false, source: null, flag: 'no source found it, so no pin' },
  { name: 'Gardenia City', nameAr: 'جاردينيا سيتي', units: 2, group: 'new-cairo', lat: 29.9802864, lng: 31.4745157, verified: true, source: 'OSM (neighbourhood: حى جاردينيا هايتس 3, أحياء أبو الهول, القاهرة, مصر)', previous: { lat: 30.062, lng: 31.39307, wasOffByM: 12002, previousSource: 'compounds-data/gps' } },
  { name: 'South Academy', nameAr: 'جنوب الأكاديمية', units: 2, group: 'new-cairo', lat: null, lng: null, verified: false, source: null, flag: 'no source found it, so no pin' },
  { name: 'North 90th', nameAr: 'التسعين الشمالي', units: 2, group: 'new-cairo', lat: null, lng: null, verified: false, source: null, flag: 'the point this list used to carry (30.03, 31.47) reverse-geocodes into "البنفسج عمارات" and is identical to The Avenues point - a placeholder, removed 22 Dec 2026; no source has placed this compound, so no pin' },
  { name: 'Al Andalus', nameAr: 'الأندلس', units: 2, group: 'new-cairo', lat: 29.9906641, lng: 31.517644, verified: true, source: 'OSM (neighbourhood: الأندلس 1, القاهرة, مصر)', previous: { lat: 29.97337, lng: 31.51435, wasOffByM: 1949, previousSource: 'compounds-data/gps' } },
  { name: 'Dar Misr El Shorouk', units: 2, group: 'new-cairo', lat: 30.1604357, lng: 31.6381946, verified: true, source: 'OSM (neighbourhood: دار مصر, الشروق, القاهرة, مصر)', previous: { lat: 30.132, lng: 31.635, wasOffByM: 3177, previousSource: 'data.ts/HZDATA' } },
  { name: 'Swan Lake Residence', nameAr: 'سوان ليك', units: 1, group: 'new-cairo', lat: null, lng: null, verified: false, source: null, flag: 'no source found it, so no pin' },
  { name: 'Badya', nameAr: 'بادية', units: 1, group: 'west-cairo', lat: null, lng: null, verified: false, source: null, flag: 'the source returned something that is not this compound, so no pin' },
  { name: 'Fifth District Villas', units: 1, group: 'new-cairo', lat: null, lng: null, verified: false, source: null, flag: 'the point this list used to carry (30.028, 31.455) reverse-geocodes into the OSM area "Lake view Compound", a different compound - removed 22 Dec 2026; no source has placed this compound, so no pin' },
  { name: 'The Avenues', units: 1, group: 'west-cairo', lat: null, lng: null, verified: false, source: null, flag: 'the point this list used to carry (30.03, 31.47) reverse-geocodes into "البنفسج عمارات", not West Cairo where this compound is - removed 22 Dec 2026; no source has placed this compound, so no pin' },
  { name: 'SODIC East', units: 41, group: 'developer', lat: null, lng: null, verified: false, source: null, flag: 'developer label, not a compound: the rows behind it say only "SODIC East" (41) and "Sodic" (3) - none names a project, so nothing can be attributed; units stay counted, no pin' },
  { name: 'Mountain View', units: 39, group: 'developer', lat: null, lng: null, verified: false, source: null, flag: 'developer label, not a compound: the sheet rows say only "Mountain View" - none names iCity, Hyde Park or Executive, so nothing can be attributed; units stay counted, no pin' },
];

/** Compounds that get a pin on the map. */
export const PINNED_COMPOUNDS = SHEET_COMPOUNDS.filter(
  (c) => c.lat !== null && c.lng !== null && c.group === 'new-cairo',
);

/** Listed, counted, never pinned: the source could not place them. */
export const UNPINNED_COMPOUNDS = SHEET_COMPOUNDS.filter(
  (c) => c.group === 'new-cairo' && (c.lat === null || c.lng === null),
);

/** Developers and West Cairo: counted and reachable, not drawn on the New Cairo map. */
export const OFF_MAP_GROUPS = SHEET_COMPOUNDS.filter((c) => c.group !== 'new-cairo');

export const SHEET_TOTALS = {
  compounds: SHEET_COMPOUNDS.length,
  pinned: PINNED_COMPOUNDS.length,
  unpinned: UNPINNED_COMPOUNDS.length,
  units: SHEET_COMPOUNDS.reduce((s, c) => s + c.units, 0),
  unitsPinned: PINNED_COMPOUNDS.reduce((s, c) => s + c.units, 0),
};


/* ── One name for one compound ────────────────────────────────────────────
 * Three lists used to carry their own compound names: this sheet module, the
 * map's compounds-data.ts, the atlas, and HZDATA. They spell the same place
 * differently ("Villette" / "Sodic Villette", "Lake View Residence" / "Lake
 * View"), so every list now asks this module whether a name is in the sheet
 * instead of counting its own rows.
 */

/** Lower-case, letters and digits only. The key every list is joined on. */
export function compoundKey(raw: string): string {
  return (raw || '').toLowerCase().replace(/[^a-z0-9\u0600-\u06ff]/g, '');
}

/** alias key -> canonical catalog name, built from the generated catalog. */
const ALIAS_TO_CANONICAL: Record<string, string> = (() => {
  const map: Record<string, string> = {};
  for (const row of COMPOUND_CATALOG) {
    map[compoundKey(row.n)] = compoundKey(row.n);
    for (const alias of row.a ?? []) map[compoundKey(alias)] = compoundKey(row.n);
  }
  return map;
})();

const SHEET_BY_KEY: Record<string, SourceCompound> = (() => {
  const map: Record<string, SourceCompound> = {};
  for (const row of SHEET_COMPOUNDS) map[compoundKey(row.name)] = row;
  return map;
})();

/**
 * Same place, different spelling, added by hand because the generated catalog
 * does not carry these. Each one was decided by the owner, not inferred:
 *
 *   Sodic Villette            -> Villette
 *   Swan Lake Residences      -> Swan Lake Residence
 *   Mountain View iCity       -> Mountain View
 *   El Marasem Fifth Square   -> Fifth Square
 *
 * Deliberately absent: "Mountain View Hyde Park" is a project inside Hyde Park,
 * not Hyde Park itself, and collapsing them would file one developer's units
 * under another's compound. "Sierra Residences" is not a sheet compound at all.
 */
const DECIDED_ALIASES: Record<string, string> = {
  sodicvillette: 'Villette',
  swanlakeresidences: 'Swan Lake Residence',
  mountainviewicity: 'Mountain View',
  elmarasemfifthsquare: 'Fifth Square',
};

/** The sheet row a name resolves to, following the catalog's aliases, or null. */
export function sheetRowFor(raw: string): SourceCompound | null {
  const key = compoundKey(raw);
  if (!key) return null;
  const decided = DECIDED_ALIASES[key];
  if (decided) return SHEET_BY_KEY[compoundKey(decided)] ?? null;
  return SHEET_BY_KEY[key] ?? SHEET_BY_KEY[ALIAS_TO_CANONICAL[key] ?? ''] ?? null;
}

/** Is this name one of the compounds the sheet counts? */
export function isSheetCompound(raw: string): boolean {
  return sheetRowFor(raw) !== null;
}

/**
 * Split any list of names into the ones the sheet counts and the ones it does
 * not. Nothing is dropped: the caller keeps both and can say what it has.
 */
export function splitBySheet<T>(items: T[], nameOf: (item: T) => string) {
  const inSheet: T[] = [];
  const outsideSheet: T[] = [];
  for (const item of items) (isSheetCompound(nameOf(item)) ? inSheet : outsideSheet).push(item);
  return { inSheet, outsideSheet };
}
