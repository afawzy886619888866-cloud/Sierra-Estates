import { splitBySheet } from '@/lib/site/compounds-source';

/**
 * Static & Reconciled compound location data with GPS verification markers.
 * Safe to import in Server Components and SSR pages.
 */

export interface CompoundLocation {
  code: string;
  nameEn: string;
  nameAr: string;
  developer: string;
  lat: number;
  lng: number;
  unitsCount: number;
  isGpsVerified: boolean;
  zone?: string;
  notes?: string;
}

export const NEW_CAIRO_COMPOUNDS: CompoundLocation[] = [
  {
    code: 'HP',
    nameEn: 'Hyde Park',
    nameAr: 'هايد بارك',
    developer: 'Hyde Park Developments',
    lat: 29.97391,
    lng: 31.54497,
    unitsCount: 38,
    isGpsVerified: true,
  },
  {
    code: 'MVI',
    nameEn: 'Mountain View iCity',
    nameAr: 'ماونتن فيو آي سيتي',
    developer: 'Mountain View',
    lat: 30.07333,
    lng: 31.60084,
    unitsCount: 24,
    isGpsVerified: true,
  },
  {
    code: 'MIV',
    nameEn: 'Mivida',
    nameAr: 'ميفيدا',
    developer: 'Emaar Misr',
    lat: 30.00559,
    lng: 31.53618,
    unitsCount: 42,
    isGpsVerified: true,
  },
  {
    code: 'MT',
    nameEn: 'Madinaty',
    nameAr: 'مدينتي',
    developer: 'TMG',
    lat: 30.0984,
    lng: 31.6288,
    unitsCount: 68,
    isGpsVerified: true,
  },
  {
    code: 'CPZ',
    nameEn: 'Cairo Plaza',
    nameAr: 'كايرو بلازا',
    developer: 'Commercial Transit',
    lat: 30.129,
    lng: 31.312,
    unitsCount: 16,
    isGpsVerified: true,
    notes: 'Directly in front of Al-Mataria Metro Station. Commercial Podium with Banque Misr & Elite Scan.',
  },
  {
    code: 'RH',
    nameEn: 'Al Rehab',
    nameAr: 'الرحاب',
    developer: 'TMG',
    lat: 30.0608,
    lng: 31.4936,
    unitsCount: 54,
    isGpsVerified: true,
  },
  {
    code: 'UTC',
    nameEn: 'Uptown Cairo',
    nameAr: 'أب تاون كايرو',
    developer: 'Emaar Misr',
    lat: 30.02638,
    lng: 31.29015,
    unitsCount: 29,
    isGpsVerified: true,
  },
  {
    code: 'CFC',
    nameEn: 'Cairo Festival City',
    nameAr: 'كايرو فيستيفال سيتي',
    developer: 'Al Futtaim',
    lat: 30.0275,
    lng: 31.4089,
    unitsCount: 26,
    isGpsVerified: true,
  },
  {
    code: 'EST',
    nameEn: 'Eastown',
    nameAr: 'إيستاون',
    developer: 'SODIC',
    lat: 30.01491,
    lng: 31.51461,
    unitsCount: 25,
    isGpsVerified: true,
  },
  {
    code: 'VLT',
    nameEn: 'Villette',
    nameAr: 'فيليت',
    developer: 'SODIC',
    lat: 30.01728,
    lng: 31.549,
    unitsCount: 22,
    isGpsVerified: true,
  },
  {
    code: 'PH',
    nameEn: 'Palm Hills New Cairo',
    nameAr: 'بالم هيلز',
    developer: 'Palm Hills Developments',
    lat: 30.0536,
    lng: 31.59396,
    unitsCount: 31,
    isGpsVerified: true,
  },
  {
    code: 'SL',
    nameEn: 'Swan Lake Residence',
    nameAr: 'سوان ليك',
    developer: 'Hassan Allam',
    lat: 30.0521,
    lng: 31.4682,
    unitsCount: 19,
    isGpsVerified: true,
  },
  {
    code: 'FS',
    nameEn: 'Fifth Square',
    nameAr: 'فيفث سكوير',
    developer: 'Al Marasem',
    lat: 30.04834,
    lng: 31.53702,
    unitsCount: 18,
    isGpsVerified: true,
  },
  {
    code: 'TAJ',
    nameEn: 'Taj City',
    nameAr: 'تاج سيتي',
    developer: 'Madinet Masr (MNHD)',
    lat: 30.065,
    lng: 31.531,
    unitsCount: 17,
    isGpsVerified: true,
  },
  {
    code: 'LV',
    nameEn: 'Lake View Residence',
    nameAr: 'ليك فيو',
    developer: 'El Hazek',
    lat: 30.0225,
    lng: 31.4812,
    unitsCount: 15,
    isGpsVerified: true,
  },
  {
    code: 'BD',
    nameEn: 'Badya',
    nameAr: 'بادية',
    developer: 'Palm Hills',
    lat: 29.9281,
    lng: 30.8711,
    unitsCount: 14,
    isGpsVerified: true,
  },
  {
    code: 'ZED',
    nameEn: 'Zed East',
    nameAr: 'زيد إيست',
    developer: 'Ora Developers',
    lat: 29.98631,
    lng: 31.56494,
    unitsCount: 12,
    isGpsVerified: true,
  },
  {
    code: 'KH',
    nameEn: 'Katameya Heights',
    nameAr: 'قطامية هايتس',
    developer: 'Katameya Group',
    lat: 29.99554,
    lng: 31.40553,
    unitsCount: 10,
    isGpsVerified: true,
  },
  {
    code: 'TWW',
    nameEn: 'The Waterway',
    nameAr: 'ذا ووتر واي',
    developer: 'The Waterway Developments',
    lat: 30.028,
    lng: 31.612,
    unitsCount: 25,
    isGpsVerified: true,
  },
  {
    code: 'STR',
    nameEn: 'Stone Residence',
    nameAr: 'ستون ريزيدنس',
    developer: 'Rooya Group',
    lat: 30.028,
    lng: 31.557,
    unitsCount: 20,
    isGpsVerified: true,
  },
  {
    code: 'SQR',
    nameEn: 'The Square',
    nameAr: 'ذا سكوير',
    developer: 'Al Ahly Sabbour',
    lat: 29.99743,
    lng: 31.55303,
    unitsCount: 16,
    isGpsVerified: true,
  },
  {
    code: 'PAT',
    nameEn: 'El Patio Oro',
    nameAr: 'إل باتيو أورو',
    developer: 'La Vista',
    lat: 30.02332,
    lng: 31.59167,
    unitsCount: 15,
    isGpsVerified: true,
  },
  {
    code: 'AV90',
    nameEn: '90 Avenue',
    nameAr: '90 أفينيو',
    developer: 'Tabarak',
    lat: 30.02472,
    lng: 31.49183,
    unitsCount: 62,
    isGpsVerified: true,
  },
  {
    code: 'GLR',
    nameEn: 'Galleria Moon Valley',
    nameAr: 'جاليريا مون فالي',
    developer: 'Arabia Holding',
    lat: 30.02,
    lng: 31.55,
    unitsCount: 61,
    isGpsVerified: true,
  },
  {
    code: 'D5',
    nameEn: 'District 5',
    nameAr: 'ديستريكت 5',
    developer: 'Marakez',
    lat: 29.95633,
    lng: 31.45057,
    unitsCount: 18,
    isGpsVerified: true,
  },
  {
    code: 'SAR',
    nameEn: 'Sarai',
    nameAr: 'ساراي',
    developer: 'Madinet Masr (MNHD)',
    lat: 30.0937,
    lng: 31.70614,
    unitsCount: 22,
    isGpsVerified: true,
  },
  {
    code: 'BLM',
    nameEn: 'Bloomfields',
    nameAr: 'بلومفيلدز',
    developer: 'Tatweer Misr',
    lat: 30.06953,
    lng: 31.64722,
    unitsCount: 18,
    isGpsVerified: true,
  },
  {
    code: 'NRG',
    nameEn: 'Al Narges',
    nameAr: 'النرجس',
    developer: 'New Cairo Prime',
    lat: 30.052,
    lng: 31.47,
    unitsCount: 25,
    isGpsVerified: true,
  },
  {
    code: 'BNF',
    nameEn: 'Al Banafsaj',
    nameAr: 'البنفسج',
    developer: 'New Cairo Prime',
    lat: 30.045,
    lng: 31.485,
    unitsCount: 22,
    isGpsVerified: true,
  },
  {
    code: 'AND',
    nameEn: 'Al Andalus',
    nameAr: 'الأندلس',
    developer: 'New Cairo Prime',
    lat: 29.97337,
    lng: 31.51435,
    unitsCount: 20,
    isGpsVerified: true,
  },
  {
    code: 'SAC',
    nameEn: 'South Academy',
    nameAr: 'جنوب الأكاديمية',
    developer: 'New Cairo Prime',
    lat: 30.005,
    lng: 31.44,
    unitsCount: 15,
    isGpsVerified: true,
  },
  {
    code: 'N90',
    nameEn: 'North 90th',
    nameAr: 'التسعين الشمالي',
    developer: 'North 90th Corridor',
    lat: 30.03,
    lng: 31.47,
    unitsCount: 18,
    isGpsVerified: true,
  },
  {
    code: 'GRD',
    nameEn: 'Gardenia City',
    nameAr: 'جاردينيا سيتي',
    developer: 'Al Ahly Sabbour / Armed Forces',
    lat: 30.062,
    lng: 31.39307,
    unitsCount: 16,
    isGpsVerified: true,
  },
  // Pending Direction / Custom Drops needing coordinate review:
  {
    code: 'UNV-NC',
    nameEn: 'General New Cairo Area (Unspecified Sector)',
    nameAr: 'القاهرة الجديدة (قطاع غير محدد)',
    developer: 'Private / Multi-Developer',
    lat: 30.0263,
    lng: 31.4913,
    unitsCount: 24,
    isGpsVerified: false,
    notes: '📍 Location Pending Verification — Units listed without specific compound address (Marked for user review)',
  },
  {
    code: 'UNV-NRG',
    nameEn: 'El Narges & Choueifat Area',
    nameAr: 'النرجس والشويفات',
    developer: 'Private Owner Drops',
    lat: 30.0142,
    lng: 31.4421,
    unitsCount: 15,
    isGpsVerified: false,
    notes: '📍 Location Pending Verification — Private villa & floor drops needing exact street mapping',
  },
];

