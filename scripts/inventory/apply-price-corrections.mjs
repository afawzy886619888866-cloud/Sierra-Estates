#!/usr/bin/env node
/**
 * Apply reviewed price corrections to the master sheet.
 *
 * WHY THIS EXISTS (2027-01-02)
 *   The owner caught REH-S-2245 live at 70,000,000 for sale when it is a rent of
 *   70,000 a month. The audit that followed compared all 140 public units with
 *   their live Property Finder ads and found nine rows that are provably wrong.
 *   This script is the write half of that audit: it changes ONLY the cells the
 *   corrections file names, in the sheet the inventory sync reads, and it prints
 *   every before/after pair so the run is its own receipt.
 *
 * WHAT IT WILL NOT DO
 *   - It never guesses a value. A correction that is not in the JSON is not
 *     applied, and a unit code that matches zero rows or more than one row is
 *     reported and skipped rather than "fixed" by position.
 *   - It never touches a column the correction does not name.
 *   - It does not run without --apply. The default is a dry run that reads the
 *     sheet and prints what it would change.
 *
 * AUTH
 *   GOOGLE_OAUTH_ACCESS_TOKEN, minted by google-github-actions/auth from the
 *   repository's own OIDC identity (no service-account key). The scope must be
 *   https://www.googleapis.com/auth/spreadsheets — the read-only scope the
 *   inventory sync uses cannot write.
 *
 * USAGE
 *   GOOGLE_OAUTH_ACCESS_TOKEN=... MASTER_SHEET_ID=... \
 *     node scripts/inventory/apply-price-corrections.mjs \
 *       --corrections scripts/inventory/corrections/2027-01-02.json \
 *       [--apply] [--report corrections-report.json]
 */

import { readFile, writeFile } from 'node:fs/promises';

const MASTER_TAB = process.env.MASTER_TAB || 'Master_Inventory';
const SHEETS = 'https://sheets.googleapis.com/v4/spreadsheets';

/** Header names this script can write, by the field name used in the JSON. */
const COLUMN_ALIASES = {
  code: ['Unit Code'],
  dealType: ['Deal Type'],
  price: ['Price (EGP)', 'Price'],
  area: ['Area (m²)', 'Area (m2)', 'Area'],
  description: ['Description'],
};

function arg(name, fallback = null) {
  const i = process.argv.indexOf(`--${name}`);
  if (i === -1) return fallback;
  const next = process.argv[i + 1];
  return next && !next.startsWith('--') ? next : true;
}

function normalizeKey(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
}

