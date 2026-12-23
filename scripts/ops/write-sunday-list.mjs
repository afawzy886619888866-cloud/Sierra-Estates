#!/usr/bin/env node
/**
 * Write the Sunday list into the sheet, from GitHub Actions, with the keyless
 * Google path this repo already uses (Workload Identity Federation -> an OAuth
 * access token; no service-account key exists anywhere).
 *
 * Why here and not in the Worker: the Worker has no GOOGLE_SERVICE_ACCOUNT_KEY,
 * so no route running there can write a sheet in this deployment. The ranking
 * stays in the database function (sunday_list_candidates) and the route; this
 * script only does the write, and it does it loudly:
 *
 *   - a sheet whose title is not the Sunday list is refused (a moved or
 *     replaced id must not take the list into a new empty file);
 *   - a missing tab is created;
 *   - any write failure exits non-zero, so the job is red rather than quiet.
 *
 * Usage: GOOGLE_OAUTH_ACCESS_TOKEN=... node scripts/ops/write-sunday-list.mjs /tmp/sunday.json
 */

import { readFileSync } from 'node:fs';

const EXPECTED_TITLE = 'Sunday list'; // overridden by the route's sheet_title_expected when present
const TABS = ['Best 50', 'Messages', 'Read me'];

const token = process.env.GOOGLE_OAUTH_ACCESS_TOKEN;
if (!token) {
  console.error('GOOGLE_OAUTH_ACCESS_TOKEN is not set');
  process.exit(1);
}

const file = process.argv[2] ?? '/tmp/sunday.json';
const payload = JSON.parse(readFileSync(file, 'utf8'));
const sheetId = payload.sheet_id;
const expectedTitle = payload.sheet_title_expected || EXPECTED_TITLE;
if (!sheetId) {
  console.error('the route returned no sheet_id');
  process.exit(1);
}

const api = async (path, init = {}) => {
  const res = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${sheetId}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      ...(init.headers ?? {}),
    },
  });
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`${init.method ?? 'GET'} ${path} -> ${res.status}: ${text.slice(0, 300)}`);
  }
  return text ? JSON.parse(text) : {};
};

const main = async () => {
  // The guard: this id must still be the Sunday list.
  const meta = await api('?fields=properties.title,sheets.properties.title');
  const title = meta?.properties?.title ?? '';
  if (!title.toLowerCase().includes(expectedTitle.toLowerCase())) {
    throw new Error(`the spreadsheet ${sheetId} is "${title}", not the Sunday list; nothing was written`);
  }

  const have = new Set((meta.sheets ?? []).map((s) => s?.properties?.title).filter(Boolean));
  const missing = TABS.filter((t) => !have.has(t));
  if (missing.length > 0) {
    await api(':batchUpdate', {
      method: 'POST',
      body: JSON.stringify({ requests: missing.map((t) => ({ addSheet: { properties: { title: t } } })) }),
    });
    console.log(`created tabs: ${missing.join(', ')}`);
  }

  const grids = [
    ['Best 50', payload.best],
    ['Messages', payload.messages],
    ['Read me', payload.readme],
  ];
  for (const [tab, values] of grids) {
    if (!Array.isArray(values) || values.length === 0) throw new Error(`no rows for ${tab}`);
    await api(`/values/${encodeURIComponent(`${tab}!A1`)}?valueInputOption=RAW`, {
      method: 'PUT',
      body: JSON.stringify({ values }),
    });
    console.log(`wrote ${values.length} rows to ${tab}`);
  }

  console.log(
    `units ${payload.units}/${payload.asked} - ${payload.brokers} brokers, ${payload.owners} owners, ` +
      `${payload.messages.length - 1} drafts, 0 sent - https://docs.google.com/spreadsheets/d/${sheetId}/edit`,
  );
};

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
