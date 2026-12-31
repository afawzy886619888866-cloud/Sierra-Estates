'use strict';
const { normalizePhone: normalizePhoneCanonical } = require('../lib/phone-utils');
/**
 * Workflow 14: Sheets ↔ Supabase Two-Way Responsive Sync (Mission 3).
 * ─────────────────────────────────────────────────────────────────────────────
 * Synchronizes Supabase PostgreSQL (public.listings) and the Master Google
 * Sheet using batched API calls with exponential backoff and the strict
 * Data Validation rules (workflows/lib/listing-validation.js).
 *
 * SHEET STRUCTURE
 *   Tab 1 "Master_Inventory" — the full historical & operational ledger:
 *     [Unit_Code | Date_Added | Last_Action_Timestamp | Deal_Type |
 *      Canonical_Compound | Unit_Type | Area_SQM | Bedrooms | Bathrooms |
 *      Floor | Furnishing | Finishing | Price_EGP | AI_Fair_Price_Benchmark |
 *      Is_Featured_Gem | Owner_Name_Internal | Owner_Mobile_Internal |
 *      Contact_Status | Listing_Status | Sourced_By_Agent |
 *      Verified_By_Employee | Media_Links | Notes]        (23 columns, A:W)
 *
 *   Tab 2 "Real_Available_Units" — live verified inventory view:
 *     ONLY rows where Listing_Status == 'Available' AND
 *     Contact_Status == 'Verified Available', stamped with
 *     Verified_Available_Date. A unit that goes 'Contacted - No Answer' /
 *     'Sold' / 'Rented' is REMOVED from Tab 2, updated in Tab 1, and
 *     UNPUBLISHED from external feeds (publish_to_client = FALSE +
 *     automation.isPublishedToPF = FALSE).
 *
 * UPSERT RULE
 *   If the unit already exists (matched by Unit_Code ↔ listings.code /
 *   unit_code / se_code, backstopped by owner-phone + compound + type +
 *   area dedup key), the row is UPDATED IN PLACE — Price,
 *   Last_Action_Timestamp, Contact_Status, Listing_Status — never
 *   duplicated.
 *
 * TWO-WAY POLICY (newer wins, per field group)
 *   Sheets → Supabase: Contact_Status, Listing_Status, Price, Notes,
 *                        Verified_By_Employee (staff edits in the sheet).
 *   Supabase → Sheets:  everything else (intake/portal writes), plus the
 *                        same operational fields when the DB row is newer.
 *
 * BULK RESET TRIGGER
 *   `node sync.js --reset-outreach` (= /reset_outreach_status): all
 *   unverified/stale units go back to Contact_Status = 'Not Contacted Yet'
 *   for fresh owner follow-up campaigns. Confirmed 'Sold' / 'Rented' units
 *   are KEPT archived (never resurrected).
 *
 * Env: GOOGLE_SHEET_ID | TELEGRAM_MASTER_SHEET_ID | UNITS_SHEET_ID (aliases for the
 *      master workbook in config/sierra.config.json),
 *      GOOGLE_SERVICE_ACCOUNT_JSON/_KEY, SUPABASE_URL,
 *      SUPABASE_SERVICE_ROLE_KEY, SYNC_BATCH_SIZE (50),
 *      MASTER_INVENTORY_TAB (Master_Inventory), REAL_AVAILABLE_TAB
 *      (Real_Available_Units), WF_DRY_RUN
 * Exit: 0 ok · 2 unconfigured · 1 error
 */

const fs = require('fs');
const path = require('path');
const { loadWorkflowEnv, createSheetsClient } = require('../lib/google-sheets');
const { MASTER, supabase: supabaseConfig } = require('../../config/sierra-config.cjs');

loadWorkflowEnv(path.join(__dirname, '..'));

const validation = require('../lib/listing-validation');
const { dedupKey } = require('../lib/dedup-index');
const egressBreaker = require('../lib/egress-circuit-breaker');

// ── the dry-run default (2026-12-26, made explicit 2026-12-31) ─────────────
// Unset means DRY. It used to mean live: WF_DRY_RUN unset fell through to '0',
// '0' matched the not-dry list, and a run that had a credential cleared the
// master tab and rewrote it. A sync whose column contract is wrong must not be
// armed by default.
//
// Live is opt-in, and only by name: exactly 0, false or no. Everything else -
// absent, empty, '1', 'true', 'yes', 'live', a typo, a stray space - is a dry
// run. That is deliberate: an unrecognised value has to fail safe, because the
// failure mode on the other side is the owner's master inventory sheet being
// cleared and rewritten under a different column set.
const LIVE_VALUES = ['0', 'false', 'no'];
function isDryRun(value) {
  if (value === undefined || value === null) return true;
  return !LIVE_VALUES.includes(String(value).trim().toLowerCase());
}
const DRY_RUN = isDryRun(process.env.WF_DRY_RUN);
const BATCH_SIZE = parseInt(process.env.SYNC_BATCH_SIZE || '50', 10);
const MASTER_TAB = process.env.MASTER_INVENTORY_TAB || 'Master_Inventory';
const REAL_TAB = process.env.REAL_AVAILABLE_TAB || 'Real_Available_Units';
const WRITE_URL = (process.env.WF_SHEET_WRITE_URL || '').trim();
const WRITE_SECRET = (process.env.WF_SHEET_WRITE_SECRET || '').trim();
const APPS_SCRIPT_MAX_ROWS = parseInt(process.env.APPS_SCRIPT_MAX_ROWS || '250', 10);
const STATE_DIR = process.env.WF_STATE_DIR || path.join(__dirname, '..', '.state');
const HASH_CACHE_FILE = path.join(STATE_DIR, 'sheets-supabase-sync-hashes.json');

// allowDefault:false keeps this writer fail-closed (no SUPABASE_URL, no run);
// the alias chain itself lives in config/sierra-config.cjs.
const SUPABASE_URL = supabaseConfig({ allowDefault: false }).url;
const SUPABASE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

const summary = {
  dbRows: 0, sheetRows: 0, sheetToDb: 0, dbToSheet: 0,
  localMirrorRows: 0, sheetWriteOk: null, sheetWriteError: null, appsScriptStatus: null,
  realAvailable: 0, unpublished: 0, reset: 0, tier2SearchOnly: 0,
  versionConflicts: 0, appsScriptFallback: false, errors: 0,
};

function log(...args) {
  console.log(new Date().toISOString(), '[sheets-supabase-sync]', ...args);
}

// ── exponential backoff for every API call ─────────────────────────────────
async function withBackoff(fn, label, attempts = 5) {
  let lastErr = null;
  for (let i = 1; i <= attempts; i++) {
    try {
      return await fn();
    } catch (e) {
      lastErr = e;
      const retriable = !e.status || e.status >= 500 || e.status === 429;
      if (i === attempts || !retriable) break;
      const waitMs = Math.min(30000, 500 * 2 ** (i - 1)) * (1 + Math.random() * 0.3);
      log(`${label} attempt ${i} failed (${e.message}) — backing off ${Math.round(waitMs / 1000)}s`);
      await new Promise((r) => setTimeout(r, waitMs));
    }
  }
  throw lastErr;
}

// ── sheet client ───────────────────────────────────────────────────────────
function sheetCtx() {
  const spreadsheetId = MASTER.workbookId;
  const sheets = createSheetsClient(['https://www.googleapis.com/auth/spreadsheets']);
  if (!sheets || !spreadsheetId) return null;
  return { sheets, spreadsheetId };
}

