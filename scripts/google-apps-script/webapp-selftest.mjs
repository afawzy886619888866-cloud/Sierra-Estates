#!/usr/bin/env node
/**
 * webapp-selftest.mjs — offline harness for the Sierra Estates OS webapp
 * (scripts/google-apps-script/GoogleAppsScript_SierraEstates_OS.gs).
 *
 * Runs the Apps Script source inside a stubbed Apps Script environment
 * (SpreadsheetApp / PropertiesService / ContentService / Utilities) with
 * plain Node — zero dependencies, zero network, zero writes anywhere.
 * Use it right after pasting an updated .gs into the Apps Script editor:
 *
 *   node scripts/google-apps-script/webapp-selftest.mjs
 *
 * Exit: 0 all checks pass · 1 one or more failures (each listed).
 *
 * CI twin: __tests__/google-apps-script-webapp.test.ts (vitest) runs the
 * same assertions in CI; keep the two in sync when adding checks.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const GS_PATH = new URL('./GoogleAppsScript_SierraEstates_OS.gs', import.meta.url);
const SECRET = 'test-sierra-secret'; // the Script Property value the stub answers
const SECRET_PROPERTY = 'SIERRA_SECRET_KEY';
let scriptPropertyValue = SECRET; // a check flips this to simulate an unset property

// ── stub Apps Script environment ────────────────────────────────────────────
function textOut(text) {
  return { text, mimeType: null, setMimeType(m) { this.mimeType = m; return this; } };
}
const ContentService = { MimeType: { JSON: 'json' }, createTextOutput: textOut };
const PropertiesService = {
  getScriptProperties: () => ({
    getProperty: (key) => (key === SECRET_PROPERTY ? scriptPropertyValue : null),
  }),
};
const Utilities = { formatDate: () => '06/12/2026' };

function makeSheet(name, initialRows) {
  const rows = initialRows.map((r) => r.slice());
  const ensureCapacity = (needRows, needCols) => {
    while (rows.length < needRows) rows.push([]);
    for (const r of rows) while (r.length < needCols) r.push('');
  };
  return {
    getName: () => name,
    getLastRow: () => rows.length,
    getLastColumn: () => rows.reduce((m, r) => Math.max(m, r.length), 0),
    appendRow: (r) => { rows.push(r.slice()); },
    clear: () => { rows.length = 0; },
    getDataRange: () => ({ getValues: () => rows.map((r) => r.slice()) }),
    getRange(row, col, numRows = 1, numCols = 1) {
      return {
        getValues: () => {
          const out = [];
          for (let i = 0; i < numRows; i++) {
            const src = rows[row - 1 + i] || [];
            const line = [];
            for (let j = 0; j < numCols; j++) line.push(src[col - 1 + j] ?? '');
            out.push(line);
          }
          return out;
        },
        setValues: (vals) => {
          if (!Array.isArray(vals) || vals.length !== numRows) throw new Error('setValues rows mismatch');
          ensureCapacity(row - 1 + numRows, col - 1 + numCols);
          for (let i = 0; i < numRows; i++) {
            for (let j = 0; j < numCols; j++) rows[row - 1 + i][col - 1 + j] = vals[i][j];
          }
        },
        setValue: (v) => {
          ensureCapacity(row, col);
          rows[row - 1][col - 1] = v;
        },
        setFormula: () => {},
        setNumberFormat: () => {},
        setDataValidation: () => {},
        setFontWeight: () => {},
        setBackground: () => {},
        setFontColor: () => {},
      };
    },
    _rows: rows,
  };
}

function makeSpreadsheet(sheetsByName) {
  const sheets = new Map(Object.entries(sheetsByName).map(([n, rows]) => [n, makeSheet(n, rows)]));
  return {
    getSheetByName: (n) => sheets.get(n) || null,
    getSheets: () => [...sheets.values()],
    insertSheet: (n) => {
      const s = makeSheet(n, []);
      sheets.set(n, s);
      return s;
    },
    toast: () => {},
  };
}

function loadWebapp(spreadsheet) {
  const src = readFileSync(GS_PATH, 'utf8');
  const factory = new Function(
    'SpreadsheetApp',
    'PropertiesService',
    'ContentService',
    'Utilities',
    `${src}\nreturn { doGet: doGet, doPost: doPost };`
  );
  const SpreadsheetApp = { getActiveSpreadsheet: () => spreadsheet, getUi: () => null };
  return factory(SpreadsheetApp, PropertiesService, ContentService, Utilities);
}

function post(webapp, payload) {
  const out = webapp.doPost({ postData: { contents: JSON.stringify(payload) } });
  return JSON.parse(out.text);
}

// ── checks ─────────────────────────────────────────────────────────────────
let checks = 0;
let failures = 0;
function check(name, cond, detail) {
  checks++;
  if (cond) {
    console.log(`  ok  ${name}`);
  } else {
    failures++;
    console.error(`FAIL  ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

const MASTER_HEADER = ['Unit_Code', 'Advertiser_Type', 'Listing_Type', 'Compound', 'Price_EGP',
  'Area_SQM', 'Bedrooms', 'Bathrooms', 'Floor', 'Finishing',
  'Furnishing', 'Contact_Name', 'Phone', 'Phone_Last7', 'Availability',
  'Description', 'Photo_URLs', 'Duplicate_Count'];
const SE1 = ['SE-1', 'Direct Owner', 'Resale', 'Mivida', 8000000, 200, 3, 2, 'Typical', 'Super Lux',
  'Unfurnished', 'مالك', '01001234567', '1234567', 'Available', 'fixture', '', 1];
const SE2 = ['SE-2', 'Direct Owner', 'Rent', 'Rehab', 30000, 150, 2, 1, 'Ground', 'Super Lux',
  'Unfurnished', 'مالك', '01007654321', '7654321', 'Available', 'fixture', '', 1];

function freshWebapp() {
  const now = new Date('2026-12-06T10:30:00Z');
  return loadWebapp(
    makeSpreadsheet({
      Master_Inventory: [MASTER_HEADER.slice(), SE1.slice()],
      Owners_Master: [['primary_mobile', 'owner_name'], ['+201001234567', 'مالك ميفيدا']],
      Stale_Legacy_Tab: [['old_col'], [now]],
    })
  );
}

function main() {
  console.log(`webapp-selftest — ${fileURLToPath(GS_PATH).split('/').pop()}\n`);

  // 1. health
  const health = JSON.parse(freshWebapp().doGet().text);
  check('doGet reports online', health.status === 'online');
  check('doGet reports v7.1 engine', String(health.engine).includes('v7.1'));

  // 2. secret gate
  const denied = post(freshWebapp(), { secret: 'WRONG', action: 'read_tab', tab: 'Master_Inventory' });
  check('wrong secret → Unauthorized', denied.error === 'Unauthorized');
  scriptPropertyValue = null;
  const notConfigured = post(freshWebapp(), { secret: SECRET, action: 'list_tabs' });
  scriptPropertyValue = SECRET;
  check('unset property → not_configured', notConfigured.error === 'not_configured');
  check('unset property names SIERRA_SECRET_KEY', String(notConfigured.message || '').includes('SIERRA_SECRET_KEY'));
  const noSecret = post(freshWebapp(), { action: 'list_tabs' });
  check('missing secret → Unauthorized', noSecret.error === 'Unauthorized');

  // 3. list_tabs
  const listed = post(freshWebapp(), { secret: SECRET, action: 'list_tabs' });
  check('list_tabs ok', listed.ok === true);
  check('list_tabs returns tabs array',
    Array.isArray(listed.tabs) && listed.tabs.includes('Master_Inventory') && listed.tabs.includes('Owners_Master'));
  check('list_tabs counts tabs', listed.count === 3);

  // 4. read_tab (full dump: header first, getValues semantics)
  const read = post(freshWebapp(), { secret: SECRET, action: 'read_tab', tab: 'Master_Inventory' });
  check('read_tab ok', read.ok === true);
  check('read_tab headers row', JSON.stringify(read.headers) === JSON.stringify(MASTER_HEADER));
  check('read_tab rows include header first', JSON.stringify(read.rows[0]) === JSON.stringify(MASTER_HEADER));
  check('read_tab row_count matches', read.row_count === 2, `row_count=${read.row_count}`);
  check('read_tab total_rows matches', read.total_rows === 2);
  check('read_tab not truncated by default', read.truncated === false);

  // 5. read_tab limit + truncated flag
  const limited = post(freshWebapp(), { secret: SECRET, action: 'read_tab', tab: 'Master_Inventory', limit: 1 });
  check('read_tab limit=1 caps rows', limited.row_count === 1);
  check('read_tab limit=1 sets truncated', limited.truncated === true);
  check('read_tab limit=1 still returns headers', JSON.stringify(limited.headers) === JSON.stringify(MASTER_HEADER));

  // 6. read_tab offset paging
  const paged = post(freshWebapp(), { secret: SECRET, action: 'read_tab', tab: 'Master_Inventory', offset: 1 });
  check('read_tab offset=1 skips header row', JSON.stringify(paged.rows[0]) === JSON.stringify(SE1));
  check('read_tab offset echoes back', paged.offset === 1);

  // 7. read_tab errors
  const missing = post(freshWebapp(), { secret: SECRET, action: 'read_tab', tab: 'No_Such_Tab' });
  check('read_tab missing tab → error names the tab', String(missing.error).includes('tab not found'));
  const noTab = post(freshWebapp(), { secret: SECRET, action: 'read_tab' });
  check('read_tab without tab → explicit error', String(noTab.error).includes('requires a tab name'));

  // 8. read_tab normalizes Date cells to ISO strings
  const legacy = post(freshWebapp(), { secret: SECRET, action: 'read_tab', tab: 'Stale_Legacy_Tab' });
  check('read_tab Date cells → ISO strings', typeof legacy.rows[1][0] === 'string' && legacy.rows[1][0].startsWith('2026-12-06T'));

  // 9. append_rows (previously silently acked as ok by the unknown-action fallback!)
  const webappA = freshWebapp();
  const appended = post(webappA, {
    secret: SECRET,
    action: 'append_rows',
    tab: 'Owners_Master',
    rows: [['+2010099988777', 'مالك جديد'], ['short row']],
  });
  check('append_rows ok', appended.ok === true && appended.appended === 2);
  const ownersNow = post(webappA, { secret: SECRET, action: 'read_tab', tab: 'Owners_Master' });
  check('append_rows data landed (new owner row)', JSON.stringify(ownersNow.rows[2]) === JSON.stringify(['+2010099988777', 'مالك جديد']));
  check('append_rows pads ragged rows rectangularly', JSON.stringify(ownersNow.rows[3]) === JSON.stringify(['short row', '']));
  check('append_rows keeps existing rows intact', ownersNow.total_rows === 4);

  // 10. append_rows creates a missing tab
  const created = post(freshWebapp(), { secret: SECRET, action: 'append_rows', tab: 'Owners Master', rows: [['+201001234567', 'مالك']] });
  check('append_rows creates missing tab', created.ok === true && created.appended === 1);

  // 11. append_rows empty body is an honest no-op
  const noop = post(freshWebapp(), { secret: SECRET, action: 'append_rows', tab: 'Master_Inventory', rows: [] });
  check('append_rows empty rows → appended 0', noop.ok === true && noop.appended === 0);

  // 12. upsert_units regression (patch by Unit_Code + append new)
  const webappU = freshWebapp();
  const SE1_PATCHED = SE1.slice(); SE1_PATCHED[4] = 8500000;
  const upserted = post(webappU, {
    secret: SECRET,
    action: 'upsert_units',
    tab: 'Master_Inventory',
    rows: [SE1_PATCHED, SE2.slice()],
  });
  check('upsert_units reports patch+append', upserted.ok === true && upserted.patched === 1 && upserted.appended === 1);
  const masterNow = post(webappU, { secret: SECRET, action: 'read_tab', tab: 'Master_Inventory' });
  check('upsert_units patched the existing unit', masterNow.rows[1][4] === 8500000);
  check('upsert_units appended the new unit', masterNow.rows[2][0] === 'SE-2');
  check('upsert_units did not duplicate rows', masterNow.total_rows === 3);

  // 13. unknown action → explicit error (never the old silent {ok:true,received} ack)
  const unknown = post(freshWebapp(), { secret: SECRET, action: 'delete_everything' });
  check('unknown action → error', unknown.ok !== true && String(unknown.error).includes("unknown action 'delete_everything'"));
  check('unknown action lists supported actions',
    Array.isArray(unknown.supported_actions)
    && ['upsert_units', 'append_rows', 'read_tab', 'list_tabs', 'outreach_feedback']
      .every((a) => unknown.supported_actions.includes(a)));

  // 14. easy_listing stays pre-secret (regression)
  const easy = post(freshWebapp(), { action: 'easy_listing', unit: { code: 'SE-EL-1', compound: 'Mivida', type: 'Resale', price: 5000000, phone: '01000000000' } });
  check('easy_listing works without secret', easy.ok === true && easy.queued === true);

  console.log(`\n${checks - failures}/${checks} checks passed`);
  process.exit(failures === 0 ? 0 : 1);
}

main();
