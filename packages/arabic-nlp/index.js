'use strict';

/**
 * Deterministic Arabic/English Real Estate NLP Pre-Filter (Phase 3)
 * Classifies Rent vs. Sale, Demand vs. Supply, and Owner vs. Broker signals
 * BEFORE sending payloads to Gemini 2.5 Flash structured extraction.
 */

const ARABIC_INDIC = '٠١٢٣٤٥٦٧٨٩';
const EASTERN_ARABIC = '۰۱۲۳۴۵۶۷۸۹';

function normalizeDigits(input) {
  return String(input || '')
    .replace(/[٠-٩]/g, (d) => String(ARABIC_INDIC.indexOf(d)))
    .replace(/[۰-۹]/g, (d) => String(EASTERN_ARABIC.indexOf(d)));
}

function normalizeArabicText(input) {
  return normalizeDigits(input)
    .replace(/[\u064B-\u065F\u0670]/g, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .toLowerCase();
}

const RENT_RE = /(?:^|[\s،,.;:()\/-])(ايجار|للايجار|شهري|شهريا|سنوي|سنويا|for rent|to rent|rent|monthly lease)(?=$|[\s،,.;:()\/-])/i;
const SALE_RE = /(?:^|[\s،,.;:()\/-])(للبيع|بيع|كاش|تقسيط|مقدم|اوفر|تمليك|اجمالي|for sale|resale|cash|installments?|over)(?=$|[\s،,.;:()\/-])/i;
const DEMAND_RE = /(?:^|[\s،,.;:()\/-])(مطلوب|ابحث عن|عايز|محتاج|wanted|looking for|client request|buyer request)(?=$|[\s،,.;:()\/-])/i;
const SUPPLY_RE = /(?:^|[\s،,.;:()\/-])(معروض|متاح|مباشر|للبيع|للايجار|available|for sale|for rent|direct owner)(?=$|[\s،,.;:()\/-])/i;
const BROKER_RE = /(?:^|[\s،,.;:()\/-])(بروكر|وسيط|مكتب|شركه تسويق|عموله|نصف عموله|broker|agent|agency|commission)(?=$|[\s،,.;:()\/-])/i;
const OWNER_RE = /(?:^|[\s،,.;:()\/-])(المالك|من المالك|مباشر من المالك|بدون عموله|owner|direct owner|by owner)(?=$|[\s،,.;:()\/-])/i;

/**
 * Area in square metres.
 *
 * exportMode widens the unit tokens for WhatsApp export text, where a broker
 * writes "307m", "120 م" or "1,200 متر" and the bare m/m forms below never
 * matched. It only ever ADDS an area where the default path returns null, so
 * the live listing path is unchanged. A bare m/m is not read as an area when a
 * currency word follows it ("3.5m جنيه" is money, not 3.5 sqm).
 */
function extractAreaSqm(normalizedText, exportMode = false) {
  if (exportMode) {
    const re = /(\d{1,2}[.,]\d{3}|\d{2,5})\s*(?:متر\s*مربع|متر|م2|م²|sq\.?\s*m|sqm|m2|(?:م|m)(?![a-z\u0600-\u06FF]))/gi;
    for (const m of normalizedText.matchAll(re)) {
      const raw = m[1];
      const unit = m[0].slice(raw.length).trim().toLowerCase();
      const tail = normalizedText.slice(m.index + m[0].length, m.index + m[0].length + 12);
      const val = Number(raw.replace(/,/g, ''));
      if (!Number.isFinite(val) || val <= 0) continue;
      if (/^(?:م|m)$/.test(unit) && /^\s*(?:جنيه|ج\.?م|egp\b|le(?![a-z])|pounds?|usd\b|\$)/i.test(tail)) continue;
      return val;
    }
    return null;
  }
  const m = normalizedText.match(/(\d{2,4})\s*(?:متر|م2|م²|m2|sqm|sq\.?\s*m)/i);
  return m ? Number(m[1]) : null;
}

function extractBedrooms(normalizedText) {
  const m = normalizedText.match(/(\d)\s*(?:غرف|غرفه|نوم|bed|beds|br|bedrooms?)/i);
  return m ? Number(m[1]) : null;
}

function extractPhone(rawText) {
  const digitsText = normalizeDigits(rawText);
  const m = digitsText.match(/(?:\+?20[\s-]*)?(0?1[0125]\d[\s-]?\d{3}[\s-]?\d{4}|\b01[0125]\d{8}\b)/);
  if (!m) return null;
  let d = m[0].replace(/\D/g, '');
  if (d.startsWith('20') && d.length === 12) d = '0' + d.slice(2);
  if (!d.startsWith('0') && d.length === 10 && /^1[0125]/.test(d)) d = '0' + d;
  return /^01[0125]\d{8}$/.test(d) ? d : null;
}

const RENT_CEILING_EGP = 400_000;
const SALE_FLOOR_EGP = 500_000;

/**
 * A price has to make sense for the mode it was read in. A monthly rent above
 * the ceiling is not a rent, and a sale below the floor is not a sale: both mean
 * the mode was read wrong, so the caller is told the candidate was rejected
 * instead of being handed a number it will publish.
 */
function priceFitsMode(val, mode) {
  if (!Number.isFinite(val) || val <= 0) return false;
  if (mode === 'rent' && val > RENT_CEILING_EGP) return false;
  if (mode === 'sale' && val < SALE_FLOOR_EGP) return false;
  return true;
}

/**
 * Read a price out of normalized listing text.
 *
 * Returns { priceEgp, rejectedByMode } — rejectedByMode is true when a candidate
 * was found but the mode forbids it, which is a signal about the mode rather
 * than a price.
 *
 * The traps this has to survive, all of them seen in real messages:
 *   "40000 m"                        — a plot AREA, not forty billion pounds
 *   "apartment 70 m for rent 40000 EGP" — the area must not beat the rent
 *   "1234567890"                     — ten digits, must not truncate to nine
 */
const NUM_WORD_AR = {
  'واحد': '1', 'اتنين': '2', 'اثنين': '2', 'تلاته': '3', 'ثلاثه': '3', 'اربعه': '4',
  'خمسه': '5', 'سته': '6', 'سبعه': '7', 'تمانين': '8', 'تمانيه': '8', 'ثمانيه': '8',
  'تسعه': '9', 'عشره': '10',
  one: '1', two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7', eight: '8',
  nine: '9', ten: '10',
};
const AR_LETTER = '[\\u0600-\\u06FFa-z]';

/**
 * A price written in words ("خمسة مليون", "five million", "5 ونص مليون").
 * Rewritten into the digit + multiplier form the readers below already handle,
 * so there is still exactly one place that decides what a price is.
 */
function expandNumberWords(text) {
  const half = '0.5';
  let out = text;
  out = out.replace(new RegExp(`(?<!${AR_LETTER})(?:نص|half(?:\\s+an?)?)\\s*(?:مليون|million)(?!${AR_LETTER})`, 'gi'), `${half} مليون`);
  out = out.replace(new RegExp(`(?<!${AR_LETTER})ربع\\s*(?:مليون|million)(?!${AR_LETTER})`, 'gi'), '0.25 مليون');
  const words = Object.keys(NUM_WORD_AR).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
  const re = new RegExp(
    `(?<!${AR_LETTER})(${words})\\s*(?:و\\s*)?(نص|ربع)?\\s*(مليون|مليونين|مليونان|الف|الفين|million|thousand)(?!${AR_LETTER})`,
    'gi',
  );
  out = out.replace(re, (_m, w, frac, unit) => {
    const base = Number(NUM_WORD_AR[String(w).toLowerCase()] || NUM_WORD_AR[w]);
    if (!Number.isFinite(base)) return _m;
    const bump = frac === 'نص' ? 0.5 : frac === 'ربع' ? 0.25 : 0;
    const twice = /مليونين|مليونان|الفين/i.test(unit);
    const val = twice ? 2 + bump : base + bump;
    return `${val} ${/مليون|million/i.test(unit) ? 'مليون' : 'الف'}`;
  });
  out = out.replace(/(\d+(?:[.,]\d+)?)\s*ونص\s*(مليون|الف)/gi, (_m, n, u) => `${Number(n.replace(',', '.')) + 0.5} ${u}`);
  return out;
}

const PER_SQM_LABEL = /(?:سعر\s*ال?متر|سعر\s*متر|للمتر|لكل\s*متر|price\s*per\s*met(?:er|re)|per\s*met(?:er|re))/i;

/**
 * A rate per square metre is not a price for the unit. Reading "25000 جنيه
 * للمتر" as a 25,000 EGP unit price is exactly the wrong number to publish, so
 * the rate is returned separately and priceEgp stays null.
 */
function readPerSqmRate(text) {
  const label = text.match(PER_SQM_LABEL);
  if (!label) return null;
  const take = (chunk, last) => {
    const nums = chunk.match(/\d{2,7}(?:[.,]\d+)?/g);
    if (!nums || !nums.length) return null;
    const v = Number((last ? nums[nums.length - 1] : nums[0]).replace(/,/g, ''));
    return Number.isFinite(v) && v > 0 ? v : null;
  };
  const after = take(text.slice(label.index + label[0].length, label.index + label[0].length + 30), false);
  if (after) return after;
  return take(text.slice(Math.max(0, label.index - 30), label.index), true);
}

/**
 * Read a price out of normalized listing text.
 *
 * Returns { priceEgp, pricePerSqm, rejectedByMode } — rejectedByMode is true
 * when a candidate was found but the mode forbids it, which is a signal about
 * the mode rather than a price.
 *
 * The traps this has to survive, all of them seen in real messages:
 *   "40000 m"                        — a plot AREA, not forty billion pounds
 *   "apartment 70 m for rent 40000 EGP" — the area must not beat the rent
 *   "1234567890"                     — ten digits, must not truncate to nine
 *
 * exportMode additionally reads prices written in words and refuses to treat a
 * per-metre rate as the unit's price. It never loosens the live path.
 */
function extractPriceEgp(normalizedText, mode, exportMode = false) {
  const candidates = [];
  if (exportMode) {
    const perSqm = readPerSqmRate(normalizedText);
    if (perSqm !== null) return { priceEgp: null, pricePerSqm: perSqm, rejectedByMode: false };
    normalizedText = expandNumberWords(normalizedText);
  }

  // Unambiguous multipliers first.
  const wordMillion = normalizedText.match(/(\d+(?:[.,]\d+)?)\s*(?:مليون|million)/i);
  if (wordMillion) {
    candidates.push(Math.round(Number(wordMillion[1].replace(',', '.')) * 1_000_000));
  }

  // A bare "m" only counts as millions when it is written as a currency
  // shorthand, with a currency word right after it: "3.5m EGP", "2 m جنيه".
  // Any other bare m is an AREA ("Bua 307m", "Garden 112 m", "40000 m"), and
  // reading one as millions is how a 307 sqm twinhouse was stored at 307
  // million pounds. A message that carries no currency word at all ("Sarai
  // 80 m ... Dp 1.050.000") now yields no price from the area: the caller is
  // told there is nothing to publish instead of being handed the area as money.
  const bareM = normalizedText.match(
    /(?<![\d.,])(\d{1,4}(?:[.,]\d+)?)\s*m\.?\s*(?=جنيه|ج\.?م|egp\b|le(?![a-z])|pounds?|usd\b|\$)/i,
  );
  if (bareM) {
    candidates.push(Math.round(Number(bareM[1].replace(',', '.')) * 1_000_000));
  }

  const thousandMatch = normalizedText.match(/(\d+(?:[.,]\d+)?)\s*(?:الف|\bk\b|thousand)/i);
  if (thousandMatch) {
    candidates.push(Math.round(Number(thousandMatch[1].replace(',', '.')) * 1_000));
  }

  // Plain figures: grouped (1,250,000) or bare. Bounded on both sides so a ten
  // digit price is read whole instead of being cut to nine.
  const numMatch = normalizedText.match(/(?<![\d.,])(\d{1,3}(?:,\d{3})+|\d{5,12})(?![\d])/i);
  if (numMatch) {
    const val = Number(numMatch[1].replace(/,/g, ''));
    if (Number.isFinite(val) && val > 0) candidates.push(val);
  }

  let rejectedByMode = false;
  for (const val of candidates) {
    if (priceFitsMode(val, mode)) return { priceEgp: val, pricePerSqm: null, rejectedByMode: false };
    rejectedByMode = true;
  }
  return { priceEgp: null, pricePerSqm: null, rejectedByMode };
}

/**
 * Deterministically classify an Arabic/English listing message and score confidence.
 */
function preFilterArabicListing(rawText, options = {}) {
  const exportMode = Boolean(options && options.exportMode);
  const norm = normalizeArabicText(rawText);
  const hasRent = RENT_RE.test(norm);
  const hasSale = SALE_RE.test(norm);
  const hasDemand = DEMAND_RE.test(norm);
  const hasSupply = SUPPLY_RE.test(norm);
  const hasBroker = BROKER_RE.test(norm);
  const hasOwner = OWNER_RE.test(norm);

  let mode = null;
  let modeConflict = false;
  if (hasRent && !hasSale) {
    mode = 'rent';
  } else if (hasSale && !hasRent) {
    mode = 'sale';
  } else if (hasRent && hasSale) {
    modeConflict = true;
    // Heuristic tie-breaker: monthly/rent ceiling cues vs cash/installment cues
    if (/شهري|شهريا|للايجار/.test(norm) && !/كاش|اوفر|تقسيط/.test(norm)) {
      mode = 'rent';
    } else if (/كاش|تقسيط|مقدم|اوفر/.test(norm) && !/شهري/.test(norm)) {
      mode = 'sale';
    }
  }

  let intent = 'supply';
  if (hasDemand && !hasSupply) {
    intent = 'demand';
  } else if (hasDemand && hasSupply) {
    intent = /^مطلوب/i.test(norm.trim()) ? 'demand' : 'supply';
  }

  const advertiserRole = hasBroker ? 'broker' : hasOwner ? 'owner' : 'unknown';
  const areaSqm = extractAreaSqm(norm, exportMode);
  const bedrooms = extractBedrooms(norm);
  const phone = extractPhone(rawText);
  const { priceEgp, pricePerSqm, rejectedByMode } = extractPriceEgp(norm, mode, exportMode);

  // A candidate the mode forbids means the mode itself is suspect: a "rent" of
  // 1.3 million is a sale price read under a rent label. The price is dropped
  // and the listing is flagged for confirmation rather than published.
  if (rejectedByMode) {
    modeConflict = true;
  }

  let confidence = 0.25;
  if (mode && !modeConflict) confidence += 0.35;
  else if (modeConflict) confidence -= 0.1;
  if (priceEgp) confidence += 0.15;
  if (areaSqm) confidence += 0.1;
  if (bedrooms) confidence += 0.05;
  if (phone) confidence += 0.1;
  if (hasOwner || hasBroker) confidence += 0.05;

  confidence = Math.max(0, Math.min(0.99, Number(confidence.toFixed(2))));

  const needsModeConfirmation = !mode || modeConflict || confidence < 0.85;

  return {
    mode,
    modeConflict,
    intent,
    advertiserRole,
    areaSqm,
    bedrooms,
    phone,
    priceEgp,
    pricePerSqm: pricePerSqm ?? null,
    confidence,
    needsModeConfirmation,
    autoPublishEligible: Boolean(mode && !modeConflict && intent === 'supply' && confidence >= 0.85),
    signals: {
      hasRent,
      hasSale,
      hasDemand,
      hasSupply,
      hasBroker,
      hasOwner,
    },
  };
}

module.exports = {
  normalizeDigits,
  normalizeArabicText,
  preFilterArabicListing,
  extractAreaSqm,
  extractPriceEgp,
  expandNumberWords,
};