const MASTER_HEADERS = [
  'Unit_Code', 'Date_Added', 'Last_Action_Timestamp', 'Deal_Type',
  'Canonical_Compound', 'Unit_Type', 'Area_SQM', 'Bedrooms', 'Bathrooms',
  'Floor', 'Furnishing', 'Finishing', 'Price_EGP', 'AI_Fair_Price_Benchmark',
  'Is_Featured_Gem', 'Owner_Name_Internal', 'Owner_Mobile_Internal',
  'Contact_Status', 'Listing_Status', 'Sourced_By_Agent',
  'Verified_By_Employee', 'Media_Links', 'Notes',
];

const REAL_HEADERS = [...MASTER_HEADERS.slice(0, 3), 'Verified_Available_Date', ...MASTER_HEADERS.slice(3)];

async function ensureTabs(ctx) {
  await withBackoff(async () => {
    const meta = await ctx.sheets.spreadsheets.get({ spreadsheetId: ctx.spreadsheetId });
    const titles = new Set((meta.data.sheets || []).map((s) => s.properties.title));
    const missing = [MASTER_TAB, REAL_TAB].filter((t) => !titles.has(t));
    if (missing.length) {
      // No addSheet. This is the sync that used to put a deleted tab back on its
      // next run, which is how the two-tab workbook would quietly un-migrate
      // itself (2026-12-26).
      throw new Error(
        `tab(s) missing and NOT created: ${missing.join(', ')}. ` +
          `Tabs present: ${[...titles].join(', ') || 'none'}. ` +
          `Point MASTER_INVENTORY_TAB / REAL_AVAILABLE_TAB at tabs that exist, or run this sync nowhere.`,
      );
    }
  }, 'ensureTabs');
}

async function readTab(ctx, tab) {
  const cols = tab === MASTER_TAB ? 'A:W' : 'A:X';
  return withBackoff(async () => {
    const res = await ctx.sheets.spreadsheets.values.get({
      spreadsheetId: ctx.spreadsheetId, range: `'${tab}'!${cols}`,
    });
    return res.data.values || [];
  }, `read:${tab}`);
}

/** Batched multi-row write (values.update per range slice — Sheets API has
 *  no cross-range batch append, so we chunk rows into range writes). */
/** 1 → A, 26 → Z, 27 → AA. Past Z the old `fromCharCode(64 + n)` produced '['. */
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

/**
 * Read the tab's own header row and map the header list this file builds rows in
 * onto it. Throws when a column this sync writes has no home in the sheet — which
 * is the case against the live 27-column master tab, whose names are the owner's,
 * not this file's snake_case ones.
 *
 * Before this, the writer cleared A2:W100000 and wrote 23 database-named columns
 * under a 27-column header: every value landed under the wrong name, four columns
 * of the owner's data stayed behind un-cleared, and the run reported success
 * (2026-12-26). Names are the contract; positions are not.
 */
async function headerOrder(ctx, tab, headers) {
  const res = await withBackoff(() => ctx.sheets.spreadsheets.values.get({
    spreadsheetId: ctx.spreadsheetId, range: `'${tab}'!A1:AZ1`,
  }), `header:${tab}`);
  const sheetHeaders = ((res.data.values || [])[0] || [])
    .map((h) => String(h == null ? '' : h).trim());
  if (!sheetHeaders.length) {
    throw new Error(`"${tab}" has no header row (A1 is empty); refusing to clear or write it.`);
  }
  const index = new Map();
  sheetHeaders.forEach((h, i) => { if (h) index.set(h.toLowerCase(), i); });
  const unmapped = headers.filter((h) => !index.has(String(h).toLowerCase()));
  if (unmapped.length) {
    throw new Error(
      `"${tab}" header does not match the columns this sync writes; nothing was cleared or written. ` +
        `Missing from the sheet: ${unmapped.join(', ')}. Sheet has: ${sheetHeaders.join(', ')}.`,
    );
  }
  const width = sheetHeaders.length;
  const apply = (row) => {
    const out = new Array(width).fill('');
    headers.forEach((h, i) => {
      const v = row[i];
      out[index.get(String(h).toLowerCase())] = v === undefined || v === null ? '' : v;
    });
    return out;
  };
  return { width, apply, sheetHeaders };
}

async function writeRows(ctx, tab, startRow, rows) {
  for (let i = 0; i < rows.length; i += BATCH_SIZE) {
    const chunk = rows.slice(i, i + BATCH_SIZE);
    const range = `'${tab}'!A${startRow + i}:${columnLetter(chunk[0].length)}${startRow + i + chunk.length - 1}`;
    await withBackoff(() => ctx.sheets.spreadsheets.values.update({
      spreadsheetId: ctx.spreadsheetId, range,
      valueInputOption: 'RAW', resource: { values: chunk },
    }), `write:${tab}`);
  }
}

// ── supabase client ────────────────────────────────────────────────────────
let sb = null;
function supabase() {
  if (sb) return sb;
  if (!SUPABASE_URL || !SUPABASE_KEY) return null;
  const { createClient } = require('@supabase/supabase-js');
  sb = createClient(SUPABASE_URL, SUPABASE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
  return sb;
}

/** Parse RFC-4180 CSV text into an array of row string arrays. */
function parseCsvText(text) {
  const rows = [];
  let row = [];
  let field = '';
  let inQ = false;
  const src = String(text || '').replace(/^\uFEFF/, '');
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (inQ) {
      if (c === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQ = false;
        }
      } else {
        field += c;
      }
    } else if (c === '"') {
      inQ = true;
    } else if (c === ',') {
      row.push(field);
      field = '';
    } else if (c === '\n') {
      row.push(field);
      field = '';
      if (row.length > 1 || row[0] !== '') rows.push(row);
      row = [];
    } else if (c !== '\r') {
      field += c;
    }
  }
  if (field !== '' || row.length) {
    row.push(field);
    if (row.length > 1 || row[0] !== '') rows.push(row);
  }
  return rows;
}

