/**
 * WhatsApp chat export → unit rows.
 *
 * WHY THIS EXISTS
 * Ahmed exports a chat from the phone ("Export chat", without media) and the
 * units buried in those lines are the ones that never reached the sheet. This
 * reads that export and emits one row per unit, each row carrying the line it
 * came from so a wrong row can be traced back to the message that made it.
 *
 * WHAT IT READS
 *   Android:  31/12/2025, 21:41 - Name: text        (and the bracketed variant)
 *   iOS:      [12/31/25, 9:41:05 PM] Name: text
 * Both shapes arrive with invisible characters: U+200E / U+200F around the date
 * and the sender in RTL locales, U+202F (narrow no-break space) before AM/PM on
 * iOS, U+00A0 elsewhere, U+200B in the odd forward, and Arabic-Indic digits in
 * an Arabic-locale export. normalizeExportText removes or folds all of them
 * before a single line is split, so the same regex reads both shapes.
 *
 * WHAT IT SKIPS
 *   - system lines: the encryption notice, "You changed the group icon",
 *     "X added Y", "changed the subject to ..." (no sender colon, or a known
 *     system phrase even when a subject line happens to contain a colon)
 *   - deleted messages
 *   - media placeholders: "<Media omitted>", "image omitted", "<attached: ...>",
 *     "IMG-....jpg (file attached)", "[photo]"
 * A skipped message never closes the unit being described around it: a photo
 * dropped between the description and the price belongs to that unit.
 *
 * FIELD EXTRACTION IS NOT RE-IMPLEMENTED HERE
 *   deal / price / size / bedrooms / confidence come from
 *   packages/arabic-nlp (preFilterArabicListing, exportMode) — the deterministic
 *   Egyptian Arabic/English reader the ingest path already uses.
 *   compound names come from workflows/lib/compound-canonical.js, the canonical
 *   gazetteer. An unknown compound stays empty; nothing is invented.
 *   phone numbers are normalized to E.164 by
 *   apps/sierra-estates-realty/lib/utils/phone.ts, the one implementation.
 */

import { createRequire } from 'node:module';

import { normalizeEgyptianPhone } from '../../../apps/sierra-estates-realty/lib/utils/phone';

const require = createRequire(import.meta.url);

interface ArabicNlpReading {
  mode: 'rent' | 'sale' | null;
  modeConflict: boolean;
  intent: 'demand' | 'supply';
  areaSqm: number | null;
  bedrooms: number | null;
  phone: string | null;
  priceEgp: number | null;
  pricePerSqm: number | null;
  confidence: number;
  needsModeConfirmation: boolean;
}

interface ArabicNlpModule {
  preFilterArabicListing(rawText: string, options?: { exportMode?: boolean }): ArabicNlpReading;
  normalizeArabicText(input: string): string;
  normalizeDigits(input: string): string;
}

interface CompoundModule {
  isKnownCompound(raw: string): boolean;
  resolveCanonicalCompound(raw: string): string;
}

const arabicNlp = require('../../arabic-nlp/index.js') as ArabicNlpModule;
const compounds = require('../../../workflows/lib/compound-canonical.js') as CompoundModule;

/* ────────────────────────────────────────────────────────────────────────────
 * THE ONE PLACE THE JUDGEMENT LIVES
 *
 * "What counts as a unit" is a business call, not a parsing detail, so it is
 * here and nowhere else. Change a value here and the whole parser follows.
 * ──────────────────────────────────────────────────────────────────────────── */
export const UNIT_RULE = {
  /**
   * A unit has to say something concrete about itself. These are the attributes
   * that count: price, size in square metres, bedrooms. One is enough — a
   * broker who posts "شقة للبيع في مدينتي 2.5 مليون" has posted a real unit and
   * the missing size is filled in later, not guessed here.
   */
  minAttributes: 1,
  /**
   * …and it has to say WHAT it is: a unit type ("شقة", "villa") or a compound.
   * "2.5 مليون" alone is a price, not a unit, and never becomes a row.
   */
  requireTypeOrCompound: true,
  /**
   * "مطلوب شقة للإيجار في مدينتي" is a buyer asking, not inventory. Demand
   * messages are not units and are counted separately so the number is visible
   * instead of silently dropped. Set false to keep them as rows.
   */
  excludeDemand: true,
  /**
   * One unit described over several consecutive messages (description, then
   * size, then price, then the phone) becomes one row when the messages come
   * from the same sender inside this window.
   */
  joinWindowMinutes: 30,
} as const;

