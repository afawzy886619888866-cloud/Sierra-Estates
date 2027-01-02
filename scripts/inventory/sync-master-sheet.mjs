#!/usr/bin/env node
/**
 * Master sheet → Supabase listings sync (canonical inventory pipeline).
 *
 * WHY THIS LIVES OUTSIDE THE WORKER
 *   The in-app version (lib/services/master-sheet-sync.ts) runs inside the
 *   Cloudflare Worker on the free plan (10 ms CPU per request) and parses +
 *   upserts ~5,800 rows in a single request. It has never written a row:
 *   listings.sync_source = 'master-owner-sheet' is empty while the sheet has
 *   been static since 2 Dec. GitHub Actions already holds the Google service
 *   account and the Supabase service-role key as repository secrets, so the
 *   sync runs there instead, with no CPU ceiling and no new credentials.
 *
 * WHAT IT GUARANTEES
 *   - Every row in Master_Inventory that carries a Unit Code is written.
 *   - Every written row carries latitude/longitude/location_coords. Coordinates
 *     come from the median pin already stored for that compound, else the
 *     public.compounds row, else the built-in gazetteer. A compound with no
 *     known pin is reported, never invented.
 *   - Identity is the sheet's Unit Code. Re-runs update the same row instead of
 *     inserting a second copy (that is why the code index is re-read every run).
 *   - The DB's own lifecycle guard is respected: a status the guard would
 *     reject is left untouched and reported instead of failing the batch.
 *   - Nothing is written unless --apply is passed. Default is a dry run.
 *
 * USAGE
 *   node scripts/inventory/sync-master-sheet.mjs                # dry run
 *   node scripts/inventory/sync-master-sheet.mjs --apply        # write
 *   node scripts/inventory/sync-master-sheet.mjs --apply --limit 200
 *   node scripts/inventory/sync-master-sheet.mjs --report /tmp/sync.json
 *
 * ENV
 *   MASTER_SHEET_ID            sheet id (defaults to the live master sheet)
 *   GOOGLE_SERVICE_ACCOUNT_JSON  service account JSON, raw or base64
 *   SUPABASE_URL / NEXT_PUBLIC_SUPABASE_URL
 *   SUPABASE_SERVICE_ROLE_KEY
 */

import crypto from 'node:crypto';
import { QUARANTINE_BY_CODE } from './quarantine.mjs';

/**
 * Master workbook, as of 16 Dec 2026. The previous default
 * (1g9GIcCM0slC5QplgzatZRxU46O_N4CR2jgDp9DeMYZk) is the older copy of the same
 * workbook; this one is the converted native Google Sheet that the bound Apps
 * Script (apps-script/master-sheet-sync.gs) also reads.
 */
export const DEFAULT_SHEET_ID = '1WCoNs95UB6POIEdmlzo01J6ftLrsaNVN0RJnmEpCXwY';
export const MASTER_TAB = 'Master_Inventory';
export const SYNC_SOURCE = 'master-owner-sheet';

/** Columns read from the sheet, by header name. Order-independent. */
const SHEET_COLUMNS = {
  code: ['Unit Code'],
  advertiser: ['Advertiser Type'],
  deal: ['Deal Type'],
  compound: ['Compound'],
  price: ['Price (EGP)', 'Price'],
  area: ['Area (m²)', 'Area (m2)', 'Area'],
  bedrooms: ['Bedrooms'],
  bathrooms: ['Bathrooms'],
  floor: ['Floor'],
  finishing: ['Finishing'],
  furnishing: ['Furnishing'],
  availability: ['Availability'],
  description: ['Description'],
  photos: ['Photo URLs', 'Photo URL'],
  ownerPhone: ['Owner_Phone', 'Phone'],
  contactName: ['Contact Name'],
  market: ['Market'],
  lastContact: ['Last_Contact_Date'],
  // Extended Workflow #1 columns (AB:AH — 34-column Master_Inventory A:AH)
  driveMediaFolderLink: ['Drive Media Folder Link'],
  driveMediaStatus: ['Drive Media Status'],
  assignedTo: ['Assigned_To'],
  outreachStatus: ['Outreach_Status'],
  nextFollowupDate: ['Next_Followup_Date'],
  creativeStatus: ['Creative_Status'],
  socialStatus: ['Social_Status'],
};

/**
 * Compound → pin. Used only when neither the listings table nor the compounds
 * table already knows where a compound is. Mirrors lib/inventory/gazetteer.ts
 * (kept in JS so this script runs in CI without the Next build); the values
 * are the same compound centroids the public map already uses.
 */
const GAZETTEER = {
  madinaty: [30.101, 31.664],
  'new cairo': [30.03, 31.47],
  'new cairo (general)': [30.03, 31.47],
  '5th settlement': [30.02, 31.52],
  'fifth settlement': [30.02, 31.52],
  rehab: [30.058, 31.514],
  'al rehab': [30.058, 31.514],
  'الرحاب': [30.058, 31.514],
  'uptown cairo': [30.02638, 31.29015],
  'up town cairo': [30.02638, 31.29015],
  'fifth square': [30.04834, 31.53702],
  '5th square': [30.04834, 31.53702],
  'المراسم': [30.025, 31.578],
  mivida: [30.00559, 31.53618],
  mevida: [30.00559, 31.53618],
  'mountain view hyde park': [30.008, 31.645],
  'mountain view icity': [30.0656251, 31.59087],
  'mountain view icty': [30.0656251, 31.59087],
  villette: [30.053, 31.598],
  'v residence': [30.053, 31.598],
  'hyde park': [30.008, 31.645],
  'palm hills new cairo': [30.0583724, 31.6020535],
  'palm hills': [30.0583724, 31.6020535],
  eastown: [30.007, 31.491],
  'lake view': [30.0254537, 31.5399382],
  'lake view residence': [30.0254537, 31.5399382],
  'cairo festival city': [30.0328642, 31.4100122],
  cfc: [30.0328642, 31.4100122],
  'taj city': [30.0683665, 31.4065691],
  'sodic east': [30.045, 31.6],
  sodic: [30.045, 31.6],
  sarai: [30.0936967, 31.706142],
  'mostakbal city': [30.0495586, 31.6140162],
  'sheikh zayed': [30.0131, 30.9766],
  'katameya heights': [29.9929435, 31.4077226],
  'katameya dunes': [30.004072, 31.5146266],
  'sodic villette': [30.0263196, 31.5487335],
  'el marasem': [30.048339, 31.53702],
  'palm hills capital gardens': [30.095, 31.685],
  'oran (festival city)': [30.028, 31.407],
  oriana: [30.028, 31.407],
  'oran (festival city)': [30.028, 31.407],
  'south academy': [30.005, 31.44],
  'south academ': [30.005, 31.44],
  'north 90': [30.045, 31.49],
  'narges': [30.033, 31.44],
  'al narges': [30.033, 31.44],
  'banafseg': [30.03, 31.45],
  'banfcg': [30.03, 31.45],
  'gardina city': [30.06, 31.44],
  'zaid': [30.0131, 30.9766],
  'sheikh zayed city': [30.0131, 30.9766],
};

