#!/usr/bin/env node
/**
 * Repair the master workbook's Dashboard tab so its counters cover every row.
 *
 * THE DEFECT
 *   Every counter on the Dashboard tab is bounded at a literal row:
 *
 *     =COUNTA(Master_Inventory!A2:A1000)
 *     =COUNTIF(Master_Inventory!B2:B1000,"Direct Owner")
 *     =QUERY(Master_Inventory!A2:O1000, ...)
 *
 *   Row 1000 was the last row when the tab was written. Master_Inventory now
 *   holds 5,829 units, so the tab counts the first 999 of them and prints that
 *   as the total: 999 units, 748 owners, 251 brokers, 624 rent, 375 resale,
 *   134 available. The real figures are 5,829 / 1,079 / 4,750 / 2,585 / 3,072 /
 *   491. Nothing is wrong with the data — the range stops early.
 *
 *   Two of the ranges stop somewhere else again (`S2:S6000`), and every review
 *   tab (`Conflicts`, `Needs_Review`, `Client_Requests`) carries the same 1000.
 *
 * WHAT THIS DOES
 *   Rewrites each row-bounded range in the Dashboard tab to an open-ended one
 *   (`A2:A`), which covers every row now and every row added later. Labels,
 *   layout, formatting and every other tab are untouched: the only change is
 *   where a range ends.
 *
 *   Whole-column ranges are the fix rather than a bigger number. A bigger number
 *   is the same defect with a later expiry date, and the workbook has already
 *   outgrown this one once.
 *
 * USAGE
 *   node scripts/inventory/repair-dashboard-formulas.mjs            # dry run
 *   node scripts/inventory/repair-dashboard-formulas.mjs --apply    # write
 *
 * ENV
 *   GOOGLE_SERVICE_ACCOUNT_JSON  service account JSON, raw or base64
 *   MASTER_SHEET_ID              defaults to the live master workbook
 */

import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';

/** The converted native Google Sheet the bound Apps Script and the sync read. */
export const DEFAULT_SHEET_ID = '1WCoNs95UB6POIEdmlzo01J6ftLrsaNVN0RJnmEpCXwY';
export const DASHBOARD_TAB = 'Dashboard';

/** Range in a formula whose end is a literal row: `!A2:A1000`, `!$A$2:$A$1000`. */
const ROW_BOUNDED_RANGE = /(!\$?[A-Z]{1,3}\$?\d+:)(\$?)([A-Z]{1,3})\$?\d+/g;

/**
 * Turn every row-bounded range in one formula into an open-ended one.
 * Formulas without a bounded range come back byte-identical, so this is safe
 * to run twice.
 */
export function widenRowBounds(formula) {
  if (typeof formula !== 'string' || !formula.startsWith('=')) return formula;
  return formula.replace(ROW_BOUNDED_RANGE, (_match, head, absoluteColumn, column) => `${head}${absoluteColumn}${column}`);
}

/**
 * The cells of the Dashboard tab that need rewriting.
 *
 * @param {string[][]} rows   the tab as A1 rows, formulas rendered as written
 * @returns {{a1: string, before: string, after: string}[]}
 */
export function planDashboardRepair(rows) {
  const plan = [];
  rows.forEach((row, rowIndex) => {
    (row || []).forEach((cell, columnIndex) => {
      const after = widenRowBounds(cell);
      if (after !== cell) {
        plan.push({ a1: `${columnName(columnIndex)}${rowIndex + 1}`, before: cell, after });
      }
    });
  });
  return plan;
}

function columnName(index) {
  let name = '';
  let n = index;
  do {
    name = String.fromCharCode(65 + (n % 26)) + name;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return name;
}

// ── Google Sheets ───────────────────────────────────────────────────────────

function loadServiceAccount(env = process.env) {
  const raw = env.GOOGLE_SERVICE_ACCOUNT_JSON || env.GOOGLE_SERVICE_ACCOUNT_KEY;
  if (!raw) throw new Error('GOOGLE_SERVICE_ACCOUNT_JSON is not set');
  const text = raw.trim().startsWith('{') ? raw : Buffer.from(raw, 'base64').toString('utf8');
  return JSON.parse(text);
}

/** Read/write scope: this script edits formulas, so read-only is not enough. */
async function googleAccessToken(serviceAccount) {
  const now = Math.floor(Date.now() / 1000);
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
  const claim = Buffer.from(
    JSON.stringify({
      iss: serviceAccount.client_email,
      scope: 'https://www.googleapis.com/auth/spreadsheets',
      aud: 'https://oauth2.googleapis.com/token',
      iat: now,
      exp: now + 3600,
    })
  ).toString('base64url');
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(`${header}.${claim}`);
  const signature = signer.sign(serviceAccount.private_key.replace(/\\n/g, '\n')).toString('base64url');

  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: `${header}.${claim}.${signature}`,
    }),
  });
  if (!res.ok) throw new Error(`Google token exchange failed: ${res.status} ${await res.text()}`);
  return (await res.json()).access_token;
}

async function readFormulas(token, sheetId, tab = DASHBOARD_TAB) {
  const range = encodeURIComponent(`'${tab}'!A1:AZ200`);
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${sheetId}/values/${range}?majorDimension=ROWS&valueRenderOption=FORMULA`;
  const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  if (!res.ok) throw new Error(`Sheets read failed: ${res.status} ${await res.text()}`);
  return (await res.json()).values || [];
}

async function writeFormulas(token, sheetId, plan, tab = DASHBOARD_TAB) {
  const data = plan.map(({ a1, after }) => ({ range: `'${tab}'!${a1}`, values: [[after]] }));
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${sheetId}/values:batchUpdate`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ valueInputOption: 'USER_ENTERED', data }),
  });
  if (!res.ok) throw new Error(`Sheets write failed: ${res.status} ${await res.text()}`);
  return (await res.json()).totalUpdatedCells || 0;
}

async function main(argv = process.argv.slice(2)) {
  const apply = argv.includes('--apply');
  const sheetId = process.env.MASTER_SHEET_ID || DEFAULT_SHEET_ID;

  const token = await googleAccessToken(loadServiceAccount());
  const rows = await readFormulas(token, sheetId);
  const plan = planDashboardRepair(rows);

  if (plan.length === 0) {
    console.log(`Dashboard tab: no row-bounded ranges left. Nothing to do.`);
    return { plan, updated: 0 };
  }

  console.log(`Dashboard tab: ${plan.length} formula(e) stop at a literal row.\n`);
  for (const { a1, before, after } of plan) {
    console.log(`  ${a1}`);
    console.log(`    before  ${before}`);
    console.log(`    after   ${after}`);
  }

  if (!apply) {
    console.log('\nDry run. Re-run with --apply to write these formulas.');
    return { plan, updated: 0 };
  }

  const updated = await writeFormulas(token, sheetId, plan);
  console.log(`\nWrote ${updated} cell(s). Re-read the tab to see the new totals.`);
  return { plan, updated };
}

const invokedDirectly = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (invokedDirectly) {
  main().catch((err) => {
    console.error(err.message || err);
    process.exit(1);
  });
}
