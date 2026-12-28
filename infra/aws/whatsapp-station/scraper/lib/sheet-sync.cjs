'use strict';
/**
 * Sierra Estates · WhatsApp station: Supabase -> Google Sheet sync.
 * File: infra/aws/whatsapp-station/scraper/lib/sheet-sync.cjs
 *
 * One job: take WhatsApp units that are already in Supabase (`public.listings`)
 * and mirror them into the owner workbook.
 *
 *   1. every row lands in the staging tab (WhatsApp_Inbox), raw, with its
 *      checks and a status;
 *   2. only rows that pass the five checks are eligible for the master tab,
 *      and only when SHEET_PROMOTE_MODE=auto.
 *
 * Credentials are NOT resolved here. The container calls
 * `workflows/lib/google-sheets.js`, which is the one place in this repo that
 * knows about GOOGLE_SERVICE_ACCOUNT_JSON / GOOGLE_SERVICE_ACCOUNT_KEY. This
 * module receives a ready `sheets` client, so there is exactly one credential
 * story in the codebase, not two.
 *
 * Values are always written with valueInputOption=RAW: a WhatsApp message is
 * untrusted text and USER_ENTERED would let a leading "=" become a formula.
 */

const crypto = require('node:crypto');
const path = require('node:path');

const LIB_DIR = process.env.STATION_LIB_DIR || path.resolve(__dirname, '..', '..', '..', '..', '..', 'workflows', 'lib');
const { isKnownCompound, resolveCanonicalCompound } = require(path.join(LIB_DIR, 'compound-canonical.js'));
const { computeUnitSyncHash } = require(path.join(LIB_DIR, 'unit-sync-hash.js'));

const INBOX_HEADERS = [
  'Captured At',
  'Message At',
  'Source Group',
  'Captured By Line',
  'Advertiser',
  'Compound',
  'Zone',
  'City',
  'Property Type',
  'Deal Type',
  'Bedrooms',
  'Bathrooms',
  'Area m2',
  'Price',
  'Currency',
  'Owner Name',
  'Owner Phone',
  'Listing Code',
  'Listing ID',
  'Sync Hash',
  'Checks',
  'Status',
  'Review Reason',
  'Raw Text',
];

/** Column letters for the inbox tab, derived from INBOX_HEADERS (never typed twice). */
const INBOX_COLUMNS = INBOX_HEADERS.length;
const HASH_COLUMN_INDEX = INBOX_HEADERS.indexOf('Sync Hash');

function columnLetter(n) {
  let s = '';
  let x = n;
  while (x > 0) {
    const rem = (x - 1) % 26;
    s = String.fromCharCode(65 + rem) + s;
    x = Math.floor((x - 1) / 26);
  }
  return s;
}

function toNumber(value) {
  if (value === null || value === undefined || value === '') return 0;
  const n = typeof value === 'number' ? value : Number(String(value).replace(/[,\s]/g, ''));
  return Number.isFinite(n) ? n : 0;
}

/** Egypt mobile in E.164 (+201012345678) or null. Mirrors the harvester's rule. */
function normalizeEgyptPhone(raw) {
  if (!raw) return null;
  let d = String(raw)
    .replace(/[\u0660-\u0669\u06f0-\u06f9]/g, (c) => String(c.charCodeAt(0) & 0xf))
    .replace(/@.*$/, '')
    .replace(/\D/g, '');
  if (!d) return null;
  if (d.startsWith('0020') && d.length === 14) d = d.slice(4);
  else if (d.startsWith('20') && d.length === 12) d = d.slice(2);
  if (d.startsWith('0') && d.length === 11 && /^01[0125]/.test(d)) return `+20${d.slice(1)}`;
  if (d.length === 10 && /^1[0125]/.test(d)) return `+20${d}`;
  return null;
}

/**
 * Unit identity, using the repo's own definition (workflows/lib/unit-sync-hash.js)
 * so a unit posted on WhatsApp is recognised as the same unit the units-sync
 * workflow already has, whichever path saw it first.
 */
function syncHashFor(row) {
  return computeUnitSyncHash({
    compound: row.compound,
    area: toNumber(row.area_sqm),
    price: toNumber(row.price),
    bedrooms: toNumber(row.bedrooms),
    propertyType: row.property_type,
    dealType: row.deal_type,
  });
}

/**
 * The five checks from the approved design, in order.
 * ctx: { hashes: Map<hash, isoDate>, now: epochMs, lookbackDays: number }
 */