/*
 * What UNIT_RULE deliberately does not have is a knob for guessing the deal.
 * A message that never says sale or rent gets an empty `deal`; a price above
 * the sale floor is not proof of a sale, and a guessed deal in a sheet is a
 * number somebody will trust. If that ever changes it changes here, in
 * blockToRow, with the guess visible in the row.
 */

/* ── text normalization ───────────────────────────────────────────────────── */

/** Bidi controls, zero-width space and BOM: invisible, and they break every regex. */
const INVISIBLE = /[\u200b\u200e\u200f\u202a-\u202e\u2066-\u2069\u061c\ufeff]/g;

/**
 * The export as one clean string: CRLF folded, invisible marks gone, the narrow
 * no-break space and the non-breaking space folded to a plain space.
 * Digits are NOT touched here — the caller normalizes a copy for matching, so
 * the text kept in `source_text` still reads the way the phone wrote it.
 */
export function normalizeExportText(raw: string): string {
  return String(raw ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(INVISIBLE, '')
    .replace(/[\u202f\u00a0]/g, ' ');
}

/* ── the line prefix: both export shapes ──────────────────────────────────── */

const DATE_PART = '\\d{1,4}[-/.]\\d{1,2}[-/.]\\d{1,4}';
const TIME_PART = '\\d{1,2}:\\d{2}(?::\\d{2})?(?:\\s?[AaPp]\\.?[Mm]\\.?|\\s?[صم])?';

/**
 * Group 1/2: bracketed date+time (iOS, and the Android variants that bracket).
 * Group 3/4: dashed date+time (classic Android).
 * Group 5: the rest of the line — "Name: text" or a system sentence.
 */
const LINE_PREFIX = new RegExp(
  '^(?:' +
    '\\[(' + DATE_PART + ')[,،]?\\s*(' + TIME_PART + ')\\]' +
    '|(' + DATE_PART + ')[,،]?\\s*(' + TIME_PART + ')\\s*[-–—]' +
    ')\\s*[-–—]?\\s*(.*)$',
);

/** A sender name is short and has no newline; everything else is a system line. */
const SENDER_SPLIT = /^(.{1,64}?):\s(.*)$/;

/** System lines that would otherwise look like a message because they contain a colon. */
const SYSTEM_PHRASES = [
  /messages and calls are end-to-end encrypted/i,
  /you changed the group icon/i,
  /changed this group'?s icon/i,
  /changed the subject to/i,
  /you created group/i,
  /created this group/i,
  /added you\b/i,
  /joined using this group'?s invite link/i,
  /changed their phone number/i,
  /pinned a message/i,
  /^you were added/i,
  /تمت إضافة/,
  /غيّر الموضوع إلى/,
  /غادر(?:ت)? (?:المجموعة|الجروب)/,
];

const DELETED = [
  /^this message was deleted\.?$/i,
  /^you deleted this message\.?$/i,
  /^تم حذف هذه الرسالة\.?$/,
  /^حذفت هذه الرسالة\.?$/,
];

/** A message whose whole body is a media marker carries no text to read. */
const MEDIA_ONLY = [
  /^<?media omitted>?\.?$/i,
  /^<?(?:image|video|audio|document|sticker|gif|contact card|contact) omitted>?\.?$/i,
  /^<attached:.*>$/i,
  /^\S+\.(?:jpe?g|png|webp|heic|gif|mp4|mov|3gp|opus|m4a|mp3|ogg|pdf|vcf)\s*\(file attached\)$/i,
  /^\[(?:photo|image|video|file|document|audio|voice note|sticker|gif)\]$/i,
  /^وسائط محذوفة$/,
  /^صورة محذوفة$/,
  /^مقطع فيديو محذوف$/,
];

/** The same markers inside a message that also has text. */
const INLINE_MEDIA = /<?(?:media omitted|(?:image|video|audio|document|sticker|gif|contact card|contact) omitted)>?|<attached:[^>]*>|\S+\.(?:jpe?g|png|webp|heic|mp4|mov|3gp|opus|m4a|pdf)\s*\(file attached\)/gi;

function isSystemLine(body: string): boolean {
  return SYSTEM_PHRASES.some((re) => re.test(body));
}

function isDeleted(text: string): boolean {
  return DELETED.some((re) => re.test(text.trim()));
}

function isMediaOnly(text: string): boolean {
  return MEDIA_ONLY.some((re) => re.test(text.trim()));
}

/** Drop inline media markers from a message that also carries text. */
export function stripMediaMarkers(text: string): string {
  return text.replace(INLINE_MEDIA, ' ').replace(/[ \t]{2,}/g, ' ').trim();
}

/** Minutes past midnight, folded forward across midnight so a window can compare. */
function clockMinutes(time: string): number | null {
  const m = /^(\d{1,2}):(\d{2})/.exec(time);
  if (!m) return null;
  const minutes = Number(m[2]);
  if (minutes > 59) return null;
  let hour = Number(m[1]);
  const meridiem = /([AaPp])\.?[Mm]\.?$/.test(time)
    ? /([AaPp])\.?[Mm]\.?$/.exec(time)![1].toLowerCase()
    : /م$/.test(time)
      ? 'p'
      : /ص$/.test(time)
        ? 'a'
        : '';
  if (meridiem === 'p' && hour < 12) hour += 12;
  if (meridiem === 'a' && hour === 12) hour = 0;
  if (hour > 23) return null;
  return hour * 60 + minutes;
}

/* ── messages ─────────────────────────────────────────────────────────────── */

export type ExportShape = 'android' | 'ios' | 'unknown';

export interface ExportMessage {
  /** 0-based position among the messages that were read (system lines included). */
  index: number;
  /** 1-based line in the export where this message starts. */
  line: number;
  /** The date and time exactly as the export wrote them. */
  timestamp: string;
  /** Clock minutes, folded forward across midnight; null when unreadable. */
  minutes: number | null;
  sender: string;
  text: string;
  isSystem: boolean;
  isDeleted: boolean;
  mediaOnly: boolean;
}

export interface ParsedExport {
  shape: ExportShape;
  messages: ExportMessage[];
  /** Lines that carried no message at all (empty, or before the first message). */
  strayLines: number;
}

export function parseExportMessages(raw: string): ParsedExport {
  const text = normalizeExportText(raw);
  const lines = text.split('\n');

  const messages: ExportMessage[] = [];
  let current: ExportMessage | null = null;
  let bracketHits = 0;
  let dashHits = 0;
  let dayOffset = 0;
  let lastMinutes: number | null = null;
  let strayLines = 0;

  const flush = () => {
    if (!current) return;
    current.text = current.text.replace(/\s+$/, '');
    messages.push(current);
    current = null;
  };

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    // Digits are folded only for matching: the replacement is 1:1, so an index
    // found in `matchLine` is the same index in `line`.
    const matchLine = arabicNlp.normalizeDigits(line);
    const m = LINE_PREFIX.exec(matchLine);

    if (!m) {
      if (current) {
        current.text += `\n${line}`;
      } else if (line.trim()) {
        strayLines += 1;
      }
      continue;
    }

    flush();

    const bracketed = Boolean(m[1]);
    if (bracketed) bracketHits += 1;
    else dashHits += 1;

    const date = bracketed ? m[1] : m[3];
    const time = bracketed ? m[2] : m[4];
    const bodyStart = m[0].length - m[5].length;
    const body = line.slice(bodyStart).trim();

    let minutes = clockMinutes(time);
    if (minutes !== null) {
      if (lastMinutes !== null && minutes + dayOffset * 1440 < lastMinutes - 720) dayOffset += 1;
      minutes += dayOffset * 1440;
      lastMinutes = minutes;
    }

    const senderMatch = isSystemLine(body) ? null : SENDER_SPLIT.exec(body);
    const sender = senderMatch ? senderMatch[1].trim() : '';
    const messageText = senderMatch ? senderMatch[2] : body;

    current = {
      index: messages.length,
      line: i + 1,
      timestamp: `${date}, ${time}`,
      minutes,
      sender,
      text: messageText,
      isSystem: !senderMatch,
      isDeleted: isDeleted(messageText),
      mediaOnly: isMediaOnly(messageText),
    };
  }

  flush();

  const shape: ExportShape =
    bracketHits === 0 && dashHits === 0 ? 'unknown' : bracketHits > dashHits ? 'ios' : 'android';

  return { shape, messages, strayLines };
}

