/**
 * Sierra Estates 2027+ Deterministic Unit Coder (Pure TypeScript, zero side effects).
 *
 * Format:
 *   - Rent: `SE27R-[COMPOUND]-[BEDS][FURN]-[PRICE]-[SEQ]`
 *   - Sale: `SE27S-[COMPOUND]-[BEDS][FURN]-[PRICE]-[SEQ]`
 *
 * Clearly distinguishes all 2027+ listings (`SE27R-` / `SE27S-`) from legacy
 * `SE-RNT-` / `SE-SL-` unit codes.
 */

export type UnitDealMode = 'rent' | 'sale';
export type UnitFurnishingCode = 'U' | 'S' | 'K' | 'F';
export type UnitCurrency = 'EGP' | 'USD' | 'AED';

export interface CompoundCodeEntry {
  code: string;
  canonicalName: string;
  aliases: readonly string[];
}

/**
 * Expanded Arabic + English compound dictionary.
 * Order matters: more specific names (`Mountain View iCity` -> `MVI`) appear
 * before shorter prefixes (`Mountain View` -> `MV`) to prevent substring collisions.
 */
export const SIERRA_2027_COMPOUND_DICTIONARY: readonly CompoundCodeEntry[] = [
  {
    code: 'MVI',
    canonicalName: 'Mountain View iCity',
    aliases: [
      'mountain view icity',
      'mountain view i-city',
      'mountain view i city',
      'mv icity',
      'icity',
      'i-city',
      'ماونتن فيو آي سيتي',
      'ماونتن فيو اي سيتي',
      'ماونتن فيو اى سيتى',
      'آي سيتي',
      'اي سيتي',
      'اى سيتى',
    ],
  },
  {
    code: 'MI',
    canonicalName: 'Mivida',
    aliases: ['mivida', 'ميفيدا'],
  },
  {
    code: 'MV',
    canonicalName: 'Mountain View',
    aliases: ['mountain view', 'ماونتن فيو'],
  },
  {
    code: 'HP',
    canonicalName: 'Hyde Park',
    aliases: ['hyde park', 'هايد بارك'],
  },
  {
    code: 'LV',
    canonicalName: 'Lake View',
    aliases: ['lake view', 'lakeview', 'ليك فيو', 'لايك فيو'],
  },
  {
    code: 'CFC',
    canonicalName: 'Cairo Festival City',
    aliases: [
      'cairo festival city',
      'cairo festival',
      'cfc',
      'كايرو فيستيفال سيتي',
      'كايرو فيستيفال',
      'فيستيفال سيتي',
    ],
  },
  {
    code: 'VS',
    canonicalName: 'Villette',
    aliases: ['villette', 'sodic villette', 'فيليت', 'فيليت سوديك', 'سوديك فيليت'],
  },
  {
    code: 'GC',
    canonicalName: 'Gardenia',
    aliases: ['gardenia', 'gardenia city', 'جاردينيا', 'جاردنيا', 'جاردينيا سيتي'],
  },
  {
    code: 'RH',
    canonicalName: 'Rehab',
    aliases: ['al rehab', 'el rehab', 'rehab', 'الرحاب', 'رحاب'],
  },
  {
    code: 'ES',
    canonicalName: 'El Shorouk',
    aliases: ['el shorouk', 'al shorouk', 'shorouk', 'الشروق', 'شروق'],
  },
  {
    code: 'PH',
    canonicalName: 'Palm Hills',
    aliases: ['palm hills', 'بالم هيلز'],
  },
  {
    code: 'MD',
    canonicalName: 'Madinaty',
    aliases: ['madinaty', 'مدينتي', 'مدينتى'],
  },
  {
    code: 'ET',
    canonicalName: 'Eastown',
    aliases: ['eastown', 'east town', 'ايستاون', 'إيستاون', 'ايست تاون', 'إيست تاون'],
  },
  {
    code: 'TC',
    canonicalName: 'Taj City',
    aliases: ['taj city', 'تاج سيتي', 'تاج سيتى'],
  },
  {
    code: 'SL',
    canonicalName: 'Swan Lake',
    aliases: ['swan lake', 'swanlake', 'سوان ليك'],
  },
  {
    code: 'D5',
    canonicalName: 'District 5',
    aliases: ['district 5', 'district5', 'd5', 'ديستريكت 5', 'ديستركت 5', 'ديستريكت فايف'],
  },
  {
    code: 'KD',
    canonicalName: 'Katameya Dunes',
    aliases: ['katameya dunes', 'قطامية ديونز', 'القطامية ديونز', 'كاتاميا ديونز'],
  },
  {
    code: 'SR',
    canonicalName: 'Sarai',
    aliases: ['sarai', 'سراي', 'سراى'],
  },
  {
    code: 'NC',
    canonicalName: 'North Coast',
    aliases: ['north coast', 'sahel', 'الساحل الشمالي', 'الساحل الشمالى', 'الساحل'],
  },
] as const;

