#!/usr/bin/env node
/**
 * scripts/ops/export-monthly-clients-xlsx.mjs
 * ─────────────────────────────────────────────────────────────────────────────
 * Collects, normalizes, deduplicates, and exports ALL November 2026 / 30-day
 * Sierra Estates client & buyer/tenant records across:
 *   - Supabase `public.client_requests`
 *   - Supabase `public.leads`
 *   - Supabase `public.inquiries`
 *   - Supabase `public.viewings` & `public.viewing_requests`
 *   - Supabase `public.whatsapp_conversations` & `public.lead_messages`
 *   - Live Master Google Sheet `Client_Requests` tab
 *   - WhatsApp client demand logs (`client_requests.jsonl`, `harvest-30d-requests.json`)
 *
 * Flags every number in `public.opt_out` (and local opt-out registries) with
 * `Opt_Out_Status = 'OPTED_OUT'` so outbound campaigns never contact opted-out users.
 *
 * Writes: data/clients-november-2026.xlsx (Sheets: Clients_Nov_2026, Summary)
 * NOTE: Never logs raw phone numbers to stdout.
 */
import fs from 'fs';
import path from 'path';
import { spawnSync } from 'child_process';
import { fileURLToPath } from 'url';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..', '..');
const WF_DIR = path.join(ROOT_DIR, 'workflows');

const { loadWorkflowEnv, createSheetsClient } = require(path.join(WF_DIR, 'lib', 'google-sheets.js'));
loadWorkflowEnv(WF_DIR);

const { createClient } = require('@supabase/supabase-js');
const XLSX = require('xlsx');

const SHEET_ID = process.env.GOOGLE_SHEET_ID || '1g9GIcCM0slC5QplgzatZRxU46O_N4CR2jgDp9DeMYZk';
const OUT_FILE = path.join(ROOT_DIR, 'data', 'clients-november-2026.xlsx');

const SINCE_ARG = (() => {
  const idx = process.argv.indexOf('--since');
  return idx >= 0 && process.argv[idx + 1] ? process.argv[idx + 1] : '2026-11-01';
})();
const SINCE_ISO = `${SINCE_ARG}T00:00:00.000Z`;
const SINCE_MS = Date.parse(SINCE_ISO);

const INTERNAL_PHONES = new Set(['+201092048333']);
for (const rawItem of String(process.env.SIERRA_INTERNAL_PHONES || process.env.WHATSAPP_DEFAULT_PHONE || '').split(',')) {
  const cleaned = rawItem.trim();
  if (cleaned) INTERNAL_PHONES.add(cleaned.startsWith('+') ? cleaned : `+${cleaned.replace(/\D/g, '')}`);
}

const ARABIC_DIGITS = '٠١٢٣٤٥٦٧٨٩';
const PERSIAN_DIGITS = '۰۱۲۳۴۵۶۷۸۹';

function asciiDigits(raw) {
  return String(raw || '')
    .replace(/[\u0660-\u0669]/g, (d) => String(ARABIC_DIGITS.indexOf(d)))
    .replace(/[\u06F0-\u06F9]/g, (d) => String(PERSIAN_DIGITS.indexOf(d)));
}

function sanitizeText(val, maxLen = 500) {
  if (val === null || val === undefined) return '';
  const cleaned = String(val)
    .replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return Array.from(cleaned).slice(0, maxLen).join('');
}

function toE164(raw) {
  if (!raw) return null;
  const s = asciiDigits(raw).trim();
  if (!s) return null;
  // Prefer mobile match inside noisy text
  const egyptMatch = s.match(/(?:\+?20|0020|0)?(1[0125]\d{8})/);
  if (egyptMatch) {
    return `+20${egyptMatch[1]}`;
  }
  const digits = s.replace(/\D/g, '').replace(/^00/, '');
  if (!digits || digits.length < 10 || digits.length > 15) return null;
  if (/^(\d)\1{6,}$/.test(digits)) return null;
  if (digits.startsWith('201') && digits.length === 12) return `+${digits}`;
  if (digits.startsWith('01') && digits.length === 11) return `+20${digits.slice(1)}`;
  return `+${digits}`;
}

function canonicalDigits(e164) {
  return String(e164 || '').replace(/\D/g, '');
}

function detectLang(text) {
  return /[\u0600-\u06FF]/.test(String(text || '')) ? 'AR' : 'EN';
}