function classifyUnit(row, ctx) {
  const compound = String(row.compound || '').trim();
  const price = toNumber(row.price);
  const area = toNumber(row.area_sqm);
  const phone = normalizeEgyptPhone(row.owner_phone);
  const hash = syncHashFor(row);

  const compoundMatched = Boolean(compound) && isKnownCompound(compound);
  const priceOk = price > 0;
  const areaOk = area > 0;
  const phoneOk = Boolean(phone);

  const seenAt = ctx.hashes instanceof Map ? ctx.hashes.get(hash) : undefined;
  const windowMs = (ctx.lookbackDays || 90) * 86400000;
  const dupeRecent = Boolean(seenAt) && (ctx.now - Date.parse(seenAt)) < windowMs;
  const notDuplicate = !dupeRecent;

  const checks = { compoundMatched, priceOk, areaOk, phoneOk, notDuplicate };
  const reasons = [];
  if (!compoundMatched) reasons.push(compound ? `compound not in gazetteer: ${compound}` : 'compound empty');
  if (!priceOk) reasons.push('price missing or zero');
  if (!areaOk) reasons.push('area missing or zero');
  if (!phoneOk) reasons.push('owner phone is not a valid Egyptian mobile');
  if (!notDuplicate) reasons.push(`same unit already in the inbox on ${String(seenAt).slice(0, 10)}`);

  return {
    checks,
    hash,
    phone,
    promote: compoundMatched && priceOk && areaOk && phoneOk && notDuplicate,
    reasons,
    checksLine: [
      `compound:${compoundMatched ? 'ok' : 'no'}`,
      `price:${priceOk ? 'ok' : 'no'}`,
      `area:${areaOk ? 'ok' : 'no'}`,
      `phone:${phoneOk ? 'ok' : 'no'}`,
      `dupe:${notDuplicate ? 'ok' : 'no'}`,
    ].join(' '),
  };
}

