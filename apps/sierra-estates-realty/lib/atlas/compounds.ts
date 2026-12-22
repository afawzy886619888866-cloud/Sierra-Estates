/**
 * Atlas data - one real point per compound.
 *
 * Coordinates were established from each compound's own Google Maps place pin
 * (read from the live map, one at a time, 11 Dec 2026). The owner's instruction:
 * "correct according to Google Maps, it is always the more correct".
 *
 * confidence:
 *   high      - Google place pin for the compound itself
 *   medium    - street / area pin, or a pin in the right district but not the gate
 *   low       - Google's own answer surprised us; keep it, but it may move
 *   estimated - no pin exists; placed from the owner's artwork. Never present as fact.
 *
 * Unit counts come from our own registry (UNIT_LISTINGS). A compound with no
 * units shows "no stock" rather than a zero that reads like data.
 */
import { UNIT_LISTINGS } from '@/components/MasterRegistryMap/registryData';

export type Confidence = 'high' | 'medium' | 'low' | 'estimated';

import { isSheetCompound } from '@/lib/site/compounds-source';

export interface AtlasCompound {
  code: string;
  registryId?: string;
  nameEn: string;
  nameAr: string;
  developerEn: string;
  developerAr: string;
  zoneEn: string;
  zoneAr: string;
  lat: number;
  lng: number;
  confidence: Confidence;
  kind: 'compound' | 'zone' | 'city';
  noteEn?: string;
  noteAr?: string;
}