function colLetter(index) {
  let n = index + 1;
  let out = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

async function sheetsFetch(path, token, init = {}) {
  const res = await fetch(`${SHEETS}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      ...(init.headers || {}),
    },
  });
  if (!res.ok) throw new Error(`Sheets ${init.method || 'GET'} ${path} failed: ${res.status} ${await res.text()}`);
  return res.status === 204 ? null : res.json();
}

/** Every row of the tab, in pages, so a big sheet cannot silently truncate. */
async function readAllRows(token, sheetId, tab) {
  const rows = [];
  let start = 1;
  for (;;) {
    const range = encodeURIComponent(`'${tab}'!A${start}:AH${start + 999}`);
    const body = await sheetsFetch(`/${sheetId}/values/${range}?majorDimension=ROWS`, token);
    const values = body.values || [];
    if (!values.length) break;
    rows.push(...values);
    if (values.length < 1000) break;
    start += values.length;
  }
  return rows;
}

function resolveColumns(header) {
  const resolved = {};
  const keys = header.map(normalizeKey);
  for (const [field, names] of Object.entries(COLUMN_ALIASES)) {
    for (const name of names) {
      const idx = keys.indexOf(normalizeKey(name));
      if (idx !== -1) {
        resolved[field] = idx;
        break;
      }
    }
  }
  return resolved;
}

function numberOrNull(value) {
  const n = Number(String(value ?? '').replace(/[^\d.-]/g, ''));
  return Number.isFinite(n) && n > 0 ? n : null;
}

async function main() {
  const apply = arg('apply', false) === true || process.env.APPLY === 'true';
  const correctionsPath = arg('corrections', 'scripts/inventory/corrections/2027-01-02.json');
  const reportPath = arg('report', null);
  const token = process.env.GOOGLE_OAUTH_ACCESS_TOKEN;
  const sheetId = process.env.MASTER_SHEET_ID;

  if (!token) throw new Error('GOOGLE_OAUTH_ACCESS_TOKEN is not set');
  if (!sheetId) throw new Error('MASTER_SHEET_ID is not set');

  const spec = JSON.parse(await readFile(correctionsPath, 'utf8'));
  const corrections = spec.corrections || [];
  if (!corrections.length) throw new Error(`${correctionsPath} names no corrections`);

  const rows = await readAllRows(token, sheetId, MASTER_TAB);
  if (!rows.length) throw new Error(`tab ${MASTER_TAB} is empty or unreadable`);
  const cols = resolveColumns(rows[0]);
  for (const required of ['code', 'dealType', 'price']) {
    if (cols[required] === undefined) {
      throw new Error(`header row has no column for ${required} (looked for ${COLUMN_ALIASES[required].join(' / ')})`);
    }
  }

  const byCode = new Map();
  for (let i = 1; i < rows.length; i += 1) {
    const code = String(rows[i][cols.code] ?? '').trim();
    if (!code) continue;
    if (!byCode.has(code)) byCode.set(code, []);
    byCode.get(code).push(i);
  }

  const updates = [];
  const report = { applied: apply, tab: MASTER_TAB, rows: rows.length, changes: [], skipped: [] };

  for (const correction of corrections) {
    const code = String(correction.code || '').trim();
    const hits = byCode.get(code) || [];
    if (hits.length !== 1) {
      report.skipped.push({ code, reason: hits.length ? `${hits.length} rows carry this code` : 'no row carries this code' });
      continue;
    }
    const rowIndex = hits[0];
    const row = rows[rowIndex];
    const change = { code, row: rowIndex + 1, before: {}, after: {} };

    for (const [field, value] of Object.entries(correction.set || {})) {
      if (field === 'descriptionPrefix') {
        if (cols.description === undefined) {
          report.skipped.push({ code, reason: 'no Description column for descriptionPrefix' });
          continue;
        }
        const current = String(row[cols.description] ?? '');
        if (current.startsWith(value)) continue;
        change.before.description = current.slice(0, 60);
        change.after.description = `${value}${current}`.slice(0, 60);
        updates.push({ range: `'${MASTER_TAB}'!${colLetter(cols.description)}${rowIndex + 1}`, values: [[`${value}${current}`]] });
        continue;
      }

      const column = cols[field];
      if (column === undefined) {
        report.skipped.push({ code, reason: `no column for ${field}` });
        continue;
      }
      const current = row[column] ?? '';
      const isNumber = field === 'price' || field === 'area';
      const currentComparable = isNumber ? numberOrNull(current) : String(current).trim();
      const nextComparable = isNumber ? numberOrNull(value) : String(value).trim();
      if (currentComparable === nextComparable) continue;

      change.before[field] = current;
      change.after[field] = value;
      updates.push({
        range: `'${MASTER_TAB}'!${colLetter(column)}${rowIndex + 1}`,
        values: [[value]],
      });
    }

    if (Object.keys(change.after).length) report.changes.push(change);
  }

  for (const change of report.changes) {
    console.log(`${change.code} (row ${change.row}): ${JSON.stringify(change.before)} -> ${JSON.stringify(change.after)}`);
  }
  for (const skip of report.skipped) console.log(`SKIPPED ${skip.code}: ${skip.reason}`);
  console.log(`${report.changes.length} rows to change, ${updates.length} cells, mode=${apply ? 'APPLY' : 'DRY RUN'}`);

  if (apply && updates.length) {
    await sheetsFetch(`/${sheetId}/values:batchUpdate`, token, {
      method: 'POST',
      body: JSON.stringify({ valueInputOption: 'RAW', data: updates }),
    });
    report.written = updates.length;
    console.log(`wrote ${updates.length} cells`);
  }

  if (reportPath) {
    await writeFile(reportPath, JSON.stringify(report, null, 2));
    console.log(`report written to ${reportPath}`);
  }
}

main().catch((error) => {
  console.error(`apply-price-corrections failed: ${error.message}`);
  process.exit(1);
});