const ARABIC_DIGITS = ['٠', '١', '٢', '٣', '٤', '٥', '٦', '٧', '٨', '٩'];

export function convertArabicNumerals(str) {
  if (!str) return '';
  return String(str).replace(/[٠-٩]/g, (d) => String(ARABIC_DIGITS.indexOf(d)));
}

export function normalizeKey(str) {
  return String(str || '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/[()]/g, '')
    .trim();
}

/**
 * Price → canonical EGP number. The sheet mixes plain numbers ("8500000"),
 * thousands separators, shorthand ("8.5M", "250k") and USD quotes
 * ("$250k", "2M دولار"). USD is converted at the rate the FX module uses so a
 * USD row never lands in the EGP column at 1:1.
 */
const MAX_NUMERIC_15_2 = 9_999_999_999_999;

export function parsePrice(raw, usdEgpRate) {
  const text = convertArabicNumerals(raw).trim();
  if (!text) return { amount: 0, currency: 'EGP' };
  const lower = text.toLowerCase();
  const isUsd = lower.includes('$') || lower.includes('usd') || lower.includes('دولار') || lower.includes('دولار');

  let multiplier = 1;
  if (/million|مليون/.test(lower)) multiplier = 1_000_000;
  else if (/\bm\b|(?<=\d)m(?![a-z])/.test(lower)) multiplier = 1_000_000;
  else if (/thousand|الف|ألف/.test(lower)) multiplier = 1_000;
  else if (/(?<=\d)k(?![a-z])/.test(lower)) multiplier = 1_000;

  const m = lower.match(/\d[\d,]*(?:\.\d+)?/);
  const base = m ? parseFloat(m[0].replace(/,/g, '')) || 0 : 0;
  let amount = base * multiplier;
  let currency = 'EGP';
  if (isUsd) {
    currency = 'USD';
    amount = amount * usdEgpRate;
  }
  amount = Math.round(amount);
  if (!Number.isFinite(amount) || amount < 0 || amount > MAX_NUMERIC_15_2) {
    return { amount: 0, currency };
  }
  return { amount, currency };
}

/** Sheet availability → listings.status (the value the public feed filters on). */
export function parseStatus(availability, dealType) {
  const text = `${availability || ''} ${dealType || ''}`.toLowerCase();
  if (/sold|اتباعت|مباع/.test(text)) return 'sold';
  if (/rented|تم الايجار|مؤجر/.test(text)) return 'rented';
  if (/off market|off-market|no answer|مغلق/.test(text)) return 'off-market';
  // Negations first: "Not Available" contains "available".
  if (/not available|unavailable|not confirmed|غير متاح|غير مؤكد|pending verification/.test(text)) {
    return 'pending';
  }
  if (/available|متاح/.test(text)) return 'active';
  return 'pending';
}

export function parseDealType(raw) {
  const text = String(raw || '').toLowerCase();
  if (/rent|ايجار|إيجار/.test(text)) return 'rent';
  if (/resale|إعادة|اعادة/.test(text)) return 'resale';
  if (/primary|ابتدائي|أول/.test(text)) return 'primary';
  return 'sale';
}

/**
 * Prices that cannot be true, so the unit cannot be shown.
 *
 * 2026-12-20, owner decision: "we are not fixing a price - we do not know the
 * right price, and guessing is worse than silence. We exclude the rows that
 * cannot possibly be right." The rules, his words:
 *
 *   1. any sale unit under 100,000 EGP
 *   2. any rent whose monthly rent is above 1,000,000 EGP
 *
 * A third rule - price zero or empty - he rejected once the counts came back:
 * it would have removed 3,910 of 14,781 units. "A unit with no price is not a
 * wrong unit - its price is 'on request'. What gets fixed is the display, not
 * the record." So a row without a price is NOT withheld here; the card says
 * "Price on request" instead.
 *
 * Nothing here rewrites a price. The row keeps the sheet's number; only
 * publish_status is forced to REVIEW_REQUIRED, so the unit leaves the public
 * feed and stays visible to a human in the review queue.
 */
export const PRICE_FLOOR_SALE = 100_000;
export const PRICE_CEILING_RENT = 1_000_000;

export function impossiblePriceRule({ deal_type, price }) {
  const amount = Number(price) || 0;
  // No price is not a wrong price: the card shows "Price on request".
  if (amount <= 0) return null;
  if (deal_type === 'rent') {
    return amount > PRICE_CEILING_RENT ? 'rent_above_ceiling' : null;
  }
  return amount < PRICE_FLOOR_SALE ? 'sale_below_floor' : null;
}

export function parsePhotos(raw) {
  if (!raw) return [];
  return String(raw)
    .split(/[|\n,]/)
    .map((s) => s.trim())
    .filter((s) => /^https?:\/\//i.test(s))
    .filter((s, i, arr) => arr.indexOf(s) === i);
}

/**
 * Is this cell value a photo the site would actually show? (2026-12-30)
 *
 * Mirrors the public predicate — apps/sierra-estates-realty/lib/inventory/
 * photo-links.ts (listingPhotoLinks), lib/inventory/normalize.ts
 * (hasPendingPhoto) and lib/media/remote-media.ts (isDeadMediaUrl,
 * isNotAUnitPhoto) — so "the sheet has a photo" and "the site can show it"
 * cannot mean two different things. Plain JS because this script runs without
 * the Next build; the test file pins the agreement.
 *
 * WHY IT MATTERS: the row payload used to carry `images: photos` on every row,
 * and PostgREST merges duplicates by column, so an empty cell wrote [] over
 * whatever photo the row already had. 712 owner rows marked "active (supabase)"
 * have an empty photo cell, which means every nightly run erased them.
 */
const STOCK_PHOTO_PATTERNS = [
  'unsplash.com',
  'placeholder',
  'stock',
  'pexels.com',
  'pixabay.com',
  'images.pexels',
  'via.placeholder',
  'dummyimage',
  'lorempixel',
];
const NOT_A_UNIT_PHOTO_HOSTS = new Set([
  'images.unsplash.com',
  'drive.google.com',
  'drive.usercontent.google.com',
  'docs.google.com',
]);
const ACTIVE_SUPABASE_HOST = 'tyubilswpgmyjiaiyogh.supabase.co';
const isNonCanonicalSupabaseHost = (host) =>
  host.endsWith('.supabase.co') && host !== ACTIVE_SUPABASE_HOST;

export function isUsableSheetPhoto(value) {
  if (typeof value !== 'string') return false;
  const raw = value.trim();
  if (!raw || /\s/.test(raw)) return false;
  let url;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  if (url.protocol !== 'https:') return false;
  if (!url.hostname.includes('.')) return false;
  const lower = raw.toLowerCase();
  if (STOCK_PHOTO_PATTERNS.some((p) => lower.includes(p))) return false;
  const host = url.hostname.toLowerCase();
  if (NOT_A_UNIT_PHOTO_HOSTS.has(host)) return false;
  if (isNonCanonicalSupabaseHost(host)) return false;
  if (host.endsWith('.supabase.co') && url.pathname.includes('/storage/')) return false;
  return true;
}

export function normalizePhone(raw) {
  const digits = convertArabicNumerals(raw).replace(/[^0-9]/g, '');
  if (!digits) return '';
  if (digits.length === 10 && digits.startsWith('1')) return `0${digits}`;
  if (digits.length === 12 && digits.startsWith('20')) return `0${digits.slice(2)}`;
  return digits;
}

function toInt(raw) {
  const m = convertArabicNumerals(raw).match(/\d+/);
  const n = m ? parseInt(m[0], 10) : 0;
  return Number.isFinite(n) && n >= 0 && n <= 1000 ? n : 0;
}

/**
 * Invisible characters are not part of a compound name (2026-12-26).
 *
 * Master_Inventory holds "\u200eEl Shorouk City" with a leading U+200E
 * LEFT-TO-RIGHT MARK. The mark survives every equality and LIKE comparison, so
 * one compound becomes two in the catalogue, the filters and the map, and
 * nothing in the sheet looks wrong. Control and format characters are removed
 * and whitespace is collapsed; nothing else about the name is touched, so no
 * canonical-naming decision is taken here.
 */
export function cleanCompound(raw) {
  return String(raw ?? '')
    .replace(/[\u0000-\u001F\u007F\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function toFloat(raw) {
  const m = convertArabicNumerals(raw).match(/\d[\d,]*(?:\.\d+)?/);
  const n = m ? parseFloat(m[0].replace(/,/g, '')) : 0;
  return Number.isFinite(n) && n >= 0 && n <= MAX_NUMERIC_15_2 ? n : 0;
}

/**
 * Does this sheet cell hold a number a numeric(15,2) column cannot store?
 * Reads the first number in the cell the same way parsePrice/toFloat do, so the
 * counter agrees with the clamp that actually happened.
 */
function exceedsNumeric15_2(raw) {
  const m = convertArabicNumerals(String(raw ?? '')).match(/\d[\d,]*(?:\.\d+)?/);
  if (!m) return false;
  const n = parseFloat(m[0].replace(/,/g, ''));
  if (!Number.isFinite(n)) return false;
  // A multiplier in the cell ("12 million") makes the stored value larger.
  const lower = String(raw ?? '').toLowerCase();
  const multiplier = /million|مليون/.test(lower) ? 1_000_000 : /thousand|الف|ألف/.test(lower) ? 1_000 : 1;
  return n * multiplier > MAX_NUMERIC_15_2;
}

/** Deterministic row id, so a re-run updates instead of duplicating. */
export function listingIdFor(code) {
  return String(code || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '_');
}

function columnIndex(header) {
  const map = {};
  header.forEach((h, i) => {
    map[normalizeKey(h)] = i;
  });
  const find = (names) => {
    for (const name of names) {
      const key = normalizeKey(name);
      if (key in map) return map[key];
    }
    return -1;
  };
  const resolved = {};
  for (const [field, names] of Object.entries(SHEET_COLUMNS)) resolved[field] = find(names);
  return resolved;
}

/**
 * Turn sheet values into listings payloads. Pure: no I/O, so the CI test can
 * assert the whole mapping without a network.
 */
export function buildRows(values, { usdEgpRate = 48, pinFor = () => null } = {}) {
  if (!values?.length) return { rows: [], stats: { read: 0, skippedNoCode: 0 } };
  const header = values[0];
  const cols = columnIndex(header);
  const rows = [];
  let skippedNoCode = 0;
  const outOfRangeDetail = [];
  const quarantined = [];
  const impossiblePrice = [];
  const emptyRows = [];
  // Rows the sheet says are available, with photos, size and price, and no
  // bedroom count. Held since 2026-12-28 and named here in Arabic, because the
  // person who can fix one is looking at the sheet, not at this log.
  const heldForSpecs = [];
  // Rows whose photo cell carried nothing the site can show (2026-12-30).
  const photoCellEmpty = [];
  // The owner's header row is his own; never require him to rename a column for
  // this script. If the "Unit Code" header is absent (it was blanked on the
  // 16-11-2026 master sheet), fall back to column A -- the column every row's
  // unit code has always lived in -- and record that we did.
  let codeColumnFallback = false;
  if (cols.code < 0 && values.length > 1) {
    const firstColFilled = values.slice(1).filter((r) => String((r || [])[0] ?? '').trim()).length;
    if (firstColFilled > 0) {
      cols.code = 0;
      codeColumnFallback = true;
      process.stderr.write(
        'WARN: no "Unit Code" header found in row 1; falling back to column A ' +
        `(${firstColFilled} non-empty values). Ask the owner to restore the header.\n`,
      );
    }
  }

  for (let i = 1; i < values.length; i++) {
    const raw = values[i] || [];
    const at = (field) => (cols[field] >= 0 ? String(raw[cols[field]] ?? '').trim() : '');
    const code = at('code');
    if (!code) {
      skippedNoCode++;
      continue;
    }
    const compound = cleanCompound(at('compound'));
    const dealType = parseDealType(at('deal'));
    const status = parseStatus(at('availability'), at('deal'));
    const { amount: price } = parsePrice(at('price'), usdEgpRate);
    const area = toFloat(at('area'));
    // Was either source cell a number too large for a numeric(15,2) column?
    // parsePrice and toFloat both clamp to 0 in that case, so the row is not
    // lost, but the count has to be visible in the report rather than only in
    // a 400 from PostgREST.
    const outOfRangeNumeric = exceedsNumeric15_2(at('price')) || exceedsNumeric15_2(at('area'));
    if (outOfRangeNumeric) {
      // 2026-12-20: the owner asked to see the literal sheet cells for the
      // rows whose digits a numeric(15,2) column cannot hold. These are the
      // raw strings as stored in the sheet, unparsed and unrounded — what the
      // row says, not what this script would make of it.
      outOfRangeDetail.push({
        code,
        compound: at('compound'),
        type: at('type'),
        area: at('area'),
        price: at('price'),
      });
    }
    const photos = parsePhotos(at('photos'));
    // THE SHEET HAS TWO PHONE COLUMNS AND USUALLY ONLY ONE IS FILLED
    // (2026-12-31). Owner_Phone is blank on most rows while Phone carries the
    // number - 4,995 of 7,206 rows. columnIndex() resolves a field to the FIRST
    // alias column it finds, so at('ownerPhone') read the blank Owner_Phone cell
    // and returned '': the row went to the database with no contact, the gate
    // held the unit for "no owner contact", and the storefront lost the unit.
    // Read every alias and take the first that carries digits.
    const firstPhoneCell = () => {
      for (const name of ['Owner_Phone', 'Phone']) {
        const idx = header.findIndex((h) => normalizeKey(h) === normalizeKey(name));
        if (idx < 0) continue;
        const value = String(raw[idx] ?? '').trim();
        if (/\d/.test(value)) return value;
      }
      return '';
    };
    // The number this row will carry, or '' when no cell says anything usable.
    const ownerPhone = normalizePhone(firstPhoneCell());
    // Only a cell that carries a URL the site would show counts as "the sheet
    // has a photo". A stock picture, a bare "https://" or the words "No
    // Photos" are not new information about this unit.
    const usablePhotos = photos.filter(isUsableSheetPhoto);
    const pin = pinFor(compound);
    // A row on the quarantine list is not publishable no matter what the sheet
    // says. The sheet itself is never edited: this is the override, and taking
    // the code off the list restores the unit on the next sync.
    const quarantinedRow = QUARANTINE_BY_CODE.get(code);
    if (quarantinedRow) {
      quarantined.push({
        code,
        sheet_status: status,
        publish_status: 'REVIEW_REQUIRED',
        reason: quarantinedRow.reason,
      });
    }
    // An empty row - no area, no type, no photo - is not a unit the card can
    // show. Owner decision, 2026-12-20: withhold it, never delete it.
    const emptyRow = !(area > 0) && !at('type') && photos.length === 0;
    if (emptyRow) emptyRows.push({ code, reason: 'صفوف فاضية استُبعدت' });
    const priceRule = impossiblePriceRule({ deal_type: dealType, price });
    if (priceRule) {
      impossiblePrice.push({
        code,
        deal_type: dealType,
        price,
        price_currency: 'EGP',
        rule: priceRule,
      });
    }
    // THE INTAKE RULE (owner decision, 2026-12-28): a unit does not publish on
    // its photos alone. The sheet has a Bedrooms column and the public gate
    // refuses a row without a count, so a row that leaves it empty is held here
    // instead of being written as PUBLISHABLE and quietly refused later. The
    // row is never edited and never deleted: only publish_status is held.
    const bedrooms = toInt(at('bedrooms'));
    const missingSpecs = bedrooms > 0 ? [] : ['عدد غرف النوم'];
    if (missingSpecs.length && status === 'active' && !quarantinedRow && !priceRule && !emptyRow) {
      heldForSpecs.push({
        code,
        compound,
        sheet_row: i + 1,
        missing: missingSpecs,
        reason_ar: `مش هتتنشر: ناقص ${missingSpecs.join('، ')} — اكتب العدد في عمود Bedrooms في الشيت.`,
      });
    }
    const isOwnerRow = !/broker|وسيط/.test(at('advertiser').toLowerCase());
    const driveMediaFolderLink = at('driveMediaFolderLink');
    const driveMediaStatus = at('driveMediaStatus');
    const assignedTo = at('assignedTo');
    const outreachStatus = at('outreachStatus');
    const nextFollowupDate = at('nextFollowupDate');
    let creativeStatus = at('creativeStatus');
    const socialStatus = at('socialStatus');
    if (!creativeStatus && driveMediaStatus.toUpperCase().includes('VERIFIED_AUTHENTIC_OWNER_MEDIA')) {
      creativeStatus = 'PENDING';
    }
    const driveMediaGateFailed =
      isOwnerRow &&
      cols.driveMediaStatus >= 0 &&
      driveMediaStatus.length > 0 &&
      !(
        driveMediaStatus.toUpperCase().includes('VERIFIED') &&
        Boolean(compound) &&
        area > 0 &&
        bedrooms > 0 &&
        price > 0 &&
        Boolean(dealType)
      );

    const publishable =
      status === 'active' &&
      !quarantinedRow &&
      !priceRule &&
      !emptyRow &&
      missingSpecs.length === 0 &&
      !driveMediaGateFailed;

    const row = {
      id: listingIdFor(code),
      code,
      unit_code: code,
      title: [compound, code].filter(Boolean).join(' - '),
      compound,
      location_area: compound,
      city: pin?.zone || null,
      deal_type: dealType,
      price,
      price_currency: 'EGP',
      area_sqm: area,
      bedrooms,
      bathrooms: toInt(at('bathrooms')),
      finishing_type: at('finishing') || null,
      furnishing_status: at('furnishing') || null,
      floor: at('floor') || null,
      owner_type: isOwnerRow ? 'owner' : 'broker',
      owner_phone: normalizePhone(at('ownerPhone')) || null,
      description: at('description') || null,
      // PHOTOS ARE ONLY WRITTEN WHEN THE SHEET HAS SOME (2026-12-30).
      // PostgREST merges duplicates column by column, so a key that is present
      // is a write and a key that is absent is untouched. An empty or unusable
      // cell therefore leaves the row's stored photo alone instead of erasing
      // it; a cell with a real photo replaces it. Rows split into two shapes
      // here and groupByKeySignature keeps them in separate batches.
      ...(usablePhotos.length
        ? { images: usablePhotos, img: usablePhotos[0], photo_count: usablePhotos.length }
        : {}),
      latitude: pin ? pin.lat : null,
      longitude: pin ? pin.lng : null,
      location_coords: pin ? { type: 'Point', coordinates: [pin.lng, pin.lat] } : null,
      status,
      publish_status: publishable ? 'PUBLISHABLE' : 'REVIEW_REQUIRED',
      sync_source: SYNC_SOURCE,
      last_sync_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
      raw_data: {
        sheet_source: `${MASTER_TAB}`,
        sheet_row: i + 1,
        sheet_price_raw: at('price') || null,
        sheet_availability_raw: at('availability') || null,
        sheet_market: at('market') || null,
        sheet_last_contact: at('lastContact') || null,
        drive_media_folder_link: driveMediaFolderLink || null,
        drive_media_status: driveMediaStatus || null,
        assigned_to: assignedTo || null,
        outreach_status: outreachStatus || null,
        next_followup_date: nextFollowupDate || null,
        creative_status: creativeStatus || null,
        social_status: socialStatus || null,
      },
      // Report-only flag, stripped before the row is sent to PostgREST.
      outOfRangeNumeric,
    };
    rows.push(row);
    // Every row whose cell gave the sync nothing usable. Its stored photo is
    // left exactly as it is; this list is what the run reports so the gap is
    // visible instead of looking like a deletion.
    if (usablePhotos.length === 0) photoCellEmpty.push({ code, compound, cell: at('photos').slice(0, 80) });
  }
  return {
    rows,
    stats: {
      read: values.length - 1,
      skippedNoCode,
      codeColumnFallback,
      outOfRangeDetail,
      quarantined,
      impossiblePrice,
      emptyRows,
      heldForSpecs,
      photoCellEmpty,
    },
  };
}

// ── Google Sheets ───────────────────────────────────────────────────────────

function loadServiceAccount(env = process.env) {
  const raw = env.GOOGLE_SERVICE_ACCOUNT_JSON || env.GOOGLE_SERVICE_ACCOUNT_KEY;
  if (!raw) throw new Error('GOOGLE_SERVICE_ACCOUNT_JSON is not set');
  const text = raw.trim().startsWith('{') ? raw : Buffer.from(raw, 'base64').toString('utf8');
  return JSON.parse(text);
}

export async function googleAccessToken(serviceAccount) {
  const now = Math.floor(Date.now() / 1000);
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
  const claim = Buffer.from(
    JSON.stringify({
      iss: serviceAccount.client_email,
      scope: 'https://www.googleapis.com/auth/spreadsheets.readonly',
      aud: 'https://oauth2.googleapis.com/token',
      iat: now,
      exp: now + 3600,
    })
  ).toString('base64url');
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(`${header}.${claim}`);
  const signature = signer.sign(serviceAccount.private_key.replace(/\\n/g, '\n')).toString('base64url');
  const assertion = `${header}.${claim}.${signature}`;

  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    }),
  });
  if (!res.ok) throw new Error(`Google token exchange failed: ${res.status} ${await res.text()}`);
  const body = await res.json();
  return body.access_token;
}

export async function readSheet(token, sheetId, tab = MASTER_TAB) {
  const range = encodeURIComponent(`'${tab}'!A:Y`);
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${sheetId}/values/${range}?majorDimension=ROWS`;
  const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  if (!res.ok) throw new Error(`Sheets read failed: ${res.status} ${await res.text()}`);
  const body = await res.json();
  return body.values || [];
}

// ── Supabase ────────────────────────────────────────────────────────────────

function supabaseEnv(env = process.env) {
  const url = env.SUPABASE_URL || env.NEXT_PUBLIC_SUPABASE_URL;
  const key = env.SUPABASE_SERVICE_ROLE_KEY || env.SUPABASE_SECRET_KEY;
  if (!url) throw new Error('SUPABASE_URL is not set');
  if (!key) throw new Error('SUPABASE_SERVICE_ROLE_KEY is not set');
  return { url: url.replace(/\/$/, ''), key };
}

function headers(key, extra = {}) {
  return { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', ...extra };
}

/** Every page of a table read, so the 1000-row PostgREST cap cannot hide rows. */
async function readAll(url, key, path, pageSize = 1000) {
  const out = [];
  for (let from = 0; ; from += pageSize) {
    const res = await fetch(`${url}/rest/v1/${path}`, {
      headers: headers(key, { Range: `${from}-${from + pageSize - 1}` }),
    });
    if (!res.ok) throw new Error(`GET ${path} failed: ${res.status} ${await res.text()}`);
    const page = await res.json();
    out.push(...page);
    if (page.length < pageSize) break;
    if (out.length > 60_000) break;
  }
  return out;
}

const median = (nums) => {
  if (!nums.length) return null;
  const sorted = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};

/**
 * Compound pin lookup, in order of trust:
 *   1. the pin already stored on listings rows for that compound (median),
 *   2. public.compounds (lat/lng),
 *   3. the gazetteer.
 * Nothing is guessed; a compound absent from all three comes back null.
 */
export async function buildPinIndex(url, key) {
  const pins = new Map();
  const rows = await readAll(url, key, 'listings?select=compound,latitude,longitude&latitude=not.is.null&longitude=not.is.null');
  const grouped = new Map();
  for (const r of rows) {
    const key = normalizeKey(r.compound);
    if (!key) continue;
    const list = grouped.get(key) || [];
    list.push([Number(r.latitude), Number(r.longitude)]);
    grouped.set(key, list);
  }
  for (const [compound, list] of grouped) {
    pins.set(compound, {
      lat: median(list.map((p) => p[0])),
      lng: median(list.map((p) => p[1])),
      source: 'listings',
      samples: list.length,
    });
  }

  const compounds = await readAll(url, key, 'compounds?select=name,lat,lng,zone');
  for (const c of compounds) {
    const key = normalizeKey(c.name);
    if (!key || c.lat == null || c.lng == null) continue;
    if (!pins.has(key)) pins.set(key, { lat: Number(c.lat), lng: Number(c.lng), zone: c.zone, source: 'compounds' });
  }

  for (const [name, [lat, lng]] of Object.entries(GAZETTEER)) {
    if (!pins.has(name)) pins.set(name, { lat, lng, source: 'gazetteer' });
  }
  return pins;
}

/** Existing rows for these codes → id + status, so a re-run updates in place. */
export async function readExisting(url, key, codes) {
  const found = new Map();
  const BATCH = 80;
  for (let i = 0; i < codes.length; i += BATCH) {
    const slice = codes.slice(i, i + BATCH);
    const filter = slice.map((c) => `"${c.replace(/"/g, '')}"`).join(',');
    const res = await fetch(`${url}/rest/v1/listings?select=id,code,status,publish_status&code=in.(${encodeURIComponent(filter)})`, {
      headers: headers(key),
    });
    if (!res.ok) throw new Error(`existing-row read failed: ${res.status} ${await res.text()}`);
    for (const row of await res.json()) {
      const k = String(row.code || '').trim().toUpperCase();
      if (k && !found.has(k)) found.set(k, row);
    }
  }
  return found;
}