/** Escape and serialize a 2D array to RFC-4180 CSV text. */
function serializeCsvRows(headers, rows) {
  const esc = (val) => {
    const s = val === undefined || val === null ? '' : String(val);
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const out = [headers.map(esc).join(',')];
  for (const r of rows) {
    out.push(r.map(esc).join(','));
  }
  return out.join('\n') + '\n';
}

/**
 * Zero-credential public gviz CSV read fallback when Service Account creds
 * are absent. Fails open cleanly (warns and returns []) on HTTP/HTML errors.
 */
async function readPublicSheetCsv(opts = {}) {
  if (typeof opts.csvText === 'string') {
    return parseCsvText(opts.csvText);
  }
  // Workbook and tab come from config/sierra.config.json (config/sierra-config.cjs).
  const sheetId = String(opts.sheetId || MASTER.workbookId).trim();
  const gid = String(opts.gid || MASTER.tabGid).trim();
  if (!sheetId) return [];

  const fetchImpl = opts.fetchImpl || globalThis.fetch;
  if (typeof fetchImpl !== 'function') return [];

  const url = `https://docs.google.com/spreadsheets/d/${encodeURIComponent(sheetId)}/gviz/tq?tqx=out:csv&gid=${encodeURIComponent(gid)}&headers=1`;
  try {
    const res = await fetchImpl(url, {
      redirect: 'follow',
      signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(12000) : undefined,
    });
    if (!res.ok) {
      log(`public CSV fallback HTTP ${res.status} — continuing without sheet rows`);
      return [];
    }
    const body = await res.text();
    if (!body || /^\s*</.test(body)) {
      log('public CSV fallback returned HTML/empty — continuing without sheet rows');
      return [];
    }
    return parseCsvText(body);
  } catch (err) {
    log(`public CSV fallback failed (${err.message}) — continuing without sheet rows`);
    return [];
  }
}

const LISTINGS_CACHE_FILE = path.join(STATE_DIR, 'sheets-supabase-listings-cache.json');
const FULL_REFRESH_HOURS = parseFloat(process.env.SYNC_FULL_REFRESH_HOURS || '6');
const FORCE_FULL_REFRESH = /^(1|true|yes)$/i.test(process.env.SYNC_FULL_REFRESH || '0') || process.argv.includes('--full');

async function loadDbListings(overrideClient) {
  const client = overrideClient || supabase();
  if (!client) return [];
  let activeCols = [
    'id', 'code', 'unit_code', 'se_code', 'created_at', 'updated_at',
    'deal_type', 'compound', 'property_type', 'area_sqm', 'bedrooms', 'bathrooms',
    'floor_number', 'furnishing_status', 'finishing_type', 'price',
    'ai_fair_price', 'is_featured_gem', 'owner_name', 'owner_phone',
    'contact_status', 'listing_status', 'availability', 'status',
    'publish_to_client', 'automation', 'images', 'photo_count',
    'agent', 'sourced_by_agent', 'broker_name', 'broker_phone',
    'verified_by_employee', 'verified_available_date',
    'version_id', 'score_tier', 'source_channel',
  ];

  // Try incremental sync via updated_at when cache is fresh (saves ~95% Supabase egress).
  let cached = null;
  if (!overrideClient && !FORCE_FULL_REFRESH) {
    try {
      if (fs.existsSync(LISTINGS_CACHE_FILE)) {
        const parsed = JSON.parse(fs.readFileSync(LISTINGS_CACHE_FILE, 'utf8'));
        const ageHours = (Date.now() - Date.parse(parsed.fullRefreshAt || 0)) / 3600000;
        if (parsed && Array.isArray(parsed.rows) && parsed.lastSyncedAt && ageHours < FULL_REFRESH_HOURS) {
          cached = parsed;
        }
      }
    } catch (_) {
      cached = null;
    }
  }

  const fetchPages = async (sinceIso) => {
    const rows = [];
    let page = 0;
    for (;;) {
      const from = page * 1000;
      let data = null;
      let error = null;
      for (let attempt = 0; attempt < 6; attempt++) {
        let q = client.from('listings').select(activeCols.join(','));
        if (sinceIso && typeof q.gte === 'function') q = q.gte('updated_at', sinceIso);
        ({ data, error } = await q.range(from, from + 999));
        if (!error) break;
        const missingMatch = String(error.message || '').match(/column\s+(?:listings\.)?([a-z0-9_]+)\s+does\s+not\s+exist/i);
        if (!missingMatch) break;
        const badCol = missingMatch[1];
        if (!activeCols.includes(badCol)) break;
        activeCols = activeCols.filter((c) => c !== badCol);
        if (!activeCols.length) break;
      }
      if (error) throw new Error(`listings read: ${error.message}`);
      rows.push(...(data || []));
      if (!data || data.length < 1000) break;
      page++;
      if (page > 20) break; // 20k rows safety cap
    }
    return rows;
  };

  if (cached) {
    // 5-minute overlap prevents missing concurrent writes around the sync boundary.
    const sinceIso = new Date(Math.max(0, Date.parse(cached.lastSyncedAt) - 300000)).toISOString();
    const delta = await fetchPages(sinceIso);
    const byId = new Map(cached.rows.map((r) => [String(r.id), r]));
    for (const r of delta) byId.set(String(r.id), r);
    const merged = [...byId.values()];
    try {
      fs.mkdirSync(STATE_DIR, { recursive: true });
      fs.writeFileSync(LISTINGS_CACHE_FILE, JSON.stringify({
        fullRefreshAt: cached.fullRefreshAt,
        lastSyncedAt: new Date().toISOString(),
        rows: merged,
      }));
    } catch (_) {}
    log(`incremental listings read: ${delta.length} updated since ${sinceIso} (cache total=${merged.length})`);
    return merged;
  }

  const rows = await fetchPages(null);
  if (!overrideClient) {
    const nowIso = new Date().toISOString();
    try {
      fs.mkdirSync(STATE_DIR, { recursive: true });
      fs.writeFileSync(LISTINGS_CACHE_FILE, JSON.stringify({
        fullRefreshAt: nowIso,
        lastSyncedAt: nowIso,
        rows,
      }));
    } catch (_) {}
  }
  return rows;
}

// ── mapping helpers ────────────────────────────────────────────────────────
function dbRowToSheetRow(r) {
  const v = validation;
  const gate = v.enforceDealTypePriceGate(r.deal_type, Number(r.price));
  const phone = r.owner_phone ? String(r.owner_phone) : '';
  const photoCount = Number.isFinite(Number(r.photo_count))
    ? Number(r.photo_count)
    : (Array.isArray(r.images) ? r.images.length : 0);
  const inferredAdvertiserRole = r.advertiser_role || (r.broker_name || r.broker_phone ? 'broker' : null);
  const row = {
    Unit_Code: (r.code || r.unit_code || r.se_code || '').trim(),
    Date_Added: r.created_at || '',
    Last_Action_Timestamp: r.updated_at || r.created_at || '',
    Deal_Type: gate.dealType,
    Canonical_Compound: v.resolveCanonicalCompound(r.compound),
    Unit_Type: v.coerceDropdown('Unit_Type', r.property_type) || 'Apartment',
    Area_SQM: r.area_sqm ?? 'NULL',
    Bedrooms: r.bedrooms ?? 'NULL',
    Bathrooms: (r.bathroom_count ?? r.bathrooms) ?? 'NULL',
    Floor: r.floor_number ?? 'NULL',
    Furnishing: v.coerceDropdown('Furnishing', r.furnishing_status) || 'NULL',
    Finishing: v.coerceDropdown('Finishing', r.finishing_type) || 'NULL',
    Price_EGP: Number(r.price) > 0 ? Number(r.price) : 'NULL',
    AI_Fair_Price_Benchmark: Number(r.ai_fair_price) > 0 ? Number(r.ai_fair_price) : 'NULL',
    Is_Featured_Gem: r.is_featured_gem ? 'TRUE' : 'FALSE',
    Owner_Name_Internal: r.owner_name || 'NULL',
    Owner_Mobile_Internal: phone || 'NULL',
    Contact_Status: v.coerceDropdown('Contact_Status', r.contact_status) || 'Not Contacted Yet',
    Listing_Status: v.coerceDropdown('Listing_Status', r.listing_status) || 'Pending Verification',
    Sourced_By_Agent: r.sourced_by_agent || r.agent || 'NULL',
    Verified_By_Employee: r.verified_by_employee || 'NULL',
    Media_Links: Array.isArray(r.images) && r.images.length ? r.images.slice(0, 10).join(' , ') : 'NULL',
    Notes: 'NULL',
    __dbId: r.id,
    __publishToClient: !!r.publish_to_client,
    __automation: r.automation || {},
    __updatedAt: Date.parse(r.updated_at || r.created_at || 0) || 0,
    __availability: r.availability || '',
    __status: r.status || '',
    __versionId: r.version_id ?? null,
    __scoreTier: r.score_tier || null,
    __advertiserRole: inferredAdvertiserRole,
    __sourceType: r.source_type || r.source_channel || null,
    __photoCount: photoCount,
  };
  const tierInfo = classifyBrokerTier(row);
  row.__scoreTier = tierInfo.score_tier;
  row.__triggerOutreach = tierInfo.trigger_outreach;
  row.__requestPhotos = tierInfo.request_photos;
  return row;
}

const SIERRA_API_URL = (process.env.SIERRA_API_URL || 'https://sierra-estates.net').replace(/\/+$/, '');
const SIERRA_SECRET_KEY = (process.env.SIERRA_SECRET_KEY || '').trim();

function firstDefined(obj, keys) {
  for (const k of keys) {
    if (obj[k] !== undefined && obj[k] !== null && String(obj[k]).trim() !== '') {
      return obj[k];
    }
  }
  return undefined;
}

/** The one rule (workflows/lib/phone-utils.js): canonical Egyptian mobile or ''. */
function normalizeEgyptPhoneLocalOrE164(raw) {
  return normalizePhoneCanonical(raw) || '';
}

function sheetRowToRecord(headerRow, row) {
  const raw = {};
  headerRow.forEach((h, i) => { raw[String(h).trim()] = row[i] === undefined || row[i] === '' ? undefined : row[i]; });

  // Bridge live 18+3 human headers ("Unit Code", "Compound", "Price (EGP)", "Phone", "Availability", ...)
  // cleanly into canonical MASTER_HEADERS fields so both sheet formats stay 100% compatible.
  const rec = { ...raw };
  rec.Unit_Code = firstDefined(raw, ['Unit_Code', 'Unit Code', 'unit_code', 'Code', 'SE Code']);
  rec.Deal_Type = firstDefined(raw, ['Deal_Type', 'Deal Type', 'Listing_Type', 'deal_type']);
  rec.Canonical_Compound = firstDefined(raw, ['Canonical_Compound', 'Compound', 'compound']);
  rec.Price_EGP = firstDefined(raw, ['Price_EGP', 'Price (EGP)', 'Price', 'price']);
  rec.Area_SQM = firstDefined(raw, ['Area_SQM', 'Area (m²)', 'Area (m2)', 'Area']);
  rec.Bedrooms = firstDefined(raw, ['Bedrooms', 'Beds']);
  rec.Bathrooms = firstDefined(raw, ['Bathrooms', 'Baths']);
  rec.Floor = firstDefined(raw, ['Floor']);
  rec.Finishing = firstDefined(raw, ['Finishing']);
  rec.Furnishing = firstDefined(raw, ['Furnishing']);
  rec.Owner_Name_Internal = firstDefined(raw, ['Owner_Name_Internal', 'Contact Name', 'Owner_Name']);
  const phoneVal = firstDefined(raw, ['Owner_Mobile_Internal', 'Phone', 'Mobile', 'owner_phone']);
  // Never the raw value: a phone that cannot become a canonical Egyptian
  // mobile is not stored as one. The raw cell is still in `rec` (and therefore
  // in raw_data) as the evidence a person needs to fix it.
  rec.Owner_Mobile_Internal = normalizeEgyptPhoneLocalOrE164(phoneVal);
  rec.Advertiser_Type = firstDefined(raw, ['Advertiser Type', 'Advertiser_Type']);
  rec.Media_Links = firstDefined(raw, ['Media_Links', 'Photo URLs']);
  rec.Notes = firstDefined(raw, ['Notes', 'Description']);
  rec.Last_Contact_Date = firstDefined(raw, ['Last_Contact_Date', 'تاريخ اخر تواصل']);
  rec.Next_Available_Date = firstDefined(raw, ['Next_Available_Date', 'Followup_Date']);
  rec.Feedback_Status = firstDefined(raw, ['Feedback_Status']);

  // Derive Contact_Status & Listing_Status from Availability / Feedback_Status when missing
  const availRaw = String(firstDefined(raw, ['Listing_Status', 'Availability', 'Contact_Status']) || '').trim();
  if (!rec.Contact_Status) {
    if (/verified\s*available/i.test(availRaw)) rec.Contact_Status = 'Verified Available';
    else if (/no\s*answer/i.test(availRaw) || /no\s*answer/i.test(String(rec.Feedback_Status || ''))) rec.Contact_Status = 'Contacted - No Answer';
    else if (/sold|rented|not\s*available/i.test(availRaw)) rec.Contact_Status = availRaw;
    else if (/broker/i.test(String(rec.Feedback_Status || ''))) rec.Contact_Status = 'Broker Excluded';
  }
  if (!rec.Listing_Status && availRaw) {
    if (/not\s*available/i.test(availRaw)) rec.Listing_Status = 'Unavailable';
    else if (/sold/i.test(availRaw)) rec.Listing_Status = 'Sold';
    else if (/rented/i.test(availRaw)) rec.Listing_Status = 'Rented';
    else if (/^available$/i.test(availRaw)) rec.Listing_Status = 'Available';
  }
  return rec;
}

const CODE_KEYS = ['Unit_Code', 'Unit Code'];
function codeOf(rec) {
  return String(rec.Unit_Code || '').trim();
}

/**
 * Deterministic fallback row matcher `(phone_last7, compound, price)` —
 * replaces any reliance on filtered array indices.
 */
function compositeRowKey(phone, compound, price) {
  const digits = String(phone || '').replace(/\D/g, '');
  const phoneLast7 = digits.length >= 7 ? digits.slice(-7) : digits;
  if (!phoneLast7) return '';
  const comp = validation.resolveCanonicalCompound(compound || '').toLowerCase().trim();
  const numPrice = Math.round(Number(String(price ?? '').replace(/[^\d.]/g, '')) || 0);
  if (!comp || !(numPrice > 0)) return '';
  return `${phoneLast7}|${comp}|${numPrice}`;
}

/**
 * Incomplete broker group units are classified as search-only
 * (`tier_2_search_only`) and never trigger outreach or photo requests.
 */
function classifyBrokerTier(row = {}) {
  const roleSignal = [
    row.advertiser_role,
    row.__advertiserRole,
    row.source_type,
    row.__sourceType,
    row.Sourced_By_Agent,
    row.Notes,
  ].filter(Boolean).join(' ');
  const isBroker = /(?:broker|brokerage|agency|group_broker|بروكر|وسيط|مكتب)/i.test(roleSignal);

  const rawPrice = Number(String(row.Price_EGP ?? row.price ?? '').replace(/[^\d.]/g, ''));
  const rawArea = Number(String(row.Area_SQM ?? row.area_sqm ?? '').replace(/[^\d.]/g, ''));
  const mediaLinksCount = typeof row.Media_Links === 'string' && row.Media_Links !== 'NULL'
    ? row.Media_Links.split(',').map((s) => s.trim()).filter(Boolean).length
    : 0;
  const photoCount = Number.isFinite(Number(row.__photoCount ?? row.photo_count))
    ? Number(row.__photoCount ?? row.photo_count)
    : (Array.isArray(row.images) ? row.images.length : mediaLinksCount);

  const incomplete = !(rawPrice > 0) || !(rawArea > 0) || photoCount < 3;
  if (isBroker && incomplete) {
    return {
      is_broker: true,
      incomplete: true,
      score_tier: 'tier_2_search_only',
      trigger_outreach: false,
      request_photos: false,
    };
  }
  return {
    is_broker: isBroker,
    incomplete,
    score_tier: row.__scoreTier || row.score_tier || (isBroker ? 'tier_1_broker_top' : 'tier_1_top_ad'),
    trigger_outreach: !isBroker,
    request_photos: !isBroker && photoCount < 3,
  };
}

/**
 * Fallback writer when GOOGLE_SERVICE_ACCOUNT_JSON is unset:
 * POSTs JSON (`upsert_units`) directly to WF_SHEET_WRITE_URL (Code.gs Web App).
 */
/**
 * The Apps Script writer patches rows by Unit_Code through the deployed web app.
 * It cannot read the target tab's header row from here, so it cannot prove the
 * column contract the way the Sheets-API path does before it clears anything.
 * A live write down that path therefore needs a second, explicit yes - the same
 * rule as the dry-run default: absent means no.
 */
function requireAppsScriptLiveOptIn(env = process.env) {
  const v = String(env.WF_APPS_SCRIPT_LIVE ?? '').trim().toLowerCase();
  if (v === '1' || v === 'true' || v === 'yes') return true;
  throw new Error(
    'live Apps Script write refused: this path cannot read the target tab header, so it cannot prove the column contract. ' +
      'Set GOOGLE_SERVICE_ACCOUNT_JSON so the header-checked Sheets path runs, ' +
      'or set WF_APPS_SCRIPT_LIVE=1 to accept an unverified write.',
  );
}

async function pushUnitsViaAppsScript(writeUrl, payload = {}, opts = {}) {
  const targetUrl = String(writeUrl || WRITE_URL || '').trim();
  const dryRun = opts.dryRun ?? DRY_RUN;
  const body = {
    secret: opts.secret ?? WRITE_SECRET,
    action: 'upsert_units',
    tab: payload.tab || MASTER_TAB,
    realTab: payload.realTab || REAL_TAB,
    rows: Array.isArray(payload.rows) ? payload.rows : [],
    realRows: Array.isArray(payload.realRows) ? payload.realRows : [],
    headers: MASTER_HEADERS,
    realHeaders: REAL_HEADERS,
  };
  if (dryRun) {
    return {
      ok: true,
      dryRun: true,
      action: 'upsert_units',
      rowCount: body.rows.length,
      realRowCount: body.realRows.length,
      url: targetUrl || 'dry-run://wf_sheet_write_url',
    };
  }
  if (!targetUrl) {
    return { ok: false, skipped: true, reason: 'WF_SHEET_WRITE_URL_UNSET' };
  }
  const fetchImpl = opts.fetchImpl || globalThis.fetch;
  if (typeof fetchImpl !== 'function') {
    throw new Error('fetch_unavailable_for_apps_script_push');
  }
  const res = await fetchImpl(targetUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  let parsed = null;
  try {
    parsed = await res.json();
  } catch {
    parsed = await res.text().catch(() => '');
  }
  return { ok: !!res.ok, status: res.status, body: parsed };
}

/** Row equality for the Real tab rebuild. */
function realAvailableRow(mapped, verifiedDate) {
  return [
    mapped.Unit_Code, mapped.Date_Added, mapped.Last_Action_Timestamp, verifiedDate || '',
    mapped.Deal_Type, mapped.Canonical_Compound, mapped.Unit_Type, mapped.Area_SQM,
    mapped.Bedrooms, mapped.Bathrooms, mapped.Floor, mapped.Furnishing, mapped.Finishing,
    mapped.Price_EGP, mapped.AI_Fair_Price_Benchmark, mapped.Is_Featured_Gem,
    // Tab 2 is team-facing: mask the internal mobile (100***1490 form).
    mapped.Owner_Name_Internal, maskPhone(mapped.Owner_Mobile_Internal),
    mapped.Contact_Status, mapped.Listing_Status, mapped.Sourced_By_Agent,
    mapped.Verified_By_Employee, mapped.Media_Links, mapped.Notes,
  ];
}

function maskPhone(phone) {
  const d = String(phone || '').replace(/\D/g, '').slice(-10);
  if (d.length !== 10) return 'NULL';
  return `${d.slice(0, 3)}***${d.slice(-4)}`;
}

// ── the sync ───────────────────────────────────────────────────────────────
async function main() {
  const ctx = sheetCtx();
  const client = supabase();
  const useAppsScript = Boolean(!ctx && WRITE_URL);
  if (!client && !DRY_RUN) {
    console.log('UNCONFIGURED: SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY missing');
    process.exit(2);
  }
  if (useAppsScript) {
    summary.appsScriptFallback = true;
  }

  // ── BULK RESET MODE (/reset_outreach_status) ────────────────────────────
  if (process.argv.includes('--reset-outreach')) {
    if (!client) {
      console.log('UNCONFIGURED: --reset-outreach requires Supabase (SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY)');
      process.exit(2);
    }
    await resetOutreachStatus(ctx, client);
    console.log(`SUMMARY ${JSON.stringify(summary)}`);
    process.exit(summary.errors > 0 ? 1 : 0);
  }

  log(`sync start${DRY_RUN ? ' (DRY-RUN)' : ''}${useAppsScript ? ' (AppsScript-fallback)' : ctx ? '' : ' (local-mirror-fallback)'} — master=${MASTER_TAB} real=${REAL_TAB} batch=${BATCH_SIZE}`);
  if (!DRY_RUN) {
    // A live run has to be visible in the log, not inferred from the absence of
    // a DRY-RUN marker. Anyone reading this transcript should be able to tell
    // within one line that a destructive write is about to happen, what it will
    // touch, and which variable armed it.
    const book = ctx?.spreadsheetId || MASTER.workbookId || '(unresolved workbook)';
    log('════════ LIVE RUN ════════');
    log(`LIVE RUN — armed by WF_DRY_RUN=${JSON.stringify(process.env.WF_DRY_RUN)} (live values: ${LIVE_VALUES.join(', ')}).`);
    log(`LIVE RUN — this run will CLEAR and REWRITE '${MASTER_TAB}' and '${REAL_TAB}' in workbook ${book}.`);
    log('LIVE RUN — both tabs\' header rows are read first; a header this sync cannot map aborts before anything is cleared.');
    log('════════ LIVE RUN ════════');
  }
  const circuit = egressBreaker.getCircuitState(STATE_DIR);
  if (circuit.open) {
    log(`SKIPPED — Supabase egress circuit OPEN until ${circuit.until} (${circuit.reason})`);
    console.log(`SUMMARY ${JSON.stringify({ ...summary, skippedCircuitOpen: true })}`);
    process.exit(0);
  }
  if (ctx && !DRY_RUN) await ensureTabs(ctx);

  // 1. Load both sides (with immediate egress circuit-breaker trip on 402/429/exceed_egress_quota).
  let dbRows = [];
  if (client) {
    try {
      dbRows = await withBackoff(() => loadDbListings(client), 'db-load');
    } catch (err) {
      const det = egressBreaker.detectEgressQuotaError(err?.status || err?.httpStatus, err?.message || err);
      if (det.tripped) {
        await egressBreaker.tripCircuit({ source: 'sheets-supabase-sync', status: err?.status || 402, detail: err?.message, stateDir: STATE_DIR });
        summary.errors++;
        console.log(`SUMMARY ${JSON.stringify({ ...summary, circuitTripped: true })}`);
        process.exit(1);
      }
      throw err;
    }
  }
  const sheetRaw = ctx ? await readTab(ctx, MASTER_TAB) : await readPublicSheetCsv();
  const sheetHash = egressBreaker.computeSheetDigest(sheetRaw);
  const hashCache = egressBreaker.loadSyncHashCache(HASH_CACHE_FILE);
  if (hashCache.sheetHash && hashCache.sheetHash === sheetHash && !DRY_RUN) {
    log('No sheet delta since last sync_hash — skipping writes to preserve Supabase egress');
    summary.skippedUnchanged = Math.max(0, sheetRaw.length - 1);
    console.log(`SUMMARY ${JSON.stringify(summary)}`);
    process.exit(0);
  }
  summary.dbRows = dbRows.length;
  const header = sheetRaw[0] || MASTER_HEADERS;
  const sheetRecs = sheetRaw.slice(1).map((r) => sheetRowToRecord(header, r));
  summary.sheetRows = sheetRecs.length;

  const dbMapped = dbRows.map(dbRowToSheetRow);
  const dbByCode = new Map();
  const dbByComposite = new Map();
  const dbByDedup = new Map();
  for (const m of dbMapped) {
    if (m.__scoreTier === 'tier_2_search_only') summary.tier2SearchOnly++;
    if (codeOf(m)) dbByCode.set(codeOf(m), m);
    const compKey = compositeRowKey(
      m.Owner_Mobile_Internal === 'NULL' ? null : m.Owner_Mobile_Internal,
      m.Canonical_Compound,
      m.Price_EGP === 'NULL' ? null : m.Price_EGP,
    );
    if (compKey && !dbByComposite.has(compKey)) dbByComposite.set(compKey, m);
    const dk = dedupKey({
      ownerPhone: m.Owner_Mobile_Internal === 'NULL' ? null : m.Owner_Mobile_Internal,
      compound: m.Canonical_Compound, unitType: m.Unit_Type, areaSqm: m.Area_SQM === 'NULL' ? null : m.Area_SQM,
    });
    if (!dbByDedup.has(dk)) dbByDedup.set(dk, m);
  }

  // 2. Sheets → Supabase: operational fields where the sheet row is newer.
  //    Match strictly by Unit_Code (Col A) or (phone_last7, compound, price) — never filtered index.
  const dbUpdates = [];
  for (const rec of sheetRecs) {
    const code = codeOf(rec);
    const compKey = compositeRowKey(
      rec.Owner_Mobile_Internal === 'NULL' ? null : rec.Owner_Mobile_Internal,
      rec.Canonical_Compound,
      rec.Price_EGP === 'NULL' ? null : rec.Price_EGP,
    );
    if (!code && !compKey) continue;
    const match = (code ? dbByCode.get(code) : null)
      || (compKey ? dbByComposite.get(compKey) : null)
      || dbByDedup.get(dedupKey({
        ownerPhone: rec.Owner_Mobile_Internal === 'NULL' ? null : rec.Owner_Mobile_Internal,
        compound: rec.Canonical_Compound, unitType: rec.Unit_Type, areaSqm: rec.Area_SQM === 'NULL' ? null : rec.Area_SQM,
      }));
    if (!match) continue;
    const sheetTs = Date.parse(rec.Last_Action_Timestamp || 0) || 0;
    if (sheetTs <= match.__updatedAt) continue; // DB newer — DB → Sheets instead
    const patch = {};
    if (rec.Contact_Status && rec.Contact_Status !== match.Contact_Status) patch.contact_status = validation.coerceDropdown('Contact_Status', rec.Contact_Status) || rec.Contact_Status;
    if (rec.Listing_Status && rec.Listing_Status !== match.Listing_Status) patch.listing_status = validation.coerceDropdown('Listing_Status', rec.Listing_Status) || rec.Listing_Status;
    if (rec.Canonical_Compound) patch.compound = validation.resolveCanonicalCompound(rec.Canonical_Compound);
    const sheetPrice = Number(String(rec.Price_EGP ?? '').replace(/[^\d.]/g, ''));
    if (Number.isFinite(sheetPrice) && sheetPrice > 0) {
      const gate = validation.enforceDealTypePriceGate(rec.Deal_Type || match.Deal_Type, sheetPrice);
      if (sheetPrice !== Number(match.Price_EGP)) patch.price = sheetPrice;
      if (gate.dealType) patch.deal_type = gate.dealType.toLowerCase() === 'rent' ? 'rent' : 'sale';
    } else if (rec.Deal_Type) {
      const dl = String(rec.Deal_Type).toLowerCase();
      patch.deal_type = dl === 'rent' ? 'rent' : 'sale';
    }
    if (rec.Last_Contact_Date) patch.last_contact_date = String(rec.Last_Contact_Date).trim();
    if (rec.Verified_By_Employee && rec.Verified_By_Employee !== match.Verified_By_Employee) patch.verified_by_employee = rec.Verified_By_Employee;
    if (rec.Notes && rec.Notes !== 'NULL' && rec.Notes !== match.Notes) patch.raw_notes = rec.Notes;
    if (rec.Next_Available_Date || rec.Feedback_Status || /^broker$/i.test(String(rec.Advertiser_Type || ''))) {
      const prevAuto = match.__automation && typeof match.__automation === 'object' ? match.__automation : {};
      patch.automation = {
        ...prevAuto,
        ...(rec.Next_Available_Date ? { next_available_date: String(rec.Next_Available_Date).trim() } : {}),
        ...(rec.Feedback_Status ? { feedback_status: String(rec.Feedback_Status).trim() } : {}),
        ...(/broker/i.test(`${rec.Advertiser_Type || ''} ${rec.Feedback_Status || ''}`) ? { is_broker: true } : {}),
      };
    }
    if (!Object.keys(patch).length) continue;
    patch.updated_at = new Date().toISOString();
    // Verified Available promotion stamps the date (Mission 3 Tab 2 rule).
    if (patch.contact_status === 'Verified Available' && patch.listing_status === 'Available') {
      patch.verified_available_date = new Date().toISOString();
    }
    dbUpdates.push({ id: match.__dbId, versionId: match.__versionId, patch, webhookRow: {
      unitCode: code || undefined,
      phone: rec.Owner_Mobile_Internal && rec.Owner_Mobile_Internal !== 'NULL' ? rec.Owner_Mobile_Internal : undefined,
      date: rec.Last_Contact_Date || undefined,
      availability: rec.Listing_Status || undefined,
      listingStatus: rec.Listing_Status || undefined,
      contactStatus: rec.Contact_Status || undefined,
      feedbackStatus: rec.Feedback_Status || undefined,
      nextAvailableDate: rec.Next_Available_Date || undefined,
      isBroker: /broker/i.test(`${rec.Advertiser_Type || ''} ${rec.Feedback_Status || ''}`),
      compound: patch.compound || undefined,
      dealType: patch.deal_type || undefined,
      price: patch.price || undefined,
    } });
  }

  // Batched DB writes with backoff + optimistic locking.
  for (let i = 0; i < dbUpdates.length; i += BATCH_SIZE) {
    const chunk = dbUpdates.slice(i, i + BATCH_SIZE);
    if (DRY_RUN || !client) { summary.sheetToDb += chunk.length; continue; }
    try {
      await withBackoff(async () => {
        for (const u of chunk) {
          if (u.versionId != null && typeof client.rpc === 'function') {
            const { data: rpcRes, error: rpcErr } = await client.rpc('rpc_update_unit_field', {
              p_unit_id: String(u.id),
              p_expected_version: Number(u.versionId),
              p_patch: u.patch,
            });
            if (!rpcErr && rpcRes && rpcRes.ok === false && rpcRes.error === 'version_conflict') {
              summary.versionConflicts++;
              continue;
            }
            if (!rpcErr && rpcRes && rpcRes.ok === true) {
              if (u.patch.raw_notes) {
                await client.from('listings').update({ raw_notes: u.patch.raw_notes }).eq('id', u.id);
              }
              continue;
            }
          }
          await client.from('listings').update(u.patch).eq('id', u.id);
        }
      }, `db-update:${i}`);
      summary.sheetToDb += chunk.length;
    } catch (e) {
      const det = egressBreaker.detectEgressQuotaError(e?.status || e?.httpStatus, e?.message || e);
      if (det.tripped) {
        await egressBreaker.tripCircuit({ source: 'sheets-supabase-sync', status: e?.status || 402, detail: e?.message, stateDir: STATE_DIR });
        summary.errors++;
        log(`db update chunk ${i} tripped egress circuit breaker: ${det.reason}`);
        break;
      }
      summary.errors++;
      log(`db update chunk ${i} failed: ${e.message}`);
    }
  }
  if (summary.errors === 0 && !DRY_RUN) {
    const nextRows = {};
    for (const rec of sheetRecs) {
      const k = codeOf(rec);
      if (k) nextRows[k] = egressBreaker.computeDeltaRowHash(rec);
    }
    egressBreaker.saveSyncHashCache(HASH_CACHE_FILE, {
      updatedAt: new Date().toISOString(),
      sheetHash,
      rows: nextRows,
    });
  }

  // 3. Supabase → Sheets: full ledger rewrite (DB is the merge master for
  //    non-operational fields; the upsert-in-place rule means one row per
  //    code, preserving sheet row order where possible).
  const merged = new Map(); // code/compositeKey → mapped (sheet-first order, DB content)
  for (const rec of sheetRecs) {
    const code = codeOf(rec);
    const compKey = compositeRowKey(
      rec.Owner_Mobile_Internal === 'NULL' ? null : rec.Owner_Mobile_Internal,
      rec.Canonical_Compound,
      rec.Price_EGP === 'NULL' ? null : rec.Price_EGP,
    );
    const key = code || compKey;
    if (!key) continue;
    const dbMatch = (code ? dbByCode.get(code) : null) || (compKey ? dbByComposite.get(compKey) : null);
    merged.set(codeOf(dbMatch || rec) || key, dbMatch ? mergePreferNewer(dbMatch, rec) : dbRowFromSheetRecord(rec));
  }
  for (const m of dbMapped) {
    const key = codeOf(m) || compositeRowKey(
      m.Owner_Mobile_Internal === 'NULL' ? null : m.Owner_Mobile_Internal,
      m.Canonical_Compound,
      m.Price_EGP === 'NULL' ? null : m.Price_EGP,
    );
    if (key && !merged.has(key)) merged.set(key, m);
  }
  const masterRows = [...merged.values()].map(masterRowArray);

  // 4. Real_Available_Units rebuild + external feed unpublish.
  const realRows = [];
  const unpublishIds = [];
  for (const m of merged.values()) {
    const isReal = m.Listing_Status === 'Available' && m.Contact_Status === 'Verified Available';
    if (isReal) {
      realRows.push(realAvailableRow(m, m.__verifiedAvailableDate || ''));
      continue;
    }
    // Removal rule: was live, now dead → unpublish from external feeds.
    const deadStatuses = ['Sold', 'Rented', 'Unavailable', 'Archived'];
    const deadContact = ['Sold', 'Rented', 'Not Available', 'Contacted - No Answer'];
    if ((deadStatuses.includes(m.Listing_Status) || deadContact.includes(m.Contact_Status)) && m.__publishToClient && m.__dbId) {
      unpublishIds.push(m.__dbId);
    }
  }
  summary.realAvailable = realRows.length;

  // Always write local canonical CSV mirrors in STATE_DIR/sheets-mirror when not dry-run.
  if (!DRY_RUN) {
    try {
      const mirrorDir = path.join(STATE_DIR, 'sheets-mirror');
      fs.mkdirSync(mirrorDir, { recursive: true });
      fs.writeFileSync(path.join(mirrorDir, 'Master_Inventory.csv'), serializeCsvRows(MASTER_HEADERS, masterRows), 'utf8');
      fs.writeFileSync(path.join(mirrorDir, 'Real_Available_Units.csv'), serializeCsvRows(REAL_HEADERS, realRows), 'utf8');
      summary.localMirrorRows = masterRows.length;
    } catch (mirrorErr) {
      log(`local CSV mirror warning: ${mirrorErr.message}`);
    }
  } else {
    summary.localMirrorRows = masterRows.length;
  }

  if (ctx && !DRY_RUN) {
    // Header-aligned, and the clear is only as wide as the sheet is. Both orders
    // are read before anything is cleared, so a mismatch throws while the data is
    // still there.
    const masterOrder = await headerOrder(ctx, MASTER_TAB, MASTER_HEADERS);
    const realOrder = await headerOrder(ctx, REAL_TAB, REAL_HEADERS);

    await withBackoff(() => ctx.sheets.spreadsheets.values.clear({
      spreadsheetId: ctx.spreadsheetId, range: `'${MASTER_TAB}'!A2:${columnLetter(masterOrder.width)}100000`,
    }), 'clear:master');
    if (masterRows.length) await writeRows(ctx, MASTER_TAB, 2, masterRows.map(masterOrder.apply));
    summary.dbToSheet = masterRows.length;

    await withBackoff(() => ctx.sheets.spreadsheets.values.clear({
      spreadsheetId: ctx.spreadsheetId, range: `'${REAL_TAB}'!A2:${columnLetter(realOrder.width)}100000`,
    }), 'clear:real');
    if (realRows.length) await writeRows(ctx, REAL_TAB, 2, realRows.map(realOrder.apply));
    summary.sheetWriteOk = true;
  } else if (ctx && DRY_RUN) {
    summary.dbToSheet = masterRows.length;
    summary.sheetWriteOk = true;
  } else if (useAppsScript) {
    if (!DRY_RUN) requireAppsScriptLiveOptIn();
    // Prioritize realRows + most recently updated masterRows within APPS_SCRIPT_MAX_ROWS.
    const sortedRecentMaster = [...merged.values()]
      .sort((a, b) => (Date.parse(b.Last_Action_Timestamp || 0) || 0) - (Date.parse(a.Last_Action_Timestamp || 0) || 0))
      .slice(0, APPS_SCRIPT_MAX_ROWS)
      .map(masterRowArray);
    const slicedReal = realRows.slice(0, APPS_SCRIPT_MAX_ROWS);

    const pushRes = await withBackoff(
      () => pushUnitsViaAppsScript(WRITE_URL, { rows: sortedRecentMaster, realRows: slicedReal, tab: MASTER_TAB, realTab: REAL_TAB }, { dryRun: DRY_RUN }),
      'apps-script:upsert_units',
    );
    const bodyOk = Boolean(pushRes && pushRes.ok && (DRY_RUN || (typeof pushRes.body === 'object' && pushRes.body !== null && pushRes.body.ok !== false)));
    summary.appsScriptStatus = pushRes && typeof pushRes.status === 'number' ? pushRes.status : null;
    if (!bodyOk && !DRY_RUN) {
      summary.sheetWriteOk = false;
      summary.sheetWriteError = `apps_script_http_${pushRes?.status || 'error'}`;
      summary.dbToSheet = 0;
      log(`Apps Script upsert_units non-ok: status=${pushRes?.status || 'err'} (honest sheetWriteOk=false; Supabase & local CSV mirror intact)`);
    } else {
      summary.sheetWriteOk = true;
      summary.dbToSheet = DRY_RUN ? masterRows.length : sortedRecentMaster.length;
    }
  } else {
    summary.sheetWriteOk = false;
    summary.sheetWriteError = 'no_sheet_writer_configured';
    summary.dbToSheet = 0;
    log('No Google Sheets Service Account or WF_SHEET_WRITE_URL configured — local CSV mirror + Supabase ops completed');
  }

  if (!DRY_RUN && client) {
    for (let i = 0; i < unpublishIds.length; i += BATCH_SIZE) {
      const chunk = unpublishIds.slice(i, i + BATCH_SIZE);
      try {
        await withBackoff(async () => {
          for (const id of chunk) {
            await client.from('listings').update({
              publish_to_client: false,
              automation: { isPublishedToPF: false, unpublishedAt: new Date().toISOString() },
              updated_at: new Date().toISOString(),
            }).eq('id', id);
          }
        }, `unpublish:${i}`);
        summary.unpublished += chunk.length;
      } catch (e) { summary.errors++; log(`unpublish chunk ${i} failed: ${e.message}`); }
    }
  } else {
    summary.unpublished = unpublishIds.length;
  }

  // Bust remote Cloudflare / Next.js inventory cache after any DB updates so Map, Site, & Admin stay fresh
  if (!DRY_RUN && (dbUpdates.length > 0 || unpublishIds.length > 0) && SIERRA_SECRET_KEY) {
    try {
      const hookRows = dbUpdates.map((u) => u.webhookRow).filter(Boolean).slice(0, 100);
      await fetch(`${SIERRA_API_URL}/api/sync/sheet-webhook`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ secret: SIERRA_SECRET_KEY, rows: hookRows }),
        signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(8000) : undefined,
      }).catch(() => {});
    } catch (_) {}
  }

  log(`sync done: ${JSON.stringify(summary)}`);
  console.log(`SUMMARY ${JSON.stringify(summary)}`);
  process.exit(summary.errors > 0 ? 1 : 0);
}

