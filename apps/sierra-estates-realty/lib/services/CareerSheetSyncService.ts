/**
 * CareerSheetSyncService — Real-time synchronization for Career & Employee Applications.
 *
 * Connects:
 *   - Google Sheets (Tab: `Career_Applications` / `Employees_Hiring`)
 *   - Supabase PostgreSQL (`public.career_applications`, `public.applicants` view)
 *   - Admin Intelligence OS (`/admin` -> Requests & Recruitment Online Spreadsheets)
 *   - Local JSON mirror (`data/online-sheet-careers.json`)
 */

import fs from 'fs';
import path from 'path';
import { listRecords } from '@sierra-estates/db';
import { logger } from '@/lib/logger';

/**
 * One line that says what an Apps Script failure actually was.
 *
 * A 403 is Google refusing the web app, not the script rejecting a payload: the
 * script's own bad-secret path answers HTTP 200 with {"error":"Unauthorized"},
 * so a 403 means the deployment's access setting changed, its authorisation was
 * revoked, or the URL no longer points at a live deployment.
 */
export function describeAppsScriptFailure(status: number, body: string): string {
  const text = (body || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 200);
  if (status === 403) {
    return `web app refused the request (deployment access or authorisation, not a payload problem)${text ? ` — ${text}` : ''}`;
  }
  if (status === 401) return `web app requires sign-in${text ? ` — ${text}` : ''}`;
  if (status === 404) return `no deployment at that URL${text ? ` — ${text}` : ''}`;
  return text || 'no response body';
}

export interface CareerSheetRow {
  id: string;
  role: 'sales' | 'admin' | string;
  fullName: string;
  phone: string;
  email: string;
  position: string;
  experience: string;
  hasVehicle: boolean;
  biggestAchievements?: string;
  expectedSalary?: string;
  realEstateKnowledge?: string;
  availability?: string;
  cvUrl?: string;
  notes?: string;
  status: 'new' | 'pending_review' | 'reviewed' | 'interview_scheduled' | 'hired' | 'rejected';
  createdAt: string;
  source: string;
}

export interface CareerSyncResult {
  ok: boolean;
  /** Which writer did the work: the Sheets v4 service account, the legacy Apps Script bridge, or none. */
  provider: 'sheets_v4' | 'apps_script' | 'disabled';
  /** Sheet tab the row belongs to (also exposed as `sheet` for older callers). */
  tab: string;
  sheet?: string;
  row?: number;
  /** true when an existing App_ID row was rewritten instead of appended. */
  updated?: boolean;
  spreadsheetId?: string;
  error?: string;
}

function resolveCareersDataFile(): string {
  const cwd = process.cwd();
  const candidate = path.resolve(cwd, 'data', 'online-sheet-careers.json');
  const dir = path.dirname(candidate);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  return candidate;
}

export function loadLocalCareersMirror(): CareerSheetRow[] {
  try {
    const file = resolveCareersDataFile();
    if (fs.existsSync(file)) {
      const content = fs.readFileSync(file, 'utf8');
      return JSON.parse(content || '[]');
    }
  } catch (err) {
    logger.warn('[CAREER_SHEET] Error reading local careers mirror:', err);
  }
  return [];
}

export function saveLocalCareersMirror(rows: CareerSheetRow[]): void {
  try {
    const file = resolveCareersDataFile();
    fs.writeFileSync(file, JSON.stringify(rows, null, 2), 'utf8');
  } catch (err) {
    logger.warn('[CAREER_SHEET] Error saving local careers mirror:', err);
  }
}

/**
 * Write one candidate application to the `Careers_Applicants` tab.
 *
 * Same contract as syncRequestToSheet: Sheets v4 (service account) first and
 * upserted by App_ID, the legacy Apps Script bridge only when v4 is not
 * configured, and an honest ok:false with the missing environment when neither
 * is available. Every attempt is recorded in the activity journal so the admin
 * can show the last real write and the last real error.
 */
