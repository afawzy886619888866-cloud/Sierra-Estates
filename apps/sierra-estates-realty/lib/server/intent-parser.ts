import 'server-only';

/**
 * Sierra Estates — natural-language intent parser for the hybrid RAG search.
 *
 * Parses Arabic / English / franco queries («شقة 150م في التجمع ميزانية 3 مليون»,
 * «2 bed apartment mivida for rent up to 4M») into the structured filter set
 * consumed by the `match_properties_hybrid` RPC (migration 061).
 *
 * Parity: this is the TypeScript twin of
 * `engines/inventory_rag/retrieval/intent_parser.py` — same gazetteer (the
 * 26-entry parse-engine list), same digit handling, same §21 no-fabrication
 * doctrine: an unstated field stays null, it is never invented.
 */

export interface ParsedQueryIntent {
  /** Remaining natural-language text for the semantic/FTS side. */
  semanticText: string;
  budgetMin: number | null;
  budgetMax: number | null;
  areaMin: number | null;
  areaMax: number | null;
  bedroomsMin: number | null;
  unitTypes: string[];
  compounds: string[];
  dealType: string | null;
  excludeDubai: boolean;
}

/** RPC p_filters shape — keys must match migration 061 exactly. */
export interface HybridFilters {
  budget_min?: number;
  budget_max?: number;
  area_min?: number;
  area_max?: number;
  bedrooms_min?: number;
  unit_types?: string[];
  compounds?: string[];
  deal_type?: string;
  exclude_dubai?: boolean;
}

/** Compound gazetteer (ported verbatim from workflows/21-usb-phone-harvester/parse-engine.mjs). */
const GAZETTEER: { keys: string[]; label: string }[] = [
  { keys: ['ميفيدا', 'mivida', 'mevida'], label: 'Mivida' },
  { keys: ['ماونتن فيو هايد بارك', 'ماونتن فيو هيد بارك', 'mv hp', 'mountain view hyde park'], label: 'Mountain View Hyde Park' },
  { keys: ['هايد بارك', 'هايدبارك', 'hyde park', 'hydepark'], label: 'Hyde Park' },
  { keys: ['فيفث سكوير', 'المراسم', 'fifth square', 'marasem', '5th square'], label: 'Fifth Square' },
  { keys: ['بالم هيلز', 'palm hills', 'palm hills new cairo'], label: 'Palm Hills New Cairo' },
  { keys: ['مدينتي', 'madinaty'], label: 'Madinaty' },
  { keys: ['الرحاب', 'rehab', 'al rehab'], label: 'Al Rehab' },
  { keys: ['بيت الوطن', 'بيت وطن', 'beit el watan', 'beit watan'], label: 'Beit El Watan' },
  { keys: ['ايست تاون', 'ايستاون', 'eastown'], label: 'Eastown Sodic' },
  { keys: ['فيليت', 'villette'], label: 'Villette Sodic' },
  { keys: ['سراي', 'sarai'], label: 'Sarai' },
  { keys: ['البروج', 'al burouj', 'burouj'], label: 'Al Burouj' },
  { keys: ['سوان ليك', 'swan lake', 'swanlake'], label: 'Swan Lake' },
  { keys: ['اوريانا', 'oriana'], label: 'Oriana' },
  { keys: ['كايرو فيستيفال', 'cfc', 'cairo festival city'], label: 'Cairo Festival City' },
  { keys: ['ووتر واي', 'waterway', 'the waterway'], label: 'The Waterway' },
  { keys: ['ازار', 'azzar'], label: 'Azzar' },
  { keys: ['النرجس', 'narges'], label: 'Al Narges' },
  { keys: ['الياسمين', 'yasmeen'], label: 'Al Yasmeen' },
  { keys: ['البنفسج', 'banafsaj'], label: 'Al Banafsaj' },
  { keys: ['the address', 'ذا ادرس', 'الادرس'], label: 'The Address' },
  { keys: ['lake view', 'lake view residence', 'ليك فيو'], label: 'Lake View Residence' },
  { keys: ['ميدتاون', 'midtown', 'mid town'], label: 'Midtown' },
  { keys: ['ازاد', 'azad'], label: 'Azad' },
  { keys: ['سيلفر بالم', 'silver palm'], label: 'Silver Palm' },
  { keys: ['ليلة', 'layla', 'laila'], label: 'Layla Compound' },
];

