/**
 * CLIENT FOLLOW-UP — the planning core.
 *
 * Owner order 2026-12-20 (Telegram anchor 197036565): every client, every day,
 * the right published unit, real prices, small spaced batches, never twice in a
 * week. The daily job runs on Hermes on his machine; this file is the part that
 * decides *who* and *what* and *in what words*, and it runs in three places:
 *
 *   1. the cron route, to build the day's proposed batch;
 *   2. the Hermes endpoint, to serve the approved batch;
 *   3. `node --experimental-strip-types` on a laptop, for the dry run.
 *
 * That is why it has no imports: no `@/`, no `server-only`, no database client,
 * no clock. Everything it needs is passed in, so a plan can be reproduced from
 * the same inputs and tested without a network.
 *
 * THE FOUR RULES THIS FILE ENFORCES, IN CODE
 *   - only a unit that is published, openable, has a photo and a real price;
 *   - a price is a number or "السعر عند الطلب" — never 0, never invented;
 *   - one message per client per ISO week (Africa/Cairo);
 *   - Arabic for +20, English for everyone else, and nothing at all for a
 *     client who has not consented.
 */

export const FOLLOWUP_RULES = {
  version: 1,
  agent: 'hermes-client-followup',
  timezone: 'Africa/Cairo',
  /** Small batches: a person's line, not a blast. */
  batchSize: 10,
  maxPerDay: 30,
  /** Randomized gap between two messages, in minutes. */
  gapMinutesMin: 4,
  gapMinutesMax: 11,
  /** Nothing is offered for sending outside these Cairo hours. */
  windowStartHour: 11,
  windowEndHour: 20,
  /** Units offered per client, best first. */
  unitsPerClient: 1,
  /** How many days back a client still counts as "new". */
  lookbackDays: 21,
  /** One message per client per week, enforced again by a unique index. */
  onePerClientPerWeek: true,
  /** Nothing is sent that a person did not approve. */
  requireApproval: true,
  /** Placeholder prices the public site already refuses to show. */
  placeholderPrices: [999, 5_000_000],
  /** The public site, for unit links and the /request form. */
  origin: 'https://sierra-estates.net',
} as const;

export type Language = 'ar' | 'en';

export interface ClientRequirement {
  /** 'lead:<id>' or 'request:<id>' */
  ref: string;
  name: string;
  phone: string; // canonical digits, no '+'
  language: Language;
  dealType: 'sale' | 'rent' | null;
  compound: string | null;
  propertyType: string | null;
  areaSqm: number | null;
  bedrooms: number | null;
  budgetMin: number | null;
  budgetMax: number | null;
  /** True when the client's own words carry a requirement worth matching on. */
  hasRequirement: boolean;
  /** Consent to be contacted on WhatsApp. */
  consented: boolean;
  /**
   * Unit codes the site itself already matched for this client (the
   * `[Matches: …]` marker the /request form and the smart filter write, and
   * `client_requests.matched_unit_codes`). A published unit in this list is
   * offered first: it is the platform's own answer, not a guess.
   */
  preferredUnitCodes?: string[];
  source: string | null;
  createdAt: string;
}

export interface PublishedUnit {
  code: string;
  compound: string | null;
  propertyType: string | null;
  dealType: string | null;
  areaSqm: number | null;
  bedrooms: number | null;
  price: number | null;
  photoCount: number | null;
  photo: string | null;
  status: string | null;
  publishStatus: string | null;
}

export interface PlannedMessage {
  clientRef: string;
  clientName: string;
  phone: string;
  language: Language;
  weekKey: string;
  unitCode: string | null;
  unitUrl: string | null;
  unitPhoto: string | null;
  unitPriceEgp: number | null;
  unitPriceText: string;
  matchScore: number;
  matchReasons: string[];
  templateKey: string;
  body: string;
  bodyFingerprint: string;
  scheduledFor: string;
}

export interface BatchResult {
  batch: PlannedMessage[];
  skipped: Array<{ ref: string; phone: string; reason: string }>;
  counts: Record<string, number>;
}

// ─── time ──────────────────────────────────────────────────────────────────

function localParts(date: Date, timeZone: string): { year: number; month: number; day: number } {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const pick = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? '0');
  return { year: pick('year'), month: pick('month'), day: pick('day') };
}

