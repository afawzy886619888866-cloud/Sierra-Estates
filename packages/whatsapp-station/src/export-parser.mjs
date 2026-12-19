/**
 * Sierra Estates — WhatsApp Export Parser
 * ────────────────────────────────────────
 * Reads a chat export written by WhatsApp's own "Export chat" (.txt, no media)
 * and returns one record per message plus the messages that look like unit
 * posts. It only reads the text file it is given: no WhatsApp connection, no
 * scraping, no credentials.
 *
 * Prices and areas come from packages/arabic-nlp (exportMode), the same reader
 * the live listing path uses, so there is one answer per message rather than
 * two. Nothing is inferred: a message that states no price has price null.
 */
import { GAZETTEER, isClientRequest } from '../../../workflows/21-usb-phone-harvester/parse-engine.mjs';
import { rowsToCsv } from '../../../workflows/21-usb-phone-harvester/export-sheets.mjs';
import arabicNlp from '../../arabic-nlp/index.js';

const { preFilterArabicListing, normalizeArabicText } = arabicNlp;

const BIDI = /[\u200E\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g;

/** Android "18/12/2026, 11:40 PM - Name: body" and iOS "[18/12/2026, 11:40:23 PM] Name: body". */
const HEADER =
  /^\s*\[?(\d{1,4}[./-]\d{1,2}[./-]\d{1,4})[,\s]+(\d{1,2}:\d{2}(?::\d{2})?)\s*(?:[\u202F\u00A0 ]*([AaPp]\.?[Mm]\.?|ص|م))?\s*\]?\s*(?:[-\u2013\u2014]\s*)?(.*)$/u;

const SYSTEM_EN = [
  'messages and calls are end-to-end encrypted',
  'messages to this group are now secured',
  'you changed the subject', 'you changed this group', "you changed this group's icon",
  'you created group', 'you created this group', 'you added', 'you removed',
  'you were added', 'you were removed', 'you are now an admin', "you're now an admin",
  'you are no longer an admin', 'changed the subject', 'changed this group',
  'changed the group icon', 'changed their phone number', 'created group',
  'added you', 'removed you', 'joined using this group', 'security code changed',
  'turned on disappearing messages', 'turned off disappearing messages',
  'this business account is now', 'you blocked', 'you unblocked',
  'waiting for this message', 'joined using this group', 'invite link',
];
const SYSTEM_EN_ANCHORED = [/^you (?:left|joined)$/i, /^\+?[\d\s()-]{7,}\s+(?:left|joined|was added)$/i];
const SYSTEM_AR = [
  'تم تشفير هذه الدردشه', 'تم تشفير هذه المحادثه', 'انت غيرت', 'انت الان مشرف',
  'تم اضافتك', 'تمت اضافتك', 'تمت ازالتك', 'غادرت', 'انضممت', 'تم تغيير الموضوع',
  'تم تغيير رمز المجموعه', 'تم تغيير ايقونه', 'تم تفعيل الرسائل المؤقته',
  'تم ايقاف الرسائل المؤقته', 'رابط الدعوه', 'هذا الحساب التجاري',
  'في انتظار هذه الرساله', 'قام باضافتك', 'قام باضافه', 'قام بازالتك',
];
const DELETED_RE =
  /^(?:this message was deleted|you deleted this message|تم حذف هذه الرساله|حذفت هذه الرساله|تم حذف الرساله)$/i;
const MEDIA_RE =
  /<media omitted>|<\s*attached:\s*[^>]+>|(?:image|video|audio|sticker|gif|document|contact card|voice message) omitted|media omitted|وسائط محذوفه|تم حذف الوسائط|صوره محذوفه|فيديو محذوف|ملصق محذوف|مستند محذوف|رساله صوتيه محذوفه|جهه اتصال محذوفه|تم حذف الوسائط/gi;

const UNIT_TYPES = [
  [/(?:فيلا\s*مستقله|ستاند\s*الون|standalone\s*villa)/i, 'standalone villa'],
  [/(?:توين\s*هاوس|twin\s*house|twinhouse)/i, 'twin house'],
  [/(?:تاون\s*هاوس|town\s*house|townhouse)/i, 'townhouse'],
  [/(?:بنت\s*هاوس|بنتهاوس|penthouse)/i, 'penthouse'],
  [/(?:دوبلكس|duplex)/i, 'duplex'],
  [/(?:شاليه|chalet)/i, 'chalet'],
  [/(?:استوديو|studio)/i, 'studio'],
  [/(?:روف|roof)/i, 'roof'],
  [/(?:شقه|apartment|flat)/i, 'apartment'],
  [/(?:فيلا|villa)/i, 'villa'],
  [/(?:مكتب|office)/i, 'office'],
  [/(?:محل|shop|retail)/i, 'shop'],
  [/(?:مقر|headquarters)/i, 'headquarters'],
  [/(?:ارض|land|plot)/i, 'land'],
  [/(?:عماره|building)/i, 'building'],
];

/** Broad areas the compound gazetteer does not carry. Matched on stated text only. */
const ZONE_ALIASES = [
  ['التجمع الخامس', '5th Settlement'], ['التجمع', '5th Settlement'],
  ['القاهره الجديده', 'New Cairo'], ['الشيخ زايد', 'Sheikh Zayed'],
  ['6 اكتوبر', '6th of October'], ['اكتوبر', '6th of October'],
  ['العاصمه الاداريه', 'New Administrative Capital'], ['المعادي', 'Maadi'],
  ['مدينه نصر', 'Nasr City'], ['المستقبل سيتي', 'Mostakbal City'],
  ['العين السخنه', 'Ain Sokhna'], ['الساحل', 'North Coast'], ['راس الحكمه', 'Ras El Hekma'],
  ['new cairo', 'New Cairo'], ['sheikh zayed', 'Sheikh Zayed'], ['maadi', 'Maadi'],
  ['nasr city', 'Nasr City'], ['mostakbal city', 'Mostakbal City'],
  ['new administrative capital', 'New Administrative Capital'], ['north coast', 'North Coast'],
  ['ain sokhna', 'Ain Sokhna'], ['5th settlement', '5th Settlement'], ['first settlement', '1st Settlement'],
];

function pad(n) {
  return String(n).padStart(2, '0');
}

function matchHeader(line) {
  const m = line.match(HEADER);
  if (!m) return null;
  const tokens = m[1].split(/[./-]/).map((n) => parseInt(n, 10));
  if (tokens.length !== 3 || tokens.some((n) => Number.isNaN(n))) return null;
  // Year-first: y/m/d. Otherwise the first two tokens are d/m in some order,
  // so only their plausible ranges can be checked here.
  if (tokens[0] > 999) {
    if (tokens[1] < 1 || tokens[1] > 12 || tokens[2] < 1 || tokens[2] > 31) return null;
  } else if (tokens[0] < 1 || tokens[0] > 31 || tokens[1] < 1 || tokens[1] > 31) {
    return null;
  } else if (tokens[0] > 12 && tokens[1] > 12) {
    return null; // neither token can be a month
  }
  return { dateTokens: tokens, time: m[2], ampm: (m[3] || '').toLowerCase(), rest: m[4] };
}

/**
 * Which order the file writes d/m in. A token above 12 settles it; when every
 * date is ambiguous nothing in the file settles it, so day-first is assumed and
 * said out loud rather than silently picked.
 */
export function detectDateOrder(triples) {
  let iso = 0, dayFirst = 0, monthFirst = 0, ambiguous = 0;
  for (const t of triples) {
    if (!t) continue;
    if (t[0] > 999) { iso += 1; continue; }
    if (t[0] > 12) dayFirst += 1;
    else if (t[1] > 12) monthFirst += 1;
    else ambiguous += 1;
  }
  const conflict = dayFirst > 0 && monthFirst > 0;
  let order = 'day-first';
  let certain = false;
  let note = '';
  if (iso > 0 && iso === dayFirst + monthFirst + ambiguous) {
    order = 'year-first';
    certain = true;
    note = 'every date starts with a four-digit year (ISO order)';
  } else if (conflict) {
    note = `file mixes both orders (${dayFirst} day-first, ${monthFirst} month-first); day-first applied throughout`;
  } else if (monthFirst > 0) {
    order = 'month-first';
    certain = true;
    note = `${monthFirst} date(s) have a second token above 12, so month-first is proven`;
  } else if (dayFirst > 0) {
    order = 'day-first';
    certain = true;
    note = `${dayFirst} date(s) have a first token above 12, so day-first is proven`;
  } else {
    note = `all ${ambiguous} date(s) are ambiguous (both tokens <= 12); day-first assumed from the Egyptian locale, not proven by the file`;
  }
  return { order, certain, ambiguous, note };
}

function toLocalIso(tokens, time, ampm, order) {
  let year, month, day;
  if (tokens[0] > 999) {
    [year, month, day] = tokens;
  } else {
    year = tokens[2] < 100 ? tokens[2] + 2000 : tokens[2];
    if (order === 'month-first') { month = tokens[0]; day = tokens[1]; }
    else { day = tokens[0]; month = tokens[1]; }
  }
  const [h0, mi, se] = time.split(':').map((n) => parseInt(n, 10));
  let hh = h0;
  if (ampm) {
    const pm = ampm.startsWith('p') || ampm === 'م';
    const am = ampm.startsWith('a') || ampm === 'ص';
    if (pm && hh < 12) hh += 12;
    if (am && hh === 12) hh = 0;
  }
  return `${year}-${pad(month)}-${pad(day)}T${pad(hh)}:${pad(mi)}:${pad(se || 0)}`;
}

function systemLine(rest) {
  const norm = normalizeArabicText(rest).trim();
  if (!norm) return true;
  for (const p of SYSTEM_AR) if (norm.startsWith(p)) return true;
  for (const p of SYSTEM_EN) if (norm.startsWith(p)) return true;
  return SYSTEM_EN_ANCHORED.some((re) => re.test(rest.trim()));
}

/** "Name: body" → sender + body. A header with no name colon is a system line. */
function splitSender(rest) {
  if (systemLine(rest)) return { system: true, sender: null, body: rest.trim() };
  const m = rest.match(/^(.{1,64}?):[ ]?([\s\S]*)$/);
  if (!m) return { system: true, sender: null, body: rest.trim() };
  return { system: false, sender: m[1].trim(), body: m[2] };
}

function stripMedia(body) {
  return body.replace(MEDIA_RE, ' ').replace(/https?:\/\/\S+/g, ' ').replace(/\s+/g, ' ').trim();
}

function findCompound(text) {
  const lower = normalizeArabicText(text);
  for (const g of GAZETTEER) {
    if (g.keys.some((k) => lower.includes(normalizeArabicText(k)))) return g.label;
  }
  return null;
}

function findArea(text) {
  const lower = normalizeArabicText(text);
  for (const [key, label] of ZONE_ALIASES) {
    if (lower.includes(normalizeArabicText(key))) return label;
  }
  return null;
}

function findUnitType(text) {
  const norm = normalizeArabicText(text);
  for (const [re, label] of UNIT_TYPES) if (re.test(norm)) return label;
  return null;
}

/**
 * A unit post states what it is (type or compound) and at least one number that
 * belongs to a unit (price, area, bedrooms, or a per-metre rate). Buyer requests
 * are flagged and excluded, matching the existing intake path.
 */
function readUnit(body) {
  const nlp = preFilterArabicListing(body, { exportMode: true });
  const unitType = findUnitType(body);
  const compound = findCompound(body);
  const area = findArea(body);
  const isRequest = isClientRequest(body);
  const stated = nlp.priceEgp != null || nlp.areaSqm != null || nlp.bedrooms != null || nlp.pricePerSqm != null;
  const looksLikeUnit = Boolean(!isRequest && stated && (unitType || compound || area) && stripMedia(body).length >= 8);
  return {
    looksLikeUnit,
    isRequest,
    unitType,
    compound,
    area,
    areaSqm: nlp.areaSqm,
    bedrooms: nlp.bedrooms,
    priceEgp: nlp.priceEgp,
    pricePerSqm: nlp.pricePerSqm,
    phone: nlp.phone,
    dealType: nlp.mode,
  };
}

/**
 * Parse an exported chat file into one record per message.
 * Timestamps are the local wall clock exactly as written in the export; no
 * UTC offset is invented.
 */
export function parseWhatsAppExport(text, options = {}) {
  const cleaned = String(text || '').replace(BIDI, '');
  const raw = [];
  let cur = null;
  for (const line of cleaned.split(/\r?\n/)) {
    const h = matchHeader(line);
    if (h) {
      if (cur) raw.push(cur);
      cur = { ...h, lines: [h.rest] };
    } else if (cur) {
      cur.lines.push(line);
    }
  }
  if (cur) raw.push(cur);

  const order = detectDateOrder(raw.map((r) => r.dateTokens));
  const messages = raw.map((r, index) => {
    const body = r.lines.join('\n').trim();
    const split = splitSender(r.lines[0] || '');
    const fullBody = [split.body, ...r.lines.slice(1)].join('\n').trim();
    const normBody = normalizeArabicText(fullBody).trim();
    const isDeleted = DELETED_RE.test(normBody);
    const isMediaOnly = !isDeleted && stripMedia(fullBody).length === 0;
    const record = {
      index,
      timestamp_raw: `${r.dateTokens.join('/')} ${r.time}${r.ampm ? ' ' + r.ampm : ''}`,
      timestamp_local: toLocalIso(r.dateTokens, r.time, r.ampm, order.order),
      sender: split.system ? null : split.sender,
      body: fullBody,
      is_system: split.system,
      is_deleted: isDeleted,
      is_media_only: isMediaOnly,
      is_request: false,
      looks_like_unit: false,
      unit_type: null,
      compound: null,
      area: null,
      area_sqm: null,
      bedrooms: null,
      price_egp: null,
      price_per_sqm: null,
      phone: null,
      deal_type: null,
    };
    if (!record.is_system && !isDeleted && !isMediaOnly) {
      const u = readUnit(fullBody);
      Object.assign(record, {
        is_request: u.isRequest,
        looks_like_unit: u.looksLikeUnit,
        unit_type: u.unitType,
        compound: u.compound,
        area: u.area,
        area_sqm: u.areaSqm,
        bedrooms: u.bedrooms,
        price_egp: u.priceEgp,
        price_per_sqm: u.pricePerSqm,
        phone: u.phone,
        deal_type: u.dealType,
      });
    }
    return record;
  });

  const counts = {
    messages: messages.length,
    units: messages.filter((m) => m.looks_like_unit).length,
    requests: messages.filter((m) => m.is_request && !m.is_system).length,
    system: messages.filter((m) => m.is_system).length,
    deleted: messages.filter((m) => m.is_deleted).length,
    media_only: messages.filter((m) => m.is_media_only).length,
    with_price: messages.filter((m) => m.looks_like_unit && m.price_egp != null).length,
    with_area: messages.filter((m) => m.looks_like_unit && m.area_sqm != null).length,
    with_phone: messages.filter((m) => m.looks_like_unit && m.phone != null).length,
  };

  return {
    source: {
      file: options.file || null,
      chat_name: options.chatName || null,
      format: detectFormat(cleaned),
      date_order: order.order,
      date_order_certain: order.certain,
      date_order_note: order.note,
      ambiguous_dates: order.ambiguous,
      timestamp_basis: 'local wall clock as written in the export; no UTC offset applied',
    },
    counts,
    messages,
    units: messages.filter((m) => m.looks_like_unit),
  };
}

function detectFormat(text) {
  const lines = text.split(/\r?\n/).slice(0, 40);
  const ios = lines.filter((l) => /^\s*\[\d{1,4}[./-]\d{1,2}[./-]\d{1,4}/.test(l)).length;
  const android = lines.filter((l) => /^\s*\d{1,4}[./-]\d{1,2}[./-]\d{1,4},[^\]]*?\s[-\u2013\u2014]\s/.test(l)).length;
  if (ios && !android) return 'ios';
  if (android && !ios) return 'android';
  return ios || android ? 'mixed' : 'unknown';
}

export const UNITS_CSV_HEADERS = [
  'index', 'timestamp', 'sender', 'compound', 'area', 'unit_type',
  'area_sqm', 'bedrooms', 'price_egp', 'price_per_sqm', 'deal_type', 'phone', 'body',
];

/** Units as CSV rows. UTF-8 BOM + RFC-4180 quoting so Excel keeps the Arabic. */
export function unitsToCsv(units) {
  const rows = (units || []).map((u) => ({
    index: u.index,
    timestamp: u.timestamp_local,
    sender: u.sender || '',
    compound: u.compound || '',
    area: u.area || '',
    unit_type: u.unit_type || '',
    area_sqm: u.area_sqm ?? '',
    bedrooms: u.bedrooms ?? '',
    price_egp: u.price_egp ?? '',
    price_per_sqm: u.price_per_sqm ?? '',
    deal_type: u.deal_type || '',
    phone: u.phone || '',
    body: (u.body || '').replace(/\r?\n/g, ' | '),
  }));
  return rowsToCsv(rows, UNITS_CSV_HEADERS);
}