export async function syncCareerToSheet(
  careerData: Partial<CareerSheetRow> & { fullName: string; phone: string; position: string },
  timeoutMs = 30_000
): Promise<CareerSyncResult> {
  const now = new Date().toISOString();
  const id = careerData.id || `CAR-${Date.now().toString(36).toUpperCase()}`;

  const fullRow: CareerSheetRow = {
    id,
    role: careerData.role || 'sales',
    fullName: careerData.fullName,
    phone: careerData.phone,
    email: careerData.email || '',
    position: careerData.position,
    experience: careerData.experience || '0',
    hasVehicle: Boolean(careerData.hasVehicle),
    biggestAchievements: careerData.biggestAchievements || '',
    expectedSalary: careerData.expectedSalary || '',
    realEstateKnowledge: careerData.realEstateKnowledge || '',
    availability: careerData.availability || 'Immediately',
    cvUrl: careerData.cvUrl || '',
    notes: careerData.notes || '',
    status: careerData.status || 'pending_review',
    createdAt: careerData.createdAt || now,
    source: careerData.source || 'careers_page',
  };

  // Local JSON mirror: dev convenience only (no writable fs on Workers).
  try {
    const existingRows = loadLocalCareersMirror();
    const index = existingRows.findIndex((r) => r.id === fullRow.id);
    if (index >= 0) {
      existingRows[index] = { ...existingRows[index], ...fullRow };
    } else {
      existingRows.unshift(fullRow);
    }
    saveLocalCareersMirror(existingRows);
  } catch {
    /* mirror only */
  }

  const { isSheetSyncConfigured, recordSheetSyncAttempt } = await import(
    '@/lib/server/sheet-sync-status'
  );

  let result: CareerSyncResult;
  if (isSheetSyncConfigured()) {
    result = await writeCareerViaSheetsV4(fullRow);
  } else {
    const url = process.env.SHEETS_WEBAPP_URL || process.env.WF_SHEET_WRITE_URL;
    result = url
      ? await writeCareerViaAppsScript(url, fullRow, timeoutMs)
      : {
          ok: false,
          provider: 'disabled',
          tab: 'Careers_Applicants',
          sheet: 'Careers_Applicants',
          // The sheet is an OPTIONAL export, off by default: a request that
          // does not reach a sheet has not failed, it lives in the admin.
          error: 'sheet_export_disabled',
        };
  }

  if (result.provider !== 'disabled') {
    await recordSheetSyncAttempt({
      lane: 'careers_applicants',
      ok: result.ok,
      provider: result.provider,
      requestId: fullRow.id,
      rowNumber: result.row,
      updated: result.updated,
      error: result.error,
    });
  }

  return result;
}

/** Canonical column values for one Careers_Applicants row. */
function careerSheetValues(row: CareerSheetRow): Record<string, string | number> {
  return {
    App_ID: row.id,
    Timestamp: row.createdAt,
    Full_Name: row.fullName,
    Phone: row.phone,
    Email: row.email || '',
    Role: row.role,
    Work_Mode: row.availability || '',
    Experience_Yrs: row.experience || '',
    Current_Brokerage: row.biggestAchievements || '',
    CV_Link: row.cvUrl || '',
    Scorecard_Rating: row.expectedSalary || '',
    Stage: row.status,
    Notes: row.notes || '',
  };
}

async function writeCareerViaSheetsV4(row: CareerSheetRow): Promise<CareerSyncResult> {
  const { upsertManagedRow, resolveSpreadsheetId, SHEET_HEADERS, SHEET_TABS } = await import(
    '@/lib/services/GoogleSheetsV4Service'
  );
  const tab = SHEET_TABS.careersApplicants;
  const res = await upsertManagedRow({
    tab,
    headers: SHEET_HEADERS.careersApplicants,
    keyColumn: 'App_ID',
    keyValue: row.id,
    values: careerSheetValues(row),
  });
  return {
    ok: res.ok,
    provider: 'sheets_v4',
    tab,
    sheet: tab,
    row: res.rowNumber,
    updated: res.updated,
    spreadsheetId: resolveSpreadsheetId() || undefined,
    error: res.error,
  };
}

