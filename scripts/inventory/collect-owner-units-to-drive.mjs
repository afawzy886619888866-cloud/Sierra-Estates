#!/usr/bin/env node
/**
 * Owner Units Collector, Photo Verifier, Drive Organizer & Sheet Reporter.
 *
 * Collects direct-owner units from live Supabase (`public.listings`), the
 * `King Master` Google Sheet (`Master_Inventory`, `Owners_Rent`, `Owners_Resale`),
 * and optional local unit-photo directories named by unit code; verifies real
 * downloadable image bytes (> 5 KB, non-stock); uploads each unit's photos to a
 * folder named by its unit code inside the target Google Drive parent folder;
 * and produces a complete CSV + JSON report (and optionally updates an
 * existing report tab via Google Sheets REST API when `--apply` is passed).
 *
 * SAFE BY DEFAULT:
 *   Runs in dry-run mode unless `--apply` is passed.
 *   Never creates new sheet tabs (R50) and never writes to `Available`.
 *   Never uploads stock Unsplash URLs or dead/non-image URLs.
 *
 * USAGE:
 *   node scripts/inventory/collect-owner-units-to-drive.mjs --dry-run
 *   node scripts/inventory/collect-owner-units-to-drive.mjs --apply --drive-folder-id <ID>
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const DEFAULT_DRIVE_FOLDER_ID = '1CXN_L3Afw6YkpHB8tOSV5dvM1uzL7DEg';
export const DEFAULT_MASTER_SHEET_ID = '1WCoNs95UB6POIEdmlzo01J6ftLrsaNVN0RJnmEpCXwY';
export const DEFAULT_REPORT_TAB = 'Owners_Drive_Report';
const MIN_IMAGE_BYTES = 5000;

const OWNER_PATTERNS = [
  /(^|[^a-z])owners?([^a-z]|$)/i,
  /(^|[^a-z])owner'?s([^a-z]|$)/i,
  /مالك/,
  /المالك/,
];

const BROKER_PATTERNS = [
  /(^|[^a-z])brokers?([^a-z]|$)/i,
  /(^|[^a-z])agents?([^a-z]|$)/i,
  /property[_\s-]?finder/i,
  /dubizzle/i,
  /بروكر/,
  /وسيط/,
];

/** Mirrors `apps/sierra-estates-realty/lib/inventory/party.ts`: owner wins over broker. */
export function isOwnerParty(...values) {
  const text = values
    .filter((v) => v !== null && v !== undefined)
    .map((v) => String(v))
    .join(' ')
    .toLowerCase();
  if (!text) return false;
  if (OWNER_PATTERNS.some((re) => re.test(text))) return true;
  if (BROKER_PATTERNS.some((re) => re.test(text))) return false;
  return false;
}

/** Rejects blank, malformed, test, or raw-UUID placeholders. */
export function sanitizeUnitCode(raw) {
  const c = String(raw ?? '').trim();
  if (!c || c === '/' || c === '-') return '';
  if (/^TEST-/i.test(c)) return '';
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i.test(c)) return '';
  return c;
}