function formatDateYmd(raw) {
  if (!raw) return '';
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return '';
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Africa/Cairo',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(d);
  } catch {
    return d.toISOString().slice(0, 10);
  }
}

function inferDealType(rawDeal, textHint = '') {
  const combined = `${rawDeal || ''} ${textHint || ''}`.toLowerCase();
  if (/rent|lease|إيجار|ايجار|للايجار|للإيجار|مفروش/.test(combined)) return 'Rent';
  if (/primary|تطوير|استلام/.test(combined)) return 'Primary';
  if (/sale|resale|buy|بيع|شراء|للبيع|للشراء|ريسيل/.test(combined)) return 'Sale';
  return rawDeal ? sanitizeText(rawDeal, 40) : 'Unspecified';
}

function extractBedroomsFromText(text) {
  const m = asciiDigits(text).match(/\b(\d{1,2})\s*(?:غرف|غرفة|نوم|beds?|bedrooms?|br)\b/i);
  return m ? m[1] : '';
}

function extractBudgetFromText(text) {
  const norm = asciiDigits(text).replace(/,/g, '');
  const m = norm.match(/(?:budget|ميزانية|سعر|حدود)\s*[:：]?\s*(\d+(?:\.\d+)?)\s*(مليون|million|m|k|الف|ألف)?/i);
  if (!m) return '';
  return m[2] ? `${m[1]} ${m[2]}` : m[1];
}

function extractCompoundFromText(text) {
  const compounds = [
    'Mivida', 'Hyde Park', 'Mountain View iCity', 'Mountain View', 'Villette',
    'Eastown', 'Palm Hills', 'Zed East', 'Swan Lake', 'Fifth Square', 'The Waterway',
    'Taj City', 'District 5', 'Stone Residence', 'Cairo Festival City', 'Madinaty',
    'Al Rehab', 'Privado', 'ميفيدا', 'هايد بارك', 'ماونتن فيو', 'فيليت',
    'ايست تاون', 'بالم هيلز', 'زيد ايست', 'سوان ليك', 'فيفث سكوير',
    'تاج سيتي', 'ديستركت 5', 'ستون ريزيدنس', 'مدينتي', 'الرحاب', 'بريفادو',
  ];
  const low = String(text || '').toLowerCase();
  for (const c of compounds) {
    if (low.includes(c.toLowerCase())) return c;
  }
  return '';
}

async function fetchAllRows(supabase, table, dateCol, selectCols = '*', maxRows = 5000) {
  const rows = [];
  const pageSize = 1000;
  for (let offset = 0; offset < maxRows; offset += pageSize) {
    let q = supabase.from(table).select(selectCols).range(offset, offset + pageSize - 1);
    if (dateCol) q = q.gte(dateCol, SINCE_ISO);
    const { data, error } = await q;
    if (error) {
      console.warn(`[export-clients] Skip/warn ${table}: ${error.message}`);
      break;
    }
    if (!data || data.length === 0) break;
    rows.push(...data);
    if (data.length < pageSize) break;
  }
  return rows;
}

async function readSheetClientRequests() {
  // Try Service Account Sheets client first, then fallback to authenticated `gsheets` CLI
  try {
    const sheets = await createSheetsClient();
    if (sheets) {
      const res = await sheets.spreadsheets.values.get({
        spreadsheetId: SHEET_ID,
        range: 'Client_Requests!A1:P',
      });
      if (Array.isArray(res?.data?.values)) return res.data.values;
    }
  } catch {
    // Fallback to CLI below
  }

  if (!/^[A-Za-z0-9_-]+$/.test(SHEET_ID)) {
    return [];
  }
  const res = process.platform === 'win32'
    ? spawnSync(
        process.env.ComSpec || 'cmd.exe',
        ['/d', '/c', `gsheets readonly read ${SHEET_ID} Client_Requests!A1:P --json`],
        {
          encoding: 'utf8',
          maxBuffer: 25 * 1024 * 1024,
        },
      )
    : spawnSync('gsheets', ['readonly', 'read', SHEET_ID, 'Client_Requests!A1:P', '--json'], {
        encoding: 'utf8',
        maxBuffer: 25 * 1024 * 1024,
      });

  if (res.status === 0 && res.stdout) {
    try {
      const parsed = JSON.parse(res.stdout.trim());
      if (Array.isArray(parsed)) return parsed;
    } catch {
      // Ignore parse error
    }
  }
  return [];
}

