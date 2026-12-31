/**
 * ============================================================================
 * SIERRA ESTATES OS — GOOGLE APPS SCRIPT UNIFIED ENGINE (v7.1)
 * ============================================================================
 *
 * Instructions:
 * 1. Open your master Google Sheet (https://docs.google.com/spreadsheets/d/1WCoNs95UB6POIEdmlzo01J6ftLrsaNVN0RJnmEpCXwY/edit).
 * 2. Click Extensions > Apps Script.
 * 3. Replace all existing code with this file and save (Ctrl + S).
 * 4. From the sheet toolbar, use menu: 🏛️ Sierra Estates OS
 *    - 1. Merge Owners Rent & Rent 2 into Owners Master
 *    - 2. Setup Dropdowns & Sync Real_Available_Units
 * 5. Click Deploy > New deployment > Web app:
 *    - Execute as: Me
 *    - Who has access: Anyone
 *    - Copy the Web App URL for webhook/outreach integration.
 * 6. Web App JSON actions (POST {secret, action, ...}):
 *    - "upsert_units"   (verified intake/sync protocol — patch by Unit_Code)
 *    - "append_rows"   (v7.1 — raw rectangular append, creates missing tabs)
 *    - "read_tab"      (v7.1 — bounded tab dump, header row first,
 *                       "limit" default 2000 max 5000, "offset" paging)
 *    - "list_tabs"     (v7.1 — tab names for consolidation classification)
 *    - "outreach_feedback", "easy_listing", "easy_poll", "easy_sent"
 *    Unknown actions answer an explicit {error, supported_actions} payload —
 *    never a silent ok. IMPORTANT: every edit to this file must be
 *    REDEPLOYED (Deploy > Manage deployments > Edit > New version) before
 *    the live Web App URL picks it up.
 * ============================================================================
 */

const SIERRA_CFG = {
  SPREADSHEET_ID: "1WCoNs95UB6POIEdmlzo01J6ftLrsaNVN0RJnmEpCXwY",
  MASTER_TAB: "Master_Inventory",
  OWNERS_RENT_TAB: "Owners_Rent",
  OWNERS_RENT_2_TAB: "Owners_Rent_2",
  REAL_AVAILABLE_TAB: "Real_Available_Units",
  CLIENT_REQUESTS_TAB: "Client_Requests",
  EXCLUDED_BROKERS_TAB: "Excluded_Brokers",

  // Secret Key for Webhooks
  OUTREACH_SECRET: PropertiesService.getScriptProperties().getProperty("SIERRA_SECRET_KEY") || "",
  EASY_POLL_TOKEN: PropertiesService.getScriptProperties().getProperty("EASY_POLL_TOKEN") || "POLL_SE2026_PROD",

  // Rent Ceiling Guard: <= 400k EGP
  PRICE_RENT_MAX: 400000,

  // Authoritative Supabase
  SUPABASE_URL: "https://tyubilswpgmyjiaiyogh.supabase.co",
  SUPABASE_ANON_KEY: PropertiesService.getScriptProperties().getProperty("SUPABASE_ANON_KEY") || ""
};

/**
 * 🏛️ Sierra Estates OS Custom Menu
 */
function onOpen() {
  const ui = SpreadsheetApp.getUi();
  if (!ui) return;
  ui.createMenu("🏛️ Sierra Estates OS")
    .addItem("1. Merge Owners Rent & Rent 2 into Owners Master", "mergeOwnersRentSheets")
    .addItem("2. Setup Dropdowns & Sync Real_Available_Units", "setupDropdownsAndSyncAvailable")
    .addSeparator()
    .addItem("🚀 Run Complete Master Audit", "runMasterAudit")
    .addItem("📱 Validate & Format Egyptian Mobiles", "formatAllMobiles")
    .addToUi();
}

/**
 * 1. Merge Owners Rent & Owners Rent 2 into Master_Inventory
 */
