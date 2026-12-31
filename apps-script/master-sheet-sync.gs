/**
 * Sierra Estates — Master_Inventory to Supabase listings sync (bound Apps Script)
 *
 * WHAT THIS DOES
 *   Reads the Master_Inventory tab of this spreadsheet and upserts every row that
 *   carries a Unit Code into public.listings in Supabase, using the same mapping
 *   the repository's canonical sync uses (scripts/inventory/sync-master-sheet.mjs):
 *   the same column names, the same price/status/deal parsing, the same
 *   deterministic listing id, the same coordinate resolution order and the same
 *   lifecycle guard. Nothing is written unless a run is started with apply.
 *
 * WHY APPS SCRIPT
 *   The GitHub Action needs a Google service account shared on the sheet. This
 *   script runs as the sheet's own owner, so no Google sharing is needed and it
 *   authenticates to Supabase itself.
 *
 * SETUP (once, by the owner)
 *   1. Extensions > Apps Script, paste this file over Code.gs, Save.
 *   2. Project Settings > Script properties, add:
 *        SUPABASE_SERVICE_ROLE_KEY   the project's service-role key (required)
 *        SUPABASE_URL                defaults to the project URL below
 *        USD_EGP_RATE                defaults to 48
 *        SYNC_SOURCE                 defaults to master-owner-sheet
 *        SYNC_LOG_TAB                optional tab name for run reports
 *   3. Run setupMasterSheetSync() once to grant the authorisations.
 *   4. Optional: installDailyTrigger() for a daily run at 05:20 sheet time.
 *   5. Reload the spreadsheet: a "Sierra Sync" menu appears.
 *
 * SAFETY
 *   - Dry run is the first menu item; "Sync now" asks for confirmation.
 *   - LockService prevents two runs overlapping.
 *   - A run never deletes a listing row.
 *   - The service-role key lives only in Script Properties: never in a cell,
 *     never in this file, never in the repository.
 */

// ---- Config ----------------------------------------------------------------

var DEFAULT_SUPABASE_URL = 'https://tyubilswpgmyjiaiyogh.supabase.co';
var TAB_NAME = 'Master_Inventory';
var SYNC_SOURCE_DEFAULT = 'master-owner-sheet';

var GAZETTEER = {
  'madinaty': [30.101, 31.664],
  'new cairo': [30.03, 31.47],
  'new cairo (general)': [30.03, 31.47],
  '5th settlement': [30.02, 31.52],
  'fifth settlement': [30.02, 31.52],
  'rehab': [30.058, 31.514],
  'al rehab': [30.058, 31.514],
  'الرحاب': [30.058, 31.514],
  'uptown cairo': [30.02638, 31.29015],
  'up town cairo': [30.02638, 31.29015],
  'fifth square': [30.04834, 31.53702],
  '5th square': [30.04834, 31.53702],
  'المراسم': [30.025, 31.578],
  'mivida': [30.00559, 31.53618],
  'mevida': [30.00559, 31.53618],
  'mountain view hyde park': [30.008, 31.645],
  'mountain view icity': [30.0656251, 31.59087],
  'mountain view icty': [30.0656251, 31.59087],
  'villette': [30.053, 31.598],
  'v residence': [30.053, 31.598],
  'hyde park': [30.008, 31.645],
  'palm hills new cairo': [30.0583724, 31.6020535],
  'palm hills': [30.0583724, 31.6020535],
  'eastown': [30.007, 31.491],
  'lake view': [30.0254537, 31.5399382],
  'lake view residence': [30.0254537, 31.5399382],
  'cairo festival city': [30.0328642, 31.4100122],
  'cfc': [30.0328642, 31.4100122],
  'taj city': [30.0683665, 31.4065691],
  'sodic east': [30.045, 31.6],
  'sodic': [30.045, 31.6],
  'sarai': [30.0936967, 31.706142],
  'mostakbal city': [30.0495586, 31.6140162],
  'sheikh zayed': [30.0131, 30.9766],
  'katameya heights': [29.9929435, 31.4077226],
  'katameya dunes': [30.004072, 31.5146266],
  'sodic villette': [30.0263196, 31.5487335],
  'el marasem': [30.048339, 31.53702],
  'palm hills capital gardens': [30.095, 31.685],
  'oran (festival city)': [30.028, 31.407],
  'oriana': [30.028, 31.407],
  'south academy': [30.005, 31.44],
  'south academ': [30.005, 31.44],
  'north 90': [30.045, 31.49],
  'narges': [30.033, 31.44],
  'al narges': [30.033, 31.44],
  'banafseg': [30.03, 31.45],
  'banfcg': [30.03, 31.45],
  'gardina city': [30.06, 31.44],
  'zaid': [30.0131, 30.9766],
  'sheikh zayed city': [30.0131, 30.9766]
};