function truncate(value, max) {
  const s = String(value === null || value === undefined ? '' : value);
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

function rawTextOf(row) {
  const raw = row.raw_data || {};
  return truncate(raw.rawMessage || raw.rawText || raw.message || '', 5000);
}

function messageAtOf(row) {
  const raw = row.raw_data || {};
  return raw.messageTimestamp || row.created_at || '';
}

/** One inbox row, in INBOX_HEADERS order. */
function buildInboxRow(row, cls, status) {
  return [
    new Date().toISOString(),
    messageAtOf(row),
    row.raw_data && row.raw_data.sourceGroup ? row.raw_data.sourceGroup : '',
    row.raw_data && row.raw_data.capturedByLine ? row.raw_data.capturedByLine : '',
    row.owner_type || '',
    resolveCanonicalCompound(row.compound),
    row.zone || '',
    row.city || '',
    row.property_type || '',
    row.deal_type || '',
    toNumber(row.bedrooms),
    toNumber(row.bathrooms),
    toNumber(row.area_sqm),
    toNumber(row.price),
    row.price_currency || 'EGP',
    row.owner_name || '',
    cls.phone || '',
    row.code || '',
    row.id || '',
    cls.hash,
    cls.checksLine,
    status,
    cls.reasons.join('; '),
    rawTextOf(row),
  ];
}

/**
 * Master tab is written by header name, never by position: the owner's workbook
 * keeps its own column order and its own extra columns, and this code adapts to
 * whatever row 1 says. Unknown headers stay empty; nothing is ever reordered.
 */
const MASTER_HEADER_MAP = {
  // The live Master_Inventory header row (verified 2026-12-19).
  'unit code': 'code',
  'advertiser type': 'ownerType',
  'deal type': 'dealType',
  compound: 'compound',
  'price (egp)': 'price',
  'area (m²)': 'area',
  'area (m2)': 'area',
  bedrooms: 'bedrooms',
  finishing: 'finishing',
  'contact name': 'ownerName',
  phone: 'ownerPhone',
  availability: 'availability',
  // The older 18-column contract, kept so a different workbook still maps.
  timestamp: 'capturedAt',
  no: 'no',
  'تاريخ اخر تحديث': 'capturedAt',
  name: 'ownerName',
  mobile: 'ownerPhone',
  availablty: 'availability',
  location: 'compound',
  'unit price': 'price',
  'furnished or not': 'finishing',
  type: 'dealType',
  'property tybe': 'propertyType',
  'property type': 'propertyType',
  code: 'code',
  owner: 'ownerType',
  garden: 'garden',
  space: 'area',
  pool: 'pool',
  comment: 'comment',
  // Deliberately unmapped, so nothing is invented:
  //   'phone (last 7)' (derived), 'floor', 'furnishing', 'description',
  //   'photo urls', 'duplicates merged', 'last_contact_date',
  //   'next_available_date', 'feedback_status'
};

function normalizeHeader(header) {
  return String(header || '')
    .replace(/\u200f|\u200e/g, '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

function mapMasterRow(headers, row, cls, nextNo) {
  const raw = row.raw_data || {};
  const comment = [
    'WhatsApp',
    raw.sourceGroup || '',
    raw.capturedByLine || '',
    row.price_currency || 'EGP',
  ].filter(Boolean).join(' | ');

  const values = {
    capturedAt: new Date().toISOString(),
    no: nextNo,
    ownerName: row.owner_name || '',
    ownerPhone: cls.phone || '',
    availability: 'Available',
    bedrooms: toNumber(row.bedrooms),
    compound: resolveCanonicalCompound(row.compound),
    price: toNumber(row.price),
    finishing: row.finishing_type || '',
    dealType: row.deal_type || '',
    propertyType: row.property_type || '',
    code: row.code || '',
    ownerType: row.owner_type || '',
    garden: '',
    area: toNumber(row.area_sqm),
    pool: '',
    comment,
  };

  return headers.map((header) => {
    const key = MASTER_HEADER_MAP[normalizeHeader(header)];
    if (!key) return '';
    const value = values[key];
    return value === undefined || value === null ? '' : value;
  });
}

async function listTabs(sheets, spreadsheetId) {
  const res = await sheets.spreadsheets.get({ spreadsheetId });
  const sheetList = (res && res.data && res.data.sheets) || [];
  return sheetList.map((s) => s.properties && s.properties.title).filter(Boolean);
}

async function ensureTab(sheets, spreadsheetId, title) {
  const tabs = await listTabs(sheets, spreadsheetId);
  if (tabs.includes(title)) return { created: false, tabs };
  // No addSheet. The workbook is moving to two tabs and this station writes to
  // the staging tab by name; if that tab is gone, the run must say so and stop,
  // not put it back. A tab recreated here is how the old layout returns with
  // nobody noticing (2026-12-26).
  throw new Error(
    `sheet tab "${title}" is not in workbook ${spreadsheetId}. Nothing was created. ` +
      `Tabs present: ${tabs.join(', ') || 'none'}. Set SHEET_INBOX_TAB to a tab that exists, ` +
      `or create it deliberately in the sheet.`,
  );
}

async function readInboxState(sheets, spreadsheetId, tab) {
  const range = `${tab}!A2:${columnLetter(INBOX_COLUMNS)}`;
  let rows = [];
  try {
    const res = await sheets.values.get({ spreadsheetId, range });
    rows = (res && res.data && res.data.values) || [];
  } catch (err) {
    if (/Unable to parse range|not found/i.test(err.message || '')) return { hashes: new Map(), count: 0 };
    throw err;
  }
  const hashes = new Map();
  for (const row of rows) {
    const hash = row[HASH_COLUMN_INDEX];
    const capturedAt = row[0];
    if (hash) hashes.set(String(hash), capturedAt || new Date(0).toISOString());
  }
  return { hashes, count: rows.length };
}

async function appendRows(sheets, spreadsheetId, tab, rows) {
  if (!rows.length) return { appended: 0 };
  await sheets.values.append({
    spreadsheetId,
    range: `${tab}!A1`,
    valueInputOption: 'RAW',
    insertDataOption: 'INSERT_ROWS',
    resource: { values: rows },
  });
  return { appended: rows.length };
}

async function readMasterHeaders(sheets, spreadsheetId, tab) {
  const res = await sheets.values.get({ spreadsheetId, range: `${tab}!1:1` });
  return (res && res.data && res.data.values && res.data.values[0]) || [];
}

async function nextMasterNumber(sheets, spreadsheetId, tab) {
  let rows = [];
  try {
    const res = await sheets.values.get({ spreadsheetId, range: `${tab}!B2:B` });
    rows = (res && res.data && res.data.values) || [];
  } catch (_) {
    return 1;
  }
  let max = 0;
  for (const row of rows) {
    const n = toNumber(row[0]);
    if (n > max) max = n;
  }
  return max + 1;
}

/**
 * Classify a batch, remembering each hash as it goes.
 *
 * The seen-map handed in by the caller only covers what is already in the
 * sheet. Without this, the same unit posted twice in one tick (a broker
 * reposting, two lines in the same group) would be promoted twice. Hashes are
 * registered whether the row passes or not, so a unit that fails a check and
 * is reposted later does not become a second inbox row either.
 */
function classifyBatch(rows, ctx) {
  const hashes = ctx && ctx.hashes instanceof Map ? ctx.hashes : new Map();
  const out = [];
  for (const row of rows) {
    const cls = classifyUnit(row, { ...ctx, hashes });
    out.push({ row, cls });
    if (cls.hash) hashes.set(cls.hash, new Date().toISOString());
  }
  return out;
}

module.exports = {
  INBOX_HEADERS,
  INBOX_COLUMNS,
  MASTER_HEADER_MAP,
  columnLetter,
  toNumber,
  normalizeEgyptPhone,
  normalizeHeader,
  syncHashFor,
  classifyUnit,
  classifyBatch,
  buildInboxRow,
  mapMasterRow,
  listTabs,
  ensureTab,
  readInboxState,
  appendRows,
  readMasterHeaders,
  nextMasterNumber,
  truncate,
  crypto,
};