/** Normalize a free-text compound/location label to a comparable key. */
export function normalizeCompoundKey(raw: string): string {
  let s = (raw || '').toLowerCase().trim();
  s = s.replace(/[–—]/g, ' ');
  s = s.replace(/\bphase\s*[-]?\s*\d+\b/g, ' ');
  s = s.replace(/\b(new cairo|fifth settlement|5th settlement|compound|the|nc|tagamoo|tagamo3)\b/g, ' ');
  s = s.replace(/[^a-z0-9\u0600-\u06ff\s]/g, ' ');
  return s.replace(/\s+/g, ' ').trim();
}

/**
 * The map's places, split by whether the sheet counts them.
 *
 * NEW_CAIRO_COMPOUNDS stays exactly as it was - every point, every unit count,
 * nothing removed. What changes is that the list no longer speaks for itself:
 * a place is a compound the business counts only if the sheet module says so,
 * and the ones it does not count are named here rather than silently inflating
 * a total. See lib/site/compounds-source.ts.
 */
const split = splitBySheet(NEW_CAIRO_COMPOUNDS, (c) => c.nameEn);

/** Drawn places the sheet counts as compounds. */
export const SHEET_MAPPED_COMPOUNDS: CompoundLocation[] = split.inSheet;

/** Drawn places the sheet does not count: phases, districts, developer areas. */
export const MAP_PLACES_NOT_IN_SHEET: CompoundLocation[] = split.outsideSheet;