const NORMALIZED = {
  active: 'published',
  available: 'published',
  verified: 'published',
  published: 'draft',
  archived: 'archived',
  pending: 'pending_verification',
  'pending review': 'pending_verification',
  'off-market': 'off_market',
  'off market': 'off_market',
};

const normalize = (s) => NORMALIZED[String(s || '').toLowerCase()] || String(s || '').toLowerCase();

/** Mirrors public.can_transition_listing so the DB guard never aborts a batch. */
export function canTransition(from, to) {
  const a = normalize(from);
  const b = normalize(to);
  if (a === b) return true;
  const allowed = {
    draft: ['pending_verification', 'archived'],
    pending_verification: ['verified', 'draft', 'archived'],
    verified: ['published', 'pending_verification', 'archived'],
    published: ['reserved', 'rented', 'off_market', 'expired', 'pending_verification', 'archived'],
    reserved: ['sold', 'rented', 'published', 'archived'],
    rented: ['published', 'archived'],
    off_market: ['published', 'archived'],
    expired: ['pending_verification', 'archived'],
  };
  return (allowed[a] || []).includes(b);
}

async function upsert(url, key, rows, hasId = true) {
  const endpoint = hasId
    ? `${url}/rest/v1/listings?on_conflict=id`
    : `${url}/rest/v1/listings`;
  const prefer = hasId
    ? 'resolution=merge-duplicates,return=minimal'
    : 'return=minimal';
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: headers(key, { Prefer: prefer }),
    body: JSON.stringify(rows),
  });
  if (!res.ok) throw new Error(`upsert failed: ${res.status} ${(await res.text()).slice(0, 500)}`);
}