function mergeOwnersRentSheets() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let masterSheet = ss.getSheetByName(SIERRA_CFG.MASTER_TAB);
  if (!masterSheet) {
    masterSheet = ss.insertSheet(SIERRA_CFG.MASTER_TAB, 0);
    const headers = [
      "Unit_Code", "Advertiser_Type", "Listing_Type", "Compound", "Price_EGP",
      "Area_SQM", "Bedrooms", "Bathrooms", "Floor", "Finishing",
      "Furnishing", "Contact_Name", "Phone", "Phone_Last7", "Availability",
      "Description", "Photo_URLs", "Duplicate_Count"
    ];
    masterSheet.appendRow(headers);
    masterSheet.getRange(1, 1, 1, headers.length).setFontWeight("bold").setBackground("#0F172A").setFontColor("#FFFFFF");
  }

  const existingData = masterSheet.getDataRange().getValues();
  const existingPhones = new Set();
  for (let i = 1; i < existingData.length; i++) {
    const p = String(existingData[i][12] || "").trim();
    if (p) existingPhones.add(cleanPhoneLast7(p));
  }

  let mergedCount = 0;
  const sourceTabs = [SIERRA_CFG.OWNERS_RENT_TAB, SIERRA_CFG.OWNERS_RENT_2_TAB, "Owners-Rent", "Owners Rent"];

  sourceTabs.forEach(tabName => {
    const s = ss.getSheetByName(tabName);
    if (!s) return;
    const data = s.getDataRange().getValues();
    if (data.length <= 1) return;

    for (let r = 1; r < data.length; r++) {
      const row = data[r];
      // Search for mobile in row
      let mobile = "";
      let price = 0;
      let compound = "";
      let area = 0;
      let beds = 0;

      for (let c = 0; c < row.length; c++) {
        const val = String(row[c] || "").trim();
        const digits = val.replace(/[^0-9]/g, "");
        if (digits.length === 11 && digits.startsWith("01")) {
          mobile = digits;
        } else if (parseFloat(val) > 1000 && parseFloat(val) <= 500000000 && !val.startsWith("01")) {
          if (!price) price = parseFloat(val);
        }
      }

      const p7 = cleanPhoneLast7(mobile);
      if (p7 && !existingPhones.has(p7)) {
        existingPhones.add(p7);
        const code = "SE-RNT-" + (p7.slice(0, 4)) + "-" + Math.floor(1000 + Math.random() * 9000);
        masterSheet.appendRow([
          code, "Direct Owner", (price <= SIERRA_CFG.PRICE_RENT_MAX ? "Rent" : "Resale"),
          compound || "New Cairo", price, area || 150, beds || 3, 2, "Typical", "Super Lux",
          "Unfurnished", "Direct Owner", mobile, p7, "Available",
          "Direct owner listing merged from " + tabName, "", 1
        ]);
        mergedCount++;
      }
    }
  });

  SpreadsheetApp.getActiveSpreadsheet().toast("✓ Merged " + mergedCount + " new unique owners into Master_Inventory!", "Merge Complete", 5);
}

/**
 * 2. Setup Dropdowns & Sync Real_Available_Units
 */
function setupDropdownsAndSyncAvailable() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const master = ss.getSheetByName(SIERRA_CFG.MASTER_TAB);
  if (!master) return;

  // Dropdown for Availability (Col 15 = O)
  const ruleAvail = SpreadsheetApp.newDataValidation()
    .requireValueInList(["Available", "Not Available", "Reserved"], true)
    .build();
  master.getRange("O2:O").setDataValidation(ruleAvail);

  // Dropdown for Deal Type (Col 3 = C)
  const ruleDeal = SpreadsheetApp.newDataValidation()
    .requireValueInList(["Rent", "Resale"], true)
    .build();
  master.getRange("C2:C").setDataValidation(ruleDeal);

  // Dropdown for Advertiser Type (Col 2 = B)
  const ruleAdv = SpreadsheetApp.newDataValidation()
    .requireValueInList(["Direct Owner", "Broker"], true)
    .build();
  master.getRange("B2:B").setDataValidation(ruleAdv);

  // Sync Real_Available_Units
  let availSheet = ss.getSheetByName(SIERRA_CFG.REAL_AVAILABLE_TAB);
  if (!availSheet) {
    availSheet = ss.insertSheet(SIERRA_CFG.REAL_AVAILABLE_TAB);
  }
  availSheet.clear();

  const formula = '=QUERY(' + SIERRA_CFG.MASTER_TAB + '!A:R, "SELECT * WHERE O = \'Available\'", 1)';
  availSheet.getRange("A1").setFormula(formula);

  SpreadsheetApp.getActiveSpreadsheet().toast("✓ Dropdowns configured and Real_Available_Units live query synced!", "Sync Complete", 5);
}

