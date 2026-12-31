/**
 * The property type, in Arabic.
 *
 * WHY (2026-12-31). The inventory rows carry the type in English - the sheet's
 * own normalizer maps شقة to "Apartment" and every reader downstream sees the
 * English word. That is right for the English site and wrong for the Arabic
 * one: /ar/property/<id> shipped with the tab title "Property في Madinaty" and
 * an h1 that said "Property in Madinaty", one English word in the first thing a
 * visitor reads.
 *
 * The keys are the normalizer's canonical output (lib/inventory/normalize.ts),
 * plus the raw spellings that reach us from older rows. The fallback is a real
 * Arabic noun, not the English word: an unknown type is "a property unit", which
 * is what the page already said when it had no type at all.
 */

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

/** The Arabic name for a property type. Already-Arabic input is returned as it is. */
export function arabicPropertyType(raw: string | null | undefined): string {
  const value = String(raw ?? '').trim();
  if (!value) return 'وحدة عقارية';
  // A row that already says شقة must not be translated to something else.
  if (/[\u0600-\u06FF]/.test(value)) return value;
  return ARABIC_TYPE[value.toLowerCase()] ?? 'وحدة عقارية';
}
