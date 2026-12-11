#!/usr/bin/env node
/**
 * Sierra Estates — Owners DM Scanner (individual chats only)
 * ────────────────────────────────────────────────────────────
 * Scans WhatsApp chat exports for DIRECT-OWNER conversations and plans the
 * Google Sheets + Supabase mirror updates. READ-ONLY: this tool never writes
 * to Sheets, Supabase, or Airtable — it emits a report that
 * POST /api/admin/owners-dm (auth-guarded) applies through the app's audited
 * services.
 *
 * Targeting (owner directive 2026-12-03):
 *   • INDIVIDUAL chats only — groups are detected and skipped entirely.
 *   • Window: 2026-06-01 → 2026-12-03 inclusive (--from/--to to override).
 *   • Mobile-synced exports first: point --dir at the phone's WhatsApp
 *     export folder (USB / MTP / backup). Web-gateway dumps can be scanned
 *     the same way but are NOT auto-preferred.
 *   • Contacts whose chat/contact name contains «اونر» or «owner»
 *     (case-insensitive, any position) + any UNLABELLED chat where the
 *     sender shows direct-owner evidence (parse-engine isDirectOwner).
 *   • Matching key: normalized Egyptian phone (01xxxxxxxxx /
 *     +201xxxxxxxxx / 00201… all → +20XXXXXXXXXX).
 *
 * Output plan per owner:
 *   action = update_unit_status  (matched inventory units by phone)
 *   action = new_owner           («مالك جديد» — no phone match)
 *
 * Exit codes: 0 ok · 2 nothing found / not configured · 1 error.
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  extractUnitDetails,
  isClientRequest,
  isDirectOwner,
  normalizePhone,
  parsePostedDate,
  parseWhatsAppExport,
  toWesternDigits,
} from '../../workflows/21-usb-phone-harvester/parse-engine.mjs';

const DEFAULT_FROM = '2026-06-01';
const DEFAULT_TO = '2026-12-03';
const DEFAULT_OUT = 'data/owners-dm-scan-report.json';

/** System-line markers that only appear in GROUP exports. */
const GROUP_MARKERS = [
  /created (group|group ["“])/i,
  /changed the (subject|group|description|icon)/i,
  /joined via (invite|this group)/i,
  /\badded \+?\d{5,}/i,
  /\badded [^:]{2,40}\b/i,
  /\bleft\b/i,
  /\bremoved\b/i,
  /\bmade admin/i,
  /messages and calls are end-to-end encrypted.*group/i,
  / disappearing messages/i,
];

/** A chat is a group when ≥1 group system marker fires AND ≥3 senders. */
function detectGroup(messages) {
  const senders = new Set(messages.map((m) => m.sender).filter(Boolean));
  const hasMarker = messages.some((m) => GROUP_MARKERS.some((re) => re.test(m.text || '')));
  return hasMarker || senders.size >= 3;
}

function chatNameLooksOwner(name) {
  const n = toWesternDigits(String(name || '')).toLowerCase();
  return n.includes('اونر') || /\bowner\b|owner/i.test(String(name || ''));
}

function extractPhonesFromText(text) {
  const out = [];
  const re = /(?:\+?00?20[\s\-.]?)?0?1[0125](?:[\s\-.]?\d){8}/g;
  let m;
  while ((m = re.exec(String(text || '')))) out.push(m[0]);
  return out;
}

function canonicalPhone(raw) {
  if (!raw) return null;
  const p = normalizePhone(raw);
  if (!/^\+201[0125]\d{8}$/.test(p)) return null;
  return p;
}

function localDisplay(e164) {
  return e164 ? `0${e164.slice(3)}` : null;
}

/** Pull a phone out of a file/chat name ("+201001234567 اونر.txt"). */
function phoneFromName(name) {
  const matches = extractPhonesFromText(String(name || ''));
  return matches.length ? canonicalPhone(matches[0]) : null;
}

function parseArgs(argv) {
  const a = { dir: null, file: null, from: DEFAULT_FROM, to: DEFAULT_TO, inventory: null, out: DEFAULT_OUT, selfTest: false, supabase: false };
  for (let i = 2; i < argv.length; i++) {
    const k = argv[i];
    const v = argv[i + 1];
    if (k === '--dir') { a.dir = v; i++; }
    else if (k === '--file') { a.file = v; i++; }
    else if (k === '--from') { a.from = v; i++; }
    else if (k === '--to') { a.to = v; i++; }
    else if (k === '--inventory') { a.inventory = v; i++; }
    else if (k === '--out') { a.out = v; i++; }
    else if (k === '--supabase-lookup') { a.supabase = true; }
    else if (k === '--self-test') { a.selfTest = true; }
  }
  return a;
}

function windowStart(from) { return new Date(`${from}T00:00:00Z`).getTime(); }
function windowEnd(to) { return new Date(`${to}T23:59:59Z`).getTime(); }

/**
 * Scan ONE chat export.
 * Returns a per-chat record or a skip record.
 */
function scanChat({ chatName, text, from, to }) {
  const messages = parseWhatsAppExport(text);
  if (!messages.length) return { chatName, skipped: 'empty-or-unparseable' };
  if (detectGroup(messages)) return { chatName, skipped: 'group' };

  const ws = windowStart(from);
  const we = windowEnd(to);
  const inWindow = messages.filter((m) => {
    const d = parsePostedDate(m.timestampRaw);
    return d && d.timestamp >= ws && d.timestamp <= we;
  });
  if (!inWindow.length) return { chatName, skipped: 'no-messages-in-window' };

  const namedOwner = chatNameLooksOwner(chatName);
  const unlabelledOwner = !namedOwner && inWindow.some((m) => isDirectOwner(m.text, m.sender));
  if (!namedOwner && !unlabelledOwner) return { chatName, skipped: 'not-an-owner-chat' };

  // Owner phone: from the chat name first, then senders, then bodies, then
  // the parse engine's own sender normalization.
  let phone = phoneFromName(chatName);
  if (!phone) {
    for (const m of inWindow) {
      phone = canonicalPhone(m.sender) || phoneFromName(m.sender);
      if (phone) break;
    }
  }
  if (!phone) {
    for (const m of inWindow) {
      const found = extractPhonesFromText(m.text).map(canonicalPhone).filter(Boolean);
      if (found.length) { phone = found[0]; break; }
    }
  }

  // Latest unit evidence in window (newest first wins for "current" state).
  // extractUnitDetails() takes the message OBJECT ({sender, text, ...}) and
  // fills default compound/zone for any text — only price or area is real
  // evidence of a unit being discussed.
  const ownerTexts = inWindow.filter((m) => !isClientRequest(m.text));
  let unit = null;
  for (let i = ownerTexts.length - 1; i >= 0; i--) {
    const details = extractUnitDetails(ownerTexts[i], chatName);
    if (details && ((details.priceEgp ?? 0) > 0 || (details.areaSqm ?? 0) > 0)) {
      unit = details;
      phone = phone || canonicalPhone(details.phoneNormalized) || null;
      break;
    }
  }

  const dates = inWindow.map((m) => parsePostedDate(m.timestampRaw)?.day).filter(Boolean).sort();
  return {
    chatName,
    targeted: true,
    targeting: namedOwner ? 'name-اونر/owner' : 'unlabelled-direct-owner',
    ownerPhoneE164: phone,
    ownerPhoneLocal: localDisplay(phone),
    ownerName: chatName.replace(/\.txt$/i, '').replace(/[_+]?0?1[0125]\d{8}/g, '').trim() || null,
    firstMessageDate: dates[0] || null,
    lastMessageDate: dates[dates.length - 1] || null,
    messageCountInWindow: inWindow.length,
    lastUnitEvidence: unit
      ? {
          unit_code: unit.unitCode || null,
          compound: unit.compound || null,
          property_type: unit.propertyType || null,
          dealType: unit.dealType || null,
          priceEgp: unit.priceEgp ?? null,
          areaSqm: unit.areaSqm ?? null,
          bedrooms: unit.bedrooms ?? null,
        }
      : null,
  };
}

function listExportFiles(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isFile() && /\.txt$/i.test(entry.name)) out.push(path.join(dir, entry.name));
  }
  return out.sort();
}

