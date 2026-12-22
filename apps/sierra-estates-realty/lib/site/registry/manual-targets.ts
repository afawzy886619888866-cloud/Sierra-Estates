export const MANUAL_TARGETS = [
  { en: 'Mivida', ar: 'ميفيدا' }, { en: 'Hyde Park', ar: 'هايد بارك' },
  { en: 'Mountain View', ar: 'ماونتن فيو' }, { en: 'Villette', ar: 'فيليت' },
  { en: 'Stone Residence', ar: 'ستون ريزيدنس' }, { en: 'Moon Residence', ar: 'مون ريزيدنس' },
  { en: 'Lake View', ar: 'لاك فيو' }, { en: 'Taj City', ar: 'تاج سيتي' },
  { en: "L’Avenir", ar: 'لافينير' }, { en: 'Sky Condos', ar: 'سكاي كوندوز' },
  { en: 'Palm Hills', ar: 'بالم هيلز' }, { en: 'Azad', ar: 'أزاد' },
  { en: 'The Marq', ar: 'ذا مارك' }, { en: 'Sarai', ar: 'سراي' },
  { en: 'El Patio', ar: 'باتيو' }, { en: 'Uptown Cairo', ar: 'أب تاون كايرو' },
  { en: 'The Village', ar: 'ذا فيليدج' }, { en: 'Moon Valley', ar: 'مون فالي' },
  { en: 'Galleria', ar: 'جاليريا' }, { en: '90 Avenue', ar: '90 أفينيو' },
  { en: 'Katameya Dunes & Heights', ar: 'قطامية ديونز وهيتس' },
] as const;
// Sierra Estates operational guide, section1.3, supplied by owner25Nov2026.
// These are coverage names, not a claim of developer, geography or available units.
// Ambiguous umbrella names and Dunes & Heights remain unmerged pending review.
export const REGISTRY_KNOWLEDGE = {
  source: 'Sierra Estates operational guide, section 1.3',
  sourceDate: '2026-11-25',
  scope: 'New Cairo / Fifth Settlement rental and resale discovery',
  missing: ['compound coordinates', 'developer facts', 'compound prices', 'payment plans', 'compound amenities'],
};
