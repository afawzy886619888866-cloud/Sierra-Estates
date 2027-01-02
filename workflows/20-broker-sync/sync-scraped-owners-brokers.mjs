#!/usr/bin/env node
/**
 * scripts/sync-scraped-owners-brokers.mjs
 * ─────────────────────────────────────────────────────────────────────────────
 * Consolidates all scraped WhatsApp group offers, inbound DMs, client requests,
 * and spooled website submissions, enforcing `real-estate-excel-processor` rules:
 *   1. Rule 1.1: Isolates `مطلوب` / buyer requests into `Client_Requests`
 *   2. Rule 1:   Explicit internal clue required for `Direct Owner`; default `Broker`
 *   3. Rule 2:   Owner dedup by `Phone_Last7`; Broker dedup by `(Phone_Last7, round(Price))`
 *   4. Rule 3:   400,000 EGP ceiling (`<= 400k` = Rent; `> 400k` = Resale)
 *   5. Rule 4:   Phone normalization (`'01xxxxxxxxx` + `Last 7`); missing phones -> `Rejected_No_Mobile`
 *
 * Outputs:
 *   - Batch JSON payload for `gsheets mutate batch <SHEET_ID> -f ...`
 *   - Upserts verified new units into Supabase `public.listings`
 *   - Writes `data/scraped_sync_summary.json`
 */
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const WF_DIR = fs.existsSync(path.join(__dirname, '..', 'lib'))
  ? path.resolve(__dirname, '..')
  : (fs.existsSync(path.join(__dirname, 'lib')) ? __dirname : path.resolve(__dirname, '..', '..', 'workflows'));

const ROOT_DIR = fs.existsSync(path.join(WF_DIR, '..', 'apps'))
  ? path.resolve(WF_DIR, '..')
  : path.resolve(__dirname, '..');

const { loadWorkflowEnv } = require(path.join(WF_DIR, 'lib', 'google-sheets.js'));
loadWorkflowEnv(WF_DIR);

const { resolveCanonicalCompound, isKnownCompound } = require(path.join(WF_DIR, 'lib', 'compound-canonical.js'));
const { generateDailyOutreachReport } = require(path.join(WF_DIR, 'lib', 'daily-outreach-report.js'));
const { createClient } = require('@supabase/supabase-js');
const XLSX = require('xlsx');

const STATE_DIR = process.env.WF_STATE_DIR || path.join(WF_DIR, '.state');
const SCRATCH_DIR = process.env.SYNC_SCRATCH_DIR || STATE_DIR;

const HARVESTED_JSONL = fs.existsSync(path.join(ROOT_DIR, 'whatsapp-auth', 'harvested_units.jsonl'))
  ? path.join(ROOT_DIR, 'whatsapp-auth', 'harvested_units.jsonl')
  : path.join(ROOT_DIR, 'apps', 'agents', 'whatsapp-multi-session', 'whatsapp-auth', 'harvested_units.jsonl');
const SCRAPED_LISTINGS_JSONL = path.join(STATE_DIR, 'scraped-listings.jsonl');
const HARVEST_30D_JSON = path.join(STATE_DIR, 'harvest-30d-latest.json');
const HARVEST_30D_REQ_JSON = path.join(STATE_DIR, 'harvest-30d-requests.json');
const CLIENT_REQ_JSONL = fs.existsSync(path.join(ROOT_DIR, 'whatsapp-auth', 'client_requests.jsonl'))
  ? path.join(ROOT_DIR, 'whatsapp-auth', 'client_requests.jsonl')
  : path.join(ROOT_DIR, 'apps', 'agents', 'whatsapp-multi-session', 'whatsapp-auth', 'client_requests.jsonl');
const INBOX_JSONL = path.join(STATE_DIR, 'inbox.jsonl');
const INBOX_OLD_JSONL = path.join(STATE_DIR, 'inbox.jsonl.old');
const PARTITIONS_JSON = path.join(STATE_DIR, 'owner-partitions.json');
const CODED_UNITS_CSV = path.join(ROOT_DIR, 'data', 'sierra-available-coded-units.csv');
const DIRECT_OWNERS_CSV = path.join(ROOT_DIR, 'data', 'Sierra_Estates_Direct_Owners_By_Date.csv');
const WA_INVENTORY_CSV = path.join(ROOT_DIR, 'data', 'Sierra_Estates_WhatsApp_Inventory_By_Date.csv');
const COMMUNITY_DUMP_TXT = path.join(ROOT_DIR, 'data', 'sierra-community-messages-dump.txt');
const SUMMARY_OUT = path.join(ROOT_DIR, 'data', 'scraped_sync_summary.json');
const EXCEL_70_OUT = path.join(ROOT_DIR, 'data', 'Sierra_Estates_70Groups_Oct_Nov_2026.xlsx');
const BATCH_OUT = path.join(SCRATCH_DIR, 'sync_scraped_batch.json');
const GSHEETS_30D_OUT = path.join(STATE_DIR, 'gsheets-30d-rows.json');

const TARGET_BROKER_GROUPS_70 = [
  'TReasure-Data (RENT&Res', 'Inventory Resale & Rent in', 'Availability $€₩🤝', 'Porto new cairo compound',
  'Mohamed Saeed inventory', 'Merak Real Estate', 'Urgent Request 3', 'ReQuEsTs 🟰 REHAB&MADI',
  'Alpha inventory', 'Selective Investment', 'The Realty Co. X Partners', 'A.M. invent.& requests',
  'Manazil Available Units', 'New Cairo With Brokers 🏘️', 'Big apartments rent (New', 'Make Money Availability 🏡',
  'عقارات التجمع للايجار OCD', 'Urgent ‼️ Request 🚨🚨', 'Resale & Rent in new Cairo', 'Eastown&Mivida&rent&sale',
  'Izone Data 🏘️', '~HOME WAY • REAL ESTAT', 'داتا شقق التجمع / مدينتى /الرحاب', 'Inventory & requests in Eg',
  'Urgent Request 0', 'Properties inventory new', 'Active broker💪⚡', 'KW OVAK HOT DEALS 1🔥🔥',
  '🏫 H. HOUSE ( اعلانات و ريكو', 'Property Bank (Dubai)', 'Urgent Request 1', "ACTIVE BROKER'S 🔥",
  'Rent only 💡', 'VILLAS RESALE ONLY', 'Mahmoud Mukhtar Resale 3', 'The society of real estate',
  'I-zone Brokar🏡', 'Edge holding &fast track', 'RCM | Availability', 'عقارات العالمي',
  'عقارات مدينة نصر', 'اقوي سيلز في مصر 🇪🇬', 'داتا شركة المدينه', 'Society Of Broker 🏡',
  'URGENT REQUEST-HOME', "URGENT REQUEST'S ⭕ | GO", 'Best broker 🏡 development.', 'RCM | Urgent Requests',
  'Brokers Community', 'شركه ال كيوان العقاريه مفروش وق', 'Real estate rent and sale', 'Rent and sale of villas and a',
  'Urgent Request', 'GOLD MARK INVENTORY 📍', 'شركه ايبو نفر ايجارات وبيع', 'Darcom (date)',
  'داتا شركه الماسه العقاريه شقق وف', 'GOLD MARK AVAILABILITY', 'Investory Rent & Resale ( A', 'Nuzul Availability 🏡',
  'Brokers Tagamo3 📢', 'Capital Property inventory', 'Hot Property Deals 🏡', 'B.HOME Pro Realtors / Re',
  'Trust real estate ( inventory)', 'RENT New Cairo - WHITE RE', 'Real Estate Luxurious Prope', 'ايجارات مفروش فقط فوق ٧٠ الف',
  'Dubai Deal Exchange | NAH', 'Trust homes 🏡',
];

function normGroupMatchStr(raw) {
  return String(raw || '')
    .replace(/[\uFE0F\u200B-\u200F]/g, '')
    .replace(/[\u064B-\u0652\u0670\u0640]/g, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/[^\p{L}\p{N}\s|&().~]/gu, ' ')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

const TARGET_BROKER_TOKENS_70 = TARGET_BROKER_GROUPS_70
  .map((name) => ({ raw: name, norm: normGroupMatchStr(name) }))
  .sort((a, b) => b.norm.length - a.norm.length);

function matchesTarget70Group(groupName) {
  const gn = normGroupMatchStr(groupName);
  if (!gn) return null;
  for (const t of TARGET_BROKER_TOKENS_70) {
    if (t.norm && (gn.includes(t.norm) || (t.norm.includes(gn) && gn.length >= 8))) return t.raw;
  }
  return null;
}

const GAZETTEER_COORDS = {
  mivida: { lat: 30.007, lng: 31.589 },
  'hyde park': { lat: 30.008, lng: 31.645 },
  'mountain view hyde park': { lat: 30.008, lng: 31.645 },
  'mountain view icity': { lat: 30.025, lng: 31.65 },
  'fifth square': { lat: 30.046, lng: 31.617 },
  'palm hills new cairo': { lat: 30.018, lng: 31.62 },
  madinaty: { lat: 30.0984, lng: 31.6288 },
  'privado (madinaty)': { lat: 30.105, lng: 31.66 },
  'al rehab': { lat: 30.0608, lng: 31.4936 },
  'cairo festival city': { lat: 30.016, lng: 31.469 },
  'oriana (festival city)': { lat: 30.016, lng: 31.469 },
  'taj city': { lat: 30.065, lng: 31.531 },
  eastown: { lat: 30.033, lng: 31.606 },
  villette: { lat: 30.013, lng: 31.633 },
  sarai: { lat: 30.005, lng: 31.66 },
  'al burouj': { lat: 30.155, lng: 31.725 },
  'il bosco city': { lat: 30.045, lng: 31.71 },
  'swan lake': { lat: 30.045, lng: 31.635 },
  'swan lake residence': { lat: 30.045, lng: 31.635 },
  'uptown cairo': { lat: 30.092, lng: 31.508 },
  'the waterway': { lat: 30.028, lng: 31.612 },
  'lake view residence': { lat: 30.052, lng: 31.582 },
  'zed east': { lat: 30.041, lng: 31.628 },
  'galleria moon valley': { lat: 30.035, lng: 31.575 },
  'sodic east': { lat: 30.15, lng: 31.7 },
  'katameya heights': { lat: 29.99, lng: 31.48 },
  'katameya dunes': { lat: 29.985, lng: 31.492 },
  'stone residence': { lat: 30.028, lng: 31.557 },
  'the square': { lat: 30.033, lng: 31.542 },
  'el patio oro': { lat: 30.029, lng: 31.56 },
  '90 avenue': { lat: 30.028, lng: 31.572 },
  'district 5': { lat: 30.012, lng: 31.5 },
  bloomfields: { lat: 30.06, lng: 31.67 },
  'al narges': { lat: 30.052, lng: 31.47 },
  'al banafsaj': { lat: 30.045, lng: 31.485 },
  'al banafseg': { lat: 30.045, lng: 31.485 },
  'al yasmeen': { lat: 30.045, lng: 31.465 },
  'al lotus': { lat: 30.025, lng: 31.525 },
  'al andalus': { lat: 30.052, lng: 31.49 },
  'beit al watan': { lat: 30.045, lng: 31.585 },
  'south academy': { lat: 30.005, lng: 31.44 },
  'gardenia city': { lat: 30.082, lng: 31.412 },
  'al masrawya': { lat: 30.026, lng: 31.53 },
  azad: { lat: 30.022, lng: 31.498 },
  marassi: { lat: 31.18, lng: 29.65 },
  'hacienda bay': { lat: 31.14, lng: 29.59 },
  badya: { lat: 29.9281, lng: 30.8711 },
  'sheikh zayed': { lat: 30.04, lng: 30.98 },
  'new cairo (general)': { lat: 30.0263, lng: 31.4913 },
};

const ARABIC_DIGITS = '٠١٢٣٤٥٦٧٨٩';
const PERSIAN_DIGITS = '۰۱۲۳۴۵۶۷۸۹';

function formatCairoIsoDate(d = new Date()) {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Africa/Cairo',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(d);
  } catch (_) {
    return d.toISOString().slice(0, 10);
  }
}