/* ── phones ───────────────────────────────────────────────────────────────── */

/** Digit runs long enough to be a mobile, with the separators people type. */
const DIGIT_CHUNK = /\d+/g;

interface PhoneSpan {
  start: number;
  end: number;
  phone: string;
  nextChunk: number;
}

/**
 * Every phone-shaped run in the text, in order, normalized to E.164.
 *
 * A number is written in pieces: "+20 101 234 5678", "011-1222-3344". So the
 * chunks are tried longest-first from each starting chunk, and the separators
 * between them are only ever space, dash, dot, parenthesis or a plus. Anything
 * that is not a real Egyptian mobile (a landline, a short code, a plot number,
 * two numbers in a row) normalizes to null upstream and is dropped here — never
 * repaired into something callable.
 */
function scanPhones(text: string): PhoneSpan[] {
  const digits = arabicNlp.normalizeDigits(text);
  const chunks: Array<{ start: number; end: number }> = [];
  for (const m of digits.matchAll(DIGIT_CHUNK)) {
    chunks.push({ start: m.index ?? 0, end: (m.index ?? 0) + m[0].length });
  }

  const spans: PhoneSpan[] = [];
  let i = 0;
  while (i < chunks.length) {
    let found: PhoneSpan | null = null;
    const furthest = Math.min(i + 3, chunks.length - 1);
    for (let j = furthest; j >= i; j -= 1) {
      const candidate = digits.slice(chunks[i].start, chunks[j].end);
      if (/[^\d\s\-().+]/.test(candidate)) continue;
      const phone = normalizeEgyptianPhone(candidate);
      if (phone) {
        found = { start: chunks[i].start, end: chunks[j].end, phone, nextChunk: j + 1 };
        break;
      }
    }
    if (found) {
      spans.push(found);
      i = found.nextChunk;
    } else {
      i += 1;
    }
  }
  return spans;
}