export const ATLAS_COMPOUNDS: AtlasCompound[] = [
  { code: 'SV', registryId: 'sodic-villette', nameEn: 'Sodic Villette', nameAr: 'سوديك فيليت', developerEn: 'SODIC', developerAr: 'سوديك', zoneEn: 'Golden Square', zoneAr: 'جولدن سكوير', lat: 30.0263196, lng: 31.5487335, confidence: 'high', kind: 'compound' },
  { code: 'MVD', registryId: 'mivida', nameEn: 'Mivida', nameAr: 'ميفيدا', developerEn: 'Emaar Misr', developerAr: 'إعمار مصر', zoneEn: 'Golden Square', zoneAr: 'جولدن سكوير', lat: 30.0075005, lng: 31.5398548, confidence: 'high', kind: 'compound' },
  { code: 'PH', registryId: 'palm-hills-nc', nameEn: 'Palm Hills New Cairo', nameAr: 'بالم هيلز القاهرة الجديدة', developerEn: 'Palm Hills Developments', developerAr: 'بالم هيلز', zoneEn: 'Eastern Expansions', zoneAr: 'التوسعات الشرقية', lat: 30.0583724, lng: 31.6020535, confidence: 'high', kind: 'compound', noteEn: 'Pin is Gate 2, the main entrance.', noteAr: 'الإحداثيات عند بوابة ٢، المدخل الرئيسي.' },
  { code: 'MDN', registryId: 'madinaty', nameEn: 'Madinaty', nameAr: 'مدينتي', developerEn: 'Talaat Moustafa Group', developerAr: 'مجموعة طلعت مصطفى', zoneEn: 'Suez Road Axis', zoneAr: 'محور طريق السويس', lat: 30.0956019, lng: 31.6349305, confidence: 'high', kind: 'city', noteEn: 'City-scale, marker at the centre.', noteAr: 'مدينة كاملة، العلامة عند المركز.' },
  { code: 'RHB', nameEn: 'El Rehab City', nameAr: 'مدينة الرحاب', developerEn: 'Talaat Moustafa Group', developerAr: 'مجموعة طلعت مصطفى', zoneEn: 'Suez Road Corridor', zoneAr: 'ممر طريق السويس', lat: 30.064626, lng: 31.4881751, confidence: 'high', kind: 'city' },
  { code: 'CFC', nameEn: 'Cairo Festival City', nameAr: 'كايرو فيستيفال سيتي', developerEn: 'Al-Futtaim Group', developerAr: 'الفطيم', zoneEn: 'Ring Road Gateway', zoneAr: 'بوابة الطريق الدائري', lat: 30.0328642, lng: 31.4100122, confidence: 'high', kind: 'compound' },
  { code: 'LKV', nameEn: 'Lake View', nameAr: 'ليك فيو', developerEn: 'El Hazek Construction', developerAr: 'الحازق', zoneEn: 'South 90th Spine', zoneAr: 'محور التسعين الجنوبي', lat: 30.0254537, lng: 31.5399382, confidence: 'high', kind: 'compound', noteEn: "Our old registry value was 5.6 km off; this is Google's pin.", noteAr: 'قيمة قديمة في السجل كانت أبعد ٥٫٦ كم؛ هذه إحداثيات جوجل.' },
  { code: 'KH', registryId: 'katameya-heights', nameEn: 'Katameya Heights', nameAr: 'قطامية هايتس', developerEn: 'Starlight Developments', developerAr: 'ستارلايت', zoneEn: 'Ring Road / South 90th', zoneAr: 'الدائري / التسعين الجنوبي', lat: 29.9929435, lng: 31.4077226, confidence: 'medium', kind: 'compound', noteEn: 'Street pin for the club area, not the clubhouse itself.', noteAr: 'إحداثيات الشارع لمنطقة الكلوب، وليس المبنى.' },
  { code: 'KD', nameEn: 'Katameya Dunes', nameAr: 'قطامية ديونز', developerEn: 'New Cairo Real Estate', developerAr: 'نيو كايرو', zoneEn: 'South 90th Extension', zoneAr: 'امتداد التسعين الجنوبي', lat: 30.004072, lng: 31.5146266, confidence: 'low', kind: 'compound', noteEn: 'Google places it near Mivida, not beside Katameya Heights. Kept because Google wins; move it if that is wrong.', noteAr: 'جوجل يضعها قرب ميفيدا وليس بجوار قطامية هايتس. محفوظة كما هي، وتتحرك لو غير صحيح.' },
  { code: 'TC', nameEn: 'Taj City', nameAr: 'تاج سيتي', developerEn: 'Madinet Masr', developerAr: 'مدينة مصر', zoneEn: 'Suez Road / Ring Road', zoneAr: 'السويس / الدائري', lat: 30.0683665, lng: 31.4065691, confidence: 'medium', kind: 'compound', noteEn: 'Google puts it in Madinat Al Amal; our old value was 13 km east of this.', noteAr: 'جوجل يضعها في مدينة الأمل؛ القيمة القديمة كانت أبعد ١٣ كم شرقًا.' },
  { code: 'SLR', registryId: 'swan-lake', nameEn: 'Swan Lake Residences', nameAr: 'سوان ليك ريزيدنسز', developerEn: 'Hassan Allam Properties', developerAr: 'حسن علام', zoneEn: 'First Settlement / North Axis', zoneAr: 'التجمع الأول / المحور الشمالي', lat: 30.0746822, lng: 31.463687, confidence: 'high', kind: 'compound' },
  { code: 'CHF', nameEn: 'Choueifat', nameAr: 'حي الشويفات', developerEn: 'District', developerAr: 'منطقة', zoneEn: 'Fifth Settlement Central', zoneAr: 'وسط التجمع الخامس', lat: 30.0019185, lng: 31.4072483, confidence: 'low', kind: 'zone', noteEn: 'A district, not a compound. Shown as a zone.', noteAr: 'منطقة وليست كومباوند. تظهر كمنطقة.' },
  { code: 'MVI', nameEn: 'Mountain View iCity', nameAr: 'ماونتن فيو آي سيتي', developerEn: 'Mountain View', developerAr: 'ماونتن فيو', zoneEn: 'Eastern Expansions', zoneAr: 'التوسعات الشرقية', lat: 30.0656251, lng: 31.59087, confidence: 'high', kind: 'compound' },
  { code: 'MVH', nameEn: 'Mountain View Hyde Park', nameAr: 'ماونتن فيو هايد بارك', developerEn: 'Mountain View', developerAr: 'ماونتن فيو', zoneEn: 'Golden Square Adjacent', zoneAr: 'ملاصق لجولدن سكوير', lat: 29.9907783, lng: 31.5550366, confidence: 'high', kind: 'compound' },
  { code: 'SRI', nameEn: 'Sarai', nameAr: 'سراي', developerEn: 'Madinet Masr', developerAr: 'مدينة مصر', zoneEn: 'Suez Road / Mostakbal Edge', zoneAr: 'السويس / حدود المستقبل', lat: 30.0936967, lng: 31.706142, confidence: 'high', kind: 'compound' },
  { code: 'MST', nameEn: 'Mostakbal City', nameAr: 'مدينة المستقبل', developerEn: 'El Mostakbal Urban Development', developerAr: 'المستقبل', zoneEn: 'Eastern Growth Corridor', zoneAr: 'محور النمو الشرقي', lat: 30.0495586, lng: 31.6140162, confidence: 'medium', kind: 'city', noteEn: 'A whole city, not one compound. Single marker.', noteAr: 'مدينة كاملة وليست كومباوند. علامة واحدة.' },
  { code: 'EMF', registryId: 'el-marasem', nameEn: 'El Marasem Fifth Square', nameAr: 'المراسم فيفث سكوير', developerEn: 'El Marasem International', developerAr: 'المراسم', zoneEn: 'Golden Square North', zoneAr: 'شمال جولدن سكوير', lat: 30.048339, lng: 31.53702, confidence: 'high', kind: 'compound' },
  { code: 'SR', registryId: 'sierra-residences', nameEn: 'Sierra Residences', nameAr: 'سيرّا ريزيدنسز', developerEn: 'Sierra Estates', developerAr: 'سيرا إستيتس', zoneEn: 'Ain Sokhna Axis / Southern Hub', zoneAr: 'محور العين السخنة / الجنوبي', lat: 29.9632, lng: 31.5837, confidence: 'estimated', kind: 'compound', noteEn: "Estimated from the owner's artwork position on the Ain Sokhna Axis. Google has no pin. Awaiting his exact location.", noteAr: 'تقديرية من موضع المشروع في تصميم المالك على محور العين السخنة. لا توجد علامة على جوجل. في انتظار الموقع الدقيق.' },
];

