/**
 * Inventory vocabulary, in Arabic.
 *
 * WHY (2026-12-31). The inventory rows carry the property type, the finishing
 * and the furnishing in English - the sheet's own normalizer maps شقة to
 * "Apartment" and every reader downstream sees the English word. That is right
 * for the English site and wrong for the Arabic one: /ar/property/<id> shipped
 * with the tab title "Property في Madinaty" and a spec row reading "Ultra Super
 * Lux".
 *
 * The keys are what the inventory actually contains, counted across
 * data/consolidated-master-inventory.json and data/online-sheet-units.json on
 * 2026-12-31 - not a guess at what a sheet might say. The fallback is the raw
 * value, never a generic word: a wrong finishing grade is worse than an English
 * one, because it is a claim about the unit.
 *
 * Already-Arabic input is returned unchanged, so a row that says تشطيبات خاصة
 * keeps its own wording.
 */

/** The Arabic name for a property type. */
const ARABIC_TYPE: Record<string, string> = {
  apartment: 'شقة',
  'standalone villa': 'فيلا مستقلة',
  villa: 'فيلا',
  townhouse: 'تاون هاوس',
  'twin house': 'توين هاوس',
  duplex: 'دوبلكس',
  'duplex with garden': 'دوبلكس بحديقة',
  'ground unit with garden': 'وحدة أرضي بحديقة',
  'floor with garden': 'دور بحديقة',
  studio: 'استوديو',
  penthouse: 'بنتهاوس',
  'admin apartment': 'شقة إدارية',
  admin: 'إداري',
  clinic: 'عيادة',
  chalet: 'شاليه',
  office: 'مكتب',
  shop: 'محل',
  retail: 'محل',
  warehouse: 'مخزن',
  land: 'أرض',
  plot: 'أرض',
  building: 'عمارة',
  roof: 'روف',
  property: 'وحدة عقارية',
};

/**
 * The Arabic name for a finishing or furnishing value. One table, because the
 * sheet uses the same words in both columns - "Fully Finished" turns up under
 * furnishing and "Furnished" under finishing.
 */
const ARABIC_TERM: Record<string, string> = {
  'fully furnished': 'مفروش بالكامل',
  'fully finished': 'تشطيب كامل',
  furnished: 'مفروش',
  'half furnished': 'نصف مفروش',
  'semi furnished': 'نصف مفروش',
  'semi finished': 'نصف تشطيب',
  'not furnished': 'غير مفروش',
  unfurnished: 'غير مفروش',
  'ultra super lux': 'ألترا سوبر لوكس',
  'super lux': 'سوبر لوكس',
  lux: 'لوكس',
  'core & shell': 'على الطوب الأحمر',
};

const ARABIC_RE = /[\u0600-\u06FF]/;

/** Keys are matched case-insensitively, with underscores and runs of spaces folded. */
function normalizeKey(raw: string): string {
  return raw.trim().toLowerCase().replace(/_/g, ' ').replace(/\s+/g, ' ');
}

/** The Arabic name for a property type. Unknown types become a real Arabic noun. */
export function arabicPropertyType(raw: string | null | undefined): string {
  const value = String(raw ?? '').trim();
  if (!value) return 'وحدة عقارية';
  // A row that already says شقة must not be translated to something else.
  if (ARABIC_RE.test(value)) return value;
  return ARABIC_TYPE[normalizeKey(value)] ?? 'وحدة عقارية';
}

/**
 * The Arabic name for a finishing or furnishing value.
 *
 * Unlike the type, an unknown value falls back to the raw string: this is a
 * claim about the unit's condition, and "سوبر لوكس" for something the sheet
 * never said would be a fabrication. A leftover English word is the lesser
 * fault, and it is visible, so it gets reported and fixed at the source.
 */
export function arabicInventoryTerm(raw: string | null | undefined): string {
  const value = String(raw ?? '').trim();
  if (!value) return '';
  if (ARABIC_RE.test(value)) return value;
  return ARABIC_TERM[normalizeKey(value)] ?? value;
}
