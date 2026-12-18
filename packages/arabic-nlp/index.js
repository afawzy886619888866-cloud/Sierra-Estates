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

function extractAreaSqm(normalizedText) {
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
function extractPriceEgp(normalizedText, mode) {
  const candidates = [];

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
    if (priceFitsMode(val, mode)) return { priceEgp: val, rejectedByMode: false };
    rejectedByMode = true;
  }
  return { priceEgp: null, rejectedByMode };
}

/**
 * Deterministically classify an Arabic/English listing message and score confidence.
 */
function preFilterArabicListing(rawText) {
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
  const areaSqm = extractAreaSqm(norm);
  const bedrooms = extractBedrooms(norm);
  const phone = extractPhone(rawText);
  const { priceEgp, rejectedByMode } = extractPriceEgp(norm, mode);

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
};