/** Area-level aliases (zones), matched the same way as compounds. */
const AREA_ALIASES: string[] = [
  'التجمع الخامس', 'التجمع', 'القاهرة الجديدة', 'new cairo', 'fifth settlement',
  'التسعين الشمالي', 'التسعين الجنوبي', 'المرحلة الاولى',
];

const UNIT_TYPE_MAP: [string, string][] = [
  ['شقة', 'apartment'], ['شقه', 'apartment'], ['apartment', 'apartment'], ['flat', 'apartment'],
  ['فيلا', 'villa'], ['villa', 'villa'],
  ['تاون هاوس', 'townhouse'], ['تاون', 'townhouse'], ['townhouse', 'townhouse'],
  ['توين هاوس', 'twinhouse'], ['توين', 'twinhouse'], ['twinhouse', 'twinhouse'],
  ['دوبلكس', 'duplex'], ['duplex', 'duplex'],
  ['بنتهاوس', 'penthouse'], ['penthouse', 'penthouse'],
  ['روف', 'roof'],
  ['استوديو', 'studio'], ['ستوديو', 'studio'], ['studio', 'studio'],
  ['ارض', 'land'], ['أرض', 'land'], ['land', 'land'],
  ['محل', 'shop'], ['مخزن', 'warehouse'],
  ['مقر', 'office'], ['اوفيس', 'office'], ['office', 'office'],
  ['عيادة', 'clinic'], ['clinic', 'clinic'],
];

const DEAL_TYPE_MAP: [string, string][] = [
  ['للايجار', 'rent'], ['للإيجار', 'rent'], ['ايجار', 'rent'], ['إيجار', 'rent'], ['rent', 'rent'],
  ['للبيع', 'sale'], ['بيع', 'sale'], ['تمليك', 'sale'], ['sale', 'sale'],
  ['ريسيل', 'resale'], ['resale', 'resale'],
];

export function toWesternDigits(input: string): string {
  if (!input) return '';
  return String(input)
    .replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d).toString())
    .replace(/[۰-۹]/g, (d) => '۰۱۲۳۴۵۶۷۸۹'.indexOf(d).toString());
}

