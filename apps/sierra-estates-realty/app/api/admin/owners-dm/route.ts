import { NextRequest, NextResponse } from 'next/server';
import { verifyRequest, unauthorizedResponse } from '@/lib/server/auth-guard';
import { getRecord, listRecords, upsertRecord } from '@sierra-estates/db';
import { appendSheetRow, ensureSheetTab, updateSheetRowByKey } from '@/lib/services/GoogleSheetsV4Service';
import { logger } from '@/lib/logger';
import { recordActivity } from '@/lib/server/activity-journal';

/**
 * OWNERS DM MIRROR API
 *
 * GET  /api/admin/owners-dm   — owners mirror status + owner list (no secrets).
 * POST /api/admin/owners-dm   — apply an Owners-DM-scan report
 *                              (scripts/ops/owners-dm-scan.mjs output).
 *
 * The scanner is READ-ONLY; THIS route is the single audited write path that
 * mirrors the scan results into Supabase (`owners` keyed by primary_mobile)
 * and Google Sheets (Master_Inventory row updates + "Owners Master" appends).
 *
 * Auth mirrors /api/sync/airtable: Supabase-authenticated admins, or
 * service/cron callers presenting the X-SBR-SECRET-KEY header.
 */

/** Egyptian mobile in E164 (+201[0125]XXXXXXXX). */
const E164_EG = /^\+201[0125]\d{8}$/;
const MAX_PLAN_ENTRIES = 500;

/** Canonical Master_Inventory layout (mirrors AddListingPipeline). */
const MASTER_INVENTORY_HEADERS = [
  'Unit_Code', 'Date_Added', 'Last_Action_Timestamp', 'Deal_Type', 'Canonical_Compound',
  'Unit_Type', 'Area_SQM', 'Bedrooms', 'Bathrooms', 'Floor', 'Furnishing', 'Finishing',
  'Price_EGP', 'AI_Fair_Price_Benchmark', 'Is_Featured_Gem', 'Owner_Name_Internal',
  'Owner_Mobile_Internal', 'Contact_Status', 'Listing_Status', 'Sourced_By_Agent',
  'Verified_By_Employee', 'Media_Links', 'Notes',
] as const;

/** Canonical Owners Master layout (the consolidation target for owner tabs). */
const OWNERS_MASTER_HEADERS = [
  'Owner_Phone', 'Owner_Name', 'Source_Chat', 'Last_DM_Date', 'Status', 'Unit_Hint', 'Notes',
] as const;

interface DmUpdateEntry {
  owner_phone?: unknown;
  owner_name?: unknown;
  source_chat?: unknown;
  matched_units?: unknown;
  sheet_row_update?: {
    tab?: unknown;
    key_column?: unknown;
    row_keys?: unknown;
    columns?: unknown;
  };
}

interface DmNewOwnerEntry {
  owner_phone?: unknown;
  owner_name?: unknown;
  source_chat?: unknown;
  sheet_row_append?: {
    tab?: unknown;
    values?: unknown;
  };
}

/** Fails closed: any lookup error denies rather than admits. */
async function isAdmin(uid: string): Promise<boolean> {
  try {
    const profile = await getRecord<{ role?: string }>('profiles', uid);
    return profile?.role === 'admin';
  } catch (error) {
    logger.error('[OWNERS_DM_AUTH_ERROR] Role check failed:', error);
    return false;
  }
}

export async function GET(request: NextRequest) {
  const auth = await verifyRequest(request);
  if (!auth.authenticated) return unauthorizedResponse();
  if (auth.method === 'supabase' && !(await isAdmin(auth.uid!))) {
    return unauthorizedResponse('Admin privileges required');
  }

  const owners = await listRecords<{ id: string; owner_name: string; primary_mobile: string; last_sync_at?: string }>(
    'owners',
    { limit: 500 },
  ).catch(() => []);

  return NextResponse.json({
    ok: true,
    ownersCount: owners.length,
    owners: owners.map((o) => ({
      id: o.id,
      name: o.owner_name,
      phone: o.primary_mobile,
      lastSyncAt: o.last_sync_at ?? null,
    })),
  });
}