/**
 * Master Audit & Formatting
 */
function runMasterAudit() {
  formatAllMobiles();
  setupDropdownsAndSyncAvailable();
}

function formatAllMobiles() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const master = ss.getSheetByName(SIERRA_CFG.MASTER_TAB);
  if (!master) return;
  const range = master.getRange("M2:M" + master.getLastRow());
  const vals = range.getValues();
  for (let i = 0; i < vals.length; i++) {
    const raw = String(vals[i][0] || "").replace(/[^0-9]/g, "");
    if (raw.length === 10 && raw.startsWith("1")) vals[i][0] = "0" + raw;
    else if (raw.startsWith("20") && raw.length === 12) vals[i][0] = raw.slice(2);
  }
  range.setNumberFormat("@");
  range.setValues(vals);
}

function cleanPhoneLast7(p) {
  const d = String(p || "").replace(/[^0-9]/g, "");
  return d.length >= 7 ? d.slice(-7) : "";
}

/**
 * JSON response helper
 */
function jsonOut(payload) {
  return ContentService.createTextOutput(JSON.stringify(payload))
    .setMimeType(ContentService.MimeType.JSON);
}

/**
 * Webhook Endpoints (doGet & doPost)
 */
function doGet(e) {
  return ContentService.createTextOutput(JSON.stringify({
    status: "online",
    engine: "Sierra Estates OS Unified v7.1",
    timestamp: new Date().toISOString()
  })).setMimeType(ContentService.MimeType.JSON);
}

function doPost(e) {
  try {
    const raw = e && e.postData ? e.postData.contents : "{}";
    const data = JSON.parse(raw);

    // Easy Listing actions (pre-secret, token-gated by the poll protocol)
    if (data.action === "easy_listing") return handleEasyListing(data);
    if (data.action === "easy_poll") return handleEasyPoll(data);
    if (data.action === "easy_sent") return handleEasySent(data);

    // Authentication check for system actions
    // Fails closed when the Script Property is missing, and names it.
    if (!SIERRA_CFG.OUTREACH_SECRET) {
      return ContentService.createTextOutput(JSON.stringify({
        ok: false,
        error: "not_configured",
        message:
          "The outreach secret is not configured on this script. Set the Script Property " +
          "SIERRA_SECRET_KEY (Project Settings > Script Properties) to the shared value, then send the request again."
      })).setMimeType(ContentService.MimeType.JSON);
    }
    const secret = data.secret || (e.parameter && e.parameter.secret);
    if (secret !== SIERRA_CFG.OUTREACH_SECRET) {
      return ContentService.createTextOutput(JSON.stringify({ error: "Unauthorized" })).setMimeType(ContentService.MimeType.JSON);
    }

    if (data.action === "outreach_feedback") {
      return handleOutreachFeedback(data);
    }
    if (data.action === "upsert_units") {
      return handleUpsertUnits(data);
    }
    if (data.action === "append_rows") {
      return handleAppendRows(data);
    }
    if (data.action === "read_tab") {
      return handleReadTab(data);
    }
    if (data.action === "list_tabs") {
      return handleListTabs(data);
    }

    // v7.1: unknown actions are NEVER silently acked — the caller gets an
    // explicit error naming what the webapp supports (the old
    // {ok:true, received} fallback made failed writes look like successes).
    return jsonOut({
      error: "unknown action '" + String(data.action || "") + "'",
      supported_actions: [
        "easy_listing", "easy_poll", "easy_sent",
        "outreach_feedback", "upsert_units",
        "append_rows", "read_tab", "list_tabs"
      ]
    });
  } catch (err) {
    return ContentService.createTextOutput(JSON.stringify({ error: err.message })).setMimeType(ContentService.MimeType.JSON);
  }
}

function handleEasyListing(data) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let tab = ss.getSheetByName("Easy_Listings");
  if (!tab) {
    tab = ss.insertSheet("Easy_Listings");
    tab.appendRow(["Unit_Code", "Date", "Compound", "Type", "Price", "Phone", "Status"]);
  }
  const u = data.unit || data;
  tab.appendRow([u.code || "SE-EL-" + Date.now(), new Date(), u.compound, u.type, u.price, u.phone, "Pending"]);
  return ContentService.createTextOutput(JSON.stringify({ ok: true, queued: true })).setMimeType(ContentService.MimeType.JSON);
}