function normalizeForMatch(input: string): string {
  return toWesternDigits(String(input ?? ''))
    .toLowerCase()
    .replace(/[ـً-ٟ]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

/**
 * Parse a natural-language query. Absent dimensions stay null (§21 — never
 * invent a budget, an area, or a unit type the client did not state).
 */
export function parseQueryIntent(rawQuery: string): ParsedQueryIntent {
  const raw = String(rawQuery ?? '').trim();
  const normalized = normalizeForMatch(raw);

  const intent: ParsedQueryIntent = {
    semanticText: raw,
    budgetMin: null,
    budgetMax: null,
    areaMin: null,
    areaMax: null,
    bedroomsMin: null,
    unitTypes: [],
    compounds: [],
    dealType: null,
    excludeDubai: true,
  };

  // ── compounds / areas (gazetteer) ─────────────────────────────────────
  for (const entry of GAZETTEER) {
    for (const key of entry.keys) {
      if (normalized.includes(normalizeForMatch(key))) {
        intent.compounds.push(entry.label);
        break;
      }
    }
  }
  for (const alias of AREA_ALIASES) {
    if (normalized.includes(normalizeForMatch(alias))) {
      intent.compounds.push(alias);
    }
  }
  intent.compounds = [...new Set(intent.compounds)];

  // ── unit types ────────────────────────────────────────────────────────
  for (const [needle, canonical] of UNIT_TYPE_MAP) {
    if (normalized.includes(normalizeForMatch(needle))) {
      intent.unitTypes.push(canonical);
    }
  }
  intent.unitTypes = [...new Set(intent.unitTypes)];

  // ── deal type ─────────────────────────────────────────────────────────
  for (const [needle, canonical] of DEAL_TYPE_MAP) {
    if (normalized.includes(normalizeForMatch(needle))) {
      intent.dealType = canonical;
      break;
    }
  }

  // ── bedrooms («3 غرف», «٣ اوض», «2 bed») ─────────────────────────────
  const beds = normalized.match(/(\d{1,2})\s*(?:غرف|غرفه|اوض|أوض|نوم|bed|bedroom|bedrooms)/);
  if (beds) intent.bedroomsMin = parseInt(beds[1], 10);

  // ── budget («ميزانية 3 مليون», «بحد أقصى 4M», «من 2 لـ 3 مليون») ────
  // Parsed on the normalized string so tatweel («لـ») and punctuation drop out.
  const scaleOf = (unit: string | undefined): number => {
    if (!unit) return 1; // bare number = raw EGP
    if (/مليون|million|^m$/i.test(unit)) return 1_000_000;
    if (/الف|ألف|^k$|thousand/i.test(unit)) return 1_000;
    return 1;
  };
  const range = normalized.match(
    /(\d+(?:\.\d+)?)\s+(?:الي|الى|إلى|لى|ل|to)\s+(\d+(?:\.\d+)?)\s*(مليون|million|m|k|الف|ألف)/,
  );
  if (range) {
    intent.budgetMin = parseFloat(range[1]) * scaleOf(range[3]);
    intent.budgetMax = parseFloat(range[2]) * scaleOf(range[3]);
  } else {
    const maxMatch = normalized.match(
      /(?:حد اقصى|بحد اقصى|اقصى|max|up to|حتى)\s+(\d+(?:\.\d+)?)\s*(مليون|million|m|k|الف|ألف)?/,
    );
    const anyMatch = normalized.match(/(\d+(?:\.\d+)?)\s*(مليون|million|m)(?!\s*متر)/);
    if (maxMatch) {
      intent.budgetMax = parseFloat(maxMatch[1]) * scaleOf(maxMatch[2]);
    } else if (anyMatch) {
      intent.budgetMax = parseFloat(anyMatch[1]) * 1_000_000;
    }
  }

  // ── area («150م», «١٥٠ م٢», «from 120 to 180 sqm») ────────────────────
  const western = toWesternDigits(raw).replace('٫', '.');
  const areaRange = western.match(
    /(\d{2,4})\s*(?:م²|م٢|م2|متر|sqm|m2|sq\.?\s?m)?\s*(?:الي|إلى|لى|to|-|–)\s*(\d{2,4})\s*(?:م²|م٢|م2|متر|sqm|m2|sq\.?\s?m)/i,
  );
  if (areaRange) {
    intent.areaMin = parseFloat(areaRange[1]);
    intent.areaMax = parseFloat(areaRange[2]);
  } else {
    const areaMatch = western.match(/(\d{2,4})\s*(?:م²|م٢|م2|متر|sqm|m2|sq\.?\s?m)/i)
      ?? western.match(/(\d{2,4})\s*م(?!\d)/);
    if (areaMatch) {
      intent.areaMin = parseFloat(areaMatch[1]);
      intent.areaMax = parseFloat(areaMatch[1]);
    }
  }

  return intent;
}

/** Convert a parsed intent to the RPC p_filters JSON (snake_case keys). */
export function toFiltersJson(intent: ParsedQueryIntent): HybridFilters {
  const filters: HybridFilters = {};
  if (intent.budgetMin !== null) filters.budget_min = intent.budgetMin;
  if (intent.budgetMax !== null) filters.budget_max = intent.budgetMax;
  if (intent.areaMin !== null) filters.area_min = intent.areaMin;
  if (intent.areaMax !== null) filters.area_max = intent.areaMax;
  if (intent.bedroomsMin !== null) filters.bedrooms_min = intent.bedroomsMin;
  if (intent.unitTypes.length > 0) filters.unit_types = intent.unitTypes;
  if (intent.compounds.length > 0) filters.compounds = intent.compounds;
  if (intent.dealType) filters.deal_type = intent.dealType;
  filters.exclude_dubai = intent.excludeDubai;
  return filters;
}
