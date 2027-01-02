#!/usr/bin/env node
/**
 * dry-run-owner-media-matching.mjs — Zero-LLM, zero-guessing local matcher
 *
 * Matches H:\Sierra Estates\data\phone-owner-pics (*.jpg) against King Master
 * unit codes ONLY where an exact deterministic link exists in:
 *   1. data/reports/SIERRA_SORTED_MEDIA_INDEX.json
 *   2. data/matched-unit-photos/
 *   3. data/merged/Sierra_Estates_Units_With_Drive_Photos.csv
 *   4. data/owner-numbers-from-pics.csv & data/merged/owner-numbers-from-pics.csv
 *   5. data/owner-whatsapp-contacts.json
 *   6. data/imported_from_takeout/TXT/WhatsApp Chat with Owners  Units.txt
 *   7. data/outreach_contacted_units.csv & data/outreach_respondent_owners.csv
 *   8. data/scraped_sync_summary.json
 *
 * Outputs dry-run reports (JSON + CSVs) under data/reports/.
 * Strictly READ-ONLY on source files; NEVER uploads to Google Drive; NEVER uses LLMs.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..', '..');

const PICS_DIR = path.join(ROOT, 'data', 'phone-owner-pics');
const REPORT_DIR = path.join(ROOT, 'data', 'reports');

function normalizeEgyptPhone(raw) {
  if (!raw) return null;
  const digits = String(raw).replace(/\D/g, '');
  if (digits.length === 11 && digits.startsWith('01')) return `+2${digits}`;
  if (digits.length === 12 && digits.startsWith('201')) return `+${digits}`;
  if (digits.length === 10 && digits.startsWith('1')) return `+20${digits}`;
  if (digits.length >= 10) {
    const tail10 = digits.slice(-10);
    if (/^1[0125]\d{8}$/.test(tail10)) return `+20${tail10}`;
  }
  return null;
}

function extractPhonesFromText(text) {
  if (!text) return [];
  const found = new Set();
  const re = /(?:\+?20[\s-]?|0)1[0125](?:[\s-]?\d){8}/g;
  for (const m of String(text).matchAll(re)) {
    const norm = normalizeEgyptPhone(m[0]);
    if (norm) found.add(norm);
  }
  return [...found];
}

function extractUnitCodesFromText(text) {
  if (!text) return [];
  const found = new Set();
  const re = /\b(?:SE-[A-Z0-9-]{4,}|[A-Z]{2,5}-[A-Z0-9]{2,}-[A-Z0-9.-]{2,})\b/g;
  for (const m of String(text).matchAll(re)) {
    found.add(m[0].trim().toUpperCase());
  }
  return [...found];
}

function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  const clean = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (inQuotes) {
      if (ch === '"') {
        if (clean[i + 1] === '"') { field += '"'; i++; }
        else inQuotes = false;
      } else {
        field += ch;
      }
    } else {
      if (ch === '"') inQuotes = true;
      else if (ch === ',') { row.push(field); field = ''; }
      else if (ch === '\n' || ch === '\r') {
        if (ch === '\r' && clean[i + 1] === '\n') i++;
        row.push(field);
        if (row.some((c) => c.trim() !== '')) rows.push(row);
        row = [];
        field = '';
      } else {
        field += ch;
      }
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    if (row.some((c) => c.trim() !== '')) rows.push(row);
  }
  if (!rows.length) return [];
  const headers = rows[0].map((h) => h.trim());
  return rows.slice(1).map((r) => {
    const obj = {};
    headers.forEach((h, idx) => { obj[h] = (r[idx] ?? '').trim(); });
    return obj;
  });
}

function readCsvIfExists(relPath) {
  const full = path.join(ROOT, relPath);
  if (!fs.existsSync(full)) return [];
  return parseCsv(fs.readFileSync(full, 'utf8'));
}

function readJsonIfExists(relPath) {
  const full = path.join(ROOT, relPath);
  if (!fs.existsSync(full)) return null;
  return JSON.parse(fs.readFileSync(full, 'utf8'));
}

function csvEscape(v) {
  const s = String(v ?? '');
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function writeCsv(filePath, headers, rows) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const lines = [headers.map(csvEscape).join(',')];
  for (const r of rows) {
    lines.push(headers.map((h) => csvEscape(r[h])).join(','));
  }
  fs.writeFileSync(filePath, lines.join('\n') + '\n', 'utf8');
}

function parseWhatsAppChatMediaLinks(chatFilePath, filenameToLinks) {
  if (!fs.existsSync(chatFilePath)) return 0;
  const text = fs.readFileSync(chatFilePath, 'utf8');
  const lines = text.split(/\r?\n/);
  const chatName = path.basename(chatFilePath);
  const chatPhones = extractPhonesFromText(chatName);
  const msgHeaderRe = /^(\d{1,2}\/\d{1,2}\/\d{2,4}),\s*(\d{1,2}:\d{2}(?:\s*[AP]M)?)\s*-\s*([^:]+):\s*(.*)$/i;
  const imgRe = /\b((?:IMG|VID|Screenshot|PTT|AUD)[-_A-Za-z0-9().]+\.(?:jpg|jpeg|png|webp))\b/gi;

  let currentSender = '';
  let recentPhones = [...chatPhones];
  let recentCodes = [];
  let recentLineIdx = -100;
  let linksFound = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const hm = msgHeaderRe.exec(line);
    let body = line;
    if (hm) {
      currentSender = hm[3].trim();
      body = hm[4];
      const senderPhones = extractPhonesFromText(currentSender);
      const bodyPhones = extractPhonesFromText(body);
      const bodyCodes = extractUnitCodesFromText(body);
      if (senderPhones.length || bodyPhones.length) {
        recentPhones = [...new Set([...chatPhones, ...senderPhones, ...bodyPhones])];
        recentLineIdx = i;
      } else if (i - recentLineIdx > 8) {
        recentPhones = [...chatPhones];
      }
      if (bodyCodes.length) {
        recentCodes = bodyCodes;
        recentLineIdx = i;
      } else if (i - recentLineIdx > 8) {
        recentCodes = [];
      }
    } else {
      const bodyPhones = extractPhonesFromText(body);
      const bodyCodes = extractUnitCodesFromText(body);
      if (bodyPhones.length) {
        recentPhones = [...new Set([...recentPhones, ...bodyPhones])];
        recentLineIdx = i;
      }
      if (bodyCodes.length) {
        recentCodes = [...new Set([...recentCodes, ...bodyCodes])];
        recentLineIdx = i;
      }
    }

    for (const m of body.matchAll(imgRe)) {
      const fname = m[1].toLowerCase();
      if (!filenameToLinks.has(fname)) filenameToLinks.set(fname, []);
      filenameToLinks.get(fname).push({
        source: chatName,
        sender: currentSender,
        phones: [...recentPhones],
        codes: [...recentCodes],
      });
      linksFound++;
    }
  }
  return linksFound;
}

export function runDryRun() {
  // 1. Enumerate local phone-owner-pics
  const picFiles = fs.existsSync(PICS_DIR)
    ? fs.readdirSync(PICS_DIR).filter((f) => /\.(jpe?g|png|webp)$/i.test(f))
    : [];
  const picSetLower = new Map(picFiles.map((f) => [f.toLowerCase(), f]));

  // 2. Load King Master unit universe (local canonical files, zero guessing)
  const unitsByCode = new Map();
  const unitsByPhone = new Map();

  function registerUnit({ code, phone, compound, status, contactStatus, source, driveFolder }) {
    const cleanCode = String(code || '').trim().toUpperCase();
    if (!cleanCode) return;
    const normPhone = normalizeEgyptPhone(phone);
    const existing = unitsByCode.get(cleanCode) || {
      code: cleanCode,
      phones: new Set(),
      compound: '',
      status: '',
      contactStatus: '',
      driveFolder: '',
      sources: new Set(),
    };
    if (normPhone) existing.phones.add(normPhone);
    if (compound && !existing.compound) existing.compound = compound;
    if (status && !existing.status) existing.status = status;
    if (contactStatus && !existing.contactStatus) existing.contactStatus = contactStatus;
    if (driveFolder && !existing.driveFolder) existing.driveFolder = driveFolder;
    existing.sources.add(source);
    unitsByCode.set(cleanCode, existing);

    if (normPhone) {
      if (!unitsByPhone.has(normPhone)) unitsByPhone.set(normPhone, new Set());
      unitsByPhone.get(normPhone).add(cleanCode);
    }
  }

  // 2a. Sierra_Estates_Units_With_Drive_Photos.csv
  const driveCsvRows = readCsvIfExists('data/merged/Sierra_Estates_Units_With_Drive_Photos.csv');
  for (const r of driveCsvRows) {
    registerUnit({
      code: r.Unit_Code,
      phone: r.Contact_Phone,
      compound: r.Compound,
      status: r.System_Status,
      source: 'Sierra_Estates_Units_With_Drive_Photos.csv',
      driveFolder: r.Drive_Media_Folder,
    });
  }

  // 2b. consolidated-master-inventory.json
  const cmi = readJsonIfExists('apps/sierra-estates-realty/data/consolidated-master-inventory.json') || [];
  if (Array.isArray(cmi)) {
    for (const u of cmi) {
      registerUnit({
        code: u.sierraCode || u.code || u.id,
        phone: u.contact_info || u.ownerPhone || u.owner_phone,
        compound: u.compound || u.location,
        status: u.status,
        source: 'consolidated-master-inventory.json',
      });
    }
  }

  // 2c. outreach_contacted_units.csv & outreach_respondent_owners.csv
  const contactedRows = readCsvIfExists('data/outreach_contacted_units.csv');
  const respondentRows = readCsvIfExists('data/outreach_respondent_owners.csv');
  const kingMasterCodesBeforeOutreach = new Set(unitsByCode.keys());

  for (const r of contactedRows) {
    registerUnit({
      code: r.Code,
      phone: r.Phone,
      compound: r.Location,
      contactStatus: r.Status,
      source: 'outreach_contacted_units.csv',
    });
  }

  // 2d. owner-whatsapp-contacts.json (known direct owner phone set)
  const ownerContacts = readJsonIfExists('data/owner-whatsapp-contacts.json') || [];
  const ownerContactPhones = new Set();
  for (const c of Array.isArray(ownerContacts) ? ownerContacts : []) {
    const p = normalizeEgyptPhone(c.phone || c.id);
    if (p) ownerContactPhones.add(p);
  }

  // 3. Build exact filename -> link evidence map
  const filenameToLinks = new Map();
  function addLink(filename, link) {
    const key = path.basename(String(filename || '')).toLowerCase();
    if (!key) return;
    if (!filenameToLinks.has(key)) filenameToLinks.set(key, []);
    filenameToLinks.get(key).push(link);
  }

  // 3a. SIERRA_SORTED_MEDIA_INDEX.json
  const sortedIndex = readJsonIfExists('data/reports/SIERRA_SORTED_MEDIA_INDEX.json');
  if (sortedIndex && Array.isArray(sortedIndex.matched)) {
    for (const item of sortedIndex.matched) {
      const phones = [
        ...(Array.isArray(item.matchedPhones) ? item.matchedPhones.map(normalizeEgyptPhone) : []),
        ...extractPhonesFromText(item.matchedChat),
        ...extractPhonesFromText(item.matchedSnippet),
      ].filter(Boolean);
      const codes = extractUnitCodesFromText(item.matchedSnippet);
      addLink(item.filename, {
        source: 'SIERRA_SORTED_MEDIA_INDEX.json',
        phones: [...new Set(phones)],
        codes,
      });
    }
  }

  // 3b. owner-numbers-from-pics.csv & merged/owner-numbers-from-pics.csv
  for (const rel of ['data/owner-numbers-from-pics.csv', 'data/merged/owner-numbers-from-pics.csv']) {
    for (const r of readCsvIfExists(rel)) {
      const p = normalizeEgyptPhone(r.Phone_E164 || r.Phone);
      const codes = extractUnitCodesFromText(r.OCR_Snippet);
      if (r.Source_Image && (p || codes.length)) {
        addLink(r.Source_Image, {
          source: path.basename(rel),
          phones: p ? [p] : [],
          codes,
        });
      }
    }
  }

  // 3c. data/matched-unit-photos/ chat exports (walk recursively; some exports are dirs named *.txt)
  const matchedPhotosDir = path.join(ROOT, 'data', 'matched-unit-photos');
  let matchedChatRefs = 0;
  function walkMatchedPhotos(dirPath, inheritedPhones = []) {
    if (!fs.existsSync(dirPath)) return;
    const dirPhones = [...new Set([...inheritedPhones, ...extractPhonesFromText(path.basename(dirPath))])];
    for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
      const full = path.join(dirPath, entry.name);
      if (entry.isDirectory()) {
        walkMatchedPhotos(full, dirPhones);
      } else if (entry.isFile() && /\.txt$/i.test(entry.name)) {
        matchedChatRefs += parseWhatsAppChatMediaLinks(full, filenameToLinks);
      } else if (entry.isFile() && /\.(jpe?g|png|webp)$/i.test(entry.name) && dirPhones.length) {
        addLink(entry.name, {
          source: `matched-unit-photos/${path.basename(dirPath)}`,
          phones: dirPhones,
          codes: extractUnitCodesFromText(dirPath),
        });
        matchedChatRefs++;
      }
    }
  }
  walkMatchedPhotos(matchedPhotosDir);

  // 3d. WhatsApp Chat with Owners  Units.txt
  const ownersChatPath = path.join(ROOT, 'data', 'imported_from_takeout', 'TXT', 'WhatsApp Chat with Owners  Units.txt');
  const ownersChatRefs = parseWhatsAppChatMediaLinks(ownersChatPath, filenameToLinks);

  // 3e. scraped_sync_summary.json (read for audit telemetry only)
  const scrapedSummary = readJsonIfExists('data/scraped_sync_summary.json');

  // 4. Resolve each local pic strictly with ZERO guessing
  const exactMatches = [];
  const ambiguousMatches = [];
  const linkedPhoneNoUnit = [];
  let unmatchedCount = 0;

  for (const [lowerName, realName] of picSetLower.entries()) {
    const links = filenameToLinks.get(lowerName);
    if (!links || !links.length) {
      unmatchedCount++;
      continue;
    }

    // Priority 1: Exact unit code present in evidence AND exists in King Master universe
    const directCodes = [...new Set(links.flatMap((l) => l.codes).filter((c) => unitsByCode.has(c)))];
    if (directCodes.length === 1) {
      const code = directCodes[0];
      exactMatches.push({
        filename: realName,
        unit_code: code,
        match_method: 'exact_unit_code',
        owner_phone_last4: [...unitsByCode.get(code).phones][0]?.slice(-4) || '',
        compound: unitsByCode.get(code).compound,
        evidence_sources: [...new Set(links.map((l) => l.source))].join(';'),
      });
      continue;
    }

    // Priority 2: Exact phone in evidence -> maps uniquely to ONE unit code
    const phones = [...new Set(links.flatMap((l) => l.phones).filter(Boolean))];
    const candidateCodes = [...new Set(phones.flatMap((p) => [...(unitsByPhone.get(p) || [])]))];
    if (candidateCodes.length === 1) {
      const code = candidateCodes[0];
      exactMatches.push({
        filename: realName,
        unit_code: code,
        match_method: 'exact_unique_owner_phone',
        owner_phone_last4: phones[0]?.slice(-4) || '',
        compound: unitsByCode.get(code).compound,
        evidence_sources: [...new Set(links.map((l) => l.source))].join(';'),
      });
    } else if (candidateCodes.length > 1) {
      ambiguousMatches.push({
        filename: realName,
        candidate_unit_codes: candidateCodes.join(';'),
        owner_phone_last4: phones[0]?.slice(-4) || '',
        evidence_sources: [...new Set(links.map((l) => l.source))].join(';'),
      });
    } else if (phones.length > 0) {
      linkedPhoneNoUnit.push({
        filename: realName,
        owner_phone_last4: phones[0]?.slice(-4) || '',
        is_known_owner_contact: phones.some((p) => ownerContactPhones.has(p)),
        evidence_sources: [...new Set(links.map((l) => l.source))].join(';'),
      });
    } else {
      unmatchedCount++;
    }
  }

  // 5. Missing feedback rows from outreach CSVs not yet reflected in King Master
  const missingFeedbackRows = [];
  for (const r of contactedRows) {
    const code = String(r.Code || '').trim().toUpperCase();
    const inKingMaster = kingMasterCodesBeforeOutreach.has(code);
    if (!inKingMaster) {
      missingFeedbackRows.push({
        source_csv: 'outreach_contacted_units.csv',
        unit_code: code,
        owner_name: r.Name || '',
        phone_last4: normalizeEgyptPhone(r.Phone)?.slice(-4) || '',
        compound: r.Location || '',
        status_or_reply: r.Status || '',
        timestamp: r.ContactDate || '',
        reason: 'unit_code_not_in_local_king_master_snapshot',
      });
    }
  }
  for (const r of respondentRows) {
    const code = String(r.Code || '').trim().toUpperCase();
    const inKingMaster = code && code !== 'DM-INBOUND' && kingMasterCodesBeforeOutreach.has(code);
    if (!inKingMaster) {
      missingFeedbackRows.push({
        source_csv: 'outreach_respondent_owners.csv',
        unit_code: code || 'DM-INBOUND',
        owner_name: r.OwnerName || '',
        phone_last4: normalizeEgyptPhone(r.Phone)?.slice(-4) || '',
        compound: r.Compound || '',
        status_or_reply: `${r.Category || ''} / ${r.ReplyLabel || ''}`.trim(),
        timestamp: r.ReplyTime || '',
        reason: code === 'DM-INBOUND' ? 'unlinked_dm_inbound_reply' : 'respondent_unit_not_in_local_king_master_snapshot',
      });
    }
  }

  const matchedUnitsSet = new Set(exactMatches.map((m) => m.unit_code));
  const report = {
    generatedAt: new Date().toISOString(),
    dryRun: true,
    driveUploadsPerformed: 0,
    totals: {
      totalLocalOwnerPics: picFiles.length,
      exactMatchedPics: exactMatches.length,
      exactMatchedUniqueUnits: matchedUnitsSet.size,
      ambiguousMultiUnitPics: ambiguousMatches.length,
      linkedPhoneNoKingMasterUnitPics: linkedPhoneNoUnit.length,
      unmatchedPics: unmatchedCount,
      missingFeedbackRowsCount: missingFeedbackRows.length,
      outreachContactedRows: contactedRows.length,
      outreachRespondentRows: respondentRows.length,
    },
    sourcesIndexed: {
      sierraSortedMediaIndexMatched: sortedIndex?.matched?.length || 0,
      matchedUnitPhotosChatRefs: matchedChatRefs,
      ownersUnitsTakeoutChatRefs: ownersChatRefs,
      drivePhotosCsvRows: driveCsvRows.length,
      consolidatedMasterUnits: Array.isArray(cmi) ? cmi.length : 0,
      ownerWhatsappContacts: ownerContactPhones.size,
      scrapedSyncSummaryHarvested: scrapedSummary?.uniqueHarvestedUnits || 0,
    },
    exactMatches,
    ambiguousMatches,
    linkedPhoneNoUnit: linkedPhoneNoUnit.slice(0, 100),
    missingFeedbackSample: missingFeedbackRows.slice(0, 100),
  };

  fs.mkdirSync(REPORT_DIR, { recursive: true });
  const jsonPath = path.join(REPORT_DIR, 'owner-media-dry-run-report.json');
  const matchedCsvPath = path.join(REPORT_DIR, 'owner-media-dry-run-matched.csv');
  const feedbackCsvPath = path.join(REPORT_DIR, 'owner-media-dry-run-missing-feedback.csv');

  fs.writeFileSync(jsonPath, JSON.stringify(report, null, 2), 'utf8');
  writeCsv(
    matchedCsvPath,
    ['filename', 'unit_code', 'match_method', 'owner_phone_last4', 'compound', 'evidence_sources'],
    exactMatches,
  );
  writeCsv(
    feedbackCsvPath,
    ['source_csv', 'unit_code', 'owner_name', 'phone_last4', 'compound', 'status_or_reply', 'timestamp', 'reason'],
    missingFeedbackRows,
  );

  return { report, jsonPath, matchedCsvPath, feedbackCsvPath };
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  const { report, jsonPath, matchedCsvPath, feedbackCsvPath } = runDryRun();
  console.log(JSON.stringify({
    totals: report.totals,
    sourcesIndexed: report.sourcesIndexed,
    outputs: { jsonPath, matchedCsvPath, feedbackCsvPath },
  }, null, 2));
}