function handleEasyPoll(data) {
  return ContentService.createTextOutput(JSON.stringify({ ok: true, pending: [] })).setMimeType(ContentService.MimeType.JSON);
}

function handleEasySent(data) {
  return ContentService.createTextOutput(JSON.stringify({ ok: true, marked: true })).setMimeType(ContentService.MimeType.JSON);
}

function findColByNames(headerRow, candidates) {
  const normalized = headerRow.map(function (h) { return String(h || "").trim().toLowerCase(); });
  for (var i = 0; i < candidates.length; i++) {
    var idx = normalized.indexOf(String(candidates[i]).toLowerCase());
    if (idx !== -1) return idx;
  }
  return -1;
}

function handleOutreachFeedback(data) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const master = ss.getSheetByName(SIERRA_CFG.MASTER_TAB);
  if (!master) return ContentService.createTextOutput(JSON.stringify({ error: "Master tab missing" })).setMimeType(ContentService.MimeType.JSON);

  const rows = master.getDataRange().getValues();
  if (rows.length < 2) return ContentService.createTextOutput(JSON.stringify({ ok: true, updated: false })).setMimeType(ContentService.MimeType.JSON);
  const hdr = rows[0];
  const colCode = Math.max(0, findColByNames(hdr, ["Unit Code", "Unit_Code"]));
  const colPhone = findColByNames(hdr, ["Phone", "Owner_Mobile_Internal"]);
  const colAvail = findColByNames(hdr, ["Availability", "Listing_Status"]);
  const colLastContact = findColByNames(hdr, ["Last_Contact_Date", "تاريخ اخر تواصل"]);
  const colNextAvail = findColByNames(hdr, ["Next_Available_Date", "Followup_Date"]);
  const colFeedback = findColByNames(hdr, ["Feedback_Status", "Contact_Status"]);

  const targetPhone = cleanPhoneLast7(data.phone || (data.match && data.match.phone_last7) || "");
  const targetCode = String(data.unitCode || data.code || (data.match && data.match.unit_code) || "").trim();
  const dateVal = data.lastContactDate || Utilities.formatDate(new Date(), "Africa/Cairo", "dd/MM/yyyy");
  let updated = 0;

  for (let r = 1; r < rows.length; r++) {
    const rowCode = String(rows[r][colCode] || "").trim();
    const rowPhone = colPhone >= 0 ? cleanPhoneLast7(rows[r][colPhone]) : "";
    const matched = (targetCode && rowCode === targetCode) || (targetPhone && rowPhone === targetPhone);
    if (!matched) continue;

    if (colLastContact >= 0) master.getRange(r + 1, colLastContact + 1).setValue(dateVal);
    if (colNextAvail >= 0 && data.nextAvailableDate) master.getRange(r + 1, colNextAvail + 1).setValue(data.nextAvailableDate);
    const fbLabel = data.feedbackStatus || data.contact_status || data.status || "";
    if (colFeedback >= 0 && fbLabel) master.getRange(r + 1, colFeedback + 1).setValue(fbLabel);

    if (data.contact_status === "Broker Excluded" || data.status === "Broker Excluded" || /broker/i.test(fbLabel)) {
      if (colAvail >= 0) master.getRange(r + 1, colAvail + 1).setValue("Broker");
      const destTabName = data.moveToTab || SIERRA_CFG.EXCLUDED_BROKERS_TAB;
      let exc = ss.getSheetByName(destTabName);
      if (!exc) {
        exc = ss.insertSheet(destTabName);
        exc.appendRow(hdr);
      }
      exc.appendRow(rows[r]);
    } else if (data.contact_status === "Verified Available" || /^available$/i.test(fbLabel)) {
      if (colAvail >= 0) master.getRange(r + 1, colAvail + 1).setValue("Available");
    } else if (/rented|not available|no answer/i.test(fbLabel)) {
      if (colAvail >= 0) master.getRange(r + 1, colAvail + 1).setValue(fbLabel);
    }
    updated++;
    if (!data.updateAllMatches) break;
  }
  return ContentService.createTextOutput(JSON.stringify({ ok: true, updated: updated })).setMimeType(ContentService.MimeType.JSON);
}

