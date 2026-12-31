#!/usr/bin/env node
'use strict';
/**
 * sheet-drift-check.mjs — Sierra Estates repo-relative inventory drift audit
 * ────────────────────────────────────────────────────────────────────────────
 * Zero-dependency Node replacement for the sandbox weekly-drift tooling.
 * Fetches the master owner-units sheet (public gviz CSV — the same fallback
 * the app uses) and audits the PR #88 readiness invariants:
 *
 *   1. code collisions     — the same Unit Code on more than one row
 *   2. malformed phones    — truncated / concatenated / double-country-prefix
 *                            cells that must be quarantined before any send
 *   3. non-canonical compounds — values that compound-canonical.js does not
 *                            recognize (map/tooltip grouping would leak)
 *   4. missing sale/rent   — Deal Type not explicitly sale|rent
 *      + non-numeric price — Price (EGP) that does not parse to a number
 *
 * PII LOCK: raw owner phone numbers NEVER appear in the report, the JSON
 * artifact, or stdout — malformed numbers are shown masked (••••last4) with
 * their rejection reason only.
 *
 * Paths are repo-relative (path.resolve(__dirname, '..', '..')) — no
 * hardcoded /home/... anywhere. Env overrides (resolved by
 * config/sierra-config.mjs — see config/README.md):
 *   GOOGLE_SHEET_ID / GOOGLE_SHEET_GID (aliases for the master workbook and tab)
 *   WF_STATE_DIR    (default <repo>/workflows/.state — gitignored)
 *
 * Usage: node scripts/data-audit/sheet-drift-check.mjs [--json]
 * Exit:  0 ok (report written) · 2 unconfigured/fetch failed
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

const phoneUtils = require(path.join(REPO_ROOT, 'workflows', 'lib', 'phone-utils.js'));
const canonical = require(path.join(REPO_ROOT, 'workflows', 'lib', 'compound-canonical.js'));
const { normalizePhone, toWesternDigits } = phoneUtils;
const { resolveCanonicalCompound, isKnownCompound } = canonical;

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

function classifyPhone(raw) {
  const digits = toWesternDigits(String(raw || '')).replace(/\D/g, '');
  if (!digits) return { ok: false, phone: null, reason: 'malformed:empty' };
  if (digits.length > 15) return { ok: false, phone: null, reason: 'malformed:concatenated' };
  const norm = normalizePhone(digits);
  if (!norm) return { ok: false, phone: null, reason: 'malformed:truncated_10digit' };
  if (/^20\d+$/.test(norm) && !/^201[0125]\d{8}$/.test(norm)) {
    return { ok: false, phone: norm, reason: 'malformed:double_country_prefix' };
  }
  if (/^201[0125]\d{8}$/.test(norm)) return { ok: true, phone: norm, reason: null };
  return { ok: false, phone: norm, reason: 'non_egyptian_international' };
}

function numericPrice(raw) {
  const cleaned = String(raw || '').replace(/[^\d.]/g, '');
  if (!cleaned) return null;
  const n = Number(cleaned);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : null;
}

/**
 * Pure audit over sheet rows (array of objects keyed by header).
 * Exported for unit tests — no fetch, no fs.
 */