/** Every phone number in the text, normalized to E.164, in the order written. */
export function phonesIn(text: string): string[] {
  const found: string[] = [];
  for (const span of scanPhones(text)) {
    if (!found.includes(span.phone)) found.push(span.phone);
  }
  return found;
}

/**
 * The text with its phone numbers taken out. A phone is never a price, and the
 * price reader would happily read "01012345678" as 1,012,345,678 EGP, so the
 * number is removed before the message is classified.
 */
export function maskPhones(text: string): string {
  const spans = scanPhones(text);
  if (spans.length === 0) return text;
  let out = '';
  let cursor = 0;
  for (const span of spans) {
    out += `${text.slice(cursor, span.start)} `;
    cursor = span.end;
  }
  return out + text.slice(cursor);
}

/* ── what the message is about ────────────────────────────────────────────── */

/** Word-bounded on letters, so Arabic and Latin both match as words. */
function wordRe(alternatives: string): RegExp {
  return new RegExp(`(?:^|[^\\p{L}])(${alternatives})(?=$|[^\\p{L}])`, 'u');
}

/** Unit type vocabulary. Most specific first: "twin house" is not a "villa". */
const UNIT_TYPES: Array<{ type: string; re: RegExp }> = [
  { type: 'twin house', re: wordRe('twin\\s*house|twinhouse|توين\\s*هاوس|توينهاوس') },
  { type: 'townhouse', re: wordRe('town\\s*house|townhouse|تاون\\s*هاوس|تاونهاوس') },
  { type: 'duplex', re: wordRe('duplex|دوبلكس|دوبليكس') },
  { type: 'penthouse', re: wordRe('penthouse|بنتهاوس') },
  { type: 'chalet', re: wordRe('chalet|شاليه') },
  { type: 'studio', re: wordRe('studio|استوديو') },
  { type: 'villa', re: wordRe('villa|فيلا|فيله') },
  { type: 'apartment', re: wordRe('apartment|flat|apt|شقه|سكني') },
  { type: 'office', re: wordRe('office|مكتب') },
  { type: 'clinic', re: wordRe('clinic|عياده') },
  { type: 'shop', re: wordRe('shop|retail|محل') },
  { type: 'warehouse', re: wordRe('warehouse|مخزن') },
  { type: 'land', re: wordRe('land|plot|قطعه\\s*ارض|ارض') },
];

