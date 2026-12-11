#!/usr/bin/env node
/**
 * scripts/fetch-all-owner-contacts.mjs
 * ─────────────────────────────────────────────────────────────────────────────
 * Polls the local OpenWA multi-session gateway (:2785), extracts all owner
 * contacts (matching "owner" / "مالك" / "اونر") across all 4 WhatsApp lines
 * directly from the browser memory, normalizes Egyptian phone numbers to
 * 01XXXXXXXXX, and writes the results to CSV and JSON:
 *
 *   • H:\Sierra Estates\data\owner-whatsapp-contacts.csv
 *   • H:\Sierra Estates\data\owner-whatsapp-contacts.json
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CSV_PATH = path.join(ROOT, 'data', 'owner-whatsapp-contacts.csv');
const JSON_PATH = path.join(ROOT, 'data', 'owner-whatsapp-contacts.json');

const GATEWAY_URL = 'http://127.0.0.1:2785';

async function waitAndFetch() {
  console.log('📡 Checking OpenWA Gateway (:2785) status...\n');

  let readySessions = [];
  for (let attempt = 1; attempt <= 30; attempt++) {
    try {
      const res = await fetch(`${GATEWAY_URL}/api/sessions`, { signal: AbortSignal.timeout(5000) });
      if (res.ok) {
        const sessions = await res.json();
        readySessions = sessions.filter((s) => String(s.status).toLowerCase() === 'ready');
        const summary = sessions.map((s) => `${s.id}: ${s.status}`).join(' | ');
        console.log(`[Attempt ${attempt}/30] ${summary}`);
        if (readySessions.length >= 1) {
          console.log(`\n✅ ${readySessions.length} session(s) READY! Extracting owner contacts...\n`);
          break;
        }
      }
    } catch (err) {
      console.log(`[Attempt ${attempt}/30] Gateway starting: ${err.message}`);
    }
    await new Promise((r) => setTimeout(r, 3000));
  }

  if (readySessions.length === 0) {
    console.error('❌ Timeout waiting for WhatsApp sessions to become ready.');
    process.exit(1);
  }

  // Call the new owner-contacts endpoint
  console.log(`🔍 Querying ${GATEWAY_URL}/api/sessions/owner-contacts/all ...`);
  const endpointRes = await fetch(`${GATEWAY_URL}/api/sessions/owner-contacts/all`, { signal: AbortSignal.timeout(60000) });
  if (!endpointRes.ok) {
    const text = await endpointRes.text();
    console.error(`❌ Gateway returned HTTP ${endpointRes.status}: ${text}`);
    process.exit(1);
  }

  const data = await endpointRes.json();
  const contacts = Array.isArray(data.contacts) ? data.contacts : [];
  console.log(`🎉 Found ${contacts.length} raw owner contact matches across lines!`);

  // Deduplicate and normalize
  const dedupMap = new Map();
  for (const c of contacts) {
    const phone = c.phone || '';
    const key = phone || c.id;
    if (!dedupMap.has(key)) {
      dedupMap.set(key, c);
    } else {
      // Merge line info
      const existing = dedupMap.get(key);
      if (!existing.allLines) existing.allLines = [existing.lineId];
      if (!existing.allLines.includes(c.lineId)) existing.allLines.push(c.lineId);
    }
  }

  const uniqueContacts = Array.from(dedupMap.values());
  console.log(`📋 Total Unique Owner Contacts: ${uniqueContacts.length}\n`);

  // Write JSON
  fs.writeFileSync(JSON_PATH, JSON.stringify(uniqueContacts, null, 2), 'utf8');
  console.log(`💾 Saved JSON: ${JSON_PATH}`);

  // Write CSV
  const headers = ['Line', 'Contact_Name', 'Phone_Number', 'WhatsApp_PushName', 'Saved_In_Address_Book', 'Last_Active', 'Last_Message_Snippet', 'JID'];
  function escapeCsv(val) {
    const s = String(val ?? '').trim();
    if (/[",\n\r]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
    return s;
  }

  const rows = [
    headers.join(','),
    ...uniqueContacts.map((c) => [
      escapeCsv(c.allLines ? c.allLines.join(';') : c.lineId),
      escapeCsv(c.name),
      escapeCsv(c.phone),
      escapeCsv(c.pushname),
      escapeCsv(c.isMyContact ? 'YES' : 'NO'),
      escapeCsv(c.lastActive || ''),
      escapeCsv(c.lastMessage || ''),
      escapeCsv(c.id),
    ].join(',')),
  ];

  fs.writeFileSync(CSV_PATH, rows.join('\r\n'), 'utf8');
  console.log(`💾 Saved CSV:  ${CSV_PATH}\n`);

  // Print sample preview table
  console.log('─── Sample Preview (First 15 Owners) ───');
  console.log(headers.slice(0, 5).join(' | '));
  console.log(headers.slice(0, 5).map((h) => '-'.repeat(h.length)).join('-+-'));
  for (const c of uniqueContacts.slice(0, 15)) {
    console.log([
      String(c.lineId || '').padEnd(6),
      String(c.name || '').slice(0, 30).padEnd(30),
      String(c.phone || '').padEnd(12),
      String(c.pushname || '').slice(0, 15).padEnd(15),
      String(c.isMyContact ? 'YES' : 'NO').padEnd(5),
    ].join(' | '));
  }
  if (uniqueContacts.length > 15) {
    console.log(`… and ${uniqueContacts.length - 15} more in the CSV file.`);
  }
}

waitAndFetch().catch((e) => {
  console.error('Fatal error:', e);
  process.exit(1);
});
