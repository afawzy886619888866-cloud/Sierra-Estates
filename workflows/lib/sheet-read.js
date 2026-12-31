'use strict';
/**
 * Read a tab of a Google Sheet — service account first, public gviz only as an
 * explicit fallback.
 *
 * WHY (2026-12-14): the owner's master inventory sheet stopped being
 * link-shared. Every workflow that read it through the anonymous gviz CSV
 * endpoint (08, 09, 11, 13, contact-partitioner) then received HTTP 401 — and
 * workflow 09 exited GREEN with zero candidates, which in the Actions list
 * looks exactly like "nothing to do". The inventory sync
 * (scripts/inventory/sync-master-sheet.mjs) never had this problem because it
 * authenticates with a service account. This module gives the other workflows
 * that same read path, so the sheet can stay private.
 *
 * Contract:
 *   readSheetRows({ spreadsheetId, gid, parseCsv }) → string[][]  (header included)
 *
 * Auth comes from the repo's existing loader (lib/google-sheets.js): inline
 * GOOGLE_SERVICE_ACCOUNT_JSON (raw or base64), GOOGLE_SERVICE_ACCOUNT_KEY as
 * inline JSON or a file path. With no credentials it warns and falls back to
 * the public gviz CSV, and a 401/403 there is reported as "the sheet is
 * private and no service account is configured" instead of a bare HTTP code.
 */

const { createSheetsClient, resolveGoogleCredentials } = require('./google-sheets');

const gvizUrl = (spreadsheetId, gid) =>
  `https://docs.google.com/spreadsheets/d/${spreadsheetId}/gviz/tq?tqx=out:csv&gid=${gid}&headers=1`;

/** gid (the number in the sheet URL) → the tab title the Sheets API wants. */
async function resolveSheetTabTitle(sheets, spreadsheetId, gid) {
  const meta = await sheets.spreadsheets.get({ spreadsheetId });
  const tabs = (meta.data && meta.data.sheets) || [];
  const hit = tabs.find((tab) => tab.properties && String(tab.properties.sheetId) === String(gid));
  if (!hit) {
    const known = tabs
      .map((tab) => `${tab.properties && tab.properties.title} (gid ${tab.properties && tab.properties.sheetId})`)
      .join(', ');
    throw new Error(`sheet tab gid ${gid} not found in ${spreadsheetId}. Tabs: ${known || 'none visible to this account'}`);
  }
  return hit.properties.title;
}

/**
 * Read one tab. Header row included, every cell coerced to a string — the same
 * shape the gviz CSV path produced, so call sites keep indexing `rows[0]` for
 * headers and `rows.slice(1)` for data.
 */
async function readSheetRows({ spreadsheetId, gid, parseCsv, log = console } = {}) {
  if (!spreadsheetId) throw new Error('readSheetRows needs a spreadsheetId');

  const sheets = createSheetsClient();
  if (sheets) {
    const creds = resolveGoogleCredentials() || {};
    const title = await resolveSheetTabTitle(sheets, spreadsheetId, gid);
    const range = `'${title.replace(/'/g, "''")}'!A:ZZ`;
    const res = await sheets.spreadsheets.values.get({ spreadsheetId, range });
    const values = ((res.data && res.data.values) || []).map((row) =>
      row.map((cell) => String(cell == null ? '' : cell)),
    );
    log.log(`sheet: read "${title}" via Sheets API as ${creds.client_email} — ${values.length} row(s) incl. header`);
    return values;
  }

  if (typeof parseCsv !== 'function') {
    throw new Error('sheet: no service account and no CSV parser supplied — set GOOGLE_SERVICE_ACCOUNT_JSON');
  }
  log.warn(
    'sheet: GOOGLE_SERVICE_ACCOUNT_JSON is not set — falling back to the public gviz CSV, which only works while the sheet is link-shared',
  );
  const res = await fetch(gvizUrl(spreadsheetId, gid), { signal: AbortSignal.timeout(25000) });
  if (res.status === 401 || res.status === 403) {
    throw new Error(
      `sheet is private and no service account is configured (gviz HTTP ${res.status}). Set GOOGLE_SERVICE_ACCOUNT_JSON, or share the sheet by link.`,
    );
  }
  if (!res.ok) throw new Error(`sheet fetch HTTP ${res.status}`);
  return parseCsv(await res.text());
}

module.exports = { readSheetRows, resolveSheetTabTitle };