export function unitTypeOf(text: string): string {
  const normalized = arabicNlp.normalizeArabicText(text);
  for (const entry of UNIT_TYPES) {
    if (entry.re.test(normalized)) return entry.type;
  }
  return '';
}

export function compoundOf(text: string): string {
  // The gazetteer is the only source of a compound name: an unknown one stays
  // empty rather than being titled and passed off as a real place. Its
  // "New Cairo (General)" bucket is kept as written, because that is the value
  // the rest of the system dedupes and groups on.
  if (!compounds.isKnownCompound(text)) return '';
  return compounds.resolveCanonicalCompound(text);
}

const MONTHLY = /(?:شهري|شهريا|في\s*الشهر|كل\s*شهر|monthly|per\s*month|\/\s*mo(?:nth)?\b)/i;
const YEARLY = /(?:سنوي|سنويا|في\s*السنه|yearly|per\s*year|annually|\/\s*year\b)/i;

/** Senders that are the phone's own user: a name, but not a contact. */
const SELF_SENDERS = /^(?:you|أنت|انت)$/i;

/* ── rows ─────────────────────────────────────────────────────────────────── */

export const UNIT_ROW_COLUMNS = [
  'compound',
  'unit_type',
  'deal',
  'price',
  'price_period',
  'price_per_sqm',
  'size_sqm',
  'bedrooms',
  'contact_name',
  'contact_phone',
  'confidence',
  'source_file',
  'source_line',
  'source_text',
] as const;

export type UnitRow = {
  compound: string;
  unit_type: string;
  /** 'sale', 'rent', or '' when the message never said. Never guessed. */
  deal: '' | 'sale' | 'rent';
  price: number | null;
  price_period: '' | 'month' | 'year';
  price_per_sqm: number | null;
  size_sqm: number | null;
  bedrooms: number | null;
  contact_name: string;
  /** E.164 (+20XXXXXXXXXX) or '' when nothing in the message is a real mobile. */
  contact_phone: string;
  confidence: number;
  source_file: string;
  /** 1-based line of the export where the unit's message starts. */
  source_line: number;
  source_text: string;
};

export type SkipReason = 'demand' | 'no-type-or-compound' | 'attributes-missing';

export interface SkippedBlock {
  reason: SkipReason;
  line: number;
  sender: string;
  text: string;
}

export interface ExportParseResult {
  shape: ExportShape;
  sourceFile: string;
  messages: number;
  systemMessages: number;
  mediaOnlyMessages: number;
  deletedMessages: number;
  blocks: number;
  rows: UnitRow[];
  skipped: SkippedBlock[];
}

interface Block {
  sender: string;
  line: number;
  minutes: number | null;
  text: string;
}

/** Would this message alone begin a new unit? */
function startsNewUnit(text: string): boolean {
  const reading = arabicNlp.preFilterArabicListing(text, { exportMode: true });
  return Boolean(reading.mode) && Boolean(unitTypeOf(text) || compoundOf(text));
}

/** Does this message carry no unit information at all (a phone, a floor, a note)? */
function carriesNothing(text: string): boolean {
  const reading = arabicNlp.preFilterArabicListing(text, { exportMode: true });
  return (
    !reading.mode &&
    reading.priceEgp == null &&
    reading.pricePerSqm == null &&
    reading.areaSqm == null &&
    reading.bedrooms == null &&
    !unitTypeOf(text) &&
    !compoundOf(text)
  );
}

/**
 * Should this message extend the open unit instead of starting a new one?
 *
 * Three cases, in order:
 *   1. another sender, or outside the window -> a new unit;
 *   2. the message carries no unit information at all (a phone, a floor, a
 *      note) -> it belongs to the unit above it;
 *   3. the open unit is still missing a price or a size and this message does
 *      not itself begin a new unit -> same unit.
 */
function shouldJoin(open: Block, message: ExportMessage, text: string): boolean {
  if (open.sender !== message.sender) return false;
  if (open.minutes != null && message.minutes != null) {
    const gap = message.minutes - open.minutes;
    if (gap < 0 || gap > UNIT_RULE.joinWindowMinutes) return false;
  }
  // Read the message without its phone numbers: a bare number is not a price
  // and must not look like a unit of its own.
  const readable = maskPhones(text);
  if (carriesNothing(readable)) return true;
  const reading = arabicNlp.preFilterArabicListing(maskPhones(open.text), { exportMode: true });
  const openComplete = reading.priceEgp != null && reading.areaSqm != null;
  return !openComplete && !startsNewUnit(readable);
}

