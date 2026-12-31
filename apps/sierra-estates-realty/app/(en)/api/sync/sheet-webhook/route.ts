import { NextRequest, NextResponse } from 'next/server';
import { revalidatePath, revalidateTag } from 'next/cache';
import { bustInventoryCache } from '@/app/(en)/api/inventory/route';
import {
  buildSheetWebhookPatch,
  type SheetWriteBackRow,
  type ExistingWebhookListingRow,
} from '@/lib/services/OwnerOutreachService';
import { logger } from '@/lib/logger';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Sierra Estates Owner Outreach Sheet Write-Back Endpoint
 *
 * Mirrors the Google Apps Script doGet/doPost contract from
 * scripts/GoogleAppsScript_SierraEstates_Unified_Engine.gs and busts
 * live Cloudflare / Next.js inventory caches so Map, Public Site, and Admin
 * reflect every sheet/outreach/harvester update immediately.
 */

type ExistingListingRow = ExistingWebhookListingRow;

function buildPhoneVariants(rawPhone: string): string[] {
  const digits = rawPhone.replace(/\D/g, '');
  if (!digits) return [];
  const variants = new Set<string>([digits, `+${digits}`]);
  if (digits.startsWith('20') && digits.length >= 12) {
    const local = digits.slice(2);
    variants.add(local);
    variants.add(`0${local}`);
    variants.add(`+20${local}`);
  } else if (digits.startsWith('0') && digits.length === 11) {
    const bare = digits.slice(1);
    variants.add(bare);
    variants.add(`20${bare}`);
    variants.add(`+20${bare}`);
  } else if (digits.length === 10 && digits.startsWith('1')) {
    variants.add(`0${digits}`);
    variants.add(`20${digits}`);
    variants.add(`+20${digits}`);
  }
  return Array.from(variants);
}

/**
 * GET /api/sync/sheet-webhook
 * Health check — mirrors Apps Script doGet shape.
 */
export async function GET() {
  return NextResponse.json({
    ok: true,
    service: 'sierra-sheet-writeback',
    column: 'تاريخ اخر تواصل',
    timestamp: new Date().toISOString(),
  });
}

/**
 * POST /api/sync/sheet-webhook
 * Accepts Google Apps Script / runner outreach & availability write-back payloads.
 */
export async function POST(req: NextRequest) {
  try {
    const body = (await req.json().catch(() => ({}))) as {
      secret?: string;
      action?: string;
      rows?: SheetWriteBackRow[];
    };

    const expectedSecret = process.env.SIERRA_SECRET_KEY?.trim() || '';
    if (!expectedSecret) {
      return NextResponse.json(
        { ok: false, error: 'service configuration error: SIERRA_SECRET_KEY not set' },
        { status: 503 },
      );
    }
    if (!body.secret || body.secret !== expectedSecret) {
      return NextResponse.json({ ok: false, error: 'unauthorized' }, { status: 401 });
    }

    const action = String(body.action || 'writeback').trim();
    const isFullUpsert = action === 'full_inventory_upsert';
    const rows: SheetWriteBackRow[] = Array.isArray(body.rows) ? body.rows : [];

    if (rows.length === 0) {
      return NextResponse.json({ ok: true, action, updated: 0, inserted: 0, message: 'No rows to update' });
    }

    // Lazy-import Supabase with service role for writes
    const { createClient } = await import('@supabase/supabase-js');
    const sbUrl = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || '';
    const sbKey = process.env.SUPABASE_SERVICE_ROLE_KEY || '';

    if (!sbUrl || !sbKey) {
      logger.error('[sheet-webhook] Missing Supabase env vars');
      return NextResponse.json({ ok: false, error: 'Server configuration error' }, { status: 500 });
    }

    const supabase = createClient(sbUrl, sbKey);
    const today = new Date().toLocaleDateString('en-GB', { timeZone: 'Africa/Cairo' }); // dd/MM/yyyy

    let updatedCount = 0;
    let insertedCount = 0;
    let publishBlockedCount = 0;
    const errors: string[] = [];

    for (const item of rows) {
      const code = String(item.unitCode || item.code || item['Unit Code'] || '').trim();
      const rawPhone = String(item.phone || item.mobile || item.ownerPhone || item.Owner_Phone || '');
      const variants = buildPhoneVariants(rawPhone);
      if (!code && variants.length === 0) continue;

      let matchedRows: ExistingListingRow[] = [];

      if (code) {
        const { data, error } = await supabase
          .from('listings')
          .select('id,compound,area_sqm,bedrooms,price,deal_type,raw_data,automation')
          .or(`code.eq.${code},unit_code.eq.${code},se_code.eq.${code}`)
          .limit(5);
        if (error) {
          errors.push(`code ${code}: ${error.message}`);
        } else if (data && data.length > 0) {
          matchedRows = data as ExistingListingRow[];
        }
      }

      if (matchedRows.length === 0 && variants.length > 0 && !isFullUpsert) {
        for (const v of variants) {
          const { data, error } = await supabase
            .from('listings')
            .select('id,compound,area_sqm,bedrooms,price,deal_type,raw_data,automation')
            .eq('owner_phone', v)
            .limit(10);

          if (error) {
            errors.push(`phone lookup: ${error.message}`);
            break;
          }
          if (data && data.length > 0) {
            matchedRows = data as ExistingListingRow[];
            break;
          }
        }
      }

      const nowIso = new Date().toISOString();

      if (matchedRows.length === 0) {
        if (isFullUpsert && code) {
          const { patch, publishGate } = buildSheetWebhookPatch(item, null, nowIso, today);
          if (!publishGate.allowed) publishBlockedCount += 1;
          const insertRow: Record<string, unknown> = {
            code,
            unit_code: code,
            title: [patch.compound, code].filter(Boolean).join(' - ') || code,
            owner_phone: rawPhone ? variants[0] || rawPhone : null,
            sync_source: 'sheet-webhook-a-ah',
            ...patch,
          };
          const { error: insertErr } = await supabase.from('listings').insert(insertRow);
          if (insertErr) {
            errors.push(`insert ${code}: ${insertErr.message}`);
          } else {
            insertedCount += 1;
          }
        } else {
          logger.debug('[sheet-webhook] No listing found for write-back row', { hasCode: Boolean(code) });
        }
        continue;
      }

      for (const existing of matchedRows) {
        const { patch, publishGate } = buildSheetWebhookPatch(item, existing, nowIso, today);
        if (!publishGate.allowed) publishBlockedCount += 1;

        const { error: updateErr } = await supabase
          .from('listings')
          .update(patch)
          .eq('id', existing.id);

        if (updateErr) {
          errors.push(`update ${existing.id}: ${updateErr.message}`);
        } else {
          updatedCount += 1;
        }
      }
    }

    // Canonical cache invalidation (Cloudflare Worker + Next.js App Router)
    bustInventoryCache();
    try {
      revalidateTag('inventory', 'max');
      revalidatePath('/admin');
      revalidatePath('/properties');
      revalidatePath('/explore');
    } catch {
      // Non-fatal outside request cache context (e.g. unit tests)
    }

    return NextResponse.json({
      ok: true,
      action,
      range: 'A:AH',
      updated: updatedCount,
      inserted: insertedCount,
      publishBlocked: publishBlockedCount,
      totalReceived: rows.length,
      ...(errors.length > 0 && { errors: errors.slice(0, 5) }),
    });
  } catch (err) {
    logger.error('[sheet-webhook] POST error:', err);
    return NextResponse.json({ ok: false, error: (err as Error).message }, { status: 500 });
  }
}