async function writeCareerViaAppsScript(
  url: string,
  row: CareerSheetRow,
  timeoutMs: number
): Promise<CareerSyncResult> {
  const secret =
    process.env.SIERRA_SECRET_KEY ||
    process.env.SHEETS_WEBAPP_SECRET ||
    process.env.WF_SHEET_WRITE_SECRET ||
    '';
  const payload = {
    action: 'career_submission',
    secret,
    tab: 'Career_Applications',
    application: row,
  };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(payload),
      redirect: 'follow',
      signal: controller.signal,
    });
    // Read the body BEFORE deciding: a 403 from Apps Script is Google's own
    // access control and its body says which kind ("You need access", a sign-in
    // page, or a script error). Without the body the failure reads as an opaque
    // status code, which is how a broken deployment went unnoticed for six days.
    const text = await res.text();
    if (!res.ok) {
      throw new Error(`Apps Script responded HTTP ${res.status}: ${describeAppsScriptFailure(res.status, text)}`);
    }
    let json: any = {};
    try {
      json = JSON.parse(text);
    } catch {
      json = { ok: true, raw: text };
    }
    if (json?.ok === false) throw new Error(String(json.error || 'Apps Script rejected the write'));
    return {
      ok: true,
      provider: 'apps_script',
      tab: 'Career_Applications',
      sheet: json?.sheet || 'Career_Applications',
      row: typeof json?.row === 'number' ? json.row : undefined,
    };
  } catch (err: any) {
    logger.warn('[CAREER_SHEET] Apps Script dispatch failed:', err?.message ?? err);
    return {
      ok: false,
      provider: 'apps_script',
      tab: 'Career_Applications',
      sheet: 'Career_Applications',
      error: err?.message ?? 'Apps Script dispatch failed',
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Retrieve all unified career & employee applications:
 * Combines Supabase `career_applications` with local spreadsheet mirror.
 */
export async function getCareersSpreadsheetRows(): Promise<CareerSheetRow[]> {
  const mergedMap = new Map<string, CareerSheetRow>();

  // 1. Seed from local JSON mirror
  const localRows = loadLocalCareersMirror();
  for (const r of localRows) {
    mergedMap.set(r.id, r);
  }

  // 2. Load from Supabase `career_applications`
  try {
    const records = await listRecords<Record<string, any>>('career_applications', {
      orderBy: { column: 'createdAt', ascending: false },
      limit: 300,
    });

    for (const rec of records) {
      const id = rec.id || `CAR-${rec.phone}`;
      const existing = mergedMap.get(id);

      const row: CareerSheetRow = {
        id,
        role: rec.role || (rec.position?.toLowerCase().includes('admin') ? 'admin' : 'sales'),
        fullName: rec.name || rec.fullName || 'Candidate',
        phone: rec.phone || '',
        email: rec.email || '',
        position: rec.position || 'Real Estate Consultant',
        experience: rec.experience || '0',
        hasVehicle: Boolean(rec.has_vehicle ?? rec.hasVehicle),
        biggestAchievements: rec.biggest_achievements || rec.biggestAchievements || '',
        expectedSalary: rec.expected_salary || rec.expectedSalary || '',
        realEstateKnowledge: rec.real_estate_knowledge || rec.realEstateKnowledge || '',
        availability: rec.availability || 'Immediately',
        cvUrl: rec.cv_url || rec.cvUrl || '',
        notes: rec.message || rec.notes || '',
        status: (rec.status as any) || 'pending_review',
        createdAt: rec.created_at || rec.createdAt || new Date().toISOString(),
        source: rec.source || 'careers_page',
      };

      mergedMap.set(id, { ...row, ...(existing || {}) });
    }
  } catch (err) {
    logger.warn('[CAREER_SHEET] Supabase read fallback warning:', err);
  }

  return Array.from(mergedMap.values()).sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
  );
}
