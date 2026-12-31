import { describe, it, expect } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';

/**
 * Behavioral pin for the Sierra Estates OS Apps Script webapp
 * (scripts/google-apps-script/GoogleAppsScript_SierraEstates_OS.gs).
 *
 * Runs the .gs source inside a stubbed Apps Script environment
 * (SpreadsheetApp / PropertiesService / ContentService / Utilities) and
 * exercises doPost/doGet exactly like the live Web App would. The v7.0
 * webapp silently acked unknown actions ({ok:true, received}) — append_rows
 * "succeeded" while writing nothing; v7.1 dispatches every action the Python
 * SheetsGateway client can issue and answers unknown actions with an explicit
 * error. Plain-node twin (owner-runnable, zero deps):
 * scripts/google-apps-script/webapp-selftest.mjs — keep the two in sync.
 */
describe('GoogleAppsScript Sierra Estates OS webapp (v7.1)', () => {
  const GS_PATH = path.resolve(__dirname, '..', 'scripts', 'google-apps-script', 'GoogleAppsScript_SierraEstates_OS.gs');
  // The secret is a Script Property now (owner ruling, 2026-12-31), so the
  // stub answers it like the deployed script's Project Settings would.
  const SECRET = 'test-sierra-secret';
  const SECRET_PROPERTY = 'SIERRA_SECRET_KEY';
  /** Mutable, so one test can simulate the property being unset. */
  let scriptPropertyValue: string | null = SECRET;

  // ── stub Apps Script environment ────────────────────────────────────────
  function textOut(text: string) {
    return { text, mimeType: null as string | null, setMimeType(m: string) { this.mimeType = m; return this; } };
  }
  const ContentService = { MimeType: { JSON: 'json' }, createTextOutput: textOut };
  const PropertiesService = {
    getScriptProperties: () => ({
      getProperty: (key: string) => (key === SECRET_PROPERTY ? scriptPropertyValue : null),
    }),
  };
  const Utilities = { formatDate: () => '06/12/2026' };

  function makeSheet(name: string, initialRows: unknown[][]) {
    const rows: unknown[][] = initialRows.map((r) => r.slice());
    const ensureCapacity = (needRows: number, needCols: number) => {
      while (rows.length < needRows) rows.push([]);
      for (const r of rows) while (r.length < needCols) r.push('');
    };
    return {
      getName: () => name,
      getLastRow: () => rows.length,
      getLastColumn: () => rows.reduce((m, r) => Math.max(m, r.length), 0),
      appendRow: (r: unknown[]) => { rows.push(r.slice()); },
      clear: () => { rows.length = 0; },
      getDataRange: () => ({ getValues: () => rows.map((r) => r.slice()) }),
      getRange(row: number, col: number, numRows = 1, numCols = 1) {
        return {
          getValues: () => {
            const out: unknown[][] = [];
            for (let i = 0; i < numRows; i++) {
              const src = rows[row - 1 + i] || [];
              const line: unknown[] = [];
              for (let j = 0; j < numCols; j++) line.push(src[col - 1 + j] ?? '');
              out.push(line);
            }
            return out;
          },
          setValues: (vals: unknown[][]) => {
            if (!Array.isArray(vals) || vals.length !== numRows) throw new Error('setValues rows mismatch');
            ensureCapacity(row - 1 + numRows, col - 1 + numCols);
            for (let i = 0; i < numRows; i++) {
              for (let j = 0; j < numCols; j++) rows[row - 1 + i][col - 1 + j] = vals[i][j];
            }
          },
          setValue: (v: unknown) => {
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
    };
  }

  function makeSpreadsheet(sheetsByName: Record<string, unknown[][]>) {
    const sheets = new Map(Object.entries(sheetsByName).map(([n, rows]) => [n, makeSheet(n, rows)]));
    return {
      getSheetByName: (n: string) => sheets.get(n) || null,
      getSheets: () => [...sheets.values()],
      insertSheet: (n: string) => {
        const s = makeSheet(n, []);
        sheets.set(n, s);
        return s;
      },
      toast: () => {},
    };
  }

  interface Webapp {
    doGet: (e?: unknown) => { text: string };
    doPost: (e: { postData: { contents: string } }) => { text: string };
  }

  interface WebappResponse {
    ok?: boolean;
    error?: string;
    engine?: string;
    status?: string;
    tabs?: string[];
    count?: number;
    headers?: unknown[];
    rows?: unknown[][];
    row_count?: number;
    total_rows?: number;
    offset?: number;
    truncated?: boolean;
    appended?: number;
    patched?: number;
    queued?: boolean;
    supported_actions?: string[];
  }

  function loadWebapp(spreadsheet: ReturnType<typeof makeSpreadsheet>): Webapp {
    const src = fs.readFileSync(GS_PATH, 'utf8');
    const factory = new Function(
      'SpreadsheetApp',
      'PropertiesService',
      'ContentService',
      'Utilities',
      `${src}\nreturn { doGet: doGet, doPost: doPost };`
    ) as unknown as (
      spreadsheetApp: unknown,
      propertiesService: unknown,
      contentService: unknown,
      utilities: unknown
    ) => Webapp;
    const SpreadsheetApp = { getActiveSpreadsheet: () => spreadsheet, getUi: () => null };
    return factory(SpreadsheetApp, PropertiesService, ContentService, Utilities);
  }

  function post(webapp: Webapp, payload: Record<string, unknown>): WebappResponse {
    return JSON.parse(
      webapp.doPost({ postData: { contents: JSON.stringify(payload) } }).text
    ) as WebappResponse;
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
    return loadWebapp(
      makeSpreadsheet({
        Master_Inventory: [MASTER_HEADER.slice(), SE1.slice()],
        Owners_Master: [['primary_mobile', 'owner_name'], ['+201001234567', 'مالك ميفيدا']],
        Stale_Legacy_Tab: [['old_col'], [new Date('2026-12-06T10:30:00Z')]],
      })
    );
  }

  // ── health & security ────────────────────────────────────────────────────
  it('doGet reports online with the v7.1 engine string', () => {
    const health = JSON.parse(freshWebapp().doGet().text) as WebappResponse;
    expect(health.status).toBe('online');
    expect(String(health.engine)).toContain('v7.1');
  });

  it('fails closed, and names the property, when the script property is unset', () => {
    // The deployed script keeps its secret in Project Settings, not in this
    // file (owner ruling, 2026-12-31). If someone pastes the file before
    // setting the property, every system action must refuse with a message
    // that says which property to set - not an opaque throw.
    scriptPropertyValue = null;
    try {
      const refused = post(freshWebapp(), { secret: SECRET, action: 'list_tabs' });
      expect(refused.ok).toBe(false);
      expect(refused.error).toBe('not_configured');
      expect(String(refused.message)).toContain(SECRET_PROPERTY);
    } finally {
      scriptPropertyValue = SECRET;
    }
  });

  it('system actions are refused without the outreach secret', () => {
    expect(post(freshWebapp(), { secret: 'WRONG', action: 'read_tab', tab: 'Master_Inventory' }).error).toBe('Unauthorized');
    expect(post(freshWebapp(), { action: 'list_tabs' }).error).toBe('Unauthorized');
  });

  // ── list_tabs / read_tab (v7.1) ───────────────────────────────────────────
  it('list_tabs returns the tab names for consolidation classification', () => {
    const listed = post(freshWebapp(), { secret: SECRET, action: 'list_tabs' });
    expect(listed.ok).toBe(true);
    expect(listed.count).toBe(3);
    expect(listed.tabs).toContain('Master_Inventory');
    expect(listed.tabs).toContain('Owners_Master');
    // the Python client parses the "tabs" key (SheetsGateway._rows_of)
    expect(Array.isArray(listed.tabs)).toBe(true);
  });

  it('read_tab returns the full tab dump with header row first (getValues semantics)', () => {
    const read = post(freshWebapp(), { secret: SECRET, action: 'read_tab', tab: 'Master_Inventory' });
    expect(read.ok).toBe(true);
    expect(read.headers).toEqual(MASTER_HEADER);
    expect(read.rows?.[0]).toEqual(MASTER_HEADER);
    expect(read.rows?.[1]?.[0]).toBe('SE-1');
    expect(read.row_count).toBe(2);
    expect(read.total_rows).toBe(2);
    expect(read.truncated).toBe(false);
  });

  it('read_tab honors limit and reports truncated + keeps headers', () => {
    const limited = post(freshWebapp(), { secret: SECRET, action: 'read_tab', tab: 'Master_Inventory', limit: 1 });
    expect(limited.row_count).toBe(1);
    expect(limited.truncated).toBe(true);
    expect(limited.headers).toEqual(MASTER_HEADER);
  });

  it('read_tab pages forward with offset', () => {
    const paged = post(freshWebapp(), { secret: SECRET, action: 'read_tab', tab: 'Master_Inventory', offset: 1 });
    expect(paged.rows?.[0]).toEqual(SE1);
    expect(paged.offset).toBe(1);
  });

  it('read_tab normalizes Date cells to ISO strings', () => {
    const legacy = post(freshWebapp(), { secret: SECRET, action: 'read_tab', tab: 'Stale_Legacy_Tab' });
    expect(typeof legacy.rows?.[1]?.[0]).toBe('string');
    expect(String(legacy.rows?.[1]?.[0]).startsWith('2026-12-06T')).toBe(true);
  });

  it('read_tab errors name the tab for misconfigured calls', () => {
    expect(String(post(freshWebapp(), { secret: SECRET, action: 'read_tab', tab: 'No_Such_Tab' }).error)).toContain('tab not found');
    expect(String(post(freshWebapp(), { secret: SECRET, action: 'read_tab' }).error)).toContain('requires a tab name');
  });

  // ── append_rows (v7.1 — was the silent-ack trap in v7.0) ───────────────
  it('append_rows actually appends (the v7.0 webapp acked ok while writing nothing)', () => {
    const webapp = freshWebapp();
    const appended = post(webapp, {
      secret: SECRET,
      action: 'append_rows',
      tab: 'Owners_Master',
      rows: [['+2010099988777', 'مالك جديد'], ['short row']],
    });
    expect(appended.ok).toBe(true);
    expect(appended.appended).toBe(2);
    const ownersNow = post(webapp, { secret: SECRET, action: 'read_tab', tab: 'Owners_Master' });
    expect(ownersNow.rows?.[2]).toEqual(['+2010099988777', 'مالك جديد']);
    expect(ownersNow.rows?.[3]).toEqual(['short row', '']); // ragged rows padded rectangularly
    expect(ownersNow.total_rows).toBe(4);
  });

  it('append_rows creates a missing tab and is an honest no-op on empty rows', () => {
    expect(post(freshWebapp(), { secret: SECRET, action: 'append_rows', tab: 'Owners Master', rows: [['+201001234567', 'مالك']] }).appended).toBe(1);
    const noop = post(freshWebapp(), { secret: SECRET, action: 'append_rows', tab: 'Master_Inventory', rows: [] });
    expect(noop.ok).toBe(true);
    expect(noop.appended).toBe(0);
  });

  // ── upsert_units regression (the verified intake/sync path) ────────────
  it('upsert_units patches by Unit_Code and appends new codes', () => {
    const webapp = freshWebapp();
    const SE1_PATCHED = SE1.slice();
    SE1_PATCHED[4] = 8500000;
    const upserted = post(webapp, {
      secret: SECRET,
      action: 'upsert_units',
      tab: 'Master_Inventory',
      rows: [SE1_PATCHED, SE2.slice()],
    });
    expect(upserted.ok).toBe(true);
    expect(upserted.patched).toBe(1);
    expect(upserted.appended).toBe(1);
    const masterNow = post(webapp, { secret: SECRET, action: 'read_tab', tab: 'Master_Inventory' });
    expect(masterNow.rows?.[1]?.[4]).toBe(8500000); // patched in place
    expect(masterNow.rows?.[2]?.[0]).toBe('SE-2'); // appended
    expect(masterNow.total_rows).toBe(3); // no duplicates
  });

  // ── unknown actions are explicit errors ─────────────────────────────────
  it('unknown actions answer an explicit error naming supported actions (never a silent ok)', () => {
    const unknown = post(freshWebapp(), { secret: SECRET, action: 'delete_everything' });
    expect(unknown.ok).toBeUndefined();
    expect(String(unknown.error)).toContain("unknown action 'delete_everything'");
    for (const action of ['upsert_units', 'append_rows', 'read_tab', 'list_tabs', 'outreach_feedback']) {
      expect(unknown.supported_actions).toContain(action);
    }
  });

  // ── easy listing stays pre-secret (regression) ──────────────────────────
  it('easy_listing still works without the secret', () => {
    const easy = post(freshWebapp(), {
      action: 'easy_listing',
      unit: { code: 'SE-EL-1', compound: 'Mivida', type: 'Resale', price: 5000000, phone: '01000000000' },
    });
    expect(easy.ok).toBe(true);
    expect(easy.queued).toBe(true);
  });
});