function loadInventory(inventoryPath) {
  if (!inventoryPath || !fs.existsSync(inventoryPath)) return [];
  try {
    const rows = JSON.parse(fs.readFileSync(inventoryPath, 'utf8'));
    return Array.isArray(rows) ? rows : [];
  } catch {
    return [];
  }
}

/** Match scanned owners against inventory rows by normalized phone. */
function buildPlan(scanned, inventory) {
  const invByPhone = new Map();
  for (const row of inventory) {
    const p = canonicalPhone(row.owner_phone ?? row.phone ?? row.ownerPhone ?? '');
    if (!p) continue;
    if (!invByPhone.has(p)) invByPhone.set(p, []);
    invByPhone.get(p).push({
      unit_code: row.unit_code ?? row.code ?? row.unitCode ?? null,
      status: row.status ?? row.listing_status ?? row.listingStatus ?? null,
      compound: row.compound ?? row.canonical_compound ?? null,
    });
  }

  const updates = [];
  const newOwners = [];
  for (const chat of scanned) {
    if (!chat.targeted) continue;
    const matched = chat.ownerPhoneE164 ? invByPhone.get(chat.ownerPhoneE164) || [] : [];
    if (matched.length) {
      updates.push({
        owner_phone: chat.ownerPhoneE164,
        owner_phone_local: chat.ownerPhoneLocal,
        owner_name: chat.ownerName,
        source_chat: chat.chatName,
        targeting: chat.targeting,
        last_message_date: chat.lastMessageDate,
        last_unit_evidence: chat.lastUnitEvidence,
        matched_units: matched,
        action: 'update_unit_status',
        sheet_row_update: {
          tab: 'Master_Inventory',
          key_column: 'Unit_Code',
          row_keys: matched.map((u) => u.unit_code).filter(Boolean),
          columns: { Contact_Status: 'Owner DM re-verified', Listing_Status: 'Available (owner reconfirmed)' },
        },
      });
    } else {
      newOwners.push({
        owner_phone: chat.ownerPhoneE164,
        owner_phone_local: chat.ownerPhoneLocal,
        owner_name: chat.ownerName || (chat.ownerPhoneLocal ? `مالك ${chat.ownerPhoneLocal}` : 'مالك جديد'),
        source_chat: chat.chatName,
        targeting: chat.targeting,
        last_message_date: chat.lastMessageDate,
        last_unit_evidence: chat.lastUnitEvidence,
        action: 'new_owner',
        sheet_row_append: {
          tab: 'Owners Master',
          values: {
            Owner_Phone: chat.ownerPhoneE164 || '',
            Owner_Name: chat.ownerName || '',
            Source_Chat: chat.chatName,
            Last_DM_Date: chat.lastMessageDate || '',
            Status: 'مالك جديد',
            Unit_Hint: chat.lastUnitEvidence?.compound || '',
            Notes: chat.lastUnitEvidence
              ? `${chat.lastUnitEvidence.dealType || ''} ${chat.lastUnitEvidence.priceEgp || ''} EGP ${chat.lastUnitEvidence.areaSqm || ''}m²`.trim()
              : '',
          },
        },
      });
    }
  }
  return { updates, newOwners };
}