export interface ParseOptions {
  /** Recorded on every row so a row from one export is never confused with another. */
  sourceFile?: string;
}

export function parseWhatsAppExport(raw: string, options: ParseOptions = {}): ExportParseResult {
  const sourceFile = options.sourceFile ?? '';
  const parsed = parseExportMessages(raw);

  const blocks: Block[] = [];
  let open: Block | null = null;

  for (const message of parsed.messages) {
    if (message.isSystem || message.isDeleted || message.mediaOnly) continue;
    const text = stripMediaMarkers(message.text);
    if (!text) continue;

    if (open && shouldJoin(open, message, text)) {
      open.text += `\n${text}`;
      open.minutes = open.minutes ?? message.minutes;
      continue;
    }

    if (open) blocks.push(open);
    open = { sender: message.sender, line: message.line, minutes: message.minutes, text };
  }
  if (open) blocks.push(open);

  const rows: UnitRow[] = [];
  const skipped: SkippedBlock[] = [];

  for (const block of blocks) {
    const verdict = blockToRow(block, sourceFile);
    if (verdict.row) rows.push(verdict.row);
    else skipped.push({ reason: verdict.reason!, line: block.line, sender: block.sender, text: block.text });
  }

  return {
    shape: parsed.shape,
    sourceFile,
    messages: parsed.messages.length,
    systemMessages: parsed.messages.filter((m) => m.isSystem).length,
    mediaOnlyMessages: parsed.messages.filter((m) => !m.isSystem && m.mediaOnly).length,
    deletedMessages: parsed.messages.filter((m) => !m.isSystem && m.isDeleted).length,
    blocks: blocks.length,
    rows,
    skipped,
  };
}

function blockToRow(block: Block, sourceFile: string): { row: UnitRow | null; reason?: SkipReason } {
  const text = block.text;
  const phones = phonesIn(text);
  const readable = maskPhones(text);
  const reading = arabicNlp.preFilterArabicListing(readable, { exportMode: true });

  if (UNIT_RULE.excludeDemand && reading.intent === 'demand') return { row: null, reason: 'demand' };

  const compound = compoundOf(readable);
  const unitType = unitTypeOf(readable);
  if (UNIT_RULE.requireTypeOrCompound && !compound && !unitType) {
    return { row: null, reason: 'no-type-or-compound' };
  }

  const attributes = [reading.priceEgp, reading.areaSqm, reading.bedrooms].filter((v) => v != null).length;
  if (attributes < UNIT_RULE.minAttributes) return { row: null, reason: 'attributes-missing' };

  const deal: UnitRow['deal'] = reading.mode ?? '';
  const pricePeriod: UnitRow['price_period'] =
    deal === 'rent' ? (MONTHLY.test(readable) ? 'month' : YEARLY.test(readable) ? 'year' : '') : '';

  const senderPhone = normalizeEgyptianPhone(block.sender);
  const contactPhone = phones[0] ?? senderPhone ?? '';
  const contactName = senderPhone || SELF_SENDERS.test(block.sender.trim()) ? '' : block.sender.trim();

  return {
    row: {
      compound,
      unit_type: unitType,
      deal,
      price: reading.priceEgp,
      price_period: pricePeriod,
      price_per_sqm: reading.pricePerSqm,
      size_sqm: reading.areaSqm,
      bedrooms: reading.bedrooms,
      contact_name: contactName,
      contact_phone: contactPhone,
      confidence: reading.confidence,
      source_file: sourceFile,
      source_line: block.line,
      source_text: text,
    },
  };
}

/* ── csv ──────────────────────────────────────────────────────────────────── */

function csvCell(value: string | number | null): string {
  if (value == null) return '';
  // One row per line: a unit described over several messages keeps its lines
  // in the cell, joined with " | " so the CSV still opens as a table.
  const s = String(value).replace(/\s*\n\s*/g, ' | ');
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(rows: UnitRow[]): string {
  const header = UNIT_ROW_COLUMNS.join(',');
  const body = rows.map((row) => UNIT_ROW_COLUMNS.map((column) => csvCell(row[column])).join(','));
  return [header, ...body].join('\n');
}