const ARABIC_INDIC_MAP: Record<string, string> = {
  '٠': '0',
  '١': '1',
  '٢': '2',
  '٣': '3',
  '٤': '4',
  '٥': '5',
  '٦': '6',
  '٧': '7',
  '٨': '8',
  '٩': '9',
  '۰': '0',
  '۱': '1',
  '۲': '2',
  '۳': '3',
  '۴': '4',
  '۵': '5',
  '۶': '6',
  '۷': '7',
  '۸': '8',
  '۹': '9',
};

/** Normalize Arabic-Indic (`٠-٩`) and Persian digits (`۰-۹`) and Arabic decimal separator (`٫`) to ASCII. */
export function normalizeArabicDigits(input: string): string {
  return String(input ?? '')
    .replace(/[٠-٩۰-۹]/g, (ch) => ARABIC_INDIC_MAP[ch] ?? ch)
    .replace(/٫/g, '.')
    .replace(/٬/g, ',');
}

/** Resolve a compound name (Arabic or English) to its canonical 2027 compound code. */
export function resolveCompoundCode2027(rawCompound: string): string {
  const normalized = normalizeArabicDigits(rawCompound).trim();
  if (!normalized) return 'XX';
  const lower = normalized.toLowerCase().replace(/\s+/g, ' ');

  // Direct exact code hit (e.g., caller already passed "MVI" or "CFC")
  const upper = normalized.toUpperCase();
  if (SIERRA_2027_COMPOUND_DICTIONARY.some((entry) => entry.code === upper)) {
    return upper;
  }

  for (const entry of SIERRA_2027_COMPOUND_DICTIONARY) {
    for (const alias of entry.aliases) {
      if (lower.includes(alias.toLowerCase())) {
        return entry.code;
      }
    }
  }

  // Fallback: first 2 uppercase Latin letters
  const latinLetters = normalized.replace(/[^A-Za-z]/g, '').toUpperCase();
  if (latinLetters.length >= 2) {
    return latinLetters.slice(0, 2);
  }
  if (latinLetters.length === 1) {
    return `${latinLetters}X`;
  }
  return 'XX';
}

/**
 * Extract furnishing code in STRICT precedence order to prevent substring bugs:
 *   1. `غير مفروش` / `unfurnished` -> `U`  (MUST run before `مفروش` / `furnished`!)
 *   2. `نصف مفروش` / `semi`        -> `S`  (MUST run before `مفروش` / `furnished`!)
 *   3. `مطبخ` / `kitchen`          -> `K`
 *   4. `مفروش` / `furnished`       -> `F`
 */
export function extractFurnishingCode2027(rawText: string | null | undefined): UnitFurnishingCode {
  const text = normalizeArabicDigits(String(rawText ?? '')).trim();
  if (!text) return 'U';

  // Exact single-letter code pass-through
  const upper = text.toUpperCase();
  if (upper === 'U' || upper === 'S' || upper === 'K' || upper === 'F') {
    return upper;
  }

  const lower = text.toLowerCase();

  // 1. Unfurnished FIRST (`غير مفروش` contains `مفروش`, `unfurnished` contains `furnished`)
  if (/غير\s*مفروش|بدون\s*فرش|unfurnished|not\s+furnished/i.test(lower)) {
    return 'U';
  }

  // 2. Semi-furnished SECOND (`نصف مفروش` contains `مفروش`, `semi-furnished` contains `furnished`)
  if (/نصف\s*مفروش|نص\s*مفروش|semi[\s-]*furnished|\bsemi\b/i.test(lower)) {
    return 'S';
  }

  // 3. Kitchen appliances / cabinets THIRD
  if (/مطبخ|بالمطبخ|kitchen/i.test(lower)) {
    return 'K';
  }

  // 4. Fully furnished LAST
  if (/مفروش(?:ة|ه)?|furnished/i.test(lower)) {
    return 'F';
  }

  return 'U';
}

/**
 * Extract bedroom count token:
 *   - `استوديو` / `studio` -> `0`
 *   - `غرفتين` / `غرفتان` -> `2`
 *   - Explicit numeric field or Arabic/English bedroom regex -> digit string
 */