/**
 * Upsert a chunk, and when PostgREST rejects it, name the row that broke it.
 *
 * The scheduled run on 2026-12-20 died with
 *   400 {"code":"22003","message":"numeric field overflow",
 *        "details":"A field with precision 15, scale 2 must round to an
 *        absolute value less than 10^13."}
 * after writing 700 of 5,829 rows, and the error carried no unit code. A batch
 * of 100 rows cannot say which one it was, so the operator gets a database code
 * and a row count and has to go looking. On failure this narrows to the row and
 * reports its code and any value that is too large for the column, which is the
 * only part a person can act on.
 */
async function upsertOrName(url, key, chunk, hasId = true) {
  try {
    await upsert(url, key, chunk, hasId);
    return;
  } catch (err) {
    if (chunk.length === 1) {
      const row = chunk[0];
      const tooLarge = Object.entries(row)
        .filter(([, value]) => typeof value === 'number' && Number.isFinite(value) && Math.abs(value) >= 1e13)
        .map(([field, value]) => `${field}=${value}`);
      throw new Error(
        `upsert rejected unit ${row.code || row.unit_code || row.id || '(no code)'}` +
        (tooLarge.length
          ? ` — value too large for a numeric(15,2) column: ${tooLarge.join(', ')}`
          : ' — no oversized numeric field in the row, so the overflow comes from a column this script does not set') +
        ` — ${err.message}`,
      );
    }
    // Narrow the failing chunk row by row; the first row to throw is the one.
    for (const row of chunk) {
      await upsert(url, key, [row], hasId);
    }
    throw err;
  }
}

