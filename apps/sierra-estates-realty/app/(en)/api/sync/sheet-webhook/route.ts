import { NextRequest, NextResponse } from 'next/server';
import { revalidatePath, revalidateTag } from 'next/cache';
import { bustInventoryCache } from '@/app/(en)/api/inventory/route';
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

interface SheetWriteBackRow {
  phone?: string;
  mobile?: string;
  unitCode?: string;
  code?: string;
  date?: string;
  lastContact?: string;
  availability?: string;
  status?: string;
  listingStatus?: string;
  contactStatus?: string;
  feedbackStatus?: string;
  nextAvailableDate?: string;
  isBroker?: boolean;
  advertiserType?: string;
  dealType?: string;
  compound?: string;
  price?: number | string;
  notes?: string;
}

interface ExistingListingRow {
  id: string;
  automation?: Record<string, unknown> | null;
}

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

    const rows: SheetWriteBackRow[] = Array.isArray(body.rows) ? body.rows : [];

    if (rows.length === 0) {
      return NextResponse.json({ ok: true, updated: 0, message: 'No rows to update' });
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
    const errors: string[] = [];

    for (const item of rows) {
      const code = String(item.unitCode || item.code || '').trim();
      const rawPhone = String(item.phone || item.mobile || '');
      const variants = buildPhoneVariants(rawPhone);
      if (!code && variants.length === 0) continue;

      const dateVal = item.date || item.lastContact || today;
      let matchedRows: ExistingListingRow[] = [];

      if (code) {
        const { data, error } = await supabase
          .from('listings')
          .select('id,automation')
          .or(`code.eq.${code},unit_code.eq.${code},se_code.eq.${code}`)
          .limit(5);
        if (error) {
          errors.push(`code ${code}: ${error.message}`);
        } else if (data && data.length > 0) {
          matchedRows = data as ExistingListingRow[];
        }
      }

      if (matchedRows.length === 0 && variants.length > 0) {
        for (const v of variants) {
          const { data, error } = await supabase
            .from('listings')
            .select('id,automation')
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

      if (matchedRows.length === 0) {
        logger.debug('[sheet-webhook] No listing found for write-back row', { hasCode: Boolean(code) });
        continue;
      }

      const nowIso = new Date().toISOString();
      for (const existing of matchedRows) {
        const patch: Record<string, unknown> = {
          last_contact_date: dateVal,
          updated_at: nowIso,
        };
        if (item.availability) patch.availability = String(item.availability).trim();
        if (item.status) patch.status = String(item.status).trim();
        if (item.listingStatus) patch.listing_status = String(item.listingStatus).trim();
        if (item.contactStatus) patch.contact_status = String(item.contactStatus).trim();
        if (item.compound) patch.compound = String(item.compound).trim();

        const dealRaw = String(item.dealType || '').trim().toLowerCase();
        if (dealRaw === 'sale' || dealRaw === 'resale' || dealRaw === 'rent') {
          patch.deal_type = dealRaw === 'resale' ? 'sale' : dealRaw;
        }
        if (item.price !== undefined && item.price !== null && item.price !== '') {
          const parsedPrice = Number(String(item.price).replace(/[^\d.]/g, ''));
          if (Number.isFinite(parsedPrice) && parsedPrice > 0) {
            patch.price = parsedPrice;
          }
        }
        if (item.isBroker === true || String(item.advertiserType || '').toLowerCase() === 'broker') {
          patch.source_channel = 'whatsapp_broker';
        }

        const deadStatus = /not\s*available|sold|rented|unavailable|opt_out|broker/i.test(
          `${item.availability || ''} ${item.status || ''} ${item.listingStatus || ''} ${item.feedbackStatus || ''}`,
        );
        if (deadStatus) {
          patch.publish_to_client = false;
        } else if (
          String(item.contactStatus || '').toLowerCase() === 'verified available' &&
          String(item.listingStatus || '').toLowerCase() === 'available'
        ) {
          patch.publish_to_client = true;
          patch.verified_available_date = nowIso;
        }

        const prevAuto =
          existing.automation && typeof existing.automation === 'object' ? existing.automation : {};
        const nextAuto: Record<string, unknown> = { ...prevAuto };
        if (item.nextAvailableDate) nextAuto.next_available_date = String(item.nextAvailableDate).trim();
        if (item.feedbackStatus) nextAuto.feedback_status = String(item.feedbackStatus).trim();
        if (typeof item.isBroker === 'boolean') nextAuto.is_broker = item.isBroker;
        if (item.notes) nextAuto.sheet_note = String(item.notes).slice(0, 500);
        if (Object.keys(nextAuto).length > Object.keys(prevAuto).length) {
          patch.automation = nextAuto;
        }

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
      updated: updatedCount,
      totalReceived: rows.length,
      ...(errors.length > 0 && { errors: errors.slice(0, 5) }),
    });
  } catch (err) {
    logger.error('[sheet-webhook] POST error:', err);
    return NextResponse.json({ ok: false, error: (err as Error).message }, { status: 500 });
  }
}