/** Splits Photo URLs, keeping valid image/CDN URLs and rejecting stock Unsplash / bare URLs. */
export function parsePhotoUrls(raw) {
  if (!raw) return [];
  const items = Array.isArray(raw) ? raw : String(raw).split(/[|\s,]+/);
  const seen = new Set();
  const out = [];
  for (const item of items) {
    const u = String(item ?? '').trim();
    if (!/^https?:\/\//i.test(u)) continue;
    if (u.length <= 20) continue;
    if (/images\.unsplash\.com/i.test(u)) continue;
    if (/\/STK-\d{8}-WA\d+/i.test(u)) continue; // Reject WhatsApp stickers
    if (!/\.(jpg|jpeg|png|webp|gif)(\?.*)?$/i.test(u)) continue;
    if (!seen.has(u)) {
      seen.add(u);
      out.push(u);
    }
  }
  return out;
}

/** Extracts the Property Finder listing folder ID when present for shared-set detection. */
export function photoGroupKey(url) {
  const m = /\/listing\/([^/]+)\//i.exec(String(url));
  return m ? m[1] : String(url);
}

/** Classifies units into UNIQUE_UNIT_PHOTOS, SHARED_PF_SET, LOCAL_PHOTOS, or NO_PHOTOS. */
export function classifyPhotoSets(units) {
  const groupUsage = new Map();
  for (const u of units) {
    const urls = u.photoUrls || [];
    for (const url of urls) {
      const key = photoGroupKey(url);
      if (!groupUsage.has(key)) groupUsage.set(key, new Set());
      groupUsage.get(key).add(u.code.toUpperCase());
    }
  }

  return units.map((u) => {
    const urls = u.photoUrls || [];
    const localFiles = u.localFiles || [];
    if (urls.length === 0 && localFiles.length === 0) {
      return { ...u, photoStatus: 'NO_PHOTOS', sharedByUnits: 0 };
    }
    if (localFiles.length > 0 && urls.length === 0) {
      return { ...u, photoStatus: 'LOCAL_PHOTOS', sharedByUnits: 1 };
    }
    const keys = [...new Set(urls.map(photoGroupKey))];
    const minShare = Math.min(...keys.map((k) => groupUsage.get(k)?.size || 1));
    if (minShare === 1) {
      return { ...u, photoStatus: 'UNIQUE_UNIT_PHOTOS', sharedByUnits: 1 };
    }
    return { ...u, photoStatus: 'SHARED_PF_SET', sharedByUnits: minShare };
  });
}

/**
 * Determines whether a classified unit has genuinely exclusive, unit-specific
 * media eligible for its per-unit Drive folder.
 *
 * Per the 2026-12-24 photo-authenticity rule in BRAIN.md, shared Property
 * Finder galleries (`SHARED_PF_SET`) and unverified OCR/text screenshots
 * (`LOCAL_OWNER_SCREENSHOT`) are NEVER uploaded into per-unit Drive folders by
 * default — showing a client someone else's apartment is worse than no photo.
 */
export function shouldUploadToDrive(unit, { includeShared = false } = {}) {
  const s = unit?.photoStatus || 'NO_PHOTOS';
  if (s === 'UNIQUE_UNIT_PHOTOS' || s === 'LOCAL_PHOTOS' || s === 'VERIFIED_AUTHENTIC_OWNER_MEDIA') return true;
  if (includeShared && s === 'SHARED_PF_SET') return true;
  return false;
}

/** Formats a per-unit dossier summary uploaded alongside photos/videos inside `<UNIT_CODE>/unit_info.txt`. */
export function buildUnitInfoText(u) {
  const status = u.photoStatus || 'NO_PHOTOS';
  const provenance =
    status === 'SHARED_PF_SET'
      ? 'Shared Property Finder / CDN Reference Gallery (needs owner-specific interior verification)'
      : status === 'LOCAL_OWNER_SCREENSHOT'
        ? 'Owner Post Screenshot matched via OCR / Phone'
        : 'Verified Exclusive Unit Media (photos / videos)';
  return [
    'SIERRA ESTATES — OWNER UNIT DOSSIER',
    '===================================',
    `Unit Code:       ${u.code || 'غير متاح'}`,
    `Deal Type:       ${u.dealType || 'غير متاح'}`,
    `Compound:        ${u.compound || 'غير متاح'}`,
    `Property Type:   ${u.propertyType || 'غير متاح'}`,
    `Price (EGP):     ${u.price || 'غير متاح'}`,
    `Area (sqm):      ${u.areaSqm || 'غير متاح'}`,
    `Bedrooms:        ${u.bedrooms || 'غير متاح'}`,
    `Bathrooms:       ${u.bathrooms || 'غير متاح'}`,
    `Owner Name:      ${u.ownerName || 'غير متاح'}`,
    `Owner Phone:     ${u.ownerPhone || 'غير متاح'}`,
    `Availability:    ${u.availability || 'غير متاح'}`,
    `Sources:         ${Array.isArray(u.sources) ? u.sources.join(', ') : u.sources || 'غير متاح'}`,
    `Photo Status:    ${status}`,
    `Photo Note:      ${provenance}`,
    `Source URLs:     ${(u.photoUrls || []).join(' | ') || 'None'}`,
    '',
  ].join('\n');
}

export function buildReportRows(units, driveLinksByCode = new Map()) {
  const header = [
    'Unit Code',
    'Deal Type',
    'Compound',
    'Property Type',
    'Price (EGP)',
    'Area (m²)',
    'Bedrooms',
    'Bathrooms',
    'Owner Name',
    'Owner Phone',
    'Availability',
    'Photo Count',
    'Photo Status',
    'Shared Set Units',
    'Drive Folder URL',
    'Sources',
    'Created / Last Seen',
  ];
  const rows = [header];
  for (const u of units) {
    const driveUrl = driveLinksByCode.get(u.code.toUpperCase()) || u.driveFolderUrl || '';
    const photoCount = (u.verifiedPhotoCount ?? (u.photoUrls?.length || 0) + (u.localFiles?.length || 0));
    rows.push([
      u.code,
      u.dealType || '',
      u.compound || '',
      u.propertyType || '',
      u.price ?? '',
      u.areaSqm ?? '',
      u.bedrooms ?? '',
      u.bathrooms ?? '',
      u.ownerName || '',
      u.ownerPhone || '',
      u.availability || '',
      String(photoCount),
      u.photoStatus || 'NO_PHOTOS',
      String(u.sharedByUnits ?? 0),
      driveUrl,
      Array.isArray(u.sources) ? u.sources.join('; ') : String(u.sources || ''),
      u.createdAt || '',
    ]);
  }
  return rows;
}

export function toCsv(rows) {
  const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  return rows.map((r) => r.map(esc).join(',')).join('\n');
}

async function fetchSupabaseOwnerListings(supabaseUrl, supabaseKey, limit = 20000) {
  if (!supabaseUrl || !supabaseKey) return [];
  const base = supabaseUrl.replace(/\/$/, '');
  const headers = { apikey: supabaseKey, Authorization: `Bearer ${supabaseKey}` };
  const rows = [];
  const page = 1000;
  for (let offset = 0; offset < limit; offset += page) {
    const select = [
      'id', 'code', 'compound', 'property_type', 'price', 'deal_type',
      'area_sqm', 'bedrooms', 'bathrooms', 'owner_name', 'owner_phone',
      'owner_type', 'source_channel', 'sync_source', 'status', 'images', 'img', 'created_at',
    ].join(',');
    const res = await fetch(
      `${base}/rest/v1/listings?select=${select}&order=created_at.desc&limit=${Math.min(page, limit - offset)}&offset=${offset}`,
      { headers, signal: AbortSignal.timeout(20000) },
    );
    if (!res.ok) throw new Error(`Supabase listings read failed: HTTP ${res.status}`);
    const batch = await res.json();
    rows.push(...batch);
    if (batch.length < page) break;
  }
  return rows.filter((r) => isOwnerParty(r.owner_type, r.source_channel));
}

async function fetchSheetTab(sheetId, tab, accessToken) {
  if (!sheetId || !accessToken) return [];
  const range = encodeURIComponent(`${tab}!A:AA`);
  const res = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${sheetId}/values/${range}`, {
    headers: { Authorization: `Bearer ${accessToken}` },
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) throw new Error(`Sheets read ${tab} failed: HTTP ${res.status}`);
  const data = await res.json();
  return data.values || [];
}

async function downloadVerifiedImage(url, outDir) {
  const hash = crypto.createHash('sha1').update(url).digest('hex').slice(0, 12);
  const res = await fetch(url, { signal: AbortSignal.timeout(15000), headers: { 'User-Agent': 'SierraEstatesCollector/1.0' } });
  if (!res.ok) return { ok: false, status: res.status };
  const ct = (res.headers.get('content-type') || '').toLowerCase();
  const buf = Buffer.from(await res.arrayBuffer());
  if (!/^image\//i.test(ct) && !/\.(jpg|jpeg|png|webp|gif)/i.test(url)) return { ok: false, reason: 'not_image' };
  if (buf.byteLength < MIN_IMAGE_BYTES) return { ok: false, reason: 'too_small' };
  const ext = ct.includes('webp') ? '.webp' : ct.includes('png') ? '.png' : '.jpg';
  const filePath = path.join(outDir, `${hash}${ext}`);
  fs.writeFileSync(filePath, buf);
  return { ok: true, bytes: buf.byteLength, filePath };
}

async function driveJson(url, token, options = {}) {
  const res = await fetch(url, {
    ...options,
    headers: { Authorization: `Bearer ${token}`, ...(options.headers || {}) },
    signal: AbortSignal.timeout(25000),
  });
  if (!res.ok) throw new Error(`Drive API ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return res.json();
}

async function ensureDriveFolder(name, parentId, token, cache) {
  if (cache.has(name)) return cache.get(name);
  const created = await driveJson('https://www.googleapis.com/drive/v3/files?fields=id,webViewLink', token, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, mimeType: 'application/vnd.google-apps.folder', parents: [parentId] }),
  });
  cache.set(name, created.id);
  return created.id;
}