/**
 * Group rows by identical sorted key signature so PostgREST never rejects a
 * mixed batch with PGRST102 ("All object keys must match").
 */
export function groupByKeySignature(rows) {
  const groups = new Map();
  for (const row of rows) {
    const sig = Object.keys(row).sort().join('|');
    const bucket = groups.get(sig);
    if (bucket) bucket.push(row);
    else groups.set(sig, [row]);
  }
  return [...groups.values()];
}

/** Exact key, then a punctuation-insensitive key. No fuzzy guessing. */
export function makePinResolver(pins) {
  const collapsed = new Map();
  for (const [k, v] of pins) collapsed.set(k.replace(/[^a-z0-9\u0600-\u06FF]/g, ''), v);
  return (compound) => {
    const key = normalizeKey(compound);
    if (!key) return null;
    if (pins.has(key)) return { ...pins.get(key), source: pins.get(key).source || 'provided' };
    const loose = key.replace(/[^a-z0-9\u0600-\u06FF]/g, '');
    if (collapsed.has(loose)) {
      const hit = collapsed.get(loose);
      return { ...hit, source: hit.source || 'provided' };
    }
    return null;
  };
}

export async function sync(options = {}) {
  const env = options.env || process.env;
  const apply = Boolean(options.apply);
  const limit = Number(options.limit || 0);
  const sheetId = options.sheetId || env.MASTER_SHEET_ID || DEFAULT_SHEET_ID;
  const usdEgpRate = Number(env.USD_EGP_RATE || 48);

  let values;
  if (options.fromFile) {
    const fs = await import('node:fs');
    values = JSON.parse(fs.readFileSync(options.fromFile, 'utf8'));
  } else {
    const token = env.GOOGLE_OAUTH_ACCESS_TOKEN || (await googleAccessToken(loadServiceAccount(env)));
    console.log(`reading sheet ${sheetId} ...`);
    values = await readSheet(token, sheetId);
    console.log(`sheet rows read (incl. header): ${values.length}`);
  }
  if (!values.length) throw new Error('Master_Inventory is empty');

  let pins;
  let url = null;
  let key = null;
  if (options.pinsFile) {
    const fs = await import('node:fs');
    pins = new Map(
      Object.entries(JSON.parse(fs.readFileSync(options.pinsFile, 'utf8'))).map(([k, v]) => [normalizeKey(k), v])
    );
    for (const [name, [lat, lng]] of Object.entries(GAZETTEER)) {
      if (!pins.has(name)) pins.set(name, { lat, lng, source: 'gazetteer' });
    }
  } else {
    ({ url, key } = supabaseEnv(env));
    pins = await buildPinIndex(url, key);
  }
  const pinFor = makePinResolver(pins);

  let { rows, stats } = buildRows(values, { usdEgpRate, pinFor });
  if (limit > 0) rows = rows.slice(0, limit);

  const existing = url ? await readExisting(url, key, rows.map((r) => r.code)) : new Map();

  const report = {
    sheetId,
    generatedAt: new Date().toISOString(),
    mode: apply ? 'apply' : 'dry-run',
    sheetRows: stats.read,
    skippedNoCode: stats.skippedNoCode,
    codeColumnFallback: Boolean(stats.codeColumnFallback),
    parsed: rows.length,
    withCoordinates: rows.filter((r) => r.latitude != null).length,
    withoutCoordinates: rows.filter((r) => r.latitude == null).length,
    withPhotos: rows.filter((r) => (r.images || []).length > 0).length,
    publishable: rows.filter((r) => r.publish_status === 'PUBLISHABLE').length,
    // One number instead of five. A unit the public feed can defend is one the
    // API is allowed to serve AND that has a pin AND a photo — the three
    // conditions together, not each counted on its own.
    publishableWithPinAndPhoto: rows.filter(
      (r) => r.publish_status === 'PUBLISHABLE' && r.latitude != null && (r.images || []).length > 0,
    ).length,
    // 2026-12-20: a number, not a log line. A cell whose digits exceed what a
    // numeric(15,2) column can hold is clamped to 0 by parsePrice/toFloat, and
    // the run that died on 2026-12-20T09:33Z did so with no way to tell how
    // many rows were affected. This counter is that answer, and it is expected
    // to be 0 — a non-zero value names a real row to go and look at.
    rowsRejectedByRange: rows.filter((r) => r.outOfRangeNumeric).length,
    // Which rows, not just how many. A count alone sends somebody hunting; five
    // unit codes are something a person can open in the sheet and decide about.
    // Codes only — never the value, because a wrong price is his call, not a
    // script's.
    rowsRejectedByRangeCodes: rows.filter((r) => r.outOfRangeNumeric).map((r) => r.code).slice(0, 50),
    // The cells themselves, for the rows named above. Codes say which row;
    // this says what is in it. Read-only — nothing here is written anywhere.
    rowsRejectedByRangeDetail: (stats.outOfRangeDetail || []).slice(0, 50),
    // 2026-12-20, owner decision: these units are withheld from the public feed
    // because their sheet cells are broken, not because the sync failed. Reported
    // on every run so the withheld count never drifts silently.
    quarantinedRows: stats.quarantined || [],
    // "صفوف فاضية استُبعدت" - rows with no area, no type and no photo. Withheld
    // from the feed; the sheet and every cell in it are untouched.
    emptyRows: stats.emptyRows || [],
    // 2026-12-28, owner decision: a unit does not publish on its photos alone.
    // These rows are available, photographed, sized and priced, and carry no
    // bedroom count, so they are held at REVIEW_REQUIRED until somebody types
    // the number into the sheet. Named in Arabic, row by row: the person who
    // can fix one is looking at the sheet.
    heldForBedrooms: {
      count: (stats.heldForSpecs || []).length,
      rows: (stats.heldForSpecs || []).slice(0, 200),
    },
    // THE PHOTO CELL THAT SAID NOTHING (2026-12-30). An empty cell, a stock
    // picture or the words "No Photos" is not an instruction to delete a photo:
    // those rows keep whatever the database already holds. Counted and listed
    // so the operator can see how much of the sheet has no photography instead
    // of reading it as rows the sync dropped.
    photoCellEmpty: {
      count: (stats.photoCellEmpty || []).length,
      rows: (stats.photoCellEmpty || []).slice(0, 200),
    },
    // Already live before the condition existed, and still incomplete. Kept on
    // the site on purpose, and listed here so the gap is worked off rather than
    // forgotten.
    grandfatheredLive: [],
    // 2026-12-20, owner decision: rows whose price cannot be true are withheld
    // from the feed, never corrected. No price is rewritten anywhere in this
    // script; the number in the sheet stays exactly as the owner typed it.
    impossiblePrice: {
      sale_below_floor: (stats.impossiblePrice || []).filter((r) => r.rule === 'sale_below_floor').length,
      rent_above_ceiling: (stats.impossiblePrice || []).filter((r) => r.rule === 'rent_above_ceiling').length,
      total: (stats.impossiblePrice || []).length,
      rows: (stats.impossiblePrice || []).slice(0, 100),
    },
    newRows: 0,
    updatedRows: 0,
    deferredStatus: [],
    missingPins: [],
    byStatus: {},
    pinSources: {},
  };

  const seenPin = new Set();
  const missingPin = new Set();
  for (const row of rows) {
    if (row.latitude == null) {
      missingPin.add(row.compound || '(blank)');
    } else if (!seenPin.has(row.compound)) {
      seenPin.add(row.compound);
      const pin = pinFor(row.compound);
      report.pinSources[`${row.compound} → ${pin.source}`] = true;
    }
    report.byStatus[row.status] = (report.byStatus[row.status] || 0) + 1;
  }
  report.missingPins = [...missingPin];

  const payload = [];
  for (const row of rows) {
    const match = existing.get(row.code.trim().toUpperCase());
    const body = { ...row };
    // Report-only flag; it is not a column on public.listings.
    delete body.outOfRangeNumeric;
    if (match) {
      body.id = match.id; // update the row that already holds this code
      if (!canTransition(match.status, row.status)) {
        delete body.status;
        report.deferredStatus.push({ code: row.code, stored: match.status, sheet: row.status });
      }
      // THE RULE BINDS WHAT COMES IN, NOT WHAT IS ALREADY OUT (2026-12-28).
      // A row that is live today keeps its place: it was published before the
      // bedroom condition existed, and the owner's instruction is that a live
      // unit does not disappear while its record is being filled in. Sending
      // REVIEW_REQUIRED here would demote it — the trigger only grandfathers a
      // row that arrives PUBLISHABLE — so the sync keeps saying PUBLISHABLE for
      // exactly those rows and reports them as incomplete instead.
      if (match.publish_status === 'PUBLISHABLE' && row.publish_status === 'REVIEW_REQUIRED' && row.status === 'active') {
        body.publish_status = 'PUBLISHABLE';
        report.grandfatheredLive.push({ code: row.code, compound: row.compound, missing: ['عدد غرف النوم'] });
      }
      report.updatedRows++;
    } else {
      delete body.id; // let the database mint the uuid
      report.newRows++;
    }
    payload.push(body);
  }

  if (options.payloadOut) {
    const fs = await import('node:fs');
    fs.writeFileSync(options.payloadOut, JSON.stringify(payload, null, 2));
  }

  if (apply) {
    const BATCH = 100;
    let written = 0;
    for (const group of groupByKeySignature(payload)) {
      const hasId = group.length > 0 && Object.prototype.hasOwnProperty.call(group[0], 'id');
      for (let i = 0; i < group.length; i += BATCH) {
        const chunk = group.slice(i, i + BATCH);
        await upsertOrName(url, key, chunk, hasId);
        written += chunk.length;
        process.stderr.write(`\r  written ${written}/${payload.length}`);
      }
    }
    process.stderr.write('\n');
  }

  report.sample = payload.slice(0, 3).map((r) => ({
    code: r.code,
    compound: r.compound,
    status: r.status,
    publish_status: r.publish_status,
    price: r.price,
    lat: r.latitude,
    lng: r.longitude,
    photos: (r.images || []).length,
  }));
  return report;
}