/** DB row wins for facts; sheet wins for operational fields when newer. */
function mergePreferNewer(dbMapped, sheetRec) {
  const sheetTs = Date.parse(sheetRec.Last_Action_Timestamp || 0) || 0;
  const merged = { ...dbMapped };
  if (sheetTs > dbMapped.__updatedAt) {
    if (sheetRec.Contact_Status) merged.Contact_Status = validation.coerceDropdown('Contact_Status', sheetRec.Contact_Status) || sheetRec.Contact_Status;
    if (sheetRec.Listing_Status) merged.Listing_Status = validation.coerceDropdown('Listing_Status', sheetRec.Listing_Status) || sheetRec.Listing_Status;
    const sheetPrice = Number(String(sheetRec.Price_EGP ?? '').replace(/[^\d.]/g, ''));
    if (Number.isFinite(sheetPrice) && sheetPrice > 0) merged.Price_EGP = sheetPrice;
  }
  return merged;
}

/** Sheet-only rows (no DB twin yet) keep their sheet shape. */
function dbRowFromSheetRecord(rec) {
  const v = validation;
  return {
    Unit_Code: codeOf(rec) || 'NULL',
    Date_Added: rec.Date_Added || '',
    Last_Action_Timestamp: rec.Last_Action_Timestamp || rec.Date_Added || '',
    Deal_Type: v.coerceDropdown('Deal_Type', rec.Deal_Type) || 'Sale',
    Canonical_Compound: v.resolveCanonicalCompound(rec.Canonical_Compound),
    Unit_Type: v.coerceDropdown('Unit_Type', rec.Unit_Type) || 'Apartment',
    Area_SQM: rec.Area_SQM ?? 'NULL',
    Bedrooms: rec.Bedrooms ?? 'NULL',
    Bathrooms: rec.Bathrooms ?? 'NULL',
    Floor: rec.Floor ?? 'NULL',
    Furnishing: v.coerceDropdown('Furnishing', rec.Furnishing) || 'NULL',
    Finishing: v.coerceDropdown('Finishing', rec.Finishing) || 'NULL',
    Price_EGP: rec.Price_EGP ?? 'NULL',
    AI_Fair_Price_Benchmark: rec.AI_Fair_Price_Benchmark ?? 'NULL',
    Is_Featured_Gem: /^true$/i.test(String(rec.Is_Featured_Gem || '')) ? 'TRUE' : 'FALSE',
    Owner_Name_Internal: rec.Owner_Name_Internal || 'NULL',
    Owner_Mobile_Internal: rec.Owner_Mobile_Internal || 'NULL',
    Contact_Status: v.coerceDropdown('Contact_Status', rec.Contact_Status) || 'Not Contacted Yet',
    Listing_Status: v.coerceDropdown('Listing_Status', rec.Listing_Status) || 'Pending Verification',
    Sourced_By_Agent: rec.Sourced_By_Agent || 'NULL',
    Verified_By_Employee: rec.Verified_By_Employee || 'NULL',
    Media_Links: rec.Media_Links || 'NULL',
    Notes: rec.Notes || 'NULL',
    __dbId: null,
    __publishToClient: false,
    __verifiedAvailableDate: rec.Verified_Available_Date || '',
  };
}