function toE164FromDigits(digits) {
  const d = String(digits || '').replace(/\D/g, '');
  if (!d) return '';
  if (/^01[0125]\d{8}$/.test(d)) return `+20${d.slice(1)}`;
  if (/^201[0125]\d{8}$/.test(d)) return `+${d}`;
  if (/^971\d{8,9}$/.test(d)) return `+${d}`;
  // Anything else is not a phone we can dial. It used to be returned as
  // `+<whatever digits arrived>`, which is how a 14-digit WhatsApp LID became
  // a phone number. A value we cannot read is not a number: return nothing.
  return '';
}

function normalizeDigits(str) {
  return String(str || '')
    .replace(/[٠-٩]/g, (d) => String(ARABIC_DIGITS.indexOf(d)))
    .replace(/[۰-۹]/g, (d) => String(PERSIAN_DIGITS.indexOf(d)));
}

function parseCsvRows(filePath) {
  if (!fs.existsSync(filePath)) return [];
  const raw = fs.readFileSync(filePath, 'utf8');
  const rows = [];
  let cur = '';
  let row = [];
  let inQuotes = false;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (inQuotes) {
      if (ch === '"' && raw[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cur);
      cur = '';
    } else if (ch === '\n') {
      row.push(cur.replace(/\r$/, ''));
      rows.push(row);
      row = [];
      cur = '';
    } else {
      cur += ch;
    }
  }
  if (cur.length > 0 || row.length > 0) {
    row.push(cur.replace(/\r$/, ''));
    rows.push(row);
  }
  return rows;
}

function normalizePhoneObj(rawCandidate, fallbackText = '') {
  const candidates = [rawCandidate, fallbackText].filter(Boolean);
  for (const cand of candidates) {
    let s = normalizeDigits(String(cand)).trim();
    s = s.replace(/\.0+$/, '');
    // Extract Egyptian mobile numbers (010, 011, 012, 015)
    const matches = s.match(/(?:\+?20|0020)?0?1[0125]\d{8}/g);
    if (matches && matches.length > 0) {
      for (const m of matches) {
        let digits = m.replace(/\D/g, '');
        if (digits.startsWith('0020') && digits.length === 14) digits = digits.slice(4);
        else if (digits.startsWith('20') && digits.length === 12) digits = digits.slice(2);
        if (digits.length === 10 && /^1[0125]/.test(digits)) digits = '0' + digits;
        if (digits.length === 11 && /^01[0125]\d{8}$/.test(digits)) {
          return {
            mobile: `'${digits}`,
            digits,
            last7: digits.slice(-7),
          };
        }
      }
    }
  }
  return null;
}

function isClientRequestText(rawText, sourceChat = '') {
  const t = normalizeDigits(String(rawText || '')).trim();
  if (!t) return false;
  // Never misclassify "السعر المطلوب" or "مطلوب أوفر" on an explicit "متاح للبيع / للإيجار" listing
  const hasAvailableOffer = /متاح للبيع|متاح للايجار|متاح للإيجار|فرصة مميزة للبيع|شقة للبيع|فيلا للبيع|تاون هاوس للبيع|شقة للإيجار|شقة للايجار|for rent|for sale|standalone for|apartment for|villa for/i.test(t);
  if (hasAvailableOffer && !/^\s*(?:\*?\s*)?(?:urgent request|مطلوب|محتاج|محتاجه)/i.test(t)) {
    return false;
  }
  if (/requests|طلبات/i.test(sourceChat) && /مطلوب|محتاج|محتاجه|request/i.test(t)) {
    return true;
  }
  return /(?:^|\n)\s*\*?\s*(?:urgent\s+request|client\s+request|buyer\s+request|looking\s+for|مطلوب\s+للشراء|مطلوب\s+للايجار|مطلوب\s+للإيجار|مطلوب\s+فورا|مطلوب\s+كود|طلب\s+عميل|مطلوب\s+شقة|مطلوب\s+شقه|مطلوب\s+فيلا|مطلوب\s+دوبلكس|مطلوب\s+تاون|مطلوب\s+توين|مطلوب\s+ستوديو|مطلوب\s+استوديو|مطلوب\s+ارض|مطلوب\s+أرضي|مطلوب\s+ارضي|مطلوب\s+مقر|مطلوب\s+صيدلية|مطلوب\s+محل|مطلوب\s+من\s+المالك|محتاج\s+شقة|محتاج\s+فيلا|محتاجه\s+للايجار|محتاجه\s+للإيجار|محتاجه\s+للبيع)/i.test(t);
}

function classifyAdvertiser(rawText, isDirectOwnerDm = false, sourceChat = '') {
  if (isDirectOwnerDm) return 'Direct Owner';
  if (/\bowners?\b|اونر|أونر|ملاك/i.test(String(sourceChat || ''))) return 'Direct Owner';
  const t = normalizeDigits(String(rawText || ''));
  if (/عموله كامله للبروكرز|للبروكرز|الوسطاء|شركة تسويق|marketing|brokerage/i.test(t)) {
    return 'Broker';
  }
  const hasOwnerClue = /(?:من\s+المالك|من\s+المالك\s+مباشرة|أنا\s+المالك|انا\s+المالك|المالك\s+مباشر|المالك\s+نفسه|صاحب\s+الشقة|صاحب\s+الوحدة|صاحب\s+العقار|مالك\s+الوحدة|مالك\s+الشقة|بدون\s+وسيط|بدون\s+عمولة|بدون\s+عموله|من\s+غير\s+وسيط|direct\s+from\s+owner|direct\s+owner|from\s+the\s+owner|by\s+owner|owner\s+directly|\bfsbo\b|\bfrbo\b)/i.test(t);
  return hasOwnerClue ? 'Direct Owner' : 'Broker';
}

function parsePriceEgp(rawText, fallbackPrice = 0) {
  const t = normalizeDigits(String(rawText || '')).replace(/،/g, ',');

  // 1. Explicit millions in Arabic/English (e.g., 7.2 مليون, 15.00M, 9 مليون)
  const milMatch = t.match(/(?:السعر|مطلوب|مقدم|توتال|total|price|asking)?[^\d\n]{0,20}(\d{1,3}(?:\.\d{1,3})?)\s*(?:مليون|million|\bM\b)/i);
  if (milMatch) {
    const val = Math.round(parseFloat(milMatch[1]) * 1_000_000);
    if (val >= 500_000 && val <= 500_000_000) return val;
  }

  // 2. Explicit USD ($2500, 4500$, 40الف دولار) -> approximate EGP (@50 EGP/USD)
  const usdThousand = t.match(/(\d{1,4}(?:\.\d+)?)\s*(?:الف|ألف)\s*دولار/i);
  if (usdThousand) {
    return Math.round(parseFloat(usdThousand[1]) * 1000 * 50);
  }
  const usdMatch = t.match(/(?:\$\s*(\d{3,6}(?:,\d{3})*)|(\d{3,6}(?:,\d{3})*)\s*\$|(\d{3,6}(?:,\d{3})*)\s*(?:دولار|usd))/i);
  if (usdMatch) {
    const num = parseFloat((usdMatch[1] || usdMatch[2] || usdMatch[3]).replace(/,/g, ''));
    if (num >= 300 && num <= 5_000_000) return Math.round(num * 50);
  }

  // 3. Explicit comma-formatted large numbers (e.g., 40,000,000 or 6,200,000 or 50,000)
  //
  // THE FIRST PRICE THE AD TIES TO A PRICE WORD, NOT THE BIGGEST NUMBER (2027-01-02).
  // This used to return Math.max(...commaNums). A rent ad that mentions the rent
  // and any larger figure - a deposit, the owner's sale expectation, a second
  // unit - came back with the larger number, and inferDealType then read that
  // number as a sale price. That is how a 70,000/month villa became a
  // 70,000,000 sale. A number that follows a price/rent keyword is the price;
  // the largest number in a message is not.
  const commaCandidates = [...t.matchAll(/(\d{1,3}(?:,\d{3})+)/g)]
    .map((m) => ({
      value: parseInt(m[1].replace(/,/g, ''), 10),
      context: t.slice(Math.max(0, (m.index || 0) - 25), m.index || 0),
    }))
    .filter((c) => c.value >= 8_000 && c.value <= 500_000_000);
  if (commaCandidates.length > 0) {
    const priceWord = /السعر|الإيجار|الايجار|إيجار|ايجار|شهري|ايجار|price|rent|monthly|per\s*month/i;
    const tied = commaCandidates.filter((c) => priceWord.test(c.context));
    if (tied.length > 0) return tied[0].value;
    return commaCandidates.length === 1
      ? commaCandidates[0].value
      : Math.max(...commaCandidates.map((c) => c.value));
  }

  // 4. Explicit K / الف (e.g., Price: 50 k, 100K, 50 الف)
  const kMatch = t.match(/(?:السعر|الإيجار|الايجار|إيجار|ايجار|شهري|price|rent)?[^\d\n]{0,20}\b(\d{2,3}(?:\.\d+)?)\s*(?:k\b|الف|ألف)/i);
  if (kMatch) {
    const val = Math.round(parseFloat(kMatch[1]) * 1_000);
    if (val >= 10_000 && val <= 999_000) return val;
  }

  // 5. Plain 5-to-9 digit number near price/rent keyword or standalone line (not a phone or area)
  const plainMatch = t.match(/(?:السعر|الإيجار|الايجار|إيجار|ايجار|مطلوب|price|rent)\s*[:：-]?\s*(\d{5,9})\b/i);
  if (plainMatch) {
    const val = parseInt(plainMatch[1], 10);
    if (val >= 10_000 && val <= 500_000_000) return val;
  }

  const fb = Number(fallbackPrice) || 0;
  if (fb >= 8_000 && fb <= 500_000_000) return Math.round(fb);
  return 0;
}