export function extractBedroomsToken2027(input: {
  bedrooms?: number | string | null;
  text?: string | null;
}): string {
  if (typeof input.bedrooms === 'number' && Number.isFinite(input.bedrooms) && input.bedrooms >= 0) {
    return String(Math.floor(input.bedrooms));
  }

  const combined = normalizeArabicDigits(
    [typeof input.bedrooms === 'string' ? input.bedrooms : '', input.text ?? ''].join(' ').trim(),
  );
  if (!combined) return '0';

  if (/(?:استوديو|إستوديو|ستوديو|\bstudio\b)/i.test(combined)) {
    return '0';
  }

  if (/(?:غرفتين|غرفتان|اوضتين|أوضتين)/i.test(combined)) {
    return '2';
  }

  if (/(?:غرفة\s*واحدة|غرفه\s*واحده|غرفة\s*نوم\s*واحدة|اوضة\s*واحدة|أوضة\s*واحدة)/i.test(combined)) {
    return '1';
  }

  // Numeric directly passed as string (e.g., "3")
  if (typeof input.bedrooms === 'string' && /^\s*\d{1,2}\s*$/.test(normalizeArabicDigits(input.bedrooms))) {
    return String(parseInt(normalizeArabicDigits(input.bedrooms).trim(), 10));
  }

  const beforeLabel = combined.match(/(\d{1,2})\s*(?:غرف(?:ة|ه)?|نوم|اوض(?:ة|ه)?|أوض(?:ة|ه)?|bed(?:room)?s?|br\b|bd\b)/i);
  if (beforeLabel) {
    return String(parseInt(beforeLabel[1], 10));
  }

  const afterLabel = combined.match(/(?:غرف(?:ة|ه)?(?:\s*نوم)?|bedrooms?|beds?)\s*[:=-]?\s*(\d{1,2})/i);
  if (afterLabel) {
    return String(parseInt(afterLabel[1], 10));
  }

  return '0';
}

export interface ParsedPrice2027 {
  amount: number;
  currency: UnitCurrency;
  formatted: string;
}

function formatScaledValue(value: number, suffix: 'M' | 'K'): string {
  const rounded = Math.round(value * 10) / 10;
  if (Number.isInteger(rounded)) {
    return `${rounded}${suffix}`;
  }
  return `${rounded.toFixed(1)}${suffix}`;
}

/**
 * Parse and format unit price for 2027 unit codes:
 * - Converts Arabic-Indic digits (`٠-٩`)
 * - Handles `مليون` / `ألف` / `الف` / `k` / `m`
 * - Preserves 1 decimal when non-integer (e.g. `2.5M`, NOT rounded to `3M`)
 * - Supports `EGP` (`35K`, `10M`), `USD` (`$3K`), `AED` (`45K AED`)
 */
export function parseAndFormatPrice2027(
  rawPrice: number | string | null | undefined,
  explicitCurrency?: UnitCurrency | string | null,
): ParsedPrice2027 {
  const normalized = normalizeArabicDigits(String(rawPrice ?? '')).trim();

  // 1. Detect currency
  let currency: UnitCurrency = 'EGP';
  const expCurr = String(explicitCurrency ?? '').trim().toUpperCase();
  if (expCurr === 'USD' || expCurr === 'AED' || expCurr === 'EGP') {
    currency = expCurr;
  } else if (/(\$|usd|dollar|دولار)/i.test(normalized)) {
    currency = 'USD';
  } else if (/(aed|درهم|د\.إ)/i.test(normalized)) {
    currency = 'AED';
  }

  // 2. Parse numeric amount
  let amount = 0;
  if (typeof rawPrice === 'number' && Number.isFinite(rawPrice)) {
    amount = rawPrice;
  } else if (normalized.length > 0) {
    if (/(?:مليون\s*ونصف|مليون\s*ونص)/i.test(normalized)) {
      amount = 1_500_000;
    } else if (/مليون\s*وربع/i.test(normalized)) {
      amount = 1_250_000;
    } else if (/(?:مليونين|مليونان)/i.test(normalized)) {
      amount = 2_000_000;
    } else {
      const compoundMatch = normalized.match(
        /(\d+(?:\.\d+)?)\s*(?:مليون|million|m(?![a-z]))\s*(?:و|\+)\s*(\d+(?:\.\d+)?)\s*(?:ألف|الف|الاف|ألاف|k(?![a-z]))/i,
      );
      if (compoundMatch) {
        amount = parseFloat(compoundMatch[1]) * 1_000_000 + parseFloat(compoundMatch[2]) * 1_000;
      } else {
        const millionMatch = normalized.match(/(\d[\d,]*(?:\.\d+)?)\s*(?:مليون|million|m(?![a-z]))/i);
        const thousandMatch = normalized.match(/(\d[\d,]*(?:\.\d+)?)\s*(?:ألف|الف|الاف|ألاف|thousand|k(?![a-z]))/i);
        if (millionMatch) {
          amount = parseFloat(millionMatch[1].replace(/,/g, '')) * 1_000_000;
        } else if (thousandMatch) {
          amount = parseFloat(thousandMatch[1].replace(/,/g, '')) * 1_000;
        } else {
          const numMatch = normalized.match(/\d[\d,]*(?:\.\d+)?/);
          if (numMatch) {
            amount = parseFloat(numMatch[0].replace(/,/g, ''));
          }
        }
      }
    }
  }

  if (!Number.isFinite(amount) || amount <= 0) {
    return {
      amount: 0,
      currency,
      formatted: currency === 'USD' ? '$0' : currency === 'AED' ? '0 AED' : '0',
    };
  }

  // 3. Compact magnitude token preserving 1 decimal when non-integer
  let core: string;
  if (amount >= 1_000_000) {
    core = formatScaledValue(amount / 1_000_000, 'M');
  } else if (amount >= 1_000) {
    core = formatScaledValue(amount / 1_000, 'K');
  } else {
    const rounded = Math.round(amount * 10) / 10;
    core = Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
  }

  const formatted =
    currency === 'USD' ? `$${core}` : currency === 'AED' ? `${core} AED` : core;

  return { amount, currency, formatted };
}