const available = (() => {
  const counts: Record<string, number> = {};
  for (const u of UNIT_LISTINGS as Array<{ compoundId: string; statusEn: string }>) {
    if (u.statusEn === 'Available') counts[u.compoundId] = (counts[u.compoundId] || 0) + 1;
  }
  return counts;
})();

export function stockFor(c: AtlasCompound): number | null {
  if (!c.registryId) return null;
  return available[c.registryId] ?? 0;
}

export interface StockChip {
  labelAr: string;
  count: number;
  tone: 'sale' | 'rent' | 'type';
}

/**
 * What the registry actually holds for one compound: resale, rent, and the
 * unit types that are really available. Rows are counted, never estimated, and
 * a compound with no available rows gets no chips at all.
 */
export function chipsFor(c: AtlasCompound): StockChip[] {
  if (!c.registryId) return [];
  type Row = { compoundId: string; statusEn: string; purpose: string; typeAr: string };
  const rows = (UNIT_LISTINGS as Row[]).filter((u) => u.compoundId === c.registryId && u.statusEn === 'Available');
  if (!rows.length) return [];
  const sale = rows.filter((u) => u.purpose === 'Resale' || u.purpose === 'Both').length;
  const rent = rows.filter((u) => u.purpose === 'Rent' || u.purpose === 'Both').length;
  const chips: StockChip[] = [];
  if (sale) chips.push({ labelAr: 'إعادة بيع', count: sale, tone: 'sale' });
  if (rent) chips.push({ labelAr: 'إيجار', count: rent, tone: 'rent' });
  const types = new Map<string, number>();
  for (const u of rows) types.set(u.typeAr, (types.get(u.typeAr) || 0) + 1);
  for (const [label, count] of [...types.entries()].sort((a, b) => b[1] - a[1]).slice(0, 2)) {
    chips.push({ labelAr: label, count, tone: 'type' });
  }
  return chips;
}

export const ATLAS_TOTALS = {
  // Counted the way the business counts: a row is a compound only if the
  // sheet module recognises its name (exact, or through a catalog alias).
  compounds: ATLAS_COMPOUNDS.filter((c) => c.kind === 'compound' && isSheetCompound(c.nameEn)).length,
  zones: new Set(ATLAS_COMPOUNDS.map((c) => c.zoneEn)).size,
  stock: Object.values(available).reduce((a, b) => a + b, 0),
};

export interface AtlasZone {
  nameEn: string;
  nameAr: string;
  lat: number;
  lng: number;
  radius: number;
  members: string[];
}

function km(aLat: number, aLng: number, bLat: number, bLng: number) {
  return Math.hypot((aLat - bLat) * 111, (aLng - bLng) * 111 * Math.cos((aLat * Math.PI) / 180));
}

export const ATLAS_ZONES: AtlasZone[] = (() => {
  const groups = new Map<string, AtlasCompound[]>();
  for (const c of ATLAS_COMPOUNDS) {
    if (c.kind === 'zone') continue;
    const list = groups.get(c.zoneEn) || [];
    list.push(c);
    groups.set(c.zoneEn, list);
  }
  return [...groups.entries()].map(([nameEn, list]) => {
    const lat = list.reduce((s, c) => s + c.lat, 0) / list.length;
    const lng = list.reduce((s, c) => s + c.lng, 0) / list.length;
    const spread = Math.max(...list.map((c) => km(lat, lng, c.lat, c.lng)));
    return {
      nameEn,
      nameAr: list[0].zoneAr,
      lat,
      lng,
      radius: Math.max(1600, spread * 1000 * 1.25),
      members: list.map((c) => c.code),
    };
  });
})();

/**
 * Atlas rows the sheet does not count as compounds.
 *
 * Kept and named rather than deleted: these are places the atlas can still
 * draw, but their names do not resolve to a sheet compound through an exact
 * match or a catalog alias. Adding an alias is a data decision, so they are
 * listed here for a human to look at instead of being guessed at.
 */
export const ATLAS_ROWS_NOT_IN_SHEET = ATLAS_COMPOUNDS.filter((c) => !isSheetCompound(c.nameEn));