function masterRowArray(m) {
  return [
    m.Unit_Code, m.Date_Added, m.Last_Action_Timestamp, m.Deal_Type,
    m.Canonical_Compound, m.Unit_Type, m.Area_SQM, m.Bedrooms, m.Bathrooms,
    m.Floor, m.Furnishing, m.Finishing, m.Price_EGP, m.AI_Fair_Price_Benchmark,
    m.Is_Featured_Gem, m.Owner_Name_Internal, m.Owner_Mobile_Internal,
    m.Contact_Status, m.Listing_Status, m.Sourced_By_Agent,
    m.Verified_By_Employee, m.Media_Links, m.Notes,
  ];
}

/** /reset_outreach_status — fresh follow-up campaigns. Confirmed Sold/Rented
 *  rows are KEPT archived (never resurrected into 'Not Contacted Yet'). */
async function resetOutreachStatus(ctx, client) {
  log(`bulk reset: Contact_Status → 'Not Contacted Yet' (stale/unverified only)${DRY_RUN ? ' (DRY-RUN)' : ''}`);

  // DB side.
  const { data: dbReset, error } = await client.from('listings')
    .update({ contact_status: 'Not Contacted Yet', updated_at: new Date().toISOString() })
    .not('contact_status', 'in', '("Verified Available","Sold","Rented","Not Available")')
    .select('id');
  if (error) { summary.errors++; log(`db reset failed: ${error.message}`); }
  else summary.reset += (dbReset || []).length;

  // Sheet side (Master_Inventory), only when Sheets API context is configured.
  let sheetResets = 0;
  if (ctx) {
    const rows = await readTab(ctx, MASTER_TAB);
    const header = rows[0] || MASTER_HEADERS;
    const out = [header];
    const contactIdx = header.findIndex((h) => String(h).trim() === 'Contact_Status');
    const listingIdx = header.findIndex((h) => String(h).trim() === 'Listing_Status');
    const tsIdx = header.findIndex((h) => String(h).trim() === 'Last_Action_Timestamp');
    for (const row of rows.slice(1)) {
      const r = [...row];
      while (r.length < header.length) r.push('');
      const contact = String(r[contactIdx] || '').trim();
      const listing = String(r[listingIdx] || '').trim();
      const keep = ['Verified Available', 'Sold', 'Rented', 'Not Available'];
      if (!keep.includes(contact) && !['Sold', 'Rented'].includes(listing)) {
        r[contactIdx] = 'Not Contacted Yet';
        r[tsIdx] = new Date().toISOString();
        sheetResets++;
      }
      out.push(r);
    }
    if (!DRY_RUN) {
      await withBackoff(() => ctx.sheets.spreadsheets.values.clear({
        spreadsheetId: ctx.spreadsheetId, range: `'${MASTER_TAB}'!A2:W100000`,
      }), 'reset:clear');
      if (out.length > 1) await writeRows(ctx, MASTER_TAB, 2, out.slice(1));
    }
  } else {
    log('resetOutreachStatus: Google Sheets API context absent — Supabase DB reset applied');
  }
  summary.reset += sheetResets;
  log(`reset done: ${JSON.stringify(summary)}`);
}

if (require.main === module) {
  main().catch((e) => {
    console.error(`sheets-supabase-sync FAILED: ${e.message}`);
    process.exit(1);
  });
}

module.exports = {
  MASTER_HEADERS,
  REAL_HEADERS,
  isDryRun,
  requireAppsScriptLiveOptIn,
  headerOrder,
  loadDbListings,
  readPublicSheetCsv,
  parseCsvText,
  dbRowToSheetRow,
  sheetRowToRecord,
  mergePreferNewer,
  masterRowArray,
  realAvailableRow,
  maskPhone,
  resetOutreachStatus,
  codeOf,
  compositeRowKey,
  classifyBrokerTier,
  pushUnitsViaAppsScript,
};
