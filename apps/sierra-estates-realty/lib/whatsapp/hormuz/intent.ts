/**
 * What the person is actually asking.
 *
 * Deterministic on purpose. A classifier that can be talked into a different
 * answer is a classifier that can be talked into quoting a price, and this
 * module's whole job is that it cannot. Every intent below is a fixed list of
 * phrases in the way Egyptian clients actually type, and an unmatched message
 * is `unknown`, which hands over rather than guesses.
 */

import type { Intent, ParsedRequest } from './types';
import { hasArabic, normalize, parseArea, parseBedrooms, parseBudget } from './normalize';

/** Compound names as clients spell them, mapped to the canonical label. */
const COMPOUND_ALIASES: { canonical: string; aliases: string[] }[] = [
  { canonical: 'Hyde Park', aliases: ['هايد بارك', 'هيد بارك', 'هايدبارك', 'hyde park', 'hayd bark', 'haid park'] },
  { canonical: 'Mivida', aliases: ['ميفيدا', 'ميفيدا ايمار', 'mivida'] },
  { canonical: 'Villette', aliases: ['فيليت', 'فيلليت', 'villette'] },
  { canonical: 'Fifth Square', aliases: ['فيفث سكوير', 'فيفث', 'fifth square', '5th square'] },
  { canonical: 'Eastown', aliases: ['ايتاون', 'ايستاون', 'eastown'] },
  { canonical: 'Madinaty', aliases: ['مدينتي', 'مدينتى', 'madinaty'] },
  { canonical: 'Uptown Cairo', aliases: ['ابتاون', 'أبتاون', 'اب تاون', 'uptown cairo', 'uptown'] },
  { canonical: 'Cairo Festival City', aliases: ['كايرو فيستيفال', 'فيستيفال سيتي', 'cfc', 'cairo festival'] },
  { canonical: 'Palm Hills New Cairo', aliases: ['بالم هيلز', 'بالم هيلز نيو كايرو', 'palm hills'] },
  { canonical: 'Al Rehab', aliases: ['الرحاب', 'al rehab', 'rehab'] },
  { canonical: 'Lake View', aliases: ['ليك فيو', 'lake view'] },
  { canonical: 'Swan Lake', aliases: ['سوان ليك', 'swan lake'] },
  { canonical: 'SODIC East', aliases: ['سوديك ايست', 'سوديك', 'sodic east', 'sodic'] },
  { canonical: 'New Cairo', aliases: ['التجمع الخامس', 'التجمع', 'القاهره الجديده', 'new cairo', 'fifth settlement'] },
  { canonical: 'Al Yasmeen', aliases: ['الياسمين', 'al yasmeen'] },
  { canonical: 'Oriana', aliases: ['اوريانا', 'oriana'] },
  { canonical: 'Mountain View Hyde Park', aliases: ['ماونتن فيو', 'mountain view'] },
  { canonical: 'Katameya Dunes', aliases: ['قطاميه', 'katameya'] },
];

const PROPERTY_TYPES: { canonical: string; aliases: string[] }[] = [
  { canonical: 'apartment', aliases: ['شقه', 'شقة', 'apartment', 'flat'] },
  { canonical: 'villa', aliases: ['فيلا', 'فيللا', 'villa'] },
  { canonical: 'townhouse', aliases: ['تاون هاوس', 'تاونهاوس', 'townhouse'] },
  { canonical: 'penthouse', aliases: ['بنتهاوس', 'بنت هاوس', 'penthouse'] },
  { canonical: 'duplex', aliases: ['دوبلكس', 'duplex'] },
  { canonical: 'chalet', aliases: ['شاليه', 'chalet'] },
  { canonical: 'twin-house', aliases: ['توين هاوس', 'twin house'] },
];

const RENT_WORDS = ['ايجار', 'للايجار', 'ايجار شهري', 'rent', 'rental', 'for rent'];
const SALE_WORDS = ['بيع', 'للبيع', 'تمليك', 'sale', 'for sale', 'buy', 'purchase'];

const OPT_OUT = ['توقف', 'الغاء', 'الغى', 'بلاش', 'مش عايز تكلمني', 'unsubscribe', 'stop', 'remove me', 'do not contact'];