/** Columns read from the sheet, by header name. Order-independent. */
var SHEET_COLUMNS = {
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
  socialStatus: ['Social_Status']
};

var ARABIC_DIGITS = ['٠', '١', '٢', '٣', '٤', '٥', '٦', '٧', '٨', '٩'];

// ---- Pure helpers (same rules as scripts/inventory/sync-master-sheet.mjs) ----

function convertArabicNumerals(str) {
  if (!str) return '';
  return String(str).replace(/[٠-٩]/g, function (d) {
    return String(ARABIC_DIGITS.indexOf(d));
  });
}

function normalizeKey(str) {
  return String(str || '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/[()]/g, '')
    .trim();
}

function parsePrice(raw, usdEgpRate) {
  var text = convertArabicNumerals(raw).trim();
  if (!text) return { amount: 0, currency: 'EGP' };
  var lower = text.toLowerCase();
  var isUsd =
    lower.indexOf('$') !== -1 ||
    lower.indexOf('usd') !== -1 ||
    lower.indexOf('دولار') !== -1;

  var multiplier = 1;
  if (/million|مليون/.test(lower)) multiplier = 1000000;
  else if (/\bm\b|(?<=\d)m(?![a-z])/.test(lower)) multiplier = 1000000;
  else if (/thousand|الف|ألف/.test(lower)) multiplier = 1000;
  else if (/(?<=\d)k(?![a-z])/.test(lower)) multiplier = 1000;

  var digits = lower.replace(/[^0-9.]/g, '');
  var base = parseFloat(digits) || 0;
  var amount = base * multiplier;
  var currency = 'EGP';
  if (isUsd) {
    currency = 'USD';
    amount = amount * usdEgpRate;
  }
  return { amount: Math.round(amount), currency: currency };
}

function parseStatus(availability, dealType) {
  var text = (String(availability || '') + ' ' + String(dealType || '')).toLowerCase();
  if (/sold|اتباعت|مباع/.test(text)) return 'sold';
  if (/rented|تم الايجار|مؤجر/.test(text)) return 'rented';
  if (/off market|off-market|no answer|مغلق/.test(text)) return 'off-market';
  if (/not available|unavailable|not confirmed|غير متاح|غير مؤكد|pending verification/.test(text)) {
    return 'pending';
  }
  if (/available|متاح/.test(text)) return 'active';
  return 'pending';
}

function parseDealType(raw) {
  var text = String(raw || '').toLowerCase();
  if (/rent|ايجار|إيجار/.test(text)) return 'rent';
  if (/resale|إعادة|اعادة/.test(text)) return 'resale';
  if (/primary|ابتدائي|أول/.test(text)) return 'primary';
  return 'sale';
}

function parsePhotos(raw) {
  if (!raw) return [];
  var seen = {};
  return String(raw)
    .split(/[|\n,]/)
    .map(function (s) { return s.trim(); })
    .filter(function (s) { return /^https?:\/\//i.test(s); })
    .filter(function (s) {
      if (seen[s]) return false;
      seen[s] = true;
      return true;
    });
}

/**
 * THE phone rule, mirrored from workflows/lib/phone-utils.js (Apps Script cannot
 * require a Node module). Keep the two in step: a value this returns '' for is a
 * value the send queue must never hold.
 *
 * 2026-12-30: this used to return whatever digits arrived, in local form. The
 * writeback then stored a 14-digit WhatsApp LID and 10-digit mobiles whose 0 a
 * numeric cell ate, and the dispatcher dialled them as +63… and +1….
 */
function normalizePhone(raw) {
  var d = convertArabicNumerals(raw).replace(/[^0-9]/g, '');
  if (!d) return '';
  if (d.indexOf('0020') === 0) d = d.substring(2);
  if (/^20201[0125][0-9]{8}$/.test(d)) d = d.substring(2);
  else if (/^2201[0125][0-9]{8}$/.test(d)) d = d.substring(1);
  else if (/^2001[0125][0-9]{8}$/.test(d)) d = '20' + d.substring(3);
  else if (/^01[0125][0-9]{8}$/.test(d)) d = '20' + d.substring(1);
  else if (/^1[0125][0-9]{8}$/.test(d)) d = '20' + d;
  return /^201[0125][0-9]{8}$/.test(d) ? d : '';
}

function toInt(raw) {
  var digits = convertArabicNumerals(raw).replace(/[^0-9]/g, '');
  return digits ? parseInt(digits, 10) : 0;
}

function toFloat(raw) {
  var digits = convertArabicNumerals(raw).replace(/[^0-9.]/g, '');
  var n = parseFloat(digits);
  return isFinite(n) ? n : 0;
}

function listingIdFor(code) {
  return String(code || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '_');
}

function columnIndex(header) {
  var map = {};
  header.forEach(function (h, i) { map[normalizeKey(h)] = i; });
  function find(names) {
    for (var i = 0; i < names.length; i++) {
      var key = normalizeKey(names[i]);
      if (key in map) return map[key];
    }
    return -1;
  }
  var resolved = {};
  for (var field in SHEET_COLUMNS) {
    if (Object.prototype.hasOwnProperty.call(SHEET_COLUMNS, field)) {
      resolved[field] = find(SHEET_COLUMNS[field]);
    }
  }
  return resolved;
}

function buildRows(values, options) {
  var usdEgpRate = (options && options.usdEgpRate) || 48;
  var pinFor = (options && options.pinFor) || function () { return null; };
  var now = (options && options.now) || new Date().toISOString();
  if (!values || !values.length) return { rows: [], stats: { read: 0, skippedNoCode: 0 } };
  var header = values[0];
  var cols = columnIndex(header);
  var rows = [];
  var skippedNoCode = 0;

  for (var i = 1; i < values.length; i++) {
    var raw = values[i] || [];
    var at = function (field) {
      if (cols[field] < 0) return '';
      var v = raw[cols[field]];
      return String(v === null || v === undefined ? '' : v).trim();
    };
    var code = at('code');
    if (!code) { skippedNoCode++; continue; }
    var compound = at('compound');
    var dealType = parseDealType(at('deal'));
    var status = parseStatus(at('availability'), at('deal'));
    var price = parsePrice(at('price'), usdEgpRate).amount;
    var area = toFloat(at('area'));
    var photos = parsePhotos(at('photos'));
    var bedrooms = toInt(at('bedrooms'));
    var pin = pinFor(compound);
    // THE INTAKE RULE (owner decision, 2026-12-28): a unit does not publish on
    // its photos alone. A row with no bedroom count is written, never deleted,
    // and held at REVIEW_REQUIRED until somebody types the number in the sheet.
    // The same condition lives in scripts/inventory/sync-master-sheet.mjs and in
    // public.listings_publish_gate(); the three must not disagree.
    var missingBedrooms = !(bedrooms > 0);
    var driveMediaLink = at('driveMediaFolderLink');
    var driveMediaStatus = at('driveMediaStatus');
    var assignedTo = at('assignedTo');
    var outreachStatus = at('outreachStatus');
    var nextFollowupDate = at('nextFollowupDate');
    var creativeStatus = at('creativeStatus');
    var socialStatus = at('socialStatus');
    var isOwnerRow = !/broker|وسيط/.test(at('advertiser').toLowerCase());
    if (!creativeStatus && driveMediaStatus.toUpperCase().indexOf('VERIFIED_AUTHENTIC_OWNER_MEDIA') !== -1) {
      creativeStatus = 'PENDING';
    }
    var hasVerifiedMedia = driveMediaStatus
      ? driveMediaStatus.toUpperCase().indexOf('VERIFIED') !== -1
      : photos.length > 0;
    var hasMandatoryPublishFields =
      Boolean(compound) && area > 0 && bedrooms > 0 && price > 0 && Boolean(dealType);
    var mediaGateOk = isOwnerRow && cols.driveMediaStatus >= 0
      ? hasVerifiedMedia && hasMandatoryPublishFields
      : !missingBedrooms;
    var publishable = status === 'active' && !missingBedrooms && mediaGateOk;

    rows.push({
      id: listingIdFor(code),
      code: code,
      unit_code: code,
      title: [compound, code].filter(Boolean).join(' - '),
      compound: compound,
      location_area: compound,
      city: pin && pin.zone ? pin.zone : null,
      deal_type: dealType,
      price: price,
      price_currency: 'EGP',
      area_sqm: area,
      bedrooms: bedrooms,
      bathrooms: toInt(at('bathrooms')),
      finishing_type: at('finishing') || null,
      furnishing_status: at('furnishing') || null,
      floor: at('floor') || null,
      owner_type: isOwnerRow ? 'owner' : 'broker',
      owner_phone: normalizePhone(at('ownerPhone')) || null,
      description: at('description') || null,
      images: photos,
      img: photos.length ? photos[0] : null,
      photo_count: photos.length,
      latitude: pin ? pin.lat : null,
      longitude: pin ? pin.lng : null,
      location_coords: pin ? { type: 'Point', coordinates: [pin.lng, pin.lat] } : null,
      status: status,
      publish_status: publishable ? 'PUBLISHABLE' : 'REVIEW_REQUIRED',
      sync_source: options && options.syncSource ? options.syncSource : SYNC_SOURCE_DEFAULT,
      last_sync_at: now,
      updated_at: now,
      raw_data: {
        sheet_source: TAB_NAME,
        sheet_row: i + 1,
        sheet_price_raw: at('price') || null,
        sheet_availability_raw: at('availability') || null,
        sheet_market: at('market') || null,
        sheet_last_contact: at('lastContact') || null,
        drive_media_folder_link: driveMediaLink || null,
        drive_media_status: driveMediaStatus || null,
        assigned_to: assignedTo || null,
        outreach_status: outreachStatus || null,
        next_followup_date: nextFollowupDate || null,
        creative_status: creativeStatus || null,
        social_status: socialStatus || null
      }
    });
  }
  return { rows: rows, stats: { read: values.length - 1, skippedNoCode: skippedNoCode } };
}

var NORMALIZED = {
  'active': 'published',
  'available': 'published',
  'verified': 'published',
  'published': 'draft',
  'archived': 'archived',
  'pending': 'pending_verification',
  'pending review': 'pending_verification',
  'off-market': 'off_market',
  'off market': 'off_market'
};

function normalizeStatus(s) {
  var k = String(s || '').toLowerCase();
  return NORMALIZED[k] || k;
}

/** Mirrors public.can_transition_listing so the DB guard never aborts a batch. */
function canTransition(from, to) {
  var a = normalizeStatus(from);
  var b = normalizeStatus(to);
  if (a === b) return true;
  var allowed = {
    'draft': ['pending_verification', 'archived'],
    'pending_verification': ['verified', 'draft', 'archived'],
    'verified': ['published', 'pending_verification', 'archived'],
    'published': ['reserved', 'rented', 'off_market', 'expired', 'pending_verification', 'archived'],
    'reserved': ['sold', 'rented', 'published', 'archived'],
    'rented': ['published', 'archived'],
    'off_market': ['published', 'archived'],
    'expired': ['pending_verification', 'archived']
  };
  return (allowed[a] || []).indexOf(b) !== -1;
}

function median(nums) {
  if (!nums.length) return null;
  var sorted = nums.slice().sort(function (a, b) { return a - b; });
  var mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/** Exact key, then a punctuation-insensitive key. No fuzzy guessing. */
function makePinResolver(pins) {
  var collapsed = {};
  Object.keys(pins).forEach(function (k) {
    collapsed[k.replace(/[^a-z0-9\u0600-\u06FF]/g, '')] = pins[k];
  });
  return function (compound) {
    var key = normalizeKey(compound);
    if (!key) return null;
    if (pins[key]) return pins[key];
    var loose = key.replace(/[^a-z0-9\u0600-\u06FF]/g, '');
    if (collapsed[loose]) return collapsed[loose];
    return null;
  };
}

// ---- Config + HTTP ---------------------------------------------------------

function config_() {
  var props = PropertiesService.getScriptProperties();
  var url = (props.getProperty('SUPABASE_URL') || DEFAULT_SUPABASE_URL).replace(/\/$/, '');
  var key = props.getProperty('SUPABASE_SERVICE_ROLE_KEY');
  if (!key) {
    throw new Error(
      'SUPABASE_SERVICE_ROLE_KEY is not set in Script properties. ' +
        'Project Settings > Script properties > add SUPABASE_SERVICE_ROLE_KEY, then run again.'
    );
  }
  return {
    url: url,
    key: key,
    usdEgpRate: Number(props.getProperty('USD_EGP_RATE') || 48),
    syncSource: props.getProperty('SYNC_SOURCE') || SYNC_SOURCE_DEFAULT,
    logTab: props.getProperty('SYNC_LOG_TAB') || ''
  };
}

function headers_(cfg, extra) {
  var h = {
    apikey: cfg.key,
    Authorization: 'Bearer ' + cfg.key,
    'Content-Type': 'application/json'
  };
  if (extra) {
    Object.keys(extra).forEach(function (k) { h[k] = extra[k]; });
  }
  return h;
}

function fetchJson_(cfg, path, method, body, extraHeaders, attempts) {
  var tries = attempts || 3;
  var lastError = null;
  for (var attempt = 1; attempt <= tries; attempt++) {
    var response;
    try {
      response = UrlFetchApp.fetch(cfg.url + path, {
        method: method || 'get',
        headers: headers_(cfg, extraHeaders),
        payload: body === undefined ? undefined : JSON.stringify(body),
        muteHttpExceptions: true,
        followRedirects: true
      });
    } catch (err) {
      lastError = err;
      Utilities.sleep(1000 * attempt);
      continue;
    }
    var code = response.getResponseCode();
    var text = response.getContentText();
    if (code >= 200 && code < 300) {
      return text ? JSON.parse(text) : null;
    }
    lastError = new Error(method + ' ' + path + ' failed: ' + code + ' ' + text.substring(0, 400));
    if (code === 429 || code >= 500) {
      Utilities.sleep(1000 * attempt);
      continue;
    }
    throw lastError;
  }
  throw lastError || new Error('request failed');
}

/** Every page of a table read, so the 1000-row PostgREST cap cannot hide rows. */
function readAll_(cfg, path, pageSize) {
  var size = pageSize || 1000;
  var out = [];
  for (var from = 0; ; from += size) {
    var page = fetchJson_(cfg, path, 'get', undefined, { Range: from + '-' + (from + size - 1) }, 3);
    if (!page || !page.length) break;
    out = out.concat(page);
    if (page.length < size) break;
    if (out.length > 60000) break;
  }
  return out;
}

/** Compound pin lookup: stored listings, then compounds, then the gazetteer. */
function buildPinIndex_(cfg) {
  var pins = {};
  var rows = readAll_(
    cfg,
    '/rest/v1/listings?select=compound,latitude,longitude&latitude=not.is.null&longitude=not.is.null'
  );
  var grouped = {};
  rows.forEach(function (r) {
    var key = normalizeKey(r.compound);
    if (!key) return;
    if (!grouped[key]) grouped[key] = [];
    grouped[key].push([Number(r.latitude), Number(r.longitude)]);
  });
  Object.keys(grouped).forEach(function (key) {
    var list = grouped[key];
    pins[key] = {
      lat: median(list.map(function (p) { return p[0]; })),
      lng: median(list.map(function (p) { return p[1]; })),
      source: 'listings',
      samples: list.length
    };
  });

  var compounds = readAll_(cfg, '/rest/v1/compounds?select=name,lat,lng,zone');
  compounds.forEach(function (c) {
    var key = normalizeKey(c.name);
    if (!key || c.lat === null || c.lng === null) return;
    if (!pins[key]) {
      pins[key] = { lat: Number(c.lat), lng: Number(c.lng), zone: c.zone, source: 'compounds' };
    }
  });

  Object.keys(GAZETTEER).forEach(function (name) {
    if (!pins[name]) {
      pins[name] = { lat: GAZETTEER[name][0], lng: GAZETTEER[name][1], source: 'gazetteer' };
    }
  });
  return pins;
}

/** Existing rows for these codes, so a re-run updates in place. */
function readExisting_(cfg, codes) {
  var found = {};
  var batch = 80;
  for (var i = 0; i < codes.length; i += batch) {
    var slice = codes.slice(i, i + batch);
    var filter = slice
      .map(function (c) { return '"' + String(c).replace(/"/g, '') + '"'; })
      .join(',');
    var path =
      '/rest/v1/listings?select=id,code,status&code=in.(' + encodeURIComponent(filter) + ')';
    var rows = fetchJson_(cfg, path, 'get');
    (rows || []).forEach(function (row) {
      var k = String(row.code || '').trim().toUpperCase();
      if (k && !found[k]) found[k] = row;
    });
  }
  return found;
}

function upsert_(cfg, rows) {
  var batch = 100;
  var written = 0;
  for (var i = 0; i < rows.length; i += batch) {
    fetchJson_(
      cfg,
      '/rest/v1/listings?on_conflict=id',
      'post',
      rows.slice(i, i + batch),
      { Prefer: 'resolution=merge-duplicates,return=minimal' }
    );
    written += Math.min(batch, rows.length - i);
  }
  return written;
}

// ---- The sync --------------------------------------------------------------

/**
 * @param {{apply:boolean, limit:number}} options
 */
function syncMasterInventory(options) {
  var opts = options || {};
  var apply = opts.apply === true;
  var limit = Number(opts.limit || 0);

  var lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) {
    throw new Error('Another sync is already running.');
  }
  try {
    var startedAt = new Date();
    var cfg = config_();
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var sheet = ss.getSheetByName(TAB_NAME);
    if (!sheet) throw new Error('Tab "' + TAB_NAME + '" not found in this spreadsheet.');

    var lastRow = sheet.getLastRow();
    var lastCol = sheet.getLastColumn();
    if (lastRow < 2) throw new Error(TAB_NAME + ' is empty');
    var values = sheet.getRange(1, 1, lastRow, lastCol).getValues();

    var pins = buildPinIndex_(cfg);
    var pinFor = makePinResolver(pins);
    var built = buildRows(values, {
      usdEgpRate: cfg.usdEgpRate,
      pinFor: pinFor,
      syncSource: cfg.syncSource
    });
    var rows = built.rows;
    if (limit > 0) rows = rows.slice(0, limit);

    var existing = readExisting_(cfg, rows.map(function (r) { return r.code; }));

    var report = {
      sheet: TAB_NAME,
      sheet_id: ss.getId(),
      started_at: startedAt.toISOString(),
      mode: apply ? 'apply' : 'dry-run',
      sheet_rows: built.stats.read,
      skipped_no_code: built.stats.skippedNoCode,
      parsed: rows.length,
      with_coordinates: 0,
      without_coordinates: 0,
      with_photos: 0,
      publishable: 0,
      new_rows: 0,
      updated_rows: 0,
      deferred_status: [],
      missing_pins: [],
      by_status: {},
      written: 0
    };

    var missingPin = {};
    var payload = [];
    rows.forEach(function (row) {
      if (row.latitude === null || row.latitude === undefined) {
        missingPin[row.compound || '(blank)'] = true;
      } else {
        report.with_coordinates++;
      }
      if (row.images.length) report.with_photos++;
      if (row.publish_status === 'PUBLISHABLE') report.publishable++;
      report.by_status[row.status] = (report.by_status[row.status] || 0) + 1;

      var match = existing[String(row.code).trim().toUpperCase()];
      var body = JSON.parse(JSON.stringify(row));
      if (match) {
        body.id = match.id;
        if (!canTransition(match.status, row.status)) {
          delete body.status;
          report.deferred_status.push({ code: row.code, stored: match.status, sheet: row.status });
        }
        report.updated_rows++;
      } else {
        delete body.id;
        report.new_rows++;
      }
      payload.push(body);
    });
    report.without_coordinates = rows.length - report.with_coordinates;
    report.missing_pins = Object.keys(missingPin);

    if (apply && payload.length) {
      report.written = upsert_(cfg, payload);
    }

    report.finished_at = new Date().toISOString();
    report.seconds = Math.round((new Date() - startedAt) / 1000);
    report.sample = payload.slice(0, 3).map(function (r) {
      return {
        code: r.code,
        compound: r.compound,
        status: r.status,
        publish_status: r.publish_status,
        price: r.price,
        lat: r.latitude,
        lng: r.longitude,
        photos: r.images.length
      };
    });

    PropertiesService.getScriptProperties().setProperty('LAST_SYNC_REPORT', JSON.stringify(report));
    writeLog_(cfg, report);
    Logger.log(JSON.stringify(report, null, 2));
    return report;
  } finally {
    lock.releaseLock();
  }
}

function writeLog_(cfg, report) {
  if (!cfg.logTab) return;
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName(cfg.logTab);
  if (!sheet) {
    // A run report is not a reason to bring a tab back. Once the workbook is the
    // two-tab design, a script that inserts its own log tab is how a deleted tab
    // reappears and the "one live view" property dies with no error anywhere.
    // The report is already in LAST_SYNC_REPORT and in the execution log; say the
    // tab is missing and create nothing (2026-12-26).
    console.error(
      'writeLog_: tab "' + cfg.logTab + '" is not in this workbook. Nothing was created. ' +
      'The run report is in Script Properties LAST_SYNC_REPORT. ' +
      'Either clear SYNC_LOG_TAB or point it at a tab that exists.'
    );
    return;
  }
  sheet.appendRow([
    report.finished_at,
    report.mode,
    report.sheet_rows,
    report.parsed,
    report.new_rows,
    report.updated_rows,
    report.written,
    report.with_coordinates,
    report.without_coordinates,
    report.publishable,
    report.seconds
  ]);
}

// ---- Menu, triggers, setup -------------------------------------------------

function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('Sierra Sync')
    .addItem('Dry run (read only)', 'menuDryRun')
    .addItem('Sync now to Supabase', 'menuSyncNow')
    .addItem('Show last sync report', 'menuShowLastReport')
    .addSeparator()
    .addItem('Install daily trigger (05:20)', 'installDailyTrigger')
    .addItem('Remove triggers', 'removeTriggers')
    .addToUi();
}

function menuDryRun() {
  var report = syncMasterInventory({ apply: false });
  SpreadsheetApp.getUi().alert(
    'Dry run finished',
    'Sheet rows: ' + report.sheet_rows +
      '\nParsed: ' + report.parsed +
      '\nNew: ' + report.new_rows +
      '\nUpdates: ' + report.updated_rows +
      '\nWith coordinates: ' + report.with_coordinates +
      '\nMissing pins: ' + report.missing_pins.length,
    SpreadsheetApp.getUi().ButtonSet.OK
  );
}

function menuSyncNow() {
  var ui = SpreadsheetApp.getUi();
  var answer = ui.alert(
    'Write to Supabase?',
    'This will upsert every Master_Inventory row into public.listings. Continue?',
    ui.ButtonSet.YES_NO
  );
  if (answer !== ui.Button.YES) return;
  var report = syncMasterInventory({ apply: true });
  ui.alert(
    'Sync finished',
    'Written: ' + report.written +
      '\nNew: ' + report.new_rows +
      '\nUpdated: ' + report.updated_rows +
      '\nDeferred status changes: ' + report.deferred_status.length,
    ui.ButtonSet.OK
  );
}

function menuShowLastReport() {
  var raw = PropertiesService.getScriptProperties().getProperty('LAST_SYNC_REPORT');
  SpreadsheetApp.getUi().alert(raw ? raw.substring(0, 1800) : 'No sync has run yet.');
}

function setupMasterSheetSync() {
  config_();
  SpreadsheetApp.getActiveSpreadsheet().toast(
    'Script properties read. Run "Dry run" from the Sierra Sync menu.',
    'Sierra Sync',
    8
  );
}

function installDailyTrigger() {
  removeTriggers();
  ScriptApp.newTrigger('scheduledSync').timeBased().atHour(5).nearMinute(20).everyDays(1).create();
}

function removeTriggers() {
  ScriptApp.getProjectTriggers().forEach(function (trigger) {
    if (trigger.getHandlerFunction() === 'scheduledSync') {
      ScriptApp.deleteTrigger(trigger);
    }
  });
}

function scheduledSync() {
  syncMasterInventory({ apply: true });
}

/** Offline self-test of the mapping rules: no network, no writes. */
function testMapping() {
  var header = [
    'Unit Code', 'Advertiser Type', 'Deal Type', 'Compound', 'Price (EGP)', 'Area (m²)',
    'Bedrooms', 'Bathrooms', 'Floor', 'Finishing', 'Furnishing', 'Contact Name', 'Phone',
    'Phone (Last 7)', 'Availability', 'Description', 'Photo URLs', 'Duplicates Merged',
    'Last_Contact_Date', 'Next_Available_Date', 'Feedback_Status', 'Sourced_By',
    'Source_Group_Name', 'Market', 'Owner_Phone', 'Source Tab', 'Listed on PF'
  ];
  var values = [
    header,
    ['MT-B14-3U-8.34M', 'Direct Owner', 'Resale', 'Madinaty', '8500000', '108', '3', '0',
      'Not Specified', 'Fully Finished', 'x', 'محمد', '1022844661', '2844661', 'Not Available',
      'desc', 'https://a/1.jpg | https://a/2.jpg', '4', '2026-10-24', '', '', '', '', 'Egypt',
      '1022844661', 'Master_Inventory', ''],
    ['WA-TEST-1', 'Broker', 'Rent', 'Mivida', '8.5M', '120', '2', '1', '', '', '', '', '', '',
      'Available', '', '', '', '', '', '', '', '', '', '01000000000', '', '']
  ];
  var out = buildRows(values, {
    usdEgpRate: 48,
    pinFor: makePinResolver({ madinaty: { lat: 1, lng: 2 } })
  });
  if (out.rows.length !== 2) throw new Error('expected 2 rows, got ' + out.rows.length);
  var a = out.rows[0];
  if (a.id !== 'mt-b14-3u-8_34m') throw new Error('id mismatch: ' + a.id);
  if (a.status !== 'pending') throw new Error('status mismatch: ' + a.status);
  if (a.deal_type !== 'resale') throw new Error('deal mismatch: ' + a.deal_type);
  if (a.price !== 8500000) throw new Error('price mismatch: ' + a.price);
  if (a.photo_count !== 2) throw new Error('photo mismatch: ' + a.photo_count);
  if (a.latitude !== 1 || a.longitude !== 2) throw new Error('pin mismatch');
  var b = out.rows[1];
  if (b.price !== 8500000) throw new Error('shorthand price mismatch: ' + b.price);
  if (b.status !== 'active') throw new Error('availability mismatch: ' + b.status);
  if (b.owner_type !== 'broker') throw new Error('advertiser mismatch: ' + b.owner_type);
  if (b.latitude !== null) throw new Error('unknown compound should not get a pin');
  Logger.log('testMapping passed: ' + JSON.stringify(out.rows.map(function (r) {
    return { id: r.id, status: r.status, price: r.price, pin: r.latitude };
  })));
  return 'ok';
}