function writeReport(args, scanResult) {
  const report = {
    generatedAt: new Date().toISOString(),
    window: { from: args.from, to: args.to },
    mode: 'dry-run (READ-ONLY — apply via POST /api/admin/owners-dm)',
    ...scanResult,
  };
  const outPath = path.resolve(args.out);
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, JSON.stringify(report, null, 2));
  return { report, outPath };
}

// ── Supabase read-only lookup (optional) ─────────────────────────────────
async function supabaseLookup(phones) {
  const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_ANON_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) throw new Error('Supabase lookup requires SUPABASE_URL + (SERVICE_ROLE|ANON)_KEY env');
  const rows = [];
  for (const phone of new Set(phones.filter(Boolean))) {
    const last7 = phone.replace(/\D/g, '').slice(-7);
    const res = await fetch(`${url}/rest/v1/owners?select=*&primary_mobile=ilike.*${last7}`, {
      headers: { apikey: key, Authorization: `Bearer ${key}` },
    });
    if (res.ok) rows.push(...(await res.json()));
  }
  return rows;
}

// ── self-test (mock data, no network, no writes) ─────────────────────────
// Dates are Egyptian DD/MM/YY as WhatsApp exports them.
function selfTest() {
  const chats = [
    {
      chatName: '+201001234567 اونر مدينتي.txt',
      text: [
        '15/6/26, 14:22 - +201001234567: مساء الخير، عندي شقة في مدينتي للبيع',
        '15/6/26, 14:23 - +201001234567: 180 متر الدور الثالث، السعر 8500000',
        '12/9/26, 10:05 - +201001234567: الوحدة لسه متاحة',
      ].join('\n'),
    },
    {
      chatName: 'WhatsApp Chat with اونر التجمع.txt',
      text: [
        '1/6/26, 09:00 - اونر التجمع: انا المالك مباشرة لتاون هاوس في التاسع',
        '20/7/26, 12:30 - اونر التجمع: 250 متر مراحل سعر 22 مليون',
      ].join('\n'),
    },
    {
      chatName: 'Broker Group Chat.txt',
      text: [
        '10/6/26, 08:00 - System: Ahmed created group "Broker Group Chat"',
        '10/6/26, 08:01 - Ahmed: مطلوب شقة في الرحاب',
        '10/6/26, 08:02 - Mona: عندي وحدة 200 متر',
        '10/6/26, 08:03 - Karim: عندي وحدة تانية',
      ].join('\n'),
    },
    {
      chatName: '01055544433.txt',
      text: [
        '20/5/26, 11:00 - 01055544433: مرحبا', // BEFORE the window
        '1/7/26, 16:45 - 01055544433: أنا المالك، فيلا في الياسمين 300 متر',
        '1/7/26, 16:46 - 01055544433: السعر 15 مليون جنيه',
      ].join('\n'),
    },
  ];
  const inventory = [
    { unit_code: 'SE-1001', owner_phone: '+201001234567', status: 'available', compound: 'Madinaty' },
    { unit_code: 'SE-1002', owner_phone: '01001234567', status: 'reserved', compound: 'Madinaty' },
  ];

  const scanned = chats.map((c) => scanChat({ ...c, from: DEFAULT_FROM, to: DEFAULT_TO }));
  const plan = buildPlan(scanned, inventory);

  const expectations = [
    ['group skipped', scanned[2].skipped === 'group'],
    ['named-owner targeted', scanned[0].targeted === true && scanned[0].targeting === 'name-اونر/owner'],
    ['arabic-name owner targeted', scanned[1].targeted === true],
    ['unlabelled direct-owner targeted', scanned[3].targeted === true && scanned[3].targeting === 'unlabelled-direct-owner'],
    ['out-of-window message excluded', scanned[3].firstMessageDate === '2026-07-01'],
    ['phone canonicalized', scanned[0].ownerPhoneE164 === '+201001234567' && scanned[3].ownerPhoneE164 === '+201055544433'],
    ['local display form', scanned[0].ownerPhoneLocal === '01001234567' && scanned[3].ownerPhoneLocal === '01055544433'],
    ['inventory phone formats unify', plan.updates.length === 1 && (plan.updates[0]?.matched_units || []).length === 2],
    ['new owners flagged مالك جديد', plan.newOwners.length === 2 && plan.newOwners.every((n) => n.sheet_row_append.values.Status === 'مالك جديد')],
    ['unit evidence extracted', Boolean(scanned[0].lastUnitEvidence?.priceEgp) && Boolean(scanned[0].lastUnitEvidence?.areaSqm)],
    ['sheets update planned', plan.updates[0]?.sheet_row_update?.tab === 'Master_Inventory'],
  ];
  const failed = expectations.filter(([, ok]) => !ok);
  for (const [name, ok] of expectations) console.log(`${ok ? '✓' : '✗'} ${name}`);
  console.log(`\nself-test: ${expectations.length - failed.length}/${expectations.length} checks passed`);
  if (failed.length) { console.error('FAILED:', failed.map(([n]) => n).join(', ')); process.exit(1); }
}