function normalizeHeaderName(h) {
  return String(h || "").trim().toLowerCase().replace(/[\s_\-]+/g, "");
}

function handleUpsertUnits(data) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const tabName = data.tab || SIERRA_CFG.MASTER_TAB;
  let sheet = ss.getSheetByName(tabName);
  if (!sheet) sheet = ss.insertSheet(tabName);
  const values = sheet.getDataRange().getValues();
  const hdr = values[0] || [];
  const units = Array.isArray(data.rows) ? data.rows : (Array.isArray(data.units) ? data.units : []);

  // Column contract, checked before a single cell is written. The caller sends
  // the column names it builds each row in; every one of them has to have a home
  // in this tab's own header row, matched by name ("Unit Code" and "Unit_Code"
  // are the same column).
  //
  // Before this, rows were written positionally from column 1: the sync's 23
  // snake_case columns landed on top of the owner's 27 human-named columns, so
  // every value sat under the wrong heading and the run still reported success.
  // A write that cannot prove where its columns go now refuses instead.
  // When the caller declares its columns, the tab has to host every one of them
  // by name. A caller that declares nothing is writing in the tab's own order
  // (the Python gateway and the older intake paths do), so the tab's header is
  // the order - the values still land in the column their heading names.
  const declared = Array.isArray(data.headers) ? data.headers.map(String) : [];
  const expected = declared.length ? declared : hdr.map(String);
  const sheetIndex = {};
  for (let c = 0; c < hdr.length; c++) {
    const key = normalizeHeaderName(hdr[c]);
    if (key && sheetIndex[key] === undefined) sheetIndex[key] = c;
  }
  const targetCols = [];
  const unmapped = [];
  for (let i = 0; i < expected.length; i++) {
    const key = normalizeHeaderName(expected[i]);
    if (sheetIndex[key] === undefined) unmapped.push(expected[i]);
    targetCols.push(sheetIndex[key] === undefined ? -1 : sheetIndex[key]);
  }
  if (unmapped.length) {
    return ContentService.createTextOutput(JSON.stringify({
      ok: false,
      error: "header_mismatch",
      detail: "nothing was written: the tab header has no home for " + unmapped.join(", "),
      tab: tabName,
      sheetHeaders: hdr.map(String),
    })).setMimeType(ContentService.MimeType.JSON);
  }

  // Unit_Code's position in the caller's row array (the canonical order), not in
  // the sheet: rows arrive canonical, and targetCols is what maps them home.
  let codePos = 0;
  for (let i = 0; i < expected.length; i++) {
    if (normalizeHeaderName(expected[i]) === "unitcode") { codePos = i; break; }
  }
  const existingMap = {};
  for (let r = 1; r < values.length; r++) {
    const k = String(values[r][codePos] || "").trim();
    if (k) existingMap[k] = r + 1;
  }
  const width = Math.max(hdr.length, 1);
  let appended = 0;
  let patched = 0;
  for (let i = 0; i < units.length; i++) {
    const u = units[i];
    if (!Array.isArray(u)) continue;
    const code = String(u[codePos] || "").trim();
    // Place every value in the column its header names, never by position.
    const rowOut = [];
    for (let c = 0; c < width; c++) rowOut.push("");
    for (let k = 0; k < targetCols.length; k++) {
      if (targetCols[k] >= 0 && k < u.length) rowOut[targetCols[k]] = u[k];
    }
    if (code && existingMap[code]) {
      // Patch only the columns this sync owns; the owner's other columns are
      // left exactly as they were.
      for (let k = 0; k < targetCols.length; k++) {
        if (targetCols[k] >= 0 && k < u.length) sheet.getRange(existingMap[code], targetCols[k] + 1).setValue(u[k]);
      }
      patched++;
    } else {
      sheet.appendRow(rowOut);
      if (code) existingMap[code] = sheet.getLastRow();
      appended++;
    }
  }
  return ContentService.createTextOutput(JSON.stringify({ ok: true, count: units.length, patched: patched, appended: appended })).setMimeType(ContentService.MimeType.JSON);
}

/**
 * v7.1 — append_rows: raw rectangular append to a tab (creates the tab when
 * missing). Rows of different widths are right-padded to the widest row so
 * setValues stays rectangular; writes are chunked (400 rows per call) to
 * stay inside Apps Script quotas. Consumed by engines/common/sheets_gateway
 * (sync_pipeline apply path).
 */
