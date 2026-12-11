#!/usr/bin/env node
/**
 * scripts/export-owner-contacts.mjs
 * ─────────────────────────────────────────────────────────────────────────────
 * Queries ALL 4 active WhatsApp lines via the OpenWA gateway, finds every
 * contact whose display name contains "owner" (case-insensitive) or the Arabic
 * word "مالك", normalises the phone number to Egyptian 01XXXXXXXXX format, and
 * writes the deduplicated list to:
 *
 *   H:\Sierra Estates\data\owner-whatsapp-contacts.csv
 *
 * Usage:
 *   node scripts/export-owner-contacts.mjs
 *
 * No CLI arguments needed. API key and gateway URL are read from .env.local.
 */

import fs   from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// ─── Bootstrap env from project .env files (same pattern as check-whatsapp-lines.mjs)
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
for (const rel of ['.env.local', '.env', 'workflows/.env', 'apps/agents/whatsapp-multi-session/.env']) {
  const full = path.join(ROOT, rel);
  if (!fs.existsSync(full)) continue;
  for (const line of fs.readFileSync(full, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)=(.*)\s*$/);
    if (m && !process.env[m[1]]) {
      process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
    }
  }
}

const gatewayUrl = (process.env.WHATSAPP_API_URL || 'http://127.0.0.1:2785').replace(/\/+$/, '');
const apiKey     = process.env.OPENWA_OPERATOR_KEY || process.env.WHATSAPP_API_TOKEN || process.env.OPENWA_ADMIN_API_KEY || '';

// Lines from check-whatsapp-lines output
const LINES = ['line-1', 'line-2', 'line-3', 'line-6'];

// Owner-keyword regex (English and Arabic)
const OWNER_RE = /owner|مالك/i;

// ─── Helpers ──────────────────────────────────────────────────────────────────

function makeHeaders() {
  const h = { Accept: 'application/json' };
  if (apiKey) h['X-API-Key'] = apiKey;
  return h;
}

async function fetchJson(url) {
  try {
    const res = await fetch(url, { headers: makeHeaders(), signal: AbortSignal.timeout(10_000) });
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      console.warn(`  ⚠  ${url} → HTTP ${res.status}: ${txt.slice(0, 120)}`);
      return null;
    }
    return await res.json();
  } catch (e) {
    console.warn(`  ⚠  ${url} → ${e.message}`);
    return null;
  }
}

/** Normalize an Egyptian phone to 01XXXXXXXXX (11 digits). Returns null if unrecognisable. */
function normalizePhone(raw) {
  if (!raw) return null;
  // Strip everything except digits (handles Arabic-Indic digits via unicode)
  let digits = String(raw).replace(/[^\d٠١٢٣٤٥٦٧٨٩]/g, '');
  // Convert Arabic-Indic digits to Western
  digits = digits.replace(/[٠١٢٣٤٥٦٧٨٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d));
  if (digits.startsWith('20') && digits.length === 12) digits = '0' + digits.slice(2);
  if (digits.startsWith('0020') && digits.length === 14) digits = '0' + digits.slice(4);
  if (digits.length === 11 && digits.startsWith('01')) return digits;
  return raw; // return original if we can't normalise
}

/** Escape a value for CSV (wrap in quotes if it contains comma, quote, or newline) */
function csvEscape(val) {
  const s = String(val ?? '');
  if (/[",\n\r]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

// ─── Main ─────────────────────────────────────────────────────────────────────

async function main() {
  console.log(`\n🔍  Querying ${LINES.length} WhatsApp lines for owner contacts…\n`);

  const seen    = new Set();   // deduplicate by phone number
  const results = [];          // { line, contactId, name, phone, rawPhone }

  for (const lineId of LINES) {
    const url = `${gatewayUrl}/api/contacts?sessionId=${lineId}`;
    console.log(`  📡  ${lineId}: ${url}`);
    const contacts = await fetchJson(url);

    if (!Array.isArray(contacts)) {
      console.log(`      ↳ No contact array returned – skipping.`);
      continue;
    }

    const ownerContacts = contacts.filter(c => c.name && OWNER_RE.test(c.name));
    console.log(`      ↳ ${contacts.length} total contacts, ${ownerContacts.length} match "owner/مالك"`);

    for (const c of ownerContacts) {
      const phone = normalizePhone(c.number || c.id?.replace('@c.us', ''));
      const key   = phone || c.id;
      if (seen.has(key)) continue;
      seen.add(key);
      results.push({
        Line:        lineId,
        ContactId:   c.id  ?? '',
        Name:        c.name ?? '',
        PhoneNumber: phone  ?? c.number ?? c.id ?? '',
        PushName:    c.pushName  ?? '',
        IsGroup:     c.isGroup   ? 'YES' : 'NO',
      });
    }
  }

  if (results.length === 0) {
    console.log('\n⚠  No owner contacts found across all lines.\n');
    console.log('   Make sure contacts are saved with "owner" or "مالك" in their name in WhatsApp.');
    process.exit(0);
  }

  // ─── Write CSV ──────────────────────────────────────────────────────────────
  const csvPath = path.join(ROOT, 'data', 'owner-whatsapp-contacts.csv');
  const headers = ['Line','ContactId','Name','PhoneNumber','PushName','IsGroup'];
  const rows = [
    headers.join(','),
    ...results.map(r => headers.map(h => csvEscape(r[h])).join(',')),
  ];
  fs.writeFileSync(csvPath, rows.join('\r\n'), 'utf8');

  console.log(`\n✅  Exported ${results.length} unique owner contacts → ${csvPath}`);
  console.log('\n📋  Preview (first 10 rows):');
  console.log('  ' + headers.join(' | '));
  console.log('  ' + headers.map(h => '-'.repeat(h.length)).join('-+-'));
  for (const r of results.slice(0, 10)) {
    console.log('  ' + headers.map(h => String(r[h]).padEnd(h.length)).join(' | '));
  }
  if (results.length > 10) console.log(`  … and ${results.length - 10} more rows in the CSV.`);
  console.log();
}

main().catch(e => { console.error(e); process.exit(1); });