export async function POST(request: NextRequest) {
  const auth = await verifyRequest(request);
  if (!auth.authenticated) return unauthorizedResponse();
  if (auth.method === 'supabase' && !(await isAdmin(auth.uid!))) {
    return unauthorizedResponse('Admin privileges required');
  }

  let body: { report?: unknown; plan?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ ok: false, error: 'Invalid JSON body' }, { status: 400 });
  }

  // Accept either the whole report ({ plan: {...} }) or the bare plan.
  const plan = (body?.plan ?? (body?.report as { plan?: unknown } | undefined)?.plan) as
    | { updates?: DmUpdateEntry[]; newOwners?: DmNewOwnerEntry[] }
    | undefined;
  if (!plan || typeof plan !== 'object') {
    return NextResponse.json({ ok: false, error: 'Missing report plan' }, { status: 400 });
  }

  const updates = Array.isArray(plan.updates) ? plan.updates : [];
  const newOwners = Array.isArray(plan.newOwners) ? plan.newOwners : [];
  if (updates.length + newOwners.length === 0) {
    return NextResponse.json({ ok: false, error: 'Empty plan — nothing to apply' }, { status: 400 });
  }
  if (updates.length + newOwners.length > MAX_PLAN_ENTRIES) {
    return NextResponse.json(
      { ok: false, error: `Plan exceeds ${MAX_PLAN_ENTRIES} entries — split the report` },
      { status: 400 },
    );
  }

  const results = {
    ownersUpserted: 0,
    sheetRowsUpdated: 0,
    sheetRowsAppended: 0,
    errors: [] as string[],
  };

  // ── 1. New owners → Supabase `owners` (upsert on primary_mobile) ──────
  for (const entry of newOwners) {
    const phone = typeof entry.owner_phone === 'string' ? entry.owner_phone.trim() : '';
    const name = typeof entry.owner_name === 'string' && entry.owner_name.trim() ? entry.owner_name.trim() : null;
    if (!E164_EG.test(phone)) {
      results.errors.push(`new_owner skipped: invalid phone "${phone || '(none)'}"`);
      continue;
    }
    try {
      await upsertRecord(
        'owners',
        {
          owner_name: name ?? `مالك ${phone.slice(-4)}`,
          primary_mobile: phone,
          last_sync_at: new Date().toISOString(),
        },
        'primary_mobile',
      );
      results.ownersUpserted++;
    } catch (error) {
      results.errors.push(`owners upsert ${phone}: ${(error as Error).message}`);
    }
  }

  // ── 2. Matched owners → refresh last_sync_at ───────────────────────────
  for (const entry of updates) {
    const phone = typeof entry.owner_phone === 'string' ? entry.owner_phone.trim() : '';
    if (!E164_EG.test(phone)) continue;
    try {
      await upsertRecord(
        'owners',
        {
          owner_name:
            typeof entry.owner_name === 'string' && entry.owner_name.trim() ? entry.owner_name.trim() : undefined,
          primary_mobile: phone,
          last_sync_at: new Date().toISOString(),
        },
        'primary_mobile',
      );
      results.ownersUpserted++;
    } catch (error) {
      results.errors.push(`owners refresh ${phone}: ${(error as Error).message}`);
    }
  }

  // ── 3. Sheets: Master_Inventory status updates (row per unit code) ────
  for (const entry of updates) {
    const sheet = entry.sheet_row_update;
    if (!sheet || typeof sheet !== 'object') continue;
    if (sheet.tab !== 'Master_Inventory' || sheet.key_column !== 'Unit_Code') {
      results.errors.push('sheet update skipped: only Master_Inventory/Unit_Code is accepted');
      continue;
    }
    const columns = (sheet.columns ?? {}) as Record<string, unknown>;
    const safeColumns: Record<string, string> = {};
    for (const key of ['Contact_Status', 'Listing_Status']) {
      if (typeof columns[key] === 'string') safeColumns[key] = (columns[key] as string).slice(0, 120);
    }
    const rowKeys = Array.isArray(sheet.row_keys) ? sheet.row_keys.filter((k): k is string => typeof k === 'string') : [];
    if (!rowKeys.length || !Object.keys(safeColumns).length) continue;
    for (const rowKey of rowKeys.slice(0, 50)) {
      try {
        const res = await updateSheetRowByKey({
          tab: 'Master_Inventory',
          headers: MASTER_INVENTORY_HEADERS,
          keyColumn: 'Unit_Code',
          keyValue: rowKey,
          updates: safeColumns,
        });
        if (res?.ok) results.sheetRowsUpdated++;
        else results.errors.push(`sheet update ${rowKey}: ${res?.error ?? 'row not found'}`);
      } catch (error) {
        results.errors.push(`sheet update ${rowKey}: ${(error as Error).message}`);
      }
    }
  }

  // ── 4. Sheets: Owners Master appends (new owners) ──────────────────────
  for (const entry of newOwners) {
    const append = entry.sheet_row_append;
    if (!append || typeof append !== 'object' || append.tab !== 'Owners Master') continue;
    const values = (append.values ?? {}) as Record<string, unknown>;
    const row = OWNERS_MASTER_HEADERS.map((h) =>
      typeof values[h] === 'string' ? (values[h] as string).slice(0, 300) : '',
    );
    try {
      const ensured = await ensureSheetTab({ tab: 'Owners Master', headers: OWNERS_MASTER_HEADERS });
      if (!ensured.ok) {
        results.errors.push(`Owners Master ensure: ${ensured.error ?? 'failed'}`);
        continue;
      }
      const res = await appendSheetRow('Owners Master', row);
      if (res?.ok) results.sheetRowsAppended++;
      else results.errors.push(`Owners Master append: ${res?.error ?? 'failed'}`);
    } catch (error) {
      results.errors.push(`Owners Master append: ${(error as Error).message}`);
    }
  }

  await recordActivity({
    kind: 'inventory',
    channel: 'sheet',
    actor: 'owners-dm',
    entity: 'owners',
    summary: `Owners-DM report applied: ${results.ownersUpserted} owners upserted, ${results.sheetRowsUpdated} sheet rows updated, ${results.sheetRowsAppended} appended, ${results.errors.length} errors`,
    details: {
      ownersUpserted: results.ownersUpserted,
      sheetRowsUpdated: results.sheetRowsUpdated,
      sheetRowsAppended: results.sheetRowsAppended,
      errorCount: results.errors.length,
    },
    source: 'api/admin/owners-dm',
  });

  return NextResponse.json({
    ok: results.errors.length === 0,
    applied: {
      ownersUpserted: results.ownersUpserted,
      sheetRowsUpdated: results.sheetRowsUpdated,
      sheetRowsAppended: results.sheetRowsAppended,
    },
    errorCount: results.errors.length,
    errors: results.errors.slice(0, 20),
    timestamp: new Date().toISOString(),
  });
}