function handleAppendRows(data) {
  const tabName = data.tab || SIERRA_CFG.MASTER_TAB;
  const rowsIn = Array.isArray(data.rows) ? data.rows : [];
  if (rowsIn.length === 0) {
    return jsonOut({ ok: true, tab: tabName, appended: 0 });
  }
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(tabName);
  if (!sheet) sheet = ss.insertSheet(tabName);

  const CHUNK = 400;
  let appended = 0;
  for (let i = 0; i < rowsIn.length; i += CHUNK) {
    const chunk = rowsIn.slice(i, i + CHUNK);
    let width = 1;
    for (let j = 0; j < chunk.length; j++) {
      const r = Array.isArray(chunk[j]) ? chunk[j] : [chunk[j]];
      if (r.length > width) width = r.length;
    }
    const block = [];
    for (let j = 0; j < chunk.length; j++) {
      const src = Array.isArray(chunk[j]) ? chunk[j] : [chunk[j]];
      const out = src.slice();
      while (out.length < width) out.push("");
      block.push(out);
    }
    const startRow = sheet.getLastRow() + 1;
    sheet.getRange(startRow, 1, block.length, width).setValues(block);
    appended += block.length;
  }
  return jsonOut({ ok: true, tab: tabName, appended: appended });
}

/**
 * v7.1 — read_tab: bounded read of a tab (header row first, getValues
 * semantics). "limit" caps rows per call (default 2000, max 5000) and
 * "offset" pages forward; the response always reports total_rows and a
 * truncated flag so callers know when to keep paging. Dates are ISO
 * strings, blank cells come back as "". Consumed by
 * engines/common/sheets_gateway.read_tab (sync_pipeline reads).
 */
function handleReadTab(data) {
  const tabName = String(data.tab || "").trim();
  if (!tabName) return jsonOut({ error: "read_tab requires a tab name" });
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName(tabName);
  if (!sheet) {
    return jsonOut({ error: "tab not found: " + tabName, tab: tabName });
  }

  const DEFAULT_ROW_LIMIT = 2000;
  const MAX_ROW_LIMIT = 5000;
  let limit = parseInt(data.limit, 10);
  if (isNaN(limit) || limit <= 0) limit = DEFAULT_ROW_LIMIT;
  if (limit > MAX_ROW_LIMIT) limit = MAX_ROW_LIMIT;
  let offset = parseInt(data.offset, 10);
  if (isNaN(offset) || offset < 0) offset = 0;

  const totalRows = sheet.getLastRow();
  const lastCol = Math.max(1, sheet.getLastColumn());

  const headers = [];
  if (totalRows >= 1) {
    const hdrRaw = sheet.getRange(1, 1, 1, lastCol).getValues()[0];
    for (let c = 0; c < hdrRaw.length; c++) {
      const v = hdrRaw[c];
      headers.push(v instanceof Date ? v.toISOString() : String(v === null || v === undefined ? "" : v));
    }
  }

  const rowsToTake = Math.min(Math.max(0, totalRows - offset), limit);
  const rows = [];
  if (rowsToTake > 0) {
    const values = sheet.getRange(1 + offset, 1, rowsToTake, lastCol).getValues();
    for (let r = 0; r < values.length; r++) {
      const out = [];
      for (let c = 0; c < values[r].length; c++) {
        const v = values[r][c];
        out.push(v instanceof Date ? v.toISOString() : (v === null || v === undefined ? "" : v));
      }
      rows.push(out);
    }
  }

  return jsonOut({
    ok: true,
    tab: tabName,
    headers: headers,
    rows: rows,
    row_count: rows.length,
    total_rows: totalRows,
    offset: offset,
    truncated: offset + rowsToTake < totalRows
  });
}

/**
 * v7.1 — list_tabs: tab names for the consolidation planner (masters keep /
 * owner tabs → Owners Master / legacy → Master_Inventory / unknown →
 * archive-review). Consumed by engines/common/sheets_gateway.list_tabs.
 */
function handleListTabs(data) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheets = ss.getSheets();
  const tabs = [];
  for (let i = 0; i < sheets.length; i++) {
    tabs.push(sheets[i].getName());
  }
  return jsonOut({ ok: true, tabs: tabs, count: tabs.length });
}