export function resolveDealMode2027(rawMode: string | null | undefined, fallbackText?: string | null): UnitDealMode {
  const combined = `${String(rawMode ?? '')} ${String(fallbackText ?? '')}`.toLowerCase();
  if (/(?:rent|rental|إيجار|ايجار|للإيجار|للايجار|شهري|شهريا)/i.test(combined)) {
    return 'rent';
  }
  return 'sale';
}

export interface GenerateUnitCode2027Input {
  mode?: UnitDealMode | string | null;
  compound: string;
  bedrooms?: number | string | null;
  furnishing?: string | null;
  price: number | string;
  currency?: UnitCurrency | string | null;
  /** Optional raw listing text used to extract bedrooms/furnishing/mode when structured fields are absent. */
  rawText?: string | null;
  /** Existing unit codes checked to guarantee collision-proof 2-digit serial (`01`, `02`, ...). */
  existingCodes?: readonly string[];
}

export interface GeneratedUnitCode2027 {
  code: string;
  prefix: string;
  serial: string;
  mode: UnitDealMode;
  compoundCode: string;
  bedroomsToken: string;
  furnishingCode: UnitFurnishingCode;
  price: ParsedPrice2027;
}

/**
 * Compute next collision-proof 2-digit serial (`01`, `02`, ...) for a given code prefix.
 */
export function nextUnitCodeSerial(prefix: string, existingCodes: readonly string[] = []): string {
  const normalizedPrefix = `${prefix.toUpperCase()}-`;
  let maxSerial = 0;

  for (const existing of existingCodes) {
    const upper = String(existing ?? '').trim().toUpperCase();
    if (!upper.startsWith(normalizedPrefix)) continue;
    const tail = upper.slice(normalizedPrefix.length);
    if (/^\d+$/.test(tail)) {
      const parsed = parseInt(tail, 10);
      if (Number.isFinite(parsed) && parsed > maxSerial) {
        maxSerial = parsed;
      }
    }
  }

  return String(maxSerial + 1).padStart(2, '0');
}

/**
 * Generate a Sierra Estates 2027+ unit code:
 *   `SE27R-[COMPOUND]-[BEDS][FURN]-[PRICE]-[SEQ]` (Rent)
 *   `SE27S-[COMPOUND]-[BEDS][FURN]-[PRICE]-[SEQ]` (Sale)
 */
export function generateSierra2027UnitCode(input: GenerateUnitCode2027Input): GeneratedUnitCode2027 {
  const mode = resolveDealMode2027(input.mode, input.rawText);
  const modeTag = mode === 'rent' ? 'SE27R' : 'SE27S';
  const compoundCode = resolveCompoundCode2027(input.compound);
  const bedroomsToken = extractBedroomsToken2027({
    bedrooms: input.bedrooms,
    text: input.rawText,
  });
  const furnishingCode = extractFurnishingCode2027(input.furnishing ?? input.rawText);
  const price = parseAndFormatPrice2027(input.price, input.currency);

  const prefix = `${modeTag}-${compoundCode}-${bedroomsToken}${furnishingCode}-${price.formatted}`;
  const serial = nextUnitCodeSerial(prefix, input.existingCodes);
  const code = `${prefix}-${serial}`;

  return {
    code,
    prefix,
    serial,
    mode,
    compoundCode,
    bedroomsToken,
    furnishingCode,
    price,
  };
}

export function isSierra2027UnitCode(code: string): boolean {
  return /^SE27[RS]-[A-Z0-9]+-\d+[USKF]-.+-\d{2,}$/i.test(String(code ?? '').trim());
}

export function isLegacySierraUnitCode(code: string): boolean {
  return /^SE-(?:RNT|SL)-/i.test(String(code ?? '').trim());
}