async function main() {
  const sbUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL;
  const sbKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!sbUrl || !sbKey) {
    throw new Error('Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY');
  }

  const supabase = createClient(sbUrl, sbKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  // Discover connected WhatsApp bot line phones dynamically so we never contact/export our own lines
  try {
    const gatewayPort = process.env.WHATSAPP_GATEWAY_PORT || '2785';
    const resp = await fetch(`http://127.0.0.1:${gatewayPort}/api/sessions`, {
      signal: AbortSignal.timeout(2500),
    });
    if (resp.ok) {
      const sessions = await resp.json();
      for (const s of Array.isArray(sessions) ? sessions : []) {
        const e164 = toE164(s?.phone);
        if (e164) INTERNAL_PHONES.add(e164);
      }
    }
  } catch {
    // OpenWA gateway optional at export time
  }

  // 1. Load Opt-Out registry + known Owner Outreach phones (for DM filtering)
  const optedOutDigits = new Set();
  try {
    const { data: optRows } = await supabase.from('opt_out').select('phone_normalized, raw_phone');
    for (const r of optRows || []) {
      const d1 = canonicalDigits(r.phone_normalized);
      const d2 = canonicalDigits(toE164(r.raw_phone));
      if (d1) optedOutDigits.add(d1);
      if (d2) optedOutDigits.add(d2);
    }
  } catch {
    // Table may be empty
  }
  for (const p of [
    path.join(WF_DIR, '.state', 'opt-out.json'),
    path.join(WF_DIR, '.state', 'excluded-contacts.json'),
  ]) {
    if (!fs.existsSync(p)) continue;
    try {
      const raw = JSON.parse(fs.readFileSync(p, 'utf8'));
      const list = Array.isArray(raw) ? raw : Object.keys(raw || {});
      for (const item of list) {
        const e164 = toE164(typeof item === 'string' ? item : item?.phone);
        if (e164) optedOutDigits.add(canonicalDigits(e164));
      }
    } catch {
      // ignore malformed optional state
    }
  }

  const ownerLedgerPhones = new Set();
  const ledgerPath = path.join(WF_DIR, '.state', 'owner-outreach-ledger.jsonl');
  if (fs.existsSync(ledgerPath)) {
    for (const line of fs.readFileSync(ledgerPath, 'utf8').split('\n')) {
      if (!line.trim()) continue;
      try {
        const obj = JSON.parse(line);
        const e164 = toE164(obj.phone);
        if (e164) ownerLedgerPhones.add(e164);
      } catch {}
    }
  }

  // Merge map keyed by E.164 phone
  const byPhone = new Map();
  const sourceStats = {};
  let rawScanned = 0;
  let skippedInvalidPhone = 0;
  let skippedOwnerTagged = 0;

  function addRecord({
    name,
    rawPhone,
    langHint,
    dealType,
    compound,
    budget,
    bedrooms,
    source,
    date,
    notes,
  }) {
    rawScanned += 1;
    sourceStats[source] = (sourceStats[source] || 0) + 1;

    const e164 = toE164(rawPhone);
    if (!e164 || INTERNAL_PHONES.has(e164)) {
      skippedInvalidPhone += 1;
      return;
    }

    const nameClean = sanitizeText(name, 100);
    if (/owner|اونر|أونر|مالك/i.test(nameClean) && source.startsWith('WhatsApp')) {
      skippedOwnerTagged += 1;
      return;
    }

    const ymd = formatDateYmd(date) || SINCE_ARG;
    const notesClean = sanitizeText(notes, 320);
    const compoundClean = sanitizeText(compound, 120);
    const budgetClean = sanitizeText(budget, 80);
    const bedsClean = sanitizeText(bedrooms, 16);
    const dealClean = inferDealType(dealType, `${compoundClean} ${notesClean}`);
    const detected = langHint || detectLang(`${nameClean} ${compoundClean} ${notesClean}`);
    const isOptedOut = optedOutDigits.has(canonicalDigits(e164));

    const existing = byPhone.get(e164);
    if (!existing) {
      byPhone.set(e164, {
        name: nameClean || 'Sierra Client',
        phone: e164,
        lang: detected,
        dealType: dealClean,
        compound: compoundClean || 'New Cairo',
        budget: budgetClean,
        bedrooms: bedsClean,
        sources: new Set([source]),
        lastDate: ymd,
        optOutStatus: isOptedOut ? 'OPTED_OUT' : 'Active',
        notesList: notesClean ? [notesClean] : [],
      });
      return;
    }

    if (
      nameClean &&
      (existing.name === 'Sierra Client' ||
        /^(WhatsApp Requester|Client\/Broker Inquiry|Website Client)$/i.test(existing.name))
    ) {
      existing.name = nameClean;
    }
    if (detected === 'AR') existing.lang = 'AR';
    if (existing.dealType === 'Unspecified' && dealClean !== 'Unspecified') existing.dealType = dealClean;
    if ((existing.compound === 'New Cairo' || !existing.compound) && compoundClean) existing.compound = compoundClean;
    if (!existing.budget && budgetClean) existing.budget = budgetClean;
    if (!existing.bedrooms && bedsClean) existing.bedrooms = bedsClean;
    existing.sources.add(source);
    if (ymd && (!existing.lastDate || ymd > existing.lastDate)) existing.lastDate = ymd;
    if (isOptedOut) existing.optOutStatus = 'OPTED_OUT';
    if (notesClean && existing.notesList.length < 3 && !existing.notesList.some((n) => n.slice(0, 40) === notesClean.slice(0, 40))) {
      existing.notesList.push(notesClean);
    }
  }

  // 2. Supabase `client_requests`
  const crRows = await fetchAllRows(supabase, 'client_requests', 'created_at');
  for (const r of crRows) {
    addRecord({
      name: r.client_name,
      rawPhone: r.phone_normalized,
      dealType: r.transaction_type,
      compound: r.compound_zone,
      budget: r.budget_egp ? `${Number(r.budget_egp).toLocaleString('en-US')} EGP` : '',
      bedrooms: r.bedrooms ?? '',
      source: r.source === 'website_request' || r.source === 'website' ? 'Website /request' : 'Supabase client_requests',
      date: r.updated_at || r.created_at,
      notes: [r.request_code, r.property_type, r.promo_applied, r.notes].filter(Boolean).join(' · '),
    });
  }

  // 3. Supabase `leads`
  const leadRows = await fetchAllRows(supabase, 'leads', 'created_at');
  for (const r of leadRows) {
    if (['seller', 'owner'].includes(String(r.lead_type || '').toLowerCase())) continue;
    addRecord({
      name: r.full_name,
      rawPhone: r.whatsapp || r.phone,
      dealType: r.mode,
      compound: r.target_compound || r.zone,
      budget: r.budget_max ? `${Number(r.budget_max).toLocaleString('en-US')} ${r.budget_currency || 'EGP'}` : r.capital_allocation,
      bedrooms: r.preferred_bedrooms ?? '',
      source: r.channel === 'whatsapp' ? 'Supabase Leads (WhatsApp)' : 'Supabase Leads (Web/CRM)',
      date: r.last_contact_at || r.updated_at || r.created_at,
      notes: [r.interest, r.summary_notes].filter(Boolean).join(' · '),
    });
  }

  // 4. Supabase `inquiries`
  const inqRows = await fetchAllRows(supabase, 'inquiries', 'created_at');
  for (const r of inqRows) {
    addRecord({
      name: r.name,
      rawPhone: r.phone,
      dealType: r.mode,
      compound: r.zone,
      budget: r.budget,
      source: 'Supabase inquiries',
      date: r.updated_at || r.created_at,
      notes: [r.property_type, r.notes].filter(Boolean).join(' · '),
    });
  }

  // 5. Supabase `viewings` & `viewing_requests`
  const viewingRows = await fetchAllRows(supabase, 'viewings', 'created_at');
  for (const r of viewingRows) {
    addRecord({
      name: r.visitor_name,
      rawPhone: r.visitor_phone,
      dealType: '',
      compound: r.property_code || r.location,
      source: 'Supabase viewings',
      date: r.preferred_date || r.created_at,
      notes: [r.property_code, r.message, r.notes].filter(Boolean).join(' · '),
    });
  }
  const vrRows = await fetchAllRows(supabase, 'viewing_requests', 'created_at');
  for (const r of vrRows) {
    addRecord({
      name: r.visitor_name,
      rawPhone: r.visitor_phone,
      compound: r.property_code,
      source: 'Supabase viewing_requests',
      date: r.preferred_date || r.created_at,
      notes: r.message,
    });
  }

  // 6. Supabase `whatsapp_conversations` & `lead_messages`
  const waConvs = await fetchAllRows(supabase, 'whatsapp_conversations', 'updated_at');
  for (const r of waConvs) {
    const e164 = toE164(r.phone_number);
    if (e164 && ownerLedgerPhones.has(e164)) continue;
    const msgsText = Array.isArray(r.messages)
      ? r.messages.map((m) => (typeof m === 'string' ? m : m?.body || m?.text || '')).join(' | ')
      : '';
    addRecord({
      name: 'WhatsApp Client Chat',
      rawPhone: r.phone_number,
      dealType: '',
      compound: extractCompoundFromText(msgsText),
      budget: extractBudgetFromText(msgsText),
      bedrooms: extractBedroomsFromText(msgsText),
      source: 'WhatsApp Client Chat (DB)',
      date: r.last_active || r.updated_at || r.created_at,
      notes: msgsText,
    });
  }

  // 7. Google Sheet `Client_Requests` tab
  const sheetRows = await readSheetClientRequests();
  if (sheetRows.length > 1) {
    const header = sheetRows[0].map((h) => String(h || '').trim().toLowerCase());
    const idx = (patterns, fallback) => {
      const hit = header.findIndex((h) => patterns.some((p) => h.includes(p)));
      return hit >= 0 ? hit : fallback;
    };
    const iCode = idx(['code', 'request'], 0);
    const iName = idx(['client name', 'name'], 1);
    const iPhone = idx(['phone'], 2);
    const iDeal = idx(['deal'], 4);
    const iCompound = idx(['compound'], 5);
    const iBudget = idx(['budget'], 6);
    const iBeds = idx(['bed'], 7);
    const iNotes = idx(['notes'], 9);

    for (let i = 1; i < sheetRows.length; i++) {
      const row = sheetRows[i] || [];
      const rawPhone = row[iPhone] || '';
      const notesVal = row[iNotes] || '';
      // Skip explicit archived rows stamped before Oct 23 if date tag exists
      const dateHit = String(notesVal).match(/2026-(\d{2})-(\d{2})/);
      if (dateHit && `${dateHit[0]}T00:00:00Z` < '2026-10-23T00:00:00Z') continue;
      addRecord({
        name: row[iName] || 'Sheet Client',
        rawPhone,
        dealType: row[iDeal] || '',
        compound: row[iCompound] || '',
        budget: row[iBudget] || '',
        bedrooms: row[iBeds] || '',
        source: 'Google Sheet Client_Requests',
        date: dateHit ? dateHit[0] : SINCE_ARG,
        notes: [row[iCode], notesVal].filter(Boolean).join(' · '),
      });
    }
  }

  // 8. Local WhatsApp 30-day & Nov client_requests logs
  const waReqJsonl = path.join(ROOT_DIR, 'apps', 'agents', 'whatsapp-multi-session', 'whatsapp-auth', 'client_requests.jsonl');
  if (fs.existsSync(waReqJsonl)) {
    for (const line of fs.readFileSync(waReqJsonl, 'utf8').split('\n')) {
      if (!line.trim()) continue;
      try {
        const r = JSON.parse(line);
        const ts = Date.parse(r.capturedAt || r.at || '');
        if (!Number.isNaN(ts) && ts < SINCE_MS) continue;
        addRecord({
          name: r.senderName || 'WhatsApp Client',
          rawPhone: r.phone || r.rawText,
          dealType: '',
          compound: extractCompoundFromText(r.rawText),
          budget: extractBudgetFromText(r.rawText),
          bedrooms: extractBedroomsFromText(r.rawText),
          source: `WhatsApp (${r.capturedByLine || 'group'})`,
          date: r.capturedAt || r.at,
          notes: `${r.sourceChat ? `[${r.sourceChat}] ` : ''}${r.rawText || ''}`,
        });
      } catch {}
    }
  }

  const harvestReqJson = path.join(WF_DIR, '.state', 'harvest-30d-requests.json');
  if (fs.existsSync(harvestReqJson)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(harvestReqJson, 'utf8'));
      for (const r of parsed?.requests || []) {
        addRecord({
          name: r.senderName || 'WhatsApp Request',
          rawPhone: r.phone || r.rawText,
          compound: extractCompoundFromText(r.rawText),
          budget: extractBudgetFromText(r.rawText),
          bedrooms: extractBedroomsFromText(r.rawText),
          source: `WhatsApp 30d (${r.sessionId || 'line'})`,
          date: r.capturedAt,
          notes: `${r.sourceChat ? `[${r.sourceChat}] ` : ''}${r.rawText || ''}`,
        });
      }
    } catch {}
  }

  // Sort: Active first, then OPTED_OUT; newest Last_Contact_Date first
  const entries = Array.from(byPhone.values()).sort((a, b) => {
    if (a.optOutStatus !== b.optOutStatus) {
      return a.optOutStatus === 'Active' ? -1 : 1;
    }
    return String(b.lastDate || '').localeCompare(String(a.lastDate || ''));
  });

  const headers = [
    'Name',
    'Phone (E.164)',
    'Detected_Lang (AR/EN)',
    'Deal_Type',
    'Compound/Area',
    'Budget',
    'Bedrooms',
    'Source',
    'Last_Contact_Date',
    'Opt_Out_Status',
    'Notes',
  ];

  const rowsAoa = [
    headers,
    ...entries.map((c) => [
      c.name,
      c.phone,
      c.lang,
      c.dealType,
      c.compound,
      c.budget || 'Not specified',
      c.bedrooms || 'Any',
      Array.from(c.sources).join(', '),
      c.lastDate || SINCE_ARG,
      c.optOutStatus,
      c.notesList.join(' | ').slice(0, 480),
    ]),
  ];

  const arCount = entries.filter((e) => e.lang === 'AR').length;
  const enCount = entries.filter((e) => e.lang === 'EN').length;
  const activeCount = entries.filter((e) => e.optOutStatus === 'Active').length;
  const optOutCount = entries.filter((e) => e.optOutStatus === 'OPTED_OUT').length;
  const dealCounts = {};
  for (const e of entries) {
    dealCounts[e.dealType] = (dealCounts[e.dealType] || 0) + 1;
  }

  const summaryAoa = [
    ['Sierra Estates — November 2026 Client Export Summary', ''],
    ['Generated At (UTC)', new Date().toISOString()],
    ['Window Start (Inclusive)', SINCE_ARG],
    ['Total Raw Records Scanned', rawScanned],
    ['Skipped Invalid / Internal Phones', skippedInvalidPhone],
    ['Skipped Owner-Tagged WhatsApp Senders', skippedOwnerTagged],
    ['Unique Deduplicated Clients (E.164)', entries.length],
    ['Active Clients Eligible for Review', activeCount],
    ['Opted-Out Clients (Excluded from Send)', optOutCount],
    ['Detected Arabic (AR)', arCount],
    ['Detected English (EN)', enCount],
    ['', ''],
    ['Breakdown by Source (Raw Hits)', 'Count'],
    ...Object.entries(sourceStats).sort((a, b) => b[1] - a[1]),
    ['', ''],
    ['Breakdown by Deal Type (Deduplicated)', 'Count'],
    ...Object.entries(dealCounts).sort((a, b) => b[1] - a[1]),
  ];

  const wb = XLSX.utils.book_new();
  const wsClients = XLSX.utils.aoa_to_sheet(rowsAoa);
  wsClients['!cols'] = [
    { wch: 24 }, { wch: 16 }, { wch: 14 }, { wch: 12 }, { wch: 24 },
    { wch: 18 }, { wch: 10 }, { wch: 32 }, { wch: 16 }, { wch: 14 }, { wch: 48 },
  ];
  const wsSummary = XLSX.utils.aoa_to_sheet(summaryAoa);
  wsSummary['!cols'] = [{ wch: 42 }, { wch: 28 }];

  XLSX.utils.book_append_sheet(wb, wsClients, 'Clients_Nov_2026');
  XLSX.utils.book_append_sheet(wb, wsSummary, 'Summary');

  fs.mkdirSync(path.dirname(OUT_FILE), { recursive: true });
  XLSX.writeFile(wb, OUT_FILE);

  // Aggregate summary ONLY — strictly zero phone numbers printed
  console.log(JSON.stringify({
    ok: true,
    outputFile: OUT_FILE,
    sinceDate: SINCE_ARG,
    rawScanned,
    skippedInvalidPhone,
    skippedOwnerTagged,
    uniqueClients: entries.length,
    activeCount,
    optOutCount,
    languageBreakdown: { AR: arCount, EN: enCount },
    dealBreakdown: dealCounts,
    sourceBreakdown: sourceStats,
  }, null, 2));
}

main().catch((err) => {
  console.error('[export-monthly-clients-xlsx] Fatal:', err?.message || err);
  process.exit(1);
});