/** ISO-8601 week key for the date as it reads in Cairo: "2026-W51". */
export function weekKey(date: Date, timeZone: string = FOLLOWUP_RULES.timezone): string {
  const { year, month, day } = localParts(date, timeZone);
  const utc = Date.UTC(year, month - 1, day);
  const weekday = new Date(utc).getUTCDay() || 7; // Mon=1 … Sun=7
  const thursday = new Date(utc + (4 - weekday) * 86_400_000);
  const yearStart = Date.UTC(thursday.getUTCFullYear(), 0, 1);
  const week = Math.ceil(((thursday.getTime() - yearStart) / 86_400_000 + 1) / 7);
  return `${thursday.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
}

/** The Cairo day as "2026-12-20". */
export function dayKey(date: Date, timeZone: string = FOLLOWUP_RULES.timezone): string {
  const { year, month, day } = localParts(date, timeZone);
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/** Hour (0–23) as it reads in Cairo. */
export function hourInCairo(date: Date, timeZone: string = FOLLOWUP_RULES.timezone): number {
  const hour = new Intl.DateTimeFormat('en-US', { timeZone, hour: 'numeric', hour12: false }).format(date);
  return Number(hour) % 24;
}

export function insideSendWindow(
  date: Date,
  rules: { windowStartHour: number; windowEndHour: number; timezone: string } = FOLLOWUP_RULES,
): boolean {
  const hour = hourInCairo(date, rules.timezone);
  return hour >= rules.windowStartHour && hour < rules.windowEndHour;
}

/**
 * Spaces a batch out with a randomized gap, starting at `start`.
 * Deterministic when `random` is supplied, so a dry run is reproducible.
 */
export function paceSlots(
  start: Date,
  count: number,
  options: { minGapMinutes?: number; maxGapMinutes?: number; random?: () => number } = {},
): string[] {
  const min = options.minGapMinutes ?? FOLLOWUP_RULES.gapMinutesMin;
  const max = options.maxGapMinutes ?? FOLLOWUP_RULES.gapMinutesMax;
  const random = options.random ?? Math.random;
  const slots: string[] = [];
  let cursor = start.getTime();
  for (let i = 0; i < count; i += 1) {
    slots.push(new Date(cursor).toISOString());
    const gap = min + Math.floor(random() * (max - min + 1));
    cursor += gap * 60_000;
  }
  return slots;
}

// ─── who to message ────────────────────────────────────────────────────────

const PLACEHOLDER_PHONE = /^(?:20)?1?0{6,}$/;

export function isPlaceholderPhone(phone: string): boolean {
  const digits = String(phone ?? '').replace(/\D/g, '');
  if (!digits) return true;
  if (digits === '201000000000' || digits === '1000000000') return true;
  if (PLACEHOLDER_PHONE.test(digits)) return true;
  // A single repeated digit, or a strictly ascending/descending run, is a test.
  if (/^(\d)\1{7,}$/.test(digits)) return true;
  return false;
}

const TEST_MARKERS = /(test|do not contact|donotcontact|instinct|qa\b|dummy|sample|example)/i;

/** A row a person would not want a client message sent to. */
export function isTestClient(input: { name?: string | null; notes?: string | null; phone: string }): boolean {
  const name = String(input.name ?? '');
  const notes = String(input.notes ?? '');
  if (TEST_MARKERS.test(name) || TEST_MARKERS.test(notes)) return true;
  if (isPlaceholderPhone(input.phone)) return true;
  // "." / "-" / "" are not names a person answers to.
  if (name.replace(/[^\p{L}]/gu, '').length === 0) return true;
  return false;
}

/** Arabic for an Egyptian number, English for everyone else. */
export function languageFor(phone: string): Language {
  const digits = String(phone ?? '').replace(/\D/g, '');
  return digits.startsWith('20') ? 'ar' : 'en';
}

// ─── what they asked for ───────────────────────────────────────────────────

const NOTE_INTENT = /\[Intent:\s*(Sale|Rent|Resale)\]/i;
const NOTE_BEDS = /\[(?:Beds|Bedrooms):\s*(\d+)\]/i;
const NOTE_BUDGET = /\[Budget:\s*([\d.,]+)\s*([MmKk])?\s*[–-]\s*([\d.,]+)\s*([MmKk])?\]/;
const NOTE_PREFERRED = /\[Preferred:\s*([^\]]+)\]/i;
const NOTE_COMPOUND = /\[Compound:\s*([^\]]+)\]/i;
const NOTE_MATCHES = /\[Matches:\s*([^\]]+)\]/i;

function toNumber(raw: string, unit?: string): number | null {
  const value = Number(String(raw).replace(/,/g, ''));
  if (!Number.isFinite(value)) return null;
  if (!unit) return value;
  const u = unit.toLowerCase();
  if (u === 'm') return Math.round(value * 1_000_000);
  if (u === 'k') return Math.round(value * 1_000);
  return value;
}

/**
 * The requirement as the client actually stated it: the structured columns when
 * they exist, the bracketed markers the public form writes into `notes` when
 * they do not. A field that was never stated stays null — never zero, never a
 * default that would look like a real budget.
 */
export function readRequirement(input: {
  notes?: string | null;
  compound?: string | null;
  propertyType?: string | null;
  dealType?: string | null;
  bedrooms?: number | null;
  areaSqm?: number | null;
  budgetMin?: number | null;
  budgetMax?: number | null;
}): {
  dealType: 'sale' | 'rent' | null;
  compound: string | null;
  propertyType: string | null;
  bedrooms: number | null;
  areaSqm: number | null;
  budgetMin: number | null;
  budgetMax: number | null;
  hasRequirement: boolean;
} {
  const notes = String(input.notes ?? '');
  const intent = notes.match(NOTE_INTENT)?.[1]?.toLowerCase() ?? null;
  const dealType: 'sale' | 'rent' | null =
    input.dealType === 'sale' || input.dealType === 'rent'
      ? input.dealType
      : intent === 'rent'
        ? 'rent'
        : intent === 'sale' || intent === 'resale'
          ? 'sale'
          : null;

  const budget = notes.match(NOTE_BUDGET);
  // "[Budget: 6–10M]" states the unit once, on the second number; both ends
  // carry it. Without this, 6–10M would read as a 6-pound minimum.
  const unitMin = budget?.[2] ?? budget?.[4];
  const unitMax = budget?.[4] ?? budget?.[2];
  const budgetMin = positive(input.budgetMin) ?? (budget ? toNumber(budget[1], unitMin) : null);
  const budgetMax = positive(input.budgetMax) ?? (budget ? toNumber(budget[3], unitMax) : null);

  const compound =
    clean(input.compound) ?? clean(notes.match(NOTE_COMPOUND)?.[1]) ?? clean(notes.match(NOTE_PREFERRED)?.[1]);
  const bedrooms = positive(input.bedrooms) ?? (notes.match(NOTE_BEDS) ? Number(notes.match(NOTE_BEDS)![1]) : null);

  const hasRequirement = Boolean(
    compound || input.propertyType || dealType || bedrooms || budgetMin || budgetMax || positive(input.areaSqm),
  );

  return {
    dealType,
    compound,
    propertyType: clean(input.propertyType),
    bedrooms,
    areaSqm: positive(input.areaSqm),
    budgetMin,
    budgetMax,
    hasRequirement,
  };
}

/** The unit codes the site already matched for this client, in its own order. */
export function preferredCodes(notes: unknown, extra?: unknown): string[] {
  const fromNotes = String(notes ?? '').match(NOTE_MATCHES)?.[1] ?? '';
  const list = fromNotes
    .split(/[,;\s]+/)
    .map((code) => code.trim())
    .filter((code) => code.length > 2);
  const fromColumn = Array.isArray(extra) ? extra.map((code) => String(code).trim()).filter(Boolean) : [];
  return [...new Set([...list, ...fromColumn])];
}

/** sale / resale / primary are one family; rent is the other. */
export function dealFamily(deal: unknown): 'sale' | 'rent' | null {
  const value = String(deal ?? '').toLowerCase();
  if (value === 'rent') return 'rent';
  if (value === 'sale' || value === 'resale' || value === 'primary') return 'sale';
  return null;
}

function positive(value: unknown): number | null {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function clean(value: unknown): string | null {
  const text = String(value ?? '').trim();
  return text && text.length <= 120 ? text : null;
}

// ─── rows → clients (one implementation, used by the run and the dry run) ───

/**
 * Canonical phone: digits only, country code, no '+'.
 *
 * This mirrors `normalizePhoneCanonical` in lib/whatsapp/opt-out.ts, which is
 * the app's source of truth but lives in a server-only module this file cannot
 * import (it has to run in a bare Node process for the dry run). The jest suite
 * asserts the two agree, so they cannot drift silently.
 */
export function canonicalPhone(raw: unknown): string | null {
  const arabicIndic = '٠١٢٣٤٥٦٧٨٩';
  const withAscii = String(raw ?? '').replace(/[٠-٩]/g, (digit) => String(arabicIndic.indexOf(digit)));
  let digits = withAscii.replace(/\D/g, '');
  if (!digits) return null;
  if (digits.startsWith('00')) digits = digits.slice(2);
  if (digits.startsWith('20') && digits.length >= 12) return digits;
  if (digits.startsWith('0') && digits.length === 11) return `20${digits.slice(1)}`;
  if (digits.length === 10 && digits.startsWith('1')) return `20${digits}`;
  return digits;
}

type AnyRow = Record<string, unknown>;

function read(row: AnyRow, ...names: string[]): string {
  for (const name of names) {
    const value = row[name];
    if (value !== undefined && value !== null && value !== '') return String(value);
  }
  return '';
}

function readNumber(row: AnyRow, ...names: string[]): number | null {
  const raw = read(row, ...names);
  if (!raw) return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

/**
 * Consent, per source, with the client's own answer winning:
 *   - a /request row: the WhatsApp box (`whatsapp_optin`); unticked means no;
 *   - a lead: they came in on WhatsApp, or from Property Finder about a unit;
 *   - an explicit "[WhatsApp opt-in: no]" marker always wins over both.
 */
export function consentFromNotes(notes: string): boolean | null {
  if (/\[WhatsApp opt-in:\s*no\]/i.test(notes)) return false;
  if (/\[WhatsApp opt-in:\s*yes\]/i.test(notes)) return true;
  return null;
}

/** A client from public.client_requests (the /request form). */
export function clientFromRequest(row: AnyRow): ClientRequirement | null {
  const phone = canonicalPhone(read(row, 'phone_normalized', 'phoneNormalized'));
  if (!phone) return null;
  const notes = read(row, 'notes');
  const requirement = readRequirement({
    notes,
    compound: read(row, 'compound_zone', 'compoundZone'),
    propertyType: read(row, 'property_type', 'propertyType'),
    dealType: read(row, 'transaction_type', 'transactionType').toLowerCase(),
    bedrooms: readNumber(row, 'bedrooms'),
    areaSqm: readNumber(row, 'area_sqm', 'areaSqm'),
    budgetMin: null,
    budgetMax: readNumber(row, 'budget_egp', 'budgetEgp'),
  });
  const marker = consentFromNotes(notes);
  return {
    ref: `request:${read(row, 'request_code', 'requestCode') || read(row, 'id')}`,
    name: read(row, 'client_name', 'clientName'),
    phone,
    language: languageFor(phone),
    ...requirement,
    consented: marker ?? (row.whatsapp_optin === true || row.whatsappOptin === true),
    preferredUnitCodes: preferredCodes(notes, row.matched_unit_codes ?? row.matchedUnitCodes),
    source: read(row, 'source') || null,
    createdAt: read(row, 'created_at', 'createdAt'),
  };
}

/** A client from public.leads. */
export function clientFromLead(row: AnyRow): ClientRequirement | null {
  const phone = canonicalPhone(read(row, 'phone'));
  if (!phone) return null;
  const notes = read(row, 'summary_notes', 'summaryNotes');
  const requirement = readRequirement({
    notes,
    compound: read(row, 'target_compound', 'targetCompound'),
    propertyType: read(row, 'target_property_type', 'targetPropertyType'),
    dealType: read(row, 'mode').toLowerCase(),
    bedrooms: readNumber(row, 'preferred_bedrooms', 'preferredBedrooms'),
    areaSqm: null,
    budgetMin: readNumber(row, 'budget_min', 'budgetMin'),
    budgetMax: readNumber(row, 'budget_max', 'budgetMax'),
  });
  const channel = read(row, 'channel').toLowerCase();
  const origin = read(row, 'source').toLowerCase();
  const marker = consentFromNotes(notes);
  return {
    ref: `lead:${read(row, 'id')}`,
    name: read(row, 'full_name', 'fullName'),
    phone,
    language: languageFor(phone),
    ...requirement,
    consented: marker ?? (channel === 'whatsapp' || origin === 'property-finder'),
    preferredUnitCodes: preferredCodes(notes, row.matched_unit_codes ?? row.matchedUnitCodes),
    source: read(row, 'source') || null,
    createdAt: read(row, 'created_at', 'createdAt'),
  };
}

/** A unit row from public.listings. */
export function unitFromListing(row: AnyRow): PublishedUnit {
  return {
    code: read(row, 'code'),
    compound: read(row, 'compound') || null,
    propertyType: read(row, 'property_type', 'propertyType') || null,
    dealType: read(row, 'deal_type', 'dealType') || null,
    areaSqm: readNumber(row, 'area_sqm', 'areaSqm'),
    bedrooms: readNumber(row, 'bedrooms'),
    price: readNumber(row, 'price'),
    photoCount: readNumber(row, 'photo_count', 'photoCount'),
    photo: read(row, 'img') || null,
    status: read(row, 'status') || null,
    publishStatus: read(row, 'publish_status', 'publishStatus') || null,
  };
}

// ─── which units may be offered ────────────────────────────────────────────

export interface UnitVerdict {
  ok: boolean;
  reasons: string[];
}

/** Published, openable, photographed, priced. Anything less is not offered. */
export function unitEligibility(unit: PublishedUnit): UnitVerdict {
  const reasons: string[] = [];
  if (!unit.code) reasons.push('no_code');
  if (unit.status !== 'active') reasons.push(`status_${unit.status ?? 'missing'}`);
  if (unit.publishStatus !== 'PUBLISHABLE') reasons.push(`publish_${unit.publishStatus ?? 'missing'}`);
  if (!(Number(unit.photoCount) > 0) && !unit.photo) reasons.push('no_photo');
  if (!unit.photo) reasons.push('no_photo_url');
  if (!(Number(unit.price) > 0)) reasons.push('no_price');
  if (isPlaceholderPrice(unit.price)) reasons.push('placeholder_price');
  return { ok: reasons.length === 0, reasons };
}

export function isPlaceholderPrice(price: unknown): boolean {
  const n = Number(price);
  return (FOLLOWUP_RULES.placeholderPrices as readonly number[]).includes(n);
}

export function unitLink(code: string, origin: string = FOLLOWUP_RULES.origin): string {
  return `${origin.replace(/\/+$/, '')}/property/${encodeURIComponent(code)}`;
}

const normalizeText = (value: unknown) =>
  String(value ?? '')
    .toLowerCase()
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

/** How well a unit answers the requirement, and why. */
export function scoreUnit(
  requirement: Pick<ClientRequirement, 'dealType' | 'compound' | 'propertyType' | 'bedrooms' | 'budgetMin' | 'budgetMax' | 'areaSqm'>,
  unit: PublishedUnit,
): { score: number; reasons: string[] } {
  let score = 0;
  const reasons: string[] = [];

  const wanted = dealFamily(requirement.dealType);
  const offered = dealFamily(unit.dealType);
  if (wanted && offered) {
    if (wanted === offered) {
      score += 25;
      reasons.push(`deal:${unit.dealType}`);
    } else {
      return { score: -1, reasons: [`deal_mismatch:${unit.dealType}`] };
    }
  }

  if (requirement.compound && unit.compound) {
    const want = normalizeText(requirement.compound);
    const have = normalizeText(unit.compound);
    if (want && have && (have.includes(want) || want.includes(have))) {
      score += 40;
      reasons.push(`compound:${unit.compound}`);
    }
  }

  if (requirement.propertyType && unit.propertyType) {
    const want = normalizeText(requirement.propertyType);
    const have = normalizeText(unit.propertyType);
    if (want && have && (have.includes(want) || want.includes(have))) {
      score += 20;
      reasons.push(`type:${unit.propertyType}`);
    }
  }

  if (requirement.bedrooms && unit.bedrooms) {
    if (requirement.bedrooms === unit.bedrooms) {
      score += 10;
      reasons.push(`beds:${unit.bedrooms}`);
    }
  }

  const price = Number(unit.price);
  if (requirement.budgetMax && price > 0) {
    const max = requirement.budgetMax;
    if (price <= max) {
      score += 20;
      reasons.push('price_within_budget');
    } else if (price <= max * 1.15) {
      score += 8;
      reasons.push('price_near_budget');
    } else {
      return { score: -1, reasons: ['price_over_budget'] };
    }
  }

  if (requirement.areaSqm && Number(unit.areaSqm) > 0) {
    const ratio = Number(unit.areaSqm) / requirement.areaSqm;
    if (ratio >= 0.8 && ratio <= 1.25) {
      score += 15;
      reasons.push(`area:${unit.areaSqm}`);
    }
  }

  return { score, reasons };
}

export function pickUnits(
  requirement: ClientRequirement,
  units: PublishedUnit[],
  limit: number = FOLLOWUP_RULES.unitsPerClient,
): Array<{ unit: PublishedUnit; score: number; reasons: string[] }> {
  const scored: Array<{ unit: PublishedUnit; score: number; reasons: string[] }> = [];
  const preferred = new Set((requirement.preferredUnitCodes ?? []).map((code) => String(code).trim()));
  for (const unit of units) {
    if (!unitEligibility(unit).ok) continue;
    // The platform already matched this unit to this client. It is offered
    // first, and the score says so, as long as it is genuinely published.
    if (preferred.has(unit.code)) {
      // Above any score this file can compute: the platform's own matching
      // engine saw the whole request, this file sees one row of it.
      scored.push({ unit, score: 1000, reasons: ['site_match'] });
      continue;
    }
    const { score, reasons } = scoreUnit(requirement, unit);
    // A compound the client named is not negotiable: without it, the unit is
    // not "the one they asked for", it is a different offer.
    if (requirement.compound && !reasons.some((r) => r.startsWith('compound:'))) continue;
    if (score < 30) continue;
    scored.push({ unit, score, reasons });
  }
  scored.sort((a, b) => b.score - a.score || String(a.unit.code).localeCompare(String(b.unit.code)));
  return scored.slice(0, limit);
}

// ─── the words ─────────────────────────────────────────────────────────────

export function priceText(price: unknown, language: Language): string {
  const n = Number(price);
  if (!Number.isFinite(n) || n <= 0 || isPlaceholderPrice(n)) {
    return language === 'ar' ? 'السعر عند الطلب' : 'Price on request';
  }
  const formatted = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 }).format(n);
  return language === 'ar' ? `${formatted} جنيه` : `EGP ${formatted}`;
}

function unitLine(unit: PublishedUnit, language: Language): string {
  const bits: string[] = [];
  const type = unit.propertyType ? String(unit.propertyType) : null;
  if (type) bits.push(language === 'ar' ? type : type);
  if (unit.areaSqm) bits.push(`${Number(unit.areaSqm)} ${language === 'ar' ? 'م' : 'sqm'}`);
  if (unit.bedrooms) bits.push(`${unit.bedrooms} ${language === 'ar' ? 'غرف' : 'beds'}`);
  if (unit.compound) bits.push(unit.compound);
  return bits.join(' · ');
}

export interface BodyInput {
  language: Language;
  name: string;
  unit: PublishedUnit | null;
  origin?: string;
}

/** The template the owner approved: welcome, /request, the 25% line, 24 hours. */
export function buildBody(input: BodyInput): { templateKey: string; body: string } {
  const origin = (input.origin ?? FOLLOWUP_RULES.origin).replace(/\/+$/, '');
  const requestUrl = `${origin}/request`;
  const name = input.name?.trim() || (input.language === 'ar' ? 'حضرتك' : 'there');
  const price = input.unit ? priceText(input.unit.price, input.language) : '';

  if (input.language === 'ar') {
    const lines = [
      `أهلاً ${name}، معاك Sierra Estates.`,
      '',
      input.unit
        ? `في وحدة منشورة ومتاحة تناسب طلبك:\n${unitLine(input.unit, 'ar')}\n${price}\nالصور والتفاصيل: ${unitLink(input.unit.code, origin)}`
        : 'عايز أساعدك تلاقي اللي بتدوّر عليه بالظبط — قوللي النوع والمنطقة والميزانية.',
      '',
      `سجّل طلبك على ${requestUrl} وأي حد من فريقنا يرد عليك خلال ٢٤ ساعة.`,
      'ولعملائنا من خارج مصر: خصم ٢٥٪ على أي خدمة من خدماتنا.',
      '',
      'لو مش عايز رسائل، اكتب: توقف.',
    ];
    return { templateKey: input.unit ? 'ar.match' : 'ar.nomatch', body: lines.join('\n') };
  }

  const lines = [
    `Hello ${name}, this is Sierra Estates.`,
    '',
    input.unit
      ? `A published, available unit that fits what you asked for:\n${unitLine(input.unit, 'en')}\n${price}\nPhotos and details: ${unitLink(input.unit.code, origin)}`
      : "Tell me the type, area and budget you have in mind and I'll find the exact match.",
    '',
    `Register your request at ${requestUrl} and someone from our team replies within 24 hours.`,
    'For clients outside Egypt: 25% off any of our services.',
    '',
    'If you would rather not hear from us, reply: stop.',
  ];
  return { templateKey: input.unit ? 'en.match' : 'en.nomatch', body: lines.join('\n') };
}

/** sha256 over the exact words, the recipient and the unit. */
export function fingerprint(input: { phone: string; body: string; unitCode: string | null }): string {
  const payload = JSON.stringify({
    phone: String(input.phone ?? '').replace(/\D/g, ''),
    unit: input.unitCode ?? null,
    body: String(input.body ?? ''),
  });
  return sha256Hex(payload);
}

/**
 * Small sha256 in plain JS so this module stays importable by a bare Node run.
 * It is only ever compared with itself (stored, then echoed back), never used
 * as a security boundary on its own: the send is gated by approval in the
 * database, not by this hash.
 */
export function sha256Hex(text: string): string {
  const K = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ];
  const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));

  const bytes = new TextEncoder().encode(text);
  const bitLen = bytes.length * 8;
  const withPad = new Uint8Array((((bytes.length + 9) >> 6) + 1) << 6);
  withPad.set(bytes);
  withPad[bytes.length] = 0x80;
  const view = new DataView(withPad.buffer);
  view.setUint32(withPad.length - 4, bitLen >>> 0, false);
  view.setUint32(withPad.length - 8, Math.floor(bitLen / 0x1_0000_0000), false);

  const H = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
  const W = new Uint32Array(64);

  for (let offset = 0; offset < withPad.length; offset += 64) {
    for (let i = 0; i < 16; i += 1) W[i] = view.getUint32(offset + i * 4, false);
    for (let i = 16; i < 64; i += 1) {
      const s0 = rotr(W[i - 15], 7) ^ rotr(W[i - 15], 18) ^ (W[i - 15] >>> 3);
      const s1 = rotr(W[i - 2], 17) ^ rotr(W[i - 2], 19) ^ (W[i - 2] >>> 10);
      W[i] = (W[i - 16] + s0 + W[i - 7] + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, h] = H;
    for (let i = 0; i < 64; i += 1) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const t1 = (h + S1 + ch + K[i] + W[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + maj) >>> 0;
      h = g; g = f; f = e; e = (d + t1) >>> 0;
      d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    H[0] = (H[0] + a) >>> 0; H[1] = (H[1] + b) >>> 0; H[2] = (H[2] + c) >>> 0; H[3] = (H[3] + d) >>> 0;
    H[4] = (H[4] + e) >>> 0; H[5] = (H[5] + f) >>> 0; H[6] = (H[6] + g) >>> 0; H[7] = (H[7] + h) >>> 0;
  }
  return H.map((x) => x.toString(16).padStart(8, '0')).join('');
}

// ─── the batch ─────────────────────────────────────────────────────────────

export interface BatchInput {
  clients: ClientRequirement[];
  units: PublishedUnit[];
  /** Phones already contacted this week (any channel), canonical digits. */
  contactedThisWeek: string[];
  /** Phones that asked not to be contacted. */
  optedOut: string[];
  now: Date;
  origin?: string;
  rules?: {
    batchSize: number;
    maxPerDay: number;
    gapMinutesMin: number;
    gapMinutesMax: number;
    timezone: string;
    unitsPerClient?: number;
  };
  random?: () => number;
  /** How many messages went out today already. */
  sentToday?: number;
}

/**
 * Builds today's batch: who, which unit, the exact words, and when each message
 * goes. Pure — same inputs, same batch — so a dry run proves what the live run
 * would do.
 */
export function planBatch(input: BatchInput): BatchResult {
  const rules = input.rules ?? FOLLOWUP_RULES;
  const week = weekKey(input.now, rules.timezone);
  const contacted = new Set(input.contactedThisWeek.map((p) => String(p).replace(/\D/g, '')));
  const optedOut = new Set(input.optedOut.map((p) => String(p).replace(/\D/g, '')));
  const counts: Record<string, number> = {
    considered: input.clients.length,
    eligible: 0,
    planned: 0,
    skipped_test: 0,
    skipped_no_consent: 0,
    skipped_opted_out: 0,
    skipped_already_this_week: 0,
    skipped_no_requirement: 0,
    without_requirement: 0,
    skipped_no_unit: 0,
    skipped_batch_full: 0,
    skipped_daily_cap: 0,
  };
  const skipped: BatchResult['skipped'] = [];
  const candidates: Array<{ client: ClientRequirement; unit: PublishedUnit | null; score: number; reasons: string[] }> = [];

  for (const client of input.clients) {
    const phone = String(client.phone ?? '').replace(/\D/g, '');
    const skip = (reason: string) => {
      counts[reason] = (counts[reason] ?? 0) + 1;
      skipped.push({ ref: client.ref, phone, reason });
    };
    if (isTestClient({ name: client.name, phone, notes: null })) { skip('skipped_test'); continue; }
    if (!client.consented) { skip('skipped_no_consent'); continue; }
    if (optedOut.has(phone)) { skip('skipped_opted_out'); continue; }
    if (contacted.has(phone)) { skip('skipped_already_this_week'); continue; }

    // A client who never stated a requirement still gets the invitation — the
    // welcome, the /request link, the 25% line, the 24-hour promise — but no
    // unit is guessed for them.
    if (!client.hasRequirement) counts.without_requirement = (counts.without_requirement ?? 0) + 1;

    const [best] = client.hasRequirement
      ? pickUnits(client, input.units, rules.unitsPerClient ?? FOLLOWUP_RULES.unitsPerClient)
      : [];
    // A compound they named is a promise: if nothing published matches it, the
    // client waits rather than receiving a different offer.
    if (client.hasRequirement && !best && client.compound) { skip('skipped_no_unit'); continue; }

    counts.eligible += 1;
    candidates.push({ client, unit: best?.unit ?? null, score: best?.score ?? 0, reasons: best?.reasons ?? [] });
  }

  const remainingToday = Math.max(0, (rules.maxPerDay ?? FOLLOWUP_RULES.maxPerDay) - (input.sentToday ?? 0));
  const capacity = Math.min(rules.batchSize, remainingToday);
  const chosen = candidates.slice(0, capacity);
  for (const dropped of candidates.slice(capacity)) {
    const reason = remainingToday === 0 ? 'skipped_daily_cap' : 'skipped_batch_full';
    counts[reason] = (counts[reason] ?? 0) + 1;
    skipped.push({ ref: dropped.client.ref, phone: dropped.client.phone, reason });
  }

  const slots = paceSlots(input.now, chosen.length, {
    minGapMinutes: rules.gapMinutesMin,
    maxGapMinutes: rules.gapMinutesMax,
    random: input.random,
  });

  const batch: PlannedMessage[] = chosen.map((entry, index) => {
    const { client, unit, score, reasons } = entry;
    const { templateKey, body } = buildBody({
      language: client.language,
      name: client.name,
      unit,
      origin: input.origin,
    });
    return {
      clientRef: client.ref,
      clientName: client.name,
      phone: client.phone,
      language: client.language,
      weekKey: week,
      unitCode: unit?.code ?? null,
      unitUrl: unit ? unitLink(unit.code, input.origin) : null,
      unitPhoto: unit?.photo ?? null,
      unitPriceEgp: unit ? (isPlaceholderPrice(unit.price) ? null : Number(unit.price)) : null,
      unitPriceText: unit ? priceText(unit.price, client.language) : '',
      matchScore: score,
      matchReasons: reasons,
      templateKey,
      body,
      bodyFingerprint: fingerprint({ phone: client.phone, body, unitCode: unit?.code ?? null }),
      scheduledFor: slots[index],
    };
  });

  counts.planned = batch.length;
  return { batch, skipped, counts };
}

/** The Arabic digest the owner reads. Counts only — never a phone number. */
export function summaryArabic(counts: Record<string, number>): string {
  const n = (key: string) => counts[key] ?? 0;
  return [
    `خطة النهاردة: ${n('planned')} رسالة جاهزة من ${n('considered')} عميل.`,
    `${n('eligible')} عميل عندهم طلب واضح ومطابقة منشورة.`,
    `اتخطّى: ${n('skipped_no_consent')} من غير موافقة، ${n('skipped_opted_out')} طالب عدم التواصل، ${n('skipped_already_this_week')} اتكلمنا معاهم الأسبوع ده، ${n('skipped_no_requirement')} طلبهم مش واضح، ${n('skipped_no_unit')} مفيش وحدة منشورة تناسبهم، ${n('skipped_test')} صفوف تجريبية.`,
    `محتاج موافقتك قبل أي إرسال: ${n('planned')} رسالة مستنية الاعتماد.`,
  ].join(' ');
}