function parseAreaSqm(rawText, fallbackArea = null) {
  if (fallbackArea && Number(fallbackArea) >= 30 && Number(fallbackArea) <= 5000) {
    return Math.round(Number(fallbackArea));
  }
  const t = normalizeDigits(String(rawText || ''));
  const m = t.match(/(?:المساحة|مساحة|مساحه|area|bua|مباني)[^\d\n]{0,15}(\d{2,4})\s*(?:متر|م²|م|sqm|m2|m\b)?/i)
    || t.match(/\b(\d{2,4})\s*(?:متر|م²|sqm|m2)\b/i);
  if (m) {
    const v = parseInt(m[1], 10);
    if (v >= 35 && v <= 4000) return v;
  }
  return null;
}

function parseGardenSqm(rawText) {
  const t = normalizeDigits(String(rawText || ''));
  const m = t.match(/(?:حديقة|حديقه|جاردن|garden)[^\d\n]{0,12}(\d{2,4})/i);
  if (m) {
    const v = parseInt(m[1], 10);
    if (v >= 15 && v <= 3000) return v;
  }
  return null;
}

function parseBedrooms(rawText, fallbackBeds = null) {
  if (fallbackBeds != null && Number(fallbackBeds) >= 1 && Number(fallbackBeds) <= 12) {
    return Math.round(Number(fallbackBeds));
  }
  const t = normalizeDigits(String(rawText || ''));
  if (/غرفتين|غرفتا\s+نوم/i.test(t)) return 2;
  if (/ثلاث\s+غرف/i.test(t)) return 3;
  const m = t.match(/\b(\d{1,2})\s*(?:غرف|غرفة|غرفه|نوم|bedrooms?|beds?|\bbr\b)/i);
  if (m) {
    const v = parseInt(m[1], 10);
    if (v >= 1 && v <= 12) return v;
  }
  return null;
}

function parseBathrooms(rawText) {
  const t = normalizeDigits(String(rawText || ''));
  if (/حمامين/i.test(t)) return 2;
  const m = t.match(/\b(\d{1,2})\s*(?:حمامات|حمام|bathrooms?|baths?)/i);
  if (m) {
    const v = parseInt(m[1], 10);
    if (v >= 1 && v <= 12) return v;
  }
  return null;
}

function parsePropertyType(rawText, fallbackType = '') {
  const t = `${rawText || ''} ${fallbackType || ''}`;
  if (/standalone|ستاند\s*الون|فيلا\s+مستقلة|فيلا\s+مستقله/i.test(t)) return 'Standalone Villa';
  if (/town\s*house|تاون\s*هاوس/i.test(t)) return 'Townhouse';
  if (/twin\s*house|توين\s*هاوس/i.test(t)) return 'Twinhouse';
  if (/duplex|دوبلكس|تريبلكس|triplex/i.test(t)) return 'Duplex';
  if (/penthouse|بنتهاوس|روف/i.test(t)) return 'Penthouse';
  if (/studio|ستوديو|استوديو|ستديو/i.test(t)) return 'Studio';
  if (/فيلا|\bvilla\b/i.test(t)) return 'Villa';
  if (/قطعة\s*ارض|أرض\s*للبيع|\bland\b/i.test(t)) return 'Land';
  if (/إداري|اداري|تجاري|مكتب|عيادة|محل|office|commercial|retail/i.test(t)) return 'Commercial';
  return 'Apartment';
}

function parseFinishing(rawText) {
  const t = String(rawText || '');
  if (/مفروش|مفروشة|مفروشه|فندقي|فندقيه|شامل الفرش|fully\s*furnished|\bfurnished\b/i.test(t)) return 'Furnished';
  if (/ألترا\s*لوكس|الترا\s*لوكس|سوبر\s*لوكس|تشطيب\s*كامل|متشطبة|متشطبه|fully\s*finished/i.test(t)) return 'Fully Finished';
  if (/نصف\s*تشطيب|نص\s*تشطيب|semi\s*finished/i.test(t)) return 'Semi Finished';
  if (/طوب\s*أحمر|طوب\s*احمر|core\s*&\s*shell|بدون\s*تشطيب/i.test(t)) return 'Core & Shell';
  return 'Not Specified';
}

function extractCompoundFromText(rawText, fallbackCompound = '') {
  const textNorm = normalizeDigits(String(rawText || ''));
  // Try scanning lines first for explicit compound hits
  for (const line of textNorm.split(/\r?\n/)) {
    const trimmed = line.replace(/[*📍🏡🔥✨•\-_:]/g, ' ').trim();
    if (trimmed && trimmed.length <= 90 && isKnownCompound(trimmed)) {
      return resolveCanonicalCompound(trimmed);
    }
  }
  if (isKnownCompound(textNorm)) {
    return resolveCanonicalCompound(textNorm);
  }
  // Common Arabic neighborhood/compound names not yet in short gazetteer
  const extraMap = [
    [/بريفادو|privado/i, 'Privado (Madinaty)'],
    [/تاج\s*سلطان|تاج\s*سيتي|taj\s*sultan|taj\s*city/i, 'Taj City'],
    [/المصراوية|المصراويه|masrawya/i, 'Al Masrawya'],
    [/جاليريا|galleria\s*moon\s*valley/i, 'Galleria Moon Valley'],
    [/ازاد|أزاد|\bazad\b/i, 'Azad'],
    [/لينا\s*سبرينجز|leena\s*springs/i, 'Leena Springs'],
    [/النرجس|al\s*narges/i, 'Al Narges'],
    [/الياسمين|al\s*yasmeen/i, 'Al Yasmeen'],
    [/البنفسج|banafseg/i, 'Al Banafseg'],
    [/اللوتس|lotus/i, 'Al Lotus'],
    [/بيت\s*الوطن|beit\s*al\s*watan/i, 'Beit Al Watan'],
    [/الأندلس|الاندلس|andalus/i, 'Al Andalus'],
    [/القرنفل|koronfel/i, 'Al Koronfel'],
    [/نيو\s*زايد|الشيخ\s*زايد|sheikh\s*zayed|new\s*zayed/i, 'Sheikh Zayed'],
  ];
  for (const [re, name] of extraMap) {
    if (re.test(textNorm)) return name;
  }
  if (fallbackCompound && fallbackCompound !== 'New Cairo') {
    return resolveCanonicalCompound(fallbackCompound);
  }
  return 'New Cairo (General)';
}

function extractRefCode(rawText, prefix, idx) {
  const t = normalizeDigits(String(rawText || ''));
  const m = t.match(/(?:ref|code|كود)\s*[:：-]?\s*\*?([A-Za-z0-9\-\/]{3,16})\*?/i);
  if (m) {
    const c = m[1].trim().toUpperCase().replace(/\s+/g, '-');
    if (!['FOR', 'THE', 'NEW', 'NAN', 'UNIT', 'VILLA'].includes(c)) return c;
  }
  const hash = crypto.createHash('md5').update(t.slice(0, 160)).digest('hex').slice(0, 5).toUpperCase();
  return `${prefix}-${String(idx).padStart(3, '0')}-${hash}`;
}

function inferDealType(priceEgp, rawText, fallbackDealType = '') {
  // THE AD'S OWN WORDS DECIDE; THE NUMBER ONLY BREAKS A TIE (2027-01-02).
  // This used to read `if (priceEgp > 400_000) return 'Resale'` first, so the
  // deal type was a function of the price alone. Two failures followed from
  // that: any misread price above 400,000 turned a rent into a sale (REH-S-2245,
  // 70,000/month stored as a 70,000,000 sale), and every genuine rent above
  // 400,000 EGP a month - a large furnished villa - was stored as a sale too.
  const t = `${rawText || ''} ${fallbackDealType || ''}`;
  const saysRent = /للإيجار|للايجار|ايجار|إيجار|شهري|مفروش|for\s*rent|\brent\b|monthly|per\s*month/i.test(t);
  const saysSale = /للبيع|\bبيع\b|تمليك|resale|for\s*sale|\bsale\b/i.test(t);
  if (saysRent && !saysSale) return 'Rent';
  if (saysSale && !saysRent) return 'Resale';
  if (priceEgp > 0 && priceEgp <= 400_000) return 'Rent';
  return 'Resale';
}

function formatCairoStamp(isoStr) {
  const d = isoStr ? new Date(isoStr) : new Date();
  const valid = Number.isNaN(d.getTime()) ? new Date() : d;
  return valid.toISOString().replace('T', ' ').slice(0, 19);
}