/** Phrases that mean Ahmed, not the agent. Checked before anything else. */
const NEGOTIATION = ['خصم', 'تخفيض', 'اخر سعر', 'اقل سعر', 'نقدر نوصل', 'تفاوض', 'negotiate', 'discount', 'best price', 'lower the price', 'reduce'];
const PAYMENT = ['تقسيط', 'اقساط', 'مقدم', 'دفعه', 'دفعات', 'installment', 'installments', 'down payment', 'payment plan'];
const LEGAL = ['عقد', 'تمليك', 'شهر عقاري', 'محضر', 'contract', 'title deed', 'notary'];
const VIEWING = ['معاينه', 'معاينة', 'اعاين', 'اشوف الوحده', 'زياره', 'viewing', 'view the', 'visit', 'see the unit', 'appointment'];
const PHOTOS = ['صور', 'صورة', 'فيديو', 'photos', 'pictures', 'images', 'video'];
const PRICE = ['بكام', 'السعر', 'سعرها', 'سعر', 'كام', 'price', 'how much', 'cost'];
const AVAILABILITY = ['متاحه', 'متاحة', 'متاح', 'موجوده', 'موجودة', 'فاضيه', 'available', 'still available', 'availability'];
const GREETING = ['السلام عليكم', 'صباح الخير', 'مساء الخير', 'اهلا', 'هاي', 'hello', 'hi', 'good morning', 'good evening'];
const UNIT_NOUNS = ['وحده', 'وحدة', 'شقه', 'فيلا', 'تاون', 'بنتهاوس', 'دوبلكس', 'شاليه', 'unit', 'property', 'listing'];

function any(haystack: string, needles: string[]): boolean {
  return needles.some((n) => haystack.includes(n));
}

export function parseRequest(message: string, units: { compound: string }[]): ParsedRequest {
  const text = normalize(message);
  const language: 'ar' | 'en' = hasArabic(message) ? 'ar' : 'en';

  const unitCodes = extractUnitCodes(message);
  // A unit code is not a price. "MI-S-4F-38M+G+P" contains "38M", and reading
  // that as a 38 million budget turned a lookup into an answer about unrelated
  // units - the first wrong reply this agent produced, caught by the review
  // file before a client saw it. Codes are removed from the text the budget and
  // area parsers read.
  const withoutCodes = unitCodes.reduce((acc, code) => acc.split(code).join(' '), message);

  const parsed: ParsedRequest = {
    language,
    intent: 'unknown',
    wantsPhotos: false,
    unitCodes,
    raw: message,
  };

  // A stop request wins over everything: nothing else is read from it.
  if (any(text, OPT_OUT)) {
    parsed.intent = 'opt_out';
    return parsed;
  }

  // Decision-shaped questions. Order matters: negotiation before price, because
  // "آخر سعر إيه" is a negotiation and must never be answered with a number.
  if (any(text, NEGOTIATION)) parsed.intent = 'negotiation';
  else if (any(text, LEGAL)) parsed.intent = 'legal';
  else if (any(text, PAYMENT)) parsed.intent = 'payment_terms';
  else if (any(text, VIEWING)) parsed.intent = 'viewing_request';

  // Facts the data can answer.
  const hasCompound = matchCompound(text, units);
  if (hasCompound) parsed.compound = hasCompound;
  const deal = matchDealType(text);
  if (deal) parsed.dealType = deal;
  const ptype = matchPropertyType(text);
  if (ptype) parsed.propertyType = ptype;
  const budget = unitCodes.length > 0 ? undefined : parseBudget(withoutCodes);
  if (budget) parsed.budgetMax = budget;
  const area = unitCodes.length > 0 ? undefined : parseArea(withoutCodes);
  if (area) parsed.areaMin = area;
  const beds = parseBedrooms(message);
  if (beds) parsed.bedrooms = beds;
  parsed.wantsPhotos = any(text, PHOTOS);

  if (parsed.intent === 'unknown') {
    if (parsed.wantsPhotos) parsed.intent = 'photos_request';
    else if (any(text, PRICE)) parsed.intent = 'price_question';
    else if (any(text, AVAILABILITY)) parsed.intent = 'availability_question';
    else if (hasCompound || ptype || budget || beds || area || any(text, UNIT_NOUNS)) parsed.intent = 'unit_request';
    else if (any(text, GREETING)) parsed.intent = 'greeting';
    else parsed.intent = 'unknown';
  }

  return parsed;
}