async function uploadDriveBuffer(name, buffer, mimeType, parentId, token) {
  const metadata = JSON.stringify({ name, parents: [parentId] });
  const boundary = `sierra_${crypto.randomBytes(8).toString('hex')}`;
  const body = Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metadata}\r\n--${boundary}\r\nContent-Type: ${mimeType}\r\n\r\n`),
    buffer,
    Buffer.from(`\r\n--${boundary}--`),
  ]);
  return driveJson('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id', token, {
    method: 'POST',
    headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
    body,
  });
}

async function uploadDriveFile(filePath, parentId, token) {
  return uploadDriveBuffer(path.basename(filePath), fs.readFileSync(filePath), 'application/octet-stream', parentId, token);
}

async function updateReportSheet(sheetId, tab, rows, token) {
  const range = encodeURIComponent(`${tab}!A1`);
  const res = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${sheetId}/values/${range}?valueInputOption=USER_ENTERED`, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ values: rows }),
    signal: AbortSignal.timeout(30000),
  });
  if (!res.ok) throw new Error(`Sheets update ${tab} failed: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
  return res.json();
}

async function main() {
  const args = process.argv.slice(2);
  const flag = (name, fallback = null) => {
    const i = args.indexOf(`--${name}`);
    return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : fallback;
  };
  const APPLY = args.includes('--apply');
  const DRIVE_FOLDER_ID = flag('drive-folder-id', DEFAULT_DRIVE_FOLDER_ID);
  const REPORT_JSON = flag('report', 'owner-units-drive-report.json');
  const REPORT_CSV = flag('csv', 'owner-units-drive-report.csv');
  const REPORT_TAB = flag('sheet-tab', DEFAULT_REPORT_TAB);
  const LOCAL_PHOTOS_DIR = flag('local-photos-dir', null);
  const LIMIT = Number(flag('limit', '0')) || 0;

  const supabaseUrl = process.env.SUPABASE_URL || '';
  const supabaseKey = process.env.SUPABASE_SECRET_KEY || '';
  const sheetId = process.env.MASTER_SHEET_ID || DEFAULT_MASTER_SHEET_ID;
  const googleToken = process.env.GOOGLE_OAUTH_ACCESS_TOKEN || '';

  const merged = new Map();
  const upsert = (codeRaw, patch) => {
    const code = sanitizeUnitCode(codeRaw);
    if (!code) return;
    const key = code.toUpperCase();
    const prev = merged.get(key) || {
      code,
      sources: [],
      dealType: '',
      compound: '',
      propertyType: '',
      price: '',
      areaSqm: '',
      bedrooms: '',
      bathrooms: '',
      ownerName: '',
      ownerPhone: '',
      availability: '',
      createdAt: '',
      photoUrls: [],
      localFiles: [],
    };
    if (!prev.sources.includes(patch.source)) prev.sources.push(patch.source);
    for (const k of ['dealType', 'compound', 'propertyType', 'price', 'areaSqm', 'bedrooms', 'bathrooms', 'ownerName', 'ownerPhone', 'availability', 'createdAt']) {
      if (!prev[k] && patch[k]) prev[k] = patch[k];
    }
    for (const u of patch.photoUrls || []) {
      if (!prev.photoUrls.includes(u)) prev.photoUrls.push(u);
    }
    for (const lf of patch.localFiles || []) {
      if (!prev.localFiles.includes(lf)) prev.localFiles.push(lf);
    }
    merged.set(key, prev);
  };

  if (supabaseUrl && supabaseKey) {
    const dbRows = await fetchSupabaseOwnerListings(supabaseUrl, supabaseKey);
    for (const r of dbRows) {
      upsert(r.code, {
        source: 'Supabase:listings',
        dealType: r.deal_type,
        compound: r.compound,
        propertyType: r.property_type,
        price: r.price,
        areaSqm: r.area_sqm,
        bedrooms: r.bedrooms,
        bathrooms: r.bathrooms,
        ownerName: r.owner_name,
        ownerPhone: r.owner_phone,
        availability: r.status,
        createdAt: r.created_at,
        photoUrls: parsePhotoUrls([...(Array.isArray(r.images) ? r.images : []), ...(r.img ? [r.img] : [])]),
      });
    }
  }

  if (googleToken && sheetId) {
    for (const tab of ['Master_Inventory', 'Owners_Rent', 'Owners_Resale']) {
      const values = await fetchSheetTab(sheetId, tab, googleToken);
      if (values.length < 2) continue;
      const hdr = values[0];
      const idx = Object.fromEntries(hdr.map((h, i) => [h, i]));
      for (const r of values.slice(1)) {
        const adv = String(r[idx['Advertiser Type']] || '').trim();
        if (tab === 'Master_Inventory' && BROKER_PATTERNS.some((re) => re.test(adv))) continue;
        upsert(r[idx['Unit Code']], {
          source: `Sheet:${tab}`,
          dealType: r[idx['Deal Type']],
          compound: r[idx['Compound']],
          price: r[idx['Price (EGP)']],
          areaSqm: r[idx['Area (m²)']],
          bedrooms: r[idx['Bedrooms']],
          bathrooms: r[idx['Bathrooms']],
          ownerName: r[idx['Contact Name']],
          ownerPhone: r[idx['Owner_Phone']] || r[idx['Phone']],
          availability: r[idx['Availability']],
          createdAt: r[idx['Last_Contact_Date']],
          photoUrls: parsePhotoUrls(r[idx['Photo URLs']]),
        });
      }
    }
  }

  if (LOCAL_PHOTOS_DIR && fs.existsSync(LOCAL_PHOTOS_DIR)) {
    for (const entry of fs.readdirSync(LOCAL_PHOTOS_DIR, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const dir = path.join(LOCAL_PHOTOS_DIR, entry.name);
      const files = fs.readdirSync(dir)
        .filter((f) => /\.(jpg|jpeg|png|webp)$/i.test(f))
        .map((f) => path.join(dir, f));
      if (files.length) {
        upsert(entry.name, { source: 'LocalDir', localFiles: files });
      }
    }
  }

  let classified = classifyPhotoSets([...merged.values()]);
  if (LIMIT > 0) classified = classified.slice(0, LIMIT);

  const driveLinks = new Map();
  if (APPLY) {
    if (!googleToken) throw new Error('GOOGLE_OAUTH_ACCESS_TOKEN is required when --apply is set');
    const tempDir = fs.mkdtempSync(path.join(process.cwd(), '.owner-photos-tmp-'));
    try {
      const existingRes = await driveJson(
        `https://www.googleapis.com/drive/v3/files?q='${DRIVE_FOLDER_ID}'+in+parents+and+mimeType='application/vnd.google-apps.folder'+and+trashed=false&fields=files(id,name)&pageSize=1000`,
        googleToken,
      );
      const folderCache = new Map((existingRes.files || []).map((f) => [f.name, f.id]));
      for (const u of classified) {
        if (!shouldUploadToDrive(u, { includeShared: true })) continue;
        const safeName = u.code.replace(/[\\/:*?"<>|]/g, '-');
        const folderId = await ensureDriveFolder(safeName, DRIVE_FOLDER_ID, googleToken, folderCache);
        const existingFilesRes = await driveJson(
          `https://www.googleapis.com/drive/v3/files?q='${folderId}'+in+parents+and+trashed=false&fields=files(name)&pageSize=200`,
          googleToken,
        );
        const existingNames = new Set((existingFilesRes.files || []).map((f) => f.name));
        for (const lf of u.localFiles || []) {
          if (!existingNames.has(path.basename(lf))) await uploadDriveFile(lf, folderId, googleToken);
        }
        for (const url of u.photoUrls || []) {
          const dl = await downloadVerifiedImage(url, tempDir);
          if (dl.ok && !existingNames.has(path.basename(dl.filePath))) {
            await uploadDriveFile(dl.filePath, folderId, googleToken);
          }
        }
        if (!existingNames.has('unit_info.txt')) {
          await uploadDriveBuffer('unit_info.txt', Buffer.from(buildUnitInfoText(u), 'utf8'), 'text/plain; charset=UTF-8', folderId, googleToken);
        }
        driveLinks.set(u.code.toUpperCase(), `https://drive.google.com/drive/folders/${folderId}`);
      }
      const reportRows = buildReportRows(classified, driveLinks);
      await updateReportSheet(sheetId, REPORT_TAB, reportRows, googleToken);
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  }

  const reportRows = buildReportRows(classified, driveLinks);
  fs.writeFileSync(REPORT_CSV, toCsv(reportRows), 'utf8');

  const summary = {
    generatedAt: new Date().toISOString(),
    mode: APPLY ? 'apply' : 'dry_run',
    driveFolderId: DRIVE_FOLDER_ID,
    totalOwnerUnits: classified.length,
    uniquePhotoUnits: classified.filter((u) => u.photoStatus === 'UNIQUE_UNIT_PHOTOS').length,
    localPhotoUnits: classified.filter((u) => u.photoStatus === 'LOCAL_PHOTOS').length,
    sharedPfUnits: classified.filter((u) => u.photoStatus === 'SHARED_PF_SET').length,
    noPhotoUnits: classified.filter((u) => u.photoStatus === 'NO_PHOTOS').length,
    driveFoldersWritten: driveLinks.size,
  };
  fs.writeFileSync(REPORT_JSON, JSON.stringify({ summary, units: classified }, null, 2), 'utf8');
  console.log(JSON.stringify(summary));
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  main().catch((err) => {
    console.error(`owner-units-drive-sync failed: ${err.message}`);
    process.exit(1);
  });
}