/**
 * The run, in Arabic, for the people who fill the sheet.
 *
 * The sync reads the sheet and never writes it (its Google token is
 * spreadsheets.readonly), so this block is where a data-entry person hears that
 * a unit they entered did not publish and what is missing on it. It prints
 * after the JSON report, at the end of the run.
 */
export function arabicSummary(report) {
  const held = report.heldForBedrooms || { count: 0, rows: [] };
  const kept = report.grandfatheredLive || [];
  const lines = [];
  lines.push('');
  lines.push('=== تقرير المزامنة بالعربي ===');
  lines.push(`الصفوف المقروءة من الشيت: ${report.sheetRows} — اتكتبت: ${report.publishable} وحدة قابلة للنشر.`);
  if (held.count > 0) {
    lines.push('');
    lines.push(`قاعدة ٢٨ ديسمبر: الوحدة مش بتتنشر بصورها لوحدها. ${held.count} وحدة موقوفة لحد ما يتكتب عدد غرف النوم:`);
    for (const row of held.rows) {
      lines.push(`  - ${row.code} (${row.compound || 'بدون كومباوند'}) — صف ${row.sheet_row}: ناقص ${row.missing.join('، ')}`);
    }
    if (held.count > held.rows.length) lines.push(`  ... و${held.count - held.rows.length} كمان.`);
  }
  if (kept.length > 0) {
    lines.push('');
    lines.push(`${kept.length} وحدة منشورة بالفعل وناقصها عدد غرف النوم — فضلت على الموقع زي ما هي، ومحتاجة يتكتب العدد في الشيت:`);
    for (const row of kept.slice(0, 50)) lines.push(`  - ${row.code} (${row.compound || 'بدون كومباوند'})`);
    if (kept.length > 50) lines.push(`  ... و${kept.length - 50} كمان.`);
  }
  return lines.join('\n');
}