export function auditInventoryRows(rows) {
  const byCode = new Map();
  const phoneFindings = [];
  const compoundFindings = [];
  const dealFindings = [];
  const priceFindings = [];
  let validEgyptian = 0;
  let nonEgyptianIntl = 0;
  let multiUnitCells = 0;

  rows.forEach((r, i) => {
    const rowNum = i + 2; // sheet row (1 header + 1-based)
    const code = String(r['Unit Code'] || '').trim();
    if (code) {
      if (code.includes('/')) multiUnitCells++;
      if (!byCode.has(code)) byCode.set(code, []);
      byCode.get(code).push(rowNum);
    }

    const phoneGate = classifyPhone(r['Phone'] ?? r['Mobile'] ?? '');
    if (!phoneGate.ok) {
      phoneFindings.push({ row: rowNum, reason: phoneGate.reason, masked: maskPhone(phoneGate.phone || r['Phone'] || r['Mobile'] || '') });
      if (phoneGate.reason === 'non_egyptian_international') nonEgyptianIntl++;
    } else {
      validEgyptian++;
    }

    const compoundRaw = String(r['Compound'] || '').trim();
    if (compoundRaw && !isKnownCompound(compoundRaw)) {
      compoundFindings.push({
        row: rowNum,
        value: compoundRaw,
        suggestion: resolveCanonicalCompound(compoundRaw) || null,
      });
    }

    const dealRaw = String(r['Deal Type'] || '').trim().toLowerCase();
    if (!dealRaw) {
      dealFindings.push({ row: rowNum, value: '', code });
    } else if (dealRaw !== 'sale' && dealRaw !== 'rent') {
      dealFindings.push({ row: rowNum, value: dealRaw, code, note: 'not explicit sale/rent (resale/unclassified)' });
    }

    const price = numericPrice(r['Price (EGP)']);
    if (price === null) {
      priceFindings.push({ row: rowNum, value: String(r['Price (EGP)'] || '').trim(), code });
    }
  });

  const codeCollisions = [...byCode.entries()]
    .filter(([, rs]) => rs.length > 1)
    .map(([code, rs]) => ({ code, rows: rs }));

  const pr88Readiness = codeCollisions.length === 0
    && phoneFindings.length === 0
    && compoundFindings.length === 0
    && dealFindings.length === 0
    && priceFindings.length === 0
    && multiUnitCells === 0;

  return {
    auditedAt: new Date().toISOString(),
    totalRows: rows.length,
    phones: {
      validEgyptian,
      nonEgyptianIntl,
      malformed: phoneFindings.filter((f) => f.reason.startsWith('malformed')),
      byReason: phoneFindings.reduce((acc, f) => { acc[f.reason] = (acc[f.reason] || 0) + 1; return acc; }, {}),
    },
    codeCollisions,
    multiUnitCells,
    nonCanonicalCompounds: compoundFindings,
    dealTypeNotExplicit: dealFindings,
    nonNumericPrice: priceFindings,
    pr88Readiness,
  };
}

async function fetchSheetRows() {
  const url = `https://docs.google.com/spreadsheets/d/${SHEET_ID}/gviz/tq?tqx=out:csv&gid=${SHEET_GID}&headers=1`;
  const res = await fetch(url, { signal: AbortSignal.timeout(30000) });
  if (!res.ok) throw new Error(`sheet fetch HTTP ${res.status}`);
  const parsed = parseCsv(await res.text());
  if (!parsed.length) return [];
  const headers = parsed[0].map((h) => String(h).trim());
  return parsed.slice(1).map((cells) => {
    const obj = {};
    headers.forEach((h, i) => { obj[h] = cells[i]; });
    return obj;
  });
}

async function main() {
  let rows;
  try {
    rows = await fetchSheetRows();
  } catch (err) {
    console.error(`[drift-check] FATAL: ${err.message}`);
    process.exit(2);
  }

  const report = auditInventoryRows(rows);

  fs.mkdirSync(STATE_DIR, { recursive: true });
  const outPath = path.join(STATE_DIR, `sheet-drift-${report.auditedAt.slice(0, 10)}.json`);
  fs.writeFileSync(outPath, JSON.stringify(report, null, 2), 'utf8');

  const summary = {
    rows: report.totalRows,
    codeCollisions: report.codeCollisions.length,
    multiUnitCells: report.multiUnitCells,
    malformedPhones: report.phones.malformed.length,
    nonEgyptianIntl: report.phones.nonEgyptianIntl,
    nonCanonicalCompounds: report.nonCanonicalCompounds.length,
    dealTypeNotExplicit: report.dealTypeNotExplicit.length,
    nonNumericPrice: report.nonNumericPrice.length,
    pr88Readiness: report.pr88Readiness,
    reportPath: path.relative(REPO_ROOT, outPath),
  };
  console.log(`SUMMARY ${JSON.stringify(summary)}`);
  if (process.argv.includes('--json')) {
    console.log(JSON.stringify(report, null, 2));
  }
  process.exit(0);
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(`[drift-check] FATAL: ${err.message}`);
    process.exit(1);
  });
}
