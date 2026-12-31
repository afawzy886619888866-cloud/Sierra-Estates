#!/usr/bin/env node
'use strict';
/**
 * sheet-normalize-fix.mjs — one-time in-place PR #88 readiness normalizer
 * ────────────────────────────────────────────────────────────────────────────
 * The 20-broker-sync workflow appends NEW rows but never rewrites existing
 * Master Sheet rows, so historical rows keep 'Resale' deal types, text
 * prices ("1.2M", "50k", "1,500,000") and raw compound spellings — and
 * sheet-drift-check stays red forever on those invariants.
 *
 * This script fixes the three failing columns in place:
 *   Deal Type    → literal lowercase sale|rent
 *                  (Resale/Sale/بيع → sale · Rent/للإيجار/إيجار → rent,
 *                  empty falls back to the same price heuristic the sync uses)
 *   Price (EGP)  → integer (parses 1.2M / 50k / 1,500,000 / plain digits;
 *                  unparseable rows are left untouched and counted)
 *   Compound     → canonical compound via workflows/lib/compound-canonical.js
 *                  (unresolvable spellings are left untouched and counted)
 *
 * Owner phones are NEVER edited. Malformed phone cells are only listed in a
 * masked (••••last4) quarantine section for manual follow-up — PII LOCK:
 * raw phone numbers never appear in the report, the JSON plan, or stdout.
 *
 * Dry run (default): fetch the live tab via the public gviz CSV (same read
 *   path as sheet-drift-check.mjs, no credentials needed), compute the fix
 *   plan, write it to WF_STATE_DIR and print a summary. Nothing is written
 *   to the Sheet.
 * --apply: authenticate through workflows/lib/google-sheets.js
 *   (loadWorkflowEnv → infra/.secrets.env), resolve the tab name for the
 *   configured gid, and values.batchUpdate ONLY the three columns, keeping
 *   original values for every unchanged cell.
 *
 * Env overrides (resolved by config/sierra-config.mjs, the same resolution
 * sheet-drift-check.mjs uses — see config/README.md):
 *   GOOGLE_SHEET_ID / GOOGLE_SHEET_GID (aliases for the master workbook and tab)
 *   WF_STATE_DIR    (default <repo>/workflows/.state — gitignored)
 *
 * Usage:
 *   node scripts/data-audit/sheet-normalize-fix.mjs [--apply] [--json]
 * Exit: 0 ok · 2 fetch/unconfigured failure · 1 nothing to fix / auth error
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { MASTER } from '../../config/sierra-config.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..', '..');
const require = createRequire(import.meta.url);

const canonical = require(path.join(REPO_ROOT, 'workflows', 'lib', 'compound-canonical.js'));
const { resolveCanonicalCompound, isKnownCompound } = canonical;

const APPLY = process.argv.includes('--apply');
const AS_JSON = process.argv.includes('--json');
const SHEET_ID = MASTER.workbookId;
const SHEET_GID = MASTER.tabGid;
const STATE_DIR = process.env.WF_STATE_DIR || path.join(REPO_ROOT, 'workflows', '.state');

function parseCsv(text) {
  const rows = []; let row = [], field = '', inQ = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQ) {
      if (c === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else inQ = false; } else field += c;
    } else if (c === '"') inQ = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n') { row.push(field); field = ''; if (row.length > 1 || row[0] !== '') rows.push(row); row = []; }
    else if (c !== '\r') field += c;
  }
  if (field !== '' || row.length) { row.push(field); if (row.length > 1 || row[0] !== '') rows.push(row); }
  return rows;
}

function maskPhone(p) {
  const d = String(p || '').replace(/\D/g, '');
  return d.length > 4 ? `••••${d.slice(-4)}` : '••••';
}

function numericPrice(raw) {
  const cleaned = String(raw || '').replace(/[^\d.]/g, '');
  if (!cleaned) return null;
  const n = Number(cleaned);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : null;
}

// Multi-format price parser — mirrors workflows/20-broker-sync parsePriceEgp.
function parsePriceEgp(raw) {
  const t = String(raw || '').replace(/[\u0660-\u0669]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d));
  const mil = t.match(/(\d{1,3}(?:\.\d{1,3})?)\s*(?:مليون|million|\bM\b)/i);
  if (mil) return Math.round(parseFloat(mil[1]) * 1_000_000);
  const k = t.match(/\b(\d{2,3}(?:\.\d+)?)\s*(?:k\b|الف|ألف|ألف)/i);
  if (k) return Math.round(parseFloat(k[1]) * 1_000);
  return numericPrice(t.replace(/,/g, ''));
}

function canonicalDeal(raw, priceEgp) {
  const t = String(raw || '').trim().toLowerCase();
  if (/rent|إيجار|ايجار|شهري/.test(t)) return 'rent';
  if (/resale|sale|بيع/.test(t)) return 'sale';
  if (!t && priceEgp > 0) return priceEgp > 400_000 ? 'sale' : 'rent';
  return null;
}

function colLetter(idx) { // 0-based → 'A'..'Z','AA'..
  let s = '';
  let n = idx;
  while (n >= 0) { s = String.fromCharCode((n % 26) + 65) + s; n = Math.floor(n / 26) - 1; }
  return s;
}

async function fetchSheetRows() {
  const url = `https://docs.google.com/spreadsheets/d/${SHEET_ID}/gviz/tq?tqx=out:csv&gid=${SHEET_GID}&headers=1`;
  const res = await fetch(url, { signal: AbortSignal.timeout(30000) });
  if (!res.ok) throw new Error(`sheet fetch HTTP ${res.status}`);
  const parsed = parseCsv(await res.text());
  if (!parsed.length) return { headers: [], objects: [] };
  const headers = parsed[0].map((h) => String(h).trim());
  const objects = parsed.slice(1).map((cells) => {
    const o = {};
    headers.forEach((h, i) => { o[h] = cells[i] ?? ''; });
    return o;
  });
  return { headers, objects };
}

async function main() {
  const { headers, objects } = await fetchSheetRows();
  const idx = (name) => headers.findIndex((h) => h === name);
  const colDeal = idx('Deal Type');
  const colPrice = idx('Price (EGP)');
  const colCompound = idx('Compound');
  const colPhone = idx('Phone') >= 0 ? idx('Phone') : idx('Mobile');
  if (colDeal < 0 || colPrice < 0 || colCompound < 0) {
    console.error(`required columns missing — headers found: ${headers.filter(Boolean).join(' | ')}`);
    process.exit(2);
  }

  const fixDeal = [], fixPrice = [], fixCompound = [];
  const unfixable = { dealType: 0, price: 0, compound: 0 };
  const quarantine = [];
  const N = objects.length;

  // Column arrays: original values, replaced where a fix applies (full-column
  // values so one batchUpdate per column is enough).
  const dealVals = new Array(N), priceVals = new Array(N), compVals = new Array(N);
  for (let i = 0; i < N; i++) {
    const r = objects[i];
    const rowNum = i + 2;
    dealVals[i] = String(r['Deal Type'] ?? '').trim();
    priceVals[i] = String(r['Price (EGP)'] ?? '').trim();
    compVals[i] = String(r['Compound'] ?? '').trim();

    // Deal Type → sale|rent
    const priceEgp = parsePriceEgp(r['Price (EGP)']) || 0;
    const canonDeal = canonicalDeal(r['Deal Type'], priceEgp);
    if (canonDeal && dealVals[i].toLowerCase() !== canonDeal) {
      fixDeal.push({ row: rowNum, from: dealVals[i], to: canonDeal });
      dealVals[i] = canonDeal;
    } else if (!canonDeal && !dealVals[i]) {
      unfixable.dealType++;
    }

    // Price (EGP) → integer
    if (priceVals[i] !== '') {
      const p = parsePriceEgp(priceVals[i]);
      if (p !== null && String(p) !== priceVals[i]) {
        fixPrice.push({ row: rowNum, from: priceVals[i], to: String(p) });
        priceVals[i] = String(p);
      } else if (p === null) {
        unfixable.price++;
      }
    }

    // Compound → canonical spelling
    const compRaw = compVals[i];
    if (compRaw && !isKnownCompound(compRaw)) {
      const resolved = resolveCanonicalCompound(compRaw);
      if (resolved && resolved !== compRaw) {
        fixCompound.push({ row: rowNum, from: compRaw, to: resolved });
        compVals[i] = resolved;
      } else {
        unfixable.compound++;
      }
    }

    // Phones: masked quarantine list only — never edited.
    if (colPhone >= 0) {
      const raw = String(r[headers[colPhone]] ?? '').trim();
      const digits = raw.replace(/\D/g, '');
      if (digits && !/^01[0125]\d{8}$/.test(digits.replace(/^20/, '')) && digits.length !== 11) {
        if (digits.length > 0 && digits.length < 11) {
          quarantine.push({ row: rowNum, masked: maskPhone(raw), reason: 'truncated_or_malformed' });
        }
      }
    }
  }

  const plan = {
    generatedAt: new Date().toISOString(),
    sheetId: SHEET_ID,
    gid: SHEET_GID,
    totalRows: N,
    appliedAt: null,
    columns: {
      dealType: { colIndex: colDeal, letter: colLetter(colDeal), header: 'Deal Type', fixes: fixDeal.length, values: dealVals },
      price: { colIndex: colPrice, letter: colLetter(colPrice), header: 'Price (EGP)', fixes: fixPrice.length, values: priceVals },
      compound: { colIndex: colCompound, letter: colLetter(colCompound), header: 'Compound', fixes: fixCompound.length, values: compVals },
    },
    unfixable,
    quarantineCount: quarantine.length,
    quarantine: quarantine.slice(0, 200), // masked only
  };

  if (!APPLY) {
    fs.mkdirSync(STATE_DIR, { recursive: true });
    const out = path.join(STATE_DIR, `sheet-normalize-plan-${new Date().toISOString().slice(0, 10)}.json`);
    fs.writeFileSync(out, JSON.stringify(plan, null, 2), 'utf8');
    const line = `DRY RUN — plan written: ${out}
rows=${N} · fix dealType=${fixDeal.length} · fix price=${fixPrice.length} · fix compound=${fixCompound.length}
unfixable: dealType=${unfixable.dealType} price=${unfixable.price} compound=${unfixable.compound} · quarantine=${quarantine.length}
re-run with --apply (workflows .env / infra/.secrets.env credentials) to write these ${fixDeal.length + fixPrice.length + fixCompound.length} cell fixes in place.`;
    if (AS_JSON) console.log(JSON.stringify({ ...plan, planFile: out }, null, 2));
    else console.log(line);
    process.exit(0);
  }

  // ---- APPLY ----
  const { loadWorkflowEnv, createSheetsClient } = require(path.join(REPO_ROOT, 'workflows', 'lib', 'google-sheets.js'));
  loadWorkflowEnv(path.join(REPO_ROOT, 'workflows'));
  const sheets = createSheetsClient();
  const meta = await sheets.spreadsheets.get({ spreadsheetId: SHEET_ID, fields: 'sheets.properties' });
  const tab = (meta.data.sheets || []).find((s) => String(s.properties.sheetId) === String(SHEET_GID));
  if (!tab) { console.error(`gid ${SHEET_GID} not found in spreadsheet`); process.exit(2); }
  const title = tab.properties.title;

  const valueRanges = ['dealType', 'price', 'compound']
    .map((k) => plan.columns[k])
    .filter((c) => c.fixes > 0)
    .map((c) => ({
      range: `'${title}'!${c.letter}2:${c.letter}${N + 1}`,
      values: c.values.map((v) => [v]),
    }));
  if (!valueRanges.length) { console.log('nothing to fix — sheet already canonical'); process.exit(0); }

  const res = await sheets.spreadsheets.values.batchUpdate({
    spreadsheetId: SHEET_ID,
    valueInputOption: 'USER_ENTERED',
    resource: { valueRanges },
  });
  const updated = (res.data.totalUpdatedCells ?? 0);
  plan.appliedAt = new Date().toISOString();
  plan.appliedTab = title;
  plan.updatedCells = updated;
  fs.mkdirSync(STATE_DIR, { recursive: true });
  fs.writeFileSync(path.join(STATE_DIR, `sheet-normalize-plan-${new Date().toISOString().slice(0, 10)}.json`), JSON.stringify(plan, null, 2), 'utf8');
  console.log(`APPLIED — tab '${title}': ${updated} cells updated (deal=${fixDeal.length}, price=${fixPrice.length}, compound=${fixCompound.length}).
Now verify: node scripts/data-audit/sheet-drift-check.mjs --json  → pr88Readiness should flip to true.`);
  process.exit(0);
}

main().catch((e) => { console.error(`normalize failed: ${e.message}`); process.exit(2); });