// ── main ─────────────────────────────────────────────────────────────────
async function main() {
  const args = parseArgs(process.argv);
  if (args.selfTest) { selfTest(); return; }

  const files = [];
  if (args.file) files.push(args.file);
  else if (args.dir) files.push(...listExportFiles(args.dir));
  else {
    console.error('Usage: owners-dm-scan.mjs --dir <whatsapp-exports-dir> | --file <export.txt> [--from 2026-06-01] [--to 2026-12-03] [--inventory units.json] [--out report.json] [--self-test]');
    process.exit(1);
  }

  const scanned = [];
  let skippedGroups = 0;
  let skippedOther = 0;
  for (const file of files) {
    const text = fs.readFileSync(file, 'utf8');
    const chatName = path.basename(file);
    const result = scanChat({ chatName, text, from: args.from, to: args.to });
    if (result.skipped === 'group') skippedGroups++;
    else if (result.skipped) skippedOther++;
    scanned.push(result);
  }

  let inventory = loadInventory(args.inventory);
  if (args.supabase && !inventory.length) {
    try {
      const phones = scanned.filter((s) => s.targeted).map((s) => s.ownerPhoneE164);
      const owners = await supabaseLookup(phones);
      inventory = owners.map((o) => ({ unit_code: o.unit_code, owner_phone: o.phone, status: o.status }));
      console.log(`Supabase lookup: ${owners.length} owner rows`);
    } catch (e) {
      console.warn(`Supabase lookup skipped: ${e.message}`);
    }
  }

  const plan = buildPlan(scanned, inventory);
  const { report, outPath } = writeReport(args, {
    chatsScanned: scanned.length,
    groupsSkipped: skippedGroups,
    chatsSkippedOther: skippedOther,
    ownersTargeted: plan.updates.length + plan.newOwners.length,
    scannedChats: scanned,
    plan,
  });

  console.log('═'.repeat(60));
  console.log(`Owners DM scan (window ${args.from} → ${args.to})`);
  console.log(`  chats scanned:        ${scanned.length}`);
  console.log(`  groups skipped:       ${skippedGroups}`);
  console.log(`  skipped (other):      ${skippedOther}`);
  console.log(`  owners targeted:      ${plan.updates.length + plan.newOwners.length}`);
  console.log(`    ├─ status updates:  ${plan.updates.length}`);
  console.log(`    └─ new owners:      ${plan.newOwners.length}`);
  console.log(`  inventory matched on: ${inventory.length} rows`);
  console.log(`  report (READ-ONLY):   ${outPath}`);
  console.log('  apply via:            POST /api/admin/owners-dm { report }');
  console.log('═'.repeat(60));
  if (!plan.updates.length && !plan.newOwners.length) process.exit(2);
}

main().catch((e) => { console.error(`[owners-dm-scan] ${e.message}`); process.exit(1); });