function parseArgs(argv) {
  const args = { apply: false, limit: 0, sheetId: null, report: null, fromFile: null, pinsFile: null, payloadOut: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--apply') args.apply = true;
    else if (a === '--limit') args.limit = Number(argv[++i]);
    else if (a === '--sheet-id') args.sheetId = argv[++i];
    else if (a === '--report') args.report = argv[++i];
    else if (a === '--from-file') args.fromFile = argv[++i];
    else if (a === '--pins-file') args.pinsFile = argv[++i];
    else if (a === '--payload-out') args.payloadOut = argv[++i];
    else if (a === '--help' || a === '-h') args.help = true;
  }
  return args;
}

const isMain = process.argv[1] && process.argv[1].endsWith('sync-master-sheet.mjs');
if (isMain) {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log('node scripts/inventory/sync-master-sheet.mjs [--apply] [--limit N] [--from-file rows.json] [--pins-file pins.json] [--payload-out payload.json] [--report report.json]');
    process.exit(0);
  }
  sync(args)
    .then(async (report) => {
      const text = JSON.stringify(report, null, 2);
      console.log(text);
      console.log(arabicSummary(report));
      if (args.report) {
        const fs = await import('node:fs');
        fs.writeFileSync(args.report, text);
      }
    })
    .catch((err) => {
      // 'fetch failed' alone says nothing about which hop broke; print the cause chain.
      const causes = [];
      for (let c = err.cause; c; c = c.cause) causes.push(c.code || c.message || String(c));
      console.error(`sync failed: ${err.message}${causes.length ? ` (cause: ${causes.join(' <- ')})` : ''}`);
      process.exit(1);
    });
}