async function main() {
  fs.mkdirSync(SCRATCH_DIR, { recursive: true });
  fs.mkdirSync(path.join(ROOT_DIR, 'data'), { recursive: true });

  // 1. Load existing Google Sheet rows for 100% accurate deduplication
  const existingOwnerRentLast7 = new Set();
  const existingOwnerResaleLast7 = new Set();
  const existingBrokerKeys = new Set();
  const existingUnitCodes = new Set();
  const existingRejectedSigs = new Set();

  for (const [csvName, targetSet, isBroker, isRejected] of [
    ['Owners_Rent_Master.csv', existingOwnerRentLast7, false, false],
    ['Owners_Resale_Master.csv', existingOwnerResaleLast7, false, false],
    ['Brokers_Inventory.csv', existingBrokerKeys, true, false],
    ['Rejected_No_Mobile.csv', existingRejectedSigs, false, true],
  ]) {
    const rows = parseCsvRows(path.join(SCRATCH_DIR, csvName));
    for (let i = 2; i < rows.length; i++) {
      const r = rows[i];
      if (!r || r.length < 6) continue;
      const code = String(r[1] || '').trim().toUpperCase();
      if (code) existingUnitCodes.add(code);
      const priceNum = Math.round(parseFloat(String(r[5] || '0').replace(/,/g, '')) || 0);
      const phoneObj = normalizePhoneObj(r[15] || r[16] || '');
      const last7 = phoneObj ? phoneObj.last7 : String(r[16] || '').replace(/\D/g, '').slice(-7);
      if (isRejected) {
        const sig = `${r[3] || ''}|${priceNum}|${r[6] || ''}|${String(r[19] || '').slice(0, 40)}`;
        existingRejectedSigs.add(sig);
      } else if (isBroker && last7.length === 7) {
        existingBrokerKeys.add(`${last7}|${priceNum}`);
      } else if (!isBroker && last7.length === 7) {
        targetSet.add(last7);
      }
    }
  }

  // 2. Collect raw scraped candidates from 30d checkpointed harvest, harvested_units.jsonl, client_requests.jsonl, and inbox.jsonl
  const KNOWN_LID_PHONES = {
    '203504559861920': '01032962712', // Heba Ahmad (داتا شقق التجمع / مدينتى /الرحاب)
    '222716116361249': '01508181814', // Karima (kmehesen hr - Owners August 2026)
    '275079887876319': '01147994848', // Mostafa
    '27097452007465': '01061399688',
  };
  const resolveKnownSenderPhone = (rawPhone, contactName, sourceChat) => {
    const cleanP = String(rawPhone || '').replace(/@.*$/, '').replace(/\D/g, '');
    if (KNOWN_LID_PHONES[cleanP]) return KNOWN_LID_PHONES[cleanP];
    const cn = String(contactName || '');
    const sc = String(sourceChat || '');
    if (/heba\s*ahmad/i.test(cn) || /داتا شقق التجمع\s*\/\s*مدينت[يى]/i.test(sc)) return '01032962712';
    if (/kmehesen|كريمه|كريمة/i.test(cn)) return '01508181814';
    if (/eman\s*zaki|ايمان|إيمان/i.test(cn) || /داتا ايمان/i.test(sc)) return '01067042440';
    return rawPhone || '';
  };

  const rawCandidates = [];
  const pushHarvesterRecord = (u) => {
    const srcChat = u.sourceGroupName || u.sourceChat || 'WhatsApp Group';
    const cName = u.submitterName || u.brokerName || 'WhatsApp Contact';
    const resolvedHint = resolveKnownSenderPhone(u.ownerPhone || u.brokerPhone || '', cName, srcChat);
    const isOwnerSourceGroup = /داتا شقق التجمع\s*\/\s*مدينت[يى]|فيلات مدينتي المميزه|owners\s*august|owners\s*units|داتا ايمان|\bdata\b/i.test(srcChat);
    rawCandidates.push({
      rawText: u.rawText || '',
      market: u.market || 'Egypt',
      priceCurrency: u.priceCurrency || (u.market === 'Dubai' ? 'AED' : 'EGP'),
      priceOriginal: u.priceOriginal || u.priceEgp || 0,
      compoundHint: u.compound || '',
      dealHint: u.dealType || '',
      typeHint: u.unitType || '',
      priceHint: u.market === 'Dubai' ? 0 : (u.priceEgp || 0),
      areaHint: u.areaSqm || null,
      bedsHint: u.bedrooms || null,
      bathsHint: u.bathrooms || null,
      floorHint: u.floor || null,
      finishingHint: u.finishingType || '',
      furnishingHint: u.furnishingStatus || '',
      mediaCount: u.mediaCount || 0,
      phoneHint: resolvedHint,
      ownerPhone: u.ownerPhone && /^\+?201[0125]\d{8}$/.test(String(u.ownerPhone)) ? u.ownerPhone : null,
      submitterPhone: u.submitterPhone || null,
      sourcedBy: u.sourcedBy || (isOwnerSourceGroup ? 'Owner' : null),
      syncHashHint: u.syncHash || null,
      contactName: cName,
      sourceChat: srcChat,
      capturedByLine: u.capturedByLine || 'line-1',
      at: u.messageTimestamp || u.harvestedAt || new Date().toISOString(),
      isDirectOwnerDm: u.advertiserType === 'Direct Owner' || u.sourcedBy === 'Owner' || isOwnerSourceGroup,
    });
  };

  if (fs.existsSync(HARVEST_30D_JSON)) {
    try {
      const batch30 = JSON.parse(fs.readFileSync(HARVEST_30D_JSON, 'utf8'));
      for (const u of Array.isArray(batch30?.units) ? batch30.units : []) pushHarvesterRecord(u);
    } catch (_) {}
  }

  if (fs.existsSync(HARVEST_30D_REQ_JSON)) {
    try {
      const req30 = JSON.parse(fs.readFileSync(HARVEST_30D_REQ_JSON, 'utf8'));
      for (const c of Array.isArray(req30?.requests) ? req30.requests : []) {
        rawCandidates.push({
          rawText: c.rawText || '',
          compoundHint: '',
          dealHint: '',
          typeHint: '',
          priceHint: 0,
          areaHint: null,
          bedsHint: null,
          phoneHint: c.phone || '',
          contactName: 'WhatsApp Requester',
          sourceChat: c.sourceChat || 'WhatsApp Group',
          capturedByLine: c.sessionId || 'line-1',
          at: c.capturedAt || new Date().toISOString(),
          isDirectOwnerDm: false,
          forceRequest: true,
        });
      }
    } catch (_) {}
  }

  if (fs.existsSync(HARVESTED_JSONL)) {
    for (const line of fs.readFileSync(HARVESTED_JSONL, 'utf8').split(/\r?\n/).filter(Boolean)) {
      try {
        pushHarvesterRecord(JSON.parse(line));
      } catch (_) {}
    }
  }

  // 2b. Load historical 70-group + Data Madinaty scraped listings archive (workflows/.state/scraped-listings.jsonl)
  if (fs.existsSync(SCRAPED_LISTINGS_JSONL)) {
    for (const line of fs.readFileSync(SCRAPED_LISTINGS_JSONL, 'utf8').split(/\r?\n/).filter(Boolean)) {
      try {
        pushHarvesterRecord(JSON.parse(line));
      } catch (_) {}
    }
  }

  // 2c. Load curated Sierra community & Owners August 2026 / Planning / Owners Units coded inventory
  for (const [csvPath, isDirectOwnerDefault] of [
    [CODED_UNITS_CSV, true],
    [DIRECT_OWNERS_CSV, true],
    [WA_INVENTORY_CSV, false],
  ]) {
    if (!fs.existsSync(csvPath)) continue;
    const rows = parseCsvRows(csvPath);
    if (rows.length < 2) continue;
    const header = rows[0].map((h) => String(h || '').replace(/^\uFEFF/, '').trim().toLowerCase());
    const idx = (name) => header.indexOf(name.toLowerCase());
    for (let i = 1; i < rows.length; i++) {
      const r = rows[i];
      if (!r || r.length < 5) continue;
      const partyOrAdv = String(r[idx('party')] ?? r[idx('advertiser_type')] ?? '').trim();
      const srcGroup = String(r[idx('source_group')] || 'Owners Units').trim();
      const isMadinatyOrOwnerSrc = /فيلات مدينتي المميزه|داتا شقق التجمع\s*\/\s*مدينت[يى]|owners\s*august|owners\s*units/i.test(srcGroup);
      const isOwner = /owner|مالك/i.test(partyOrAdv) || isMadinatyOrOwnerSrc || (isDirectOwnerDefault && !/broker/i.test(partyOrAdv));
      const deal = String(r[idx('deal_type')] || 'Sale').trim();
      const comp = String(r[idx('compound')] || 'New Cairo').trim();
      const prop = String(r[idx('property_type')] || 'Apartment').trim();
      const priceVal = parseFloat(String(r[idx('price_egp')] || '0').replace(/,/g, '')) || 0;
      const areaVal = parseFloat(String(r[idx('area_sqm')] || '0').replace(/,/g, '')) || null;
      const bedsVal = parseInt(String(r[idx('bedrooms')] || '0'), 10) || null;
      const bathsVal = parseInt(String(r[idx('bathrooms')] || '0'), 10) || null;
      const finVal = String(r[idx('finishing')] || '').trim();
      const contact = String(r[idx('sourced_by_name')] ?? r[idx('contact_name')] ?? (isOwner ? 'Direct Owner' : 'Broker')).trim();
      const rawPhone = resolveKnownSenderPhone(
        String(r[idx('owner_phone')] ?? r[idx('contact_phone')] ?? r[idx('sourced_by_phone')] ?? '').replace(/^'+/, '').trim(),
        contact,
        srcGroup
      );
      const desc = String(r[idx('description_ar')] ?? r[idx('original_message')] ?? '').trim();
      if (!desc && !priceVal) continue;
      if (/added \+20|created this group|changed the group/i.test(desc)) continue;
      rawCandidates.push({
        rawText: `${isOwner ? 'من المالك مباشرة: ' : ''}${desc || `${prop} in ${comp}`} (${comp} - ${deal})`,
        compoundHint: comp,
        dealHint: deal,
        typeHint: prop,
        priceHint: priceVal,
        priceOriginal: priceVal,
        areaHint: areaVal,
        bedsHint: bedsVal,
        bathsHint: bathsVal,
        finishingHint: finVal,
        phoneHint: rawPhone,
        contactName: contact,
        sourceChat: srcGroup,
        capturedByLine: 'line-1',
        at: new Date().toISOString(),
        isDirectOwnerDm: isOwner,
        sourcedBy: isOwner ? 'Owner' : 'Agent',
      });
    }
  }

  // 2d. Parse Sierra community dump (Owners Units, Owners August 2026, Data, داتا ايمان, معاينات سييرا بلو, Planning & Discussion)
  if (fs.existsSync(COMMUNITY_DUMP_TXT)) {
    try {
      const dumpRaw = fs.readFileSync(COMMUNITY_DUMP_TXT, 'utf8');
      const sections = dumpRaw.split(/={30,}\r?\n/);
      for (let i = 1; i < sections.length; i += 2) {
        const headerLine = (sections[i] || '').trim();
        const groupName = headerLine.replace(/\s*\(\d+@g\.us\).*$/, '').trim() || 'Sierra Community';
        const body = sections[i + 1] || '';
        const isOwnerGroup = /owner|august|ملاك|اونر|أونر|planning|معاينات/i.test(groupName);
        const msgRe = /\[(\d{4}-\d{2}-\d{2}T\d{2}:\d{2})\]\s*([^\n(]*?)\s*\(([^)]+)\):\r?\n([\s\S]*?)(?=\r?\n\[\d{4}-\d{2}-\d{2}T|\s*$)/g;
        let m;
        while ((m = msgRe.exec(body)) !== null) {
          const [, ts, senderName, senderPhone, msgBody] = m;
          const cleanBody = String(msgBody || '').trim();
          if (cleanBody.length < 25) continue;
          const cleanSenderPhone = String(senderPhone || '').includes('@lid') ? '' : String(senderPhone || '').trim();
          rawCandidates.push({
            rawText: isOwnerGroup && !/مطلوب|request/i.test(cleanBody) ? `من المالك مباشرة — ${cleanBody}` : cleanBody,
            compoundHint: '',
            dealHint: '',
            typeHint: '',
            priceHint: 0,
            areaHint: null,
            bedsHint: null,
            phoneHint: cleanSenderPhone,
            contactName: senderName.trim() || 'Sierra Team',
            sourceChat: groupName,
            capturedByLine: 'line-1',
            at: `${ts}:00.000Z`,
            isDirectOwnerDm: isOwnerGroup && !/مطلوب|request/i.test(cleanBody),
            sourcedBy: isOwnerGroup ? 'Owner' : 'Employee',
          });
        }
      }
    } catch (_) {}
  }

  if (fs.existsSync(CLIENT_REQ_JSONL)) {
    for (const line of fs.readFileSync(CLIENT_REQ_JSONL, 'utf8').split(/\r?\n/).filter(Boolean)) {
      try {
        const c = JSON.parse(line);
        rawCandidates.push({
          rawText: c.rawText || c.text || '',
          compoundHint: c.compound || '',
          dealHint: c.dealType || '',
          typeHint: c.unitType || '',
          priceHint: c.budgetEgp || c.priceEgp || 0,
          areaHint: c.areaSqm || null,
          bedsHint: c.bedrooms || null,
          phoneHint: c.phone || c.requesterPhone || '',
          contactName: c.requesterName || c.senderName || 'Client Request',
          sourceChat: c.sourceChat || 'WhatsApp Group',
          capturedByLine: c.capturedByLine || 'line-1',
          at: c.capturedAt || new Date().toISOString(),
          isDirectOwnerDm: false,
          forceRequest: true,
        });
      } catch (_) {}
    }
  }

  const ingestInboxFile = (filePath) => {
    if (!fs.existsSync(filePath)) return;
    for (const line of fs.readFileSync(filePath, 'utf8').split(/\r?\n/).filter(Boolean)) {
      try {
        const env = JSON.parse(line);
        const inner = env.body && typeof env.body === 'object' ? env.body : env;
        const d = inner.data || inner;
        if (!d || d.fromMe === true) continue;
        const rawText = typeof d.caption === 'string' && d.caption.trim()
          ? d.caption.trim()
          : (typeof d.body === 'string' ? d.body.trim() : '');
        if (!rawText || /^\/9j\/|^iVBOR/i.test(rawText) || rawText.length < 18) continue;
        if (/تجربة ربط واتساب|رد تجربة واتساب|اختبار الإرسال بصيغة/i.test(rawText)) continue;

        const isGroup = Boolean(d.isGroupMsg || String(d.chatId || d.from || '').endsWith('@g.us'));
        const author = String(d.author || d.from || '');
        const rawPhone = author.endsWith('@c.us') ? author.split('@')[0] : (author.endsWith('@lid') ? author.split('@')[0] : '');
        const cName = d.sender?.pushname || (isGroup ? 'Group Broker' : 'Direct Owner DM');
        const srcChat = isGroup ? (d.chatName || 'WhatsApp Group') : `Direct DM (${inner.sessionId || 'line'})`;
        const phoneFromJid = resolveKnownSenderPhone(rawPhone, cName, srcChat);
        const tsNum = Number(d.timestamp || d.t || 0);
        const fallbackAt = tsNum > 0
          ? new Date(tsNum < 1e11 ? tsNum * 1000 : tsNum).toISOString()
          : new Date().toISOString();

        rawCandidates.push({
          rawText,
          compoundHint: '',
          dealHint: '',
          typeHint: '',
          priceHint: 0,
          areaHint: null,
          bedsHint: null,
          phoneHint: phoneFromJid,
          contactName: cName,
          sourceChat: srcChat,
          capturedByLine: inner.sessionId || 'line-1',
          at: env.receivedAt || fallbackAt,
          isDirectOwnerDm: !isGroup,
        });
      } catch (_) {}
    }
  };

  ingestInboxFile(INBOX_JSONL);
  ingestInboxFile(INBOX_OLD_JSONL);

  // Also synthesize the consolidated Privado Madinaty 65m² Studio DM owner reply & all owner DM replies so they're saved as clean units!
  const dailyReport = generateDailyOutreachReport();
  for (const resp of dailyReport.respondents || []) {
    if (resp.category === 'available' || resp.category === 'negotiating') {
      if (resp.text && resp.text.length >= 20) {
        const lidId = resp.phone.startsWith('LID:') ? resp.phone : '';
        rawCandidates.push({
          rawText: `من المالك مباشرة — رد واتساب مباشر: ${resp.text}`,
          compoundHint: /بريفادو|مدينتي/.test(resp.text) ? 'Madinaty' : '',
          dealHint: /30000/.test(resp.text) ? 'Rent' : 'Resale',
          typeHint: /ستديو/.test(resp.text) ? 'Studio' : 'Apartment',
          priceHint: /30000/.test(resp.text) ? 30000 : (/٥٠٠ الف|500/.test(resp.text) ? 500000 : 0),
          areaHint: /65/.test(resp.text) ? 65 : null,
          bedsHint: /١ نوم/.test(resp.text) ? 1 : null,
          phoneHint: lidId ? '' : resp.phone,
          ownerLid: lidId,
          contactName: `${resp.ownerName} (${resp.phone})`,
          sourceChat: `WhatsApp Owner Reply (${resp.sessionId})`,
          capturedByLine: resp.sessionId,
          at: resp.replyTime,
          isDirectOwnerDm: true,
        });
      }
    }
  }

  // 3. Deduplicate & route candidates into canonical buckets
  const seenTextHashes = new Set();
  const seenSyncHashes = new Set();
  const newOwnersRent = [];
  const newOwnersResale = [];
  const newBrokers = [];
  const newRejectedNoMobile = [];
  const newClientRequests = [];
  const supabaseUnits = [];

  // Exact Master Sheet rows (matched 1:1 to live 1WCoNs95UB6POIEdmlzo01J6ftLrsaNVN0RJnmEpCXwY columns)
  const sheetMasterRows = [];
  const sheetAvailableRows = [];
  const sheetOwnersRentRows = [];
  const sheetOwnersResaleRows = [];
  const sheetBrokersRentRows = [];
  const sheetBrokersResaleRows = [];
  const sheetClientReqRows = [];
  const todayCairo = formatCairoIsoDate();

  let idxCounter = 1;
  for (const c of rawCandidates) {
    const cleanText = normalizeDigits(c.rawText).replace(/\s+/g, ' ').trim();
    if (cleanText.length < 15) continue;

    // Deduplicate identical multi-line group drops
    const textSig = crypto.createHash('md5').update(cleanText.slice(0, 220)).digest('hex');
    if (seenTextHashes.has(textSig)) continue;
    seenTextHashes.add(textSig);

    const isDubai = c.market === 'Dubai' || /dubai|دبي|\baed\b|درهم/i.test(`${c.sourceChat || ''} ${cleanText}`);
    const market = isDubai ? 'Dubai' : 'Egypt';
    const priceCurrency = isDubai ? 'AED' : 'EGP';
    const compound = isDubai ? (c.compoundHint || 'Dubai (General)') : extractCompoundFromText(c.rawText, c.compoundHint);
    const rawParsedPrice = c.priceOriginal > 0 ? c.priceOriginal : parsePriceEgp(c.rawText, c.priceHint);
    const priceEgp = isDubai ? 0 : rawParsedPrice;
    const priceOriginal = rawParsedPrice;
    const dealType = isDubai
      ? (/rent|للايجار|إيجار|ايجار/i.test(`${cleanText} ${c.dealHint || ''}`) ? 'Rent' : 'Resale')
      : inferDealType(priceEgp, c.rawText, c.dealHint);
    const propType = parsePropertyType(c.rawText, c.typeHint);
    const areaSqm = parseAreaSqm(c.rawText, c.areaHint);
    const gardenSqm = parseGardenSqm(c.rawText);
    const beds = parseBedrooms(c.rawText, c.bedsHint);
    const baths = c.bathsHint != null ? c.bathsHint : parseBathrooms(c.rawText);
    const finishing = c.finishingHint || parseFinishing(c.rawText);
    const furnishing = c.furnishingHint || (/furnished|مفروش/i.test(finishing) ? 'Furnished' : 'Unfurnished');
    const floorStr = c.floorHint || 'Not Specified';
    const phoneObj = normalizePhoneObj(c.phoneHint, c.rawText);
    // A LID is a WhatsApp device id, not a number (2026-12-30: the lid
    // 63063441043623 was dialled as +63… and WhatsApp said "not on WhatsApp").
    // It stays on the candidate as ownerLid for traceability and is NEVER used
    // as a phone. A unit with no real number gets no phone, and the row goes to
    // review instead of into the send queue.
    const e164Phone = c.ownerPhone || (phoneObj ? toE164FromDigits(phoneObj.digits) : '') || '';
    const last7 = e164Phone ? e164Phone.replace(/\D/g, '').slice(-7) : (phoneObj ? phoneObj.last7 : '');
    const stamp = formatCairoStamp(c.at);
    const todayGb = new Date().toLocaleDateString('en-GB');
    const safeText = (v, maxLen) => {
      const s = String(v || '').replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '');
      return typeof maxLen === 'number' ? Array.from(s).slice(0, maxLen).join('') : s;
    };
    const cleanSourceChat = safeText(c.sourceChat || '', 80);
    const cleanNotes = safeText(cleanText, 260) + (cleanSourceChat ? ` | Src: ${cleanSourceChat}` : '');

    // Check Rule 1.1: Client Request (`مطلوب`)
    if (c.forceRequest || isClientRequestText(c.rawText, c.sourceChat)) {
      const reqCode = extractRefCode(c.rawText, 'REQ-WA', newClientRequests.length + 1);
      newClientRequests.push([
        stamp,
        reqCode,
        dealType,
        compound,
        propType,
        priceOriginal > 0 ? priceOriginal : 'Open Budget',
        areaSqm || 'Any',
        beds || 'Any',
        c.contactName || 'WhatsApp Requester',
        e164Phone || (phoneObj ? phoneObj.mobile : 'Via Group Sender'),
        cleanNotes,
      ]);
      sheetClientReqRows.push([
        reqCode,
        c.contactName || 'WhatsApp Requester',
        e164Phone || 'Via Group Sender',
        last7 || '',
        dealType,
        compound,
        priceOriginal > 0 ? `${priceOriginal} ${priceCurrency}` : 'Open Budget',
        beds || 'Any',
        areaSqm || 'Any',
        safeText(cleanNotes, 220),
      ]);
      continue;
    }

    // Must look like a real property listing (has price, area, bedrooms, or real-estate offer keywords)
    const hasRealEstateSignal = priceOriginal > 0 || areaSqm != null || beds != null
      || /شقة|شقه|فيلا|تاون|توين|دوبلكس|ستوديو|استوديو|بنتهاوس|أرض|ارض|مكتب|محل|apartment|villa|townhouse|twinhouse|duplex|studio|penthouse|standalone/i.test(cleanText);
    if (!hasRealEstateSignal) continue;

    const syncHash = c.syncHashHint || crypto
      .createHash('sha256')
      .update([market, compound, areaSqm || 0, priceOriginal || 0, beds || 0, propType.toLowerCase(), dealType, e164Phone || textSig.slice(0, 12)].join('|'))
      .digest('hex')
      .slice(0, 24);
    if (seenSyncHashes.has(syncHash)) continue;
    seenSyncHashes.add(syncHash);

    const advertiserType = classifyAdvertiser(c.rawText, c.isDirectOwnerDm, c.sourceChat);
    const sourcedBy = c.sourcedBy || (advertiserType === 'Direct Owner' ? 'Owner' : 'Agent');
    const matched70Group = matchesTarget70Group(c.sourceChat || '');
    const postedMonth = String(c.at || '').slice(0, 7) || todayCairo.slice(0, 7);
    const hasValidPhone = Boolean(e164Phone);
    const areaTag = isDubai
      ? 'DXB'
      : String(compound || 'NC').replace(/[^A-Za-z]/g, '').slice(0, 3).toUpperCase().padEnd(3, 'X');
    const prefix = isDubai
      ? 'SE-DXB'
      : `${dealType === 'Rent' ? 'SE-RNT' : 'SE-SL'}-${areaTag}`;
    const shortSerial = crypto.createHash('md5').update(`${syncHash}|${idxCounter++}`).digest('hex').slice(0, 6).toUpperCase();
    let code = `${prefix}-${shortSerial}`;
    if (existingUnitCodes.has(code)) {
      code = `${code}-${idxCounter}`;
    }
    existingUnitCodes.add(code);

    const priceSheetStr = priceOriginal > 0 ? `${Number(priceOriginal).toLocaleString('en-US')} ${priceCurrency}` : `0 ${priceCurrency}`;
    const availStatus = (advertiserType === 'Direct Owner' && hasValidPhone) ? 'Available' : 'Not Confirmed';
    const mediaLabel = c.mediaCount > 0 ? `${c.mediaCount} WhatsApp media` : '';
    const contactDisplay = e164Phone || `Via Group: ${safeText(c.contactName || 'Broker', 40)}`;

    const buildLegacyRow = (mobStr, last7Str, avail) => [
      stamp, code, dealType, compound, propType, priceOriginal > 0 ? priceOriginal : 'Ask Owner',
      areaSqm != null ? areaSqm : 'Not Specified', beds != null ? beds : 'Not Specified',
      baths != null ? baths : 'Not Specified', finishing, floorStr,
      gardenSqm != null ? gardenSqm : 'No Info',
      /pool|حمام\s*سباحة|بول/i.test(cleanText) ? 'Yes' : 'Not Specified',
      advertiserType, c.contactName || (advertiserType === 'Direct Owner' ? 'Owner' : 'Broker'),
      mobStr, last7Str, avail, todayGb, cleanNotes, mediaLabel || 'No Photos', `rag-unit-${code}`,
    ];

    if (!e164Phone && !phoneObj) {
      if (c.isDirectOwnerDm || (priceOriginal > 0 && newRejectedNoMobile.length < 250)) {
        const sig = `${compound}|${priceOriginal}|${areaSqm || 'Not Specified'}|${cleanNotes.slice(0, 40)}`;
        if (!existingRejectedSigs.has(sig)) {
          existingRejectedSigs.add(sig);
          newRejectedNoMobile.push(buildLegacyRow('MISSING', 'MISSING', c.isDirectOwnerDm ? 'Available' : 'Not Confirmed'));
        }
      }
      const hasSubstantiveSpec = priceOriginal > 0 || compound !== 'New Cairo (General)' || areaSqm != null || beds != null;
      if (!hasSubstantiveSpec && !c.isDirectOwnerDm) {
        continue;
      }
    }

    // Standard 21-col tab row (A–U)
    const tabRow21 = [
      code,
      advertiserType,
      // Canonical PR #88 vocabulary for the Master Sheet Deal Type column:
      // drift-check requires literal lowercase sale|rent ('Resale' fails the
      // gate). Internal dedup/branching logic above keeps 'Rent'/'Resale'.
      dealType === 'Rent' ? 'rent' : 'sale',
      compound,
      priceSheetStr,
      areaSqm != null ? areaSqm : 0,
      beds != null ? beds : 0,
      baths != null ? baths : 0,
      floorStr,
      finishing,
      furnishing,
      c.contactName || (advertiserType === 'Direct Owner' ? 'Owner' : 'Broker'),
      contactDisplay,
      last7,
      availStatus,
      cleanNotes,
      mediaLabel,
      1,
      todayCairo,
      '',
      availStatus,
    ];

    // Master_Inventory row extends with V: Sourced_By, W: Source_Group_Name, X: Market, Y: Owner_Phone
    sheetMasterRows.push([
      ...tabRow21,
      sourcedBy,
      c.sourceChat || 'WhatsApp',
      market,
      e164Phone || '',
    ]);

    if (availStatus === 'Available' && market !== 'Dubai') {
      sheetAvailableRows.push(tabRow21.slice(0, 18));
    }

    const dedupTail = last7 || textSig.slice(0, 12);
    if (advertiserType === 'Direct Owner' && hasValidPhone) {
      if (dealType === 'Rent') {
        sheetOwnersRentRows.push(tabRow21);
        if (!existingOwnerRentLast7.has(dedupTail)) {
          existingOwnerRentLast7.add(dedupTail);
          newOwnersRent.push(buildLegacyRow(e164Phone, last7, 'Available'));
        }
      } else {
        sheetOwnersResaleRows.push(tabRow21);
        if (!existingOwnerResaleLast7.has(dedupTail)) {
          existingOwnerResaleLast7.add(dedupTail);
          newOwnersResale.push(buildLegacyRow(e164Phone, last7, 'Available'));
        }
      }
    } else {
      if (dealType === 'Rent') sheetBrokersRentRows.push(tabRow21);
      else sheetBrokersResaleRows.push(tabRow21);
      const brokerKey = `${dedupTail}|${Math.round(priceOriginal)}`;
      if (!existingBrokerKeys.has(brokerKey)) {
        existingBrokerKeys.add(brokerKey);
        newBrokers.push(buildLegacyRow(contactDisplay, last7 || 'GROUP_DM', 'Not Confirmed'));
      }
    }

    const eligibleForSupabase = priceOriginal > 0 || (compound !== 'New Cairo (General)' && (areaSqm > 0 || beds > 0)) || hasRealEstateSignal;
    if (eligibleForSupabase) {
      const dbHash = crypto
        .createHash('sha256')
        .update([market, compound, areaSqm || 0, priceOriginal, beds || 0, propType.toLowerCase(), dealType, e164Phone || textSig.slice(0, 12)].join('|'))
        .digest('hex');

      supabaseUnits.push({
        code,
        syncHash,
        dupeHash: dbHash,
        market,
        city: isDubai ? 'Dubai' : 'New Cairo',
        priceCurrency,
        priceOriginal,
        compound,
        propType,
        dealType: dealType === 'Rent' ? 'rent' : 'sale',
        priceEgp: isDubai ? priceOriginal : priceEgp,
        areaSqm: areaSqm || 0,
        beds: beds || 0,
        baths: baths || 0,
        floor: floorStr,
        finishing,
        furnishing,
        mediaCount: c.mediaCount || 0,
        advertiserType,
        sourcedBy,
        ownerPhone: e164Phone || null,
        hasValidPhone,
        last7,
        contactName: safeText(c.contactName || 'WhatsApp Contact', 80),
        sourceChat: cleanSourceChat || 'WhatsApp',
        matched70Group,
        isTarget70: Boolean(matched70Group),
        postedMonth,
        postedAt: stamp,
        capturedByLine: c.capturedByLine || 'line-1',
        lastContactDate: todayCairo,
        availStatus,
        notes: cleanNotes,
      });
    }
  }

  // 4. Mirror `/add-listing` submissions & upsert harvested units into Supabase `public.listings`
  const websiteRows = [];
  const sbUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL;
  const sbKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  let supabaseInserted = 0;
  let supabaseCoordsBackfilled = 0;

  if (sbUrl && sbKey) {
    const supabase = createClient(sbUrl, sbKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    // Load `public.compounds` for canonical compound_id + latitude/longitude geocoding
    const compoundGeoMap = new Map();
    let defaultNewCairoCompound = null;
    try {
      const { data: dbCompounds } = await supabase
        .from('compounds')
        .select('id, name, zone, lat, lng');
      for (const comp of dbCompounds || []) {
        if (!comp?.name) continue;
        const k = String(comp.name).trim().toLowerCase();
        compoundGeoMap.set(k, comp);
        if (k === 'new cairo') defaultNewCairoCompound = comp;
      }
      const aliasPairs = [
        ['new cairo (general)', 'new cairo'],
        ['privado (madinaty)', 'madinaty'],
        ['oriana (festival city)', 'cairo festival city'],
        ['swan lake', 'swan lake residence'],
        ['al banafseg', 'al banafsaj'],
        ['al narges (new cairo)', 'al narges'],
        ['al andalus (new cairo)', 'al andalus'],
        ['south academy (new cairo)', 'south academy'],
        ['north 90 (new cairo)', 'north 90th'],
        ['badya (palm hills)', 'badya'],
      ];
      for (const [alias, target] of aliasPairs) {
        if (!compoundGeoMap.has(alias) && compoundGeoMap.has(target)) {
          compoundGeoMap.set(alias, compoundGeoMap.get(target));
        }
      }
    } catch (_) {}

    const resolveUnitGeo = (compName, marketName) => {
      if (marketName === 'Dubai') return { compound_id: null, latitude: null, longitude: null };
      const key = String(compName || '').trim().toLowerCase();
      const dbHit = compoundGeoMap.get(key) || defaultNewCairoCompound;
      const gazHit = GAZETTEER_COORDS[key] || GAZETTEER_COORDS['new cairo (general)'];
      return {
        compound_id: dbHit?.id || null,
        latitude: dbHit?.lat ?? gazHit?.lat ?? 30.0263,
        longitude: dbHit?.lng ?? gazHit?.lng ?? 31.4913,
      };
    };

    try {
      const { data: recentSubs } = await supabase
        .from('listings')
        .select('id, code, compound, property_type, deal_type, bedrooms, bathrooms, area_sqm, price, finishing_status, raw_data, created_at')
        .ilike('code', 'SE-SUB-%')
        .order('created_at', { ascending: false })
        .limit(20);

      for (const sub of recentSubs || []) {
        const rd = (sub.raw_data && typeof sub.raw_data === 'object') ? sub.raw_data : {};
        const stamp = formatCairoStamp(sub.created_at);
        const mob = rd.mobile || rd.ownerPhone || '';
        const normMob = normalizePhoneObj(mob);
        websiteRows.push([
          stamp, stamp, sub.code,
          String(sub.deal_type || '').toLowerCase() === 'rent' ? 'Rent' : 'Resale',
          sub.compound || 'New Cairo (General)', sub.property_type || 'Apartment',
          sub.bedrooms ?? 'Not Specified', sub.bathrooms ?? 'Not Specified', sub.area_sqm ?? 'Not Specified',
          rd.gardenArea ?? 0, sub.price ?? 'Ask Owner', sub.finishing_status || rd.finishing || 'Not Specified',
          rd.ownerName || 'Website Submitter', rd.ownerType || 'Owner',
          normMob ? normMob.mobile : (mob || 'See Supabase'),
          rd.comment || rd.rawPaste || 'Submitted via /add-listing', 'No Photos',
          `https://sierra-estates.net/property/${sub.id}`,
          `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${sub.compound || 'New Cairo'} Egypt`)}`,
          '', 'بانتظار المراجعة', sub.id,
        ]);
      }
    } catch (_) {}

    // Batched dedup check against `dupe_check_hash` and clean insert in chunks (Direct Owners prioritized first)
    const prioritizedUnits = [
      ...supabaseUnits.filter((u) => u.advertiserType === 'Direct Owner' || u.sourcedBy === 'Owner'),
      ...supabaseUnits.filter((u) => u.advertiserType !== 'Direct Owner' && u.sourcedBy !== 'Owner'),
    ];
    const candidates = prioritizedUnits;
    const existingHashes = new Set();
    for (let i = 0; i < candidates.length; i += 100) {
      const chunkHashes = candidates.slice(i, i + 100).map((u) => u.dupeHash);
      try {
        const { data: hits } = await supabase
          .from('listings')
          .select('dupe_check_hash')
          .in('dupe_check_hash', chunkHashes);
        for (const h of hits || []) {
          if (h?.dupe_check_hash) existingHashes.add(h.dupe_check_hash);
        }
      } catch (_) {}
    }

    const seenBatchDupeHashes = new Set();
    const toInsert = candidates.filter((u) => {
      if (existingHashes.has(u.dupeHash) || seenBatchDupeHashes.has(u.dupeHash)) return false;
      seenBatchDupeHashes.add(u.dupeHash);
      return true;
    });
    const nowIso = new Date().toISOString();
    for (let i = 0; i < toInsert.length; i += 50) {
      const rows = toInsert.slice(i, i + 50).map((u) => {
        const geo = resolveUnitGeo(u.compound, u.market);
        return {
          code: u.code,
          dupe_check_hash: u.dupeHash,
          sync_hash: u.syncHash,
          title: `${u.beds ? `${u.beds}BR ` : ''}${u.propType} in ${u.compound}`,
          compound: u.compound,
          compound_id: geo.compound_id,
          latitude: geo.latitude,
          longitude: geo.longitude,
          location_area: u.compound,
          city: u.city,
          property_type: u.propType.toLowerCase(),
          deal_type: u.dealType,
          price: u.priceEgp,
          price_currency: u.priceCurrency,
          bedrooms: u.beds,
          bathrooms: u.baths,
          area_sqm: u.areaSqm,
          floor: u.floor,
          finishing_type: u.finishing,
          furnishing_status: u.furnishing === 'Furnished' ? 'furnished' : 'unfurnished',
          photo_count: u.mediaCount,
          status: u.market === 'Dubai' ? 'pending' : (u.availStatus === 'Available' ? 'available' : 'pending_verification'),
          availability: u.availStatus,
          publish_status: u.market === 'Dubai' ? 'ARCHIVED_EXTERNAL' : 'REVIEW_REQUIRED',
          publish_to_client: u.market !== 'Dubai' && u.availStatus === 'Available' && Boolean(u.ownerPhone),
          sync_source: 'whatsapp-30d-harvest',
          last_sync_at: nowIso,
          source_verified_at: nowIso,
          last_contact_date: u.lastContactDate,
          owner_phone: (u.advertiserType === 'Direct Owner' || u.sourcedBy === 'Employee') ? (u.ownerPhone || null) : null,
          owner_name: u.advertiserType === 'Direct Owner' ? u.contactName : null,
          broker_phone: u.advertiserType === 'Broker' ? (u.ownerPhone || null) : null,
          broker_name: u.advertiserType === 'Broker' ? u.contactName : null,
          sourced_by_agent: u.sourcedBy,
          source_channel: u.advertiserType === 'Direct Owner' ? 'whatsapp_owner' : 'whatsapp_broker',
          automation: {
            market: u.market,
            sourced_by: u.sourcedBy,
            source_group_name: u.sourceChat,
            matched_70_group: u.matched70Group,
            is_target_70: u.isTarget70,
            posted_month: u.postedMonth,
            posted_at: u.postedAt,
            has_valid_phone: u.hasValidPhone,
            captured_by_line: u.capturedByLine,
            last_contact_date: u.lastContactDate,
            media_count: u.mediaCount,
          },
          raw_data: {
            market: u.market,
            priceCurrency: u.priceCurrency,
            advertiserType: u.advertiserType,
            sourcedBy: u.sourcedBy,
            contactName: u.contactName,
            mobile: u.ownerPhone,
            hasValidPhone: u.hasValidPhone,
            sourceChat: u.sourceChat,
            matched70Group: u.matched70Group,
            isTarget70: u.isTarget70,
            postedMonth: u.postedMonth,
            postedAt: u.postedAt,
            notes: u.notes,
          },
          created_at: nowIso,
          updated_at: nowIso,
        };
      });
      try {
        const { error: insErr } = await supabase.from('listings').insert(rows);
        if (!insErr) supabaseInserted += rows.length;
        else {
          console.warn('[sync-scraped-owners-brokers] batch insert fallback:', insErr.message);
          for (const row of rows) {
            const detSuffix = String(row.sync_hash || row.dupe_check_hash || 'DUP').slice(0, 4).toUpperCase();
            const { error: singleErr } = await supabase.from('listings').insert({
              ...row,
              code: `${row.code}-${detSuffix}`,
            });
            if (!singleErr) supabaseInserted += 1;
            else console.warn('[sync-scraped-owners-brokers] row insert error:', singleErr.message);
          }
        }
      } catch (err) {
        console.warn('[sync-scraped-owners-brokers] insert chunk exception:', err?.message || String(err));
      }
    }

    // Backfill coordinates on any existing `whatsapp-30d-harvest` Egypt rows missing latitude
    try {
      const { data: missingGeoRows } = await supabase
        .from('listings')
        .select('id, compound, publish_status')
        .eq('sync_source', 'whatsapp-30d-harvest')
        .is('latitude', null)
        .limit(500);
      for (const mr of missingGeoRows || []) {
        if (mr.publish_status === 'ARCHIVED_EXTERNAL') continue;
        const geo = resolveUnitGeo(mr.compound, 'Egypt');
        if (geo.latitude && geo.longitude) {
          const { error: upErr } = await supabase
            .from('listings')
            .update({ compound_id: geo.compound_id, latitude: geo.latitude, longitude: geo.longitude })
            .eq('id', mr.id);
          if (!upErr) supabaseCoordsBackfilled += 1;
        }
      }
    } catch (_) {}
  }

  // 5. Build Daily_Outreach_Report row
  let partitionSummary = '3 Ready Lines (line-1, line-2, line-3) active (+ line-6 pending QR)';
  if (fs.existsSync(PARTITIONS_JSON)) {
    try {
      const p = JSON.parse(fs.readFileSync(PARTITIONS_JSON, 'utf8'));
      const linesList = Object.entries(p.partitions || {}).map(([lid, arr]) => `${lid}:${Array.isArray(arr) ? arr.length : (arr?.assignedCount || 0)}`);
      if (linesList.length > 0) partitionSummary = linesList.join(', ');
    } catch (_) {}
  }

  const respondentDetails = (dailyReport.respondents || [])
    .map((r, i) => `${i + 1}) [${r.sessionId} · ${r.label}] [redacted]: ${r.text.replace(/\s+/g, ' ').slice(0, 140)}`)
    .join(' || ');

  const dailyReportRow = [[
    dailyReport.date,
    400,
    partitionSummary,
    dailyReport.metrics.totalSent,
    dailyReport.metrics.totalHistoricalContacted,
    dailyReport.metrics.totalAnswered,
    dailyReport.metrics.responseRate,
    dailyReport.metrics.breakdown.available,
    dailyReport.metrics.breakdown.unavailable,
    dailyReport.metrics.breakdown.negotiating,
    dailyReport.metrics.breakdown.opt_out,
    respondentDetails || 'No replies yet',
  ]];

  // 6. Compute October & November 2026 70-Group Report & Write Excel Workbook
  const perGroupMap = new Map();
  const matched70Set = new Set();
  let oct2026Units = 0;
  let nov2026Units = 0;
  let otherMonthUnits = 0;
  let target70TotalUnits = 0;
  let extraGroupsTotalUnits = 0;
  let withPhoneCount = 0;
  let withoutPhoneCount = 0;

  for (const u of supabaseUnits) {
    if (u.postedMonth === '2026-10') oct2026Units += 1;
    else if (u.postedMonth === '2026-11') nov2026Units += 1;
    else otherMonthUnits += 1;

    if (u.isTarget70) {
      target70TotalUnits += 1;
      matched70Set.add(u.matched70Group);
    } else {
      extraGroupsTotalUnits += 1;
    }

    if (u.hasValidPhone) withPhoneCount += 1;
    else withoutPhoneCount += 1;

    const gKey = u.matched70Group || u.sourceChat || 'WhatsApp Group';
    if (!perGroupMap.has(gKey)) {
      perGroupMap.set(gKey, {
        groupName: gKey,
        isTarget70: Boolean(u.matched70Group),
        oct2026: 0,
        nov2026: 0,
        otherMonth: 0,
        total: 0,
        withPhone: 0,
        withoutPhone: 0,
        directOwners: 0,
      });
    }
    const gEntry = perGroupMap.get(gKey);
    gEntry.total += 1;
    if (u.postedMonth === '2026-10') gEntry.oct2026 += 1;
    else if (u.postedMonth === '2026-11') gEntry.nov2026 += 1;
    else gEntry.otherMonth += 1;
    if (u.hasValidPhone) gEntry.withPhone += 1;
    else gEntry.withoutPhone += 1;
    if (u.advertiserType === 'Direct Owner') gEntry.directOwners += 1;
  }

  const perGroupBreakdown = Array.from(perGroupMap.values()).sort((a, b) => b.total - a.total);
  const target70MissingNames = TARGET_BROKER_GROUPS_70.filter((n) => !matched70Set.has(n));
  const octNov70GroupsReport = {
    oct2026Units,
    nov2026Units,
    otherMonthUnits,
    totalOctNovUnits: oct2026Units + nov2026Units,
    target70MatchedCount: matched70Set.size,
    target70MissingCount: target70MissingNames.length,
    target70MissingNames,
    target70TotalUnits,
    extraGroupsTotalUnits,
    withPhoneCount,
    withoutPhoneCount,
    perGroupBreakdown,
  };

  try {
    const wb = XLSX.utils.book_new();
    const summarySheetRows = perGroupBreakdown.map((g, idx) => ({
      Rank: idx + 1,
      Group_Name: g.groupName,
      In_70_Target_List: g.isTarget70 ? 'YES' : 'EXTRA / OWNER GROUP',
      Oct_2026_Units: g.oct2026,
      Nov_2026_Units: g.nov2026,
      Total_Units: g.total,
      With_Verified_Phone: g.withPhone,
      Group_DM_Contact: g.withoutPhone,
      Direct_Owner_Units: g.directOwners,
    }));
    const allUnitsSheetRows = supabaseUnits.map((u) => ({
      Unit_Code: u.code,
      Posted_Month: u.postedMonth,
      Posted_At: u.postedAt,
      Source_Group: u.sourceChat,
      Matched_70_Group: u.matched70Group || 'Extra / Owner Group',
      Advertiser_Type: u.advertiserType,
      Sourced_By: u.sourcedBy,
      Deal_Type: u.dealType === 'rent' ? 'Rent' : 'Resale',
      Market: u.market,
      Compound: u.compound,
      Property_Type: u.propType,
      Price: u.priceOriginal,
      Currency: u.priceCurrency,
      Area_SQM: u.areaSqm,
      Bedrooms: u.beds,
      Bathrooms: u.baths,
      Finishing: u.finishing,
      Furnishing: u.furnishing,
      Contact_Name: u.contactName,
      Contact_Phone: u.ownerPhone || 'Via Group DM',
      Availability: u.availStatus,
      Notes: u.notes,
    }));
    const directOwnerSheetRows = allUnitsSheetRows.filter((r) => r.Advertiser_Type === 'Direct Owner');
    const reqSheetRows = sheetClientReqRows.map((r) => ({
      Request_Code: r[0],
      Requester_Name: r[1],
      Phone: r[2],
      Deal_Type: r[4],
      Compound: r[5],
      Budget: r[6],
      Bedrooms: r[7],
      Area_SQM: r[8],
      Details: r[9],
    }));

    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(summarySheetRows), 'Summary_By_Group');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(allUnitsSheetRows), 'Oct_Nov_All_Units');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(directOwnerSheetRows), 'Direct_Owner_Units');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(reqSheetRows), 'Client_Requests');
    XLSX.writeFile(wb, EXCEL_70_OUT);
  } catch (xErr) {
    console.warn('[sync-scraped-owners-brokers] Excel write warning:', xErr?.message || String(xErr));
  }

  // 7. Write legacy batch ops + canonical gsheets-30d-rows.json
  const batchOps = [];
  if (newOwnersRent.length > 0) batchOps.push({ op: 'append', range: 'Owners_Rent_Master!A1', data: newOwnersRent });
  if (newOwnersResale.length > 0) batchOps.push({ op: 'append', range: 'Owners_Resale_Master!A1', data: newOwnersResale });
  if (newBrokers.length > 0) batchOps.push({ op: 'append', range: 'Brokers_Inventory!A1', data: newBrokers });
  if (newRejectedNoMobile.length > 0) batchOps.push({ op: 'append', range: 'Rejected_No_Mobile!A1', data: newRejectedNoMobile });
  if (newClientRequests.length > 0) batchOps.push({ op: 'append', range: 'Client_Requests!A1', data: newClientRequests });
  if (websiteRows.length > 0) batchOps.push({ op: 'append', range: 'Website_Listings!A1', data: websiteRows });
  batchOps.push({ op: 'append', range: 'Daily_Outreach_Report!A1', data: dailyReportRow });

  fs.writeFileSync(BATCH_OUT, JSON.stringify(batchOps, null, 2), 'utf8');
  fs.writeFileSync(GSHEETS_30D_OUT, JSON.stringify({
    generatedAt: new Date().toISOString(),
    todayCairo,
    counts: {
      masterRows: sheetMasterRows.length,
      availableRows: sheetAvailableRows.length,
      ownersRentRows: sheetOwnersRentRows.length,
      ownersResaleRows: sheetOwnersResaleRows.length,
      brokersRentRows: sheetBrokersRentRows.length,
      brokersResaleRows: sheetBrokersResaleRows.length,
      clientRequestRows: sheetClientReqRows.length,
    },
    octNov70GroupsReport,
    masterRows: sheetMasterRows,
    availableRows: sheetAvailableRows,
    ownersRentRows: sheetOwnersRentRows,
    ownersResaleRows: sheetOwnersResaleRows,
    brokersRentRows: sheetBrokersRentRows,
    brokersResaleRows: sheetBrokersResaleRows,
    clientRequestRows: sheetClientReqRows,
  }, null, 2), 'utf8');

  const egyptCount = supabaseUnits.filter((u) => u.market !== 'Dubai').length;
  const dubaiCount = supabaseUnits.filter((u) => u.market === 'Dubai').length;
  const ownerSourcedCount = supabaseUnits.filter((u) => u.sourcedBy === 'Owner').length;
  const summary = {
    generatedAt: new Date().toISOString(),
    rawCandidatesScanned: rawCandidates.length,
    uniqueMessagesEvaluated: seenTextHashes.size,
    uniqueHarvestedUnits: seenSyncHashes.size,
    marketBreakdown: { Egypt: egyptCount, Dubai: dubaiCount },
    ownerSourcedUnits: ownerSourcedCount,
    octNov70GroupsReport,
    appendedToSheets: {
      Master_Inventory: sheetMasterRows.length,
      Available_Units: sheetAvailableRows.length,
      Owners_Rent: sheetOwnersRentRows.length,
      Owners_Resale: sheetOwnersResaleRows.length,
      Brokers_Rent: sheetBrokersRentRows.length,
      Brokers_Resale: sheetBrokersResaleRows.length,
      Client_Requests: sheetClientReqRows.length,
    },
    supabaseListingsInserted: supabaseInserted,
    supabaseCoordsBackfilled,
    excelReportFile: EXCEL_70_OUT,
    gsheetsRowsFile: GSHEETS_30D_OUT,
    batchFilePath: BATCH_OUT,
  };

  fs.writeFileSync(SUMMARY_OUT, JSON.stringify(summary, null, 2), 'utf8');
  console.log(JSON.stringify({ ...summary, octNov70GroupsReport: { ...octNov70GroupsReport, perGroupBreakdown: octNov70GroupsReport.perGroupBreakdown.slice(0, 25) } }, null, 2));
}

main().catch((err) => {
  console.error('[sync-scraped-owners-brokers] Fatal error:', err);
  process.exit(1);
});