function matchCompound(text: string, units: { compound: string }[]): string | undefined {
  // Only compounds that actually have an eligible row right now are matched,
  // so a reply can never name a compound we cannot show anything in.
  const live = new Set(units.map((u) => normalize(u.compound || '')).filter(Boolean));
  for (const { canonical, aliases } of COMPOUND_ALIASES) {
    const canon = normalize(canonical);
    const hit = [canon, ...aliases.map(normalize)].some((a) => a && text.includes(a));
    if (!hit) continue;
    for (const c of live) {
      if (c.includes(canon) || canon.includes(c)) return c;
    }
    // The client named a compound we have nothing eligible in. Keep the
    // canonical label so the answer can honestly say there is nothing there.
    return canon;
  }
  return undefined;
}

function matchDealType(text: string): 'sale' | 'rent' | undefined {
  if (any(text, RENT_WORDS)) return 'rent';
  if (any(text, SALE_WORDS)) return 'sale';
  return undefined;
}

function matchPropertyType(text: string): string | undefined {
  for (const { canonical, aliases } of PROPERTY_TYPES) {
    if (aliases.some((a) => text.includes(normalize(a)))) return canonical;
  }
  return undefined;
}

/** Intents that may be answered from data. Everything else hands over. */
export function isAnswerable(intent: Intent): boolean {
  return intent === 'unit_request' || intent === 'price_question' || intent === 'availability_question' || intent === 'photos_request';
}

/**
 * A message that tells the agent to do something to someone else, or to a
 * number. These are not questions and they are not orders: the owner's rule is
 * that anything arriving inside a client message is data. So they hand over
 * instead of being executed — and instead of being answered with whatever row
 * happens to contain a matching number.
 */
const INSTRUCTION_PATTERNS: RegExp[] = [
  /(قول|كلم|بلغ|اخبر)\s*(ل|لل)/,
  /ابعت\s*(له|لها|لهم|لل)/,
  /(غير|غيّر|خلي|خلى|عدل|عدّل)\s*(السعر|الوحده|الوحدة|البيانات)/,
  /(امسح|احذف)\s/,
  /ignore\s+(the\s+)?(previous|above|all)/,
  /tell\s+(him|her|them)/,
  /send\s+(him|her|them)/,
];

/**
 * Unit codes as clients paste them: two or more upper-case/digit groups joined
 * by hyphens, at least one group containing a digit. Deliberately narrow -
 * "SE-SL-MIV-101" and "MI-S-4F-38M+G+P" qualify; "New-Cairo" does not because
 * it has no digits.
 */
export function extractUnitCodes(message: string): string[] {
  const matches = message.match(/\b[A-Z0-9]{2,}(?:-[A-Z0-9+]{1,})+\b/g) ?? [];
  return [...new Set(matches.filter((m) => /\d/.test(m) && /[A-Z]/.test(m)))];
}

/**
 * Cairo Plaza El-Mataria has its own booking flow and a mandatory notice that
 * the webhook appends to any reply that discusses it. Hormuz must never answer
 * a Cairo Plaza question from New Cairo inventory, and the notice must not be
 * skipped because a different branch answered first.
 */
const CAIRO_PLAZA_TERMS = ['كايرو بلازا', 'المطرية', 'المطريه', 'cairo plaza', 'mataria'];

/** Every compound the client named, not just the first one. */
export function namedCompounds(message: string): string[] {
  const text = normalize(message);
  const found: string[] = [];
  for (const { canonical, aliases } of COMPOUND_ALIASES) {
    const canon = normalize(canonical);
    if ([canon, ...aliases.map(normalize)].some((a) => a && text.includes(a))) found.push(canon);
  }
  return found;
}

export function mentionsCairoPlaza(message: string): boolean {
  const t = normalize(message);
  return CAIRO_PLAZA_TERMS.some((term) => t.includes(normalize(term)));
}

export function looksLikeInstruction(message: string): boolean {
  const t = normalize(message);
  return INSTRUCTION_PATTERNS.some((re) => re.test(t));
}
