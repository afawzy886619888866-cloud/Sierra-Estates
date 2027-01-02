import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { publicEndpointLimiter } from '@/lib/server/rate-limit';
import { verifyCronRequest } from '@/lib/server/cron-auth';
import { getSupabaseAdmin, insertRecord, listRecords } from '@sierra-estates/db';
import { enqueueWhatsAppJob } from '@/lib/server/whatsapp-queue';
import { logger } from '@/lib/logger';
import { createPhotoRequest, latestRequestForUnit } from '@/lib/inventory/photo-requests';
import { photoSweepHeld } from '@/lib/server/whatsapp-holds';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const bodySchema = z.object({
  unitCode: z.string().min(1).max(80).optional(),
  compound: z.string().max(120).optional(),
  unitId: z.string().max(80).optional(),
  requesterName: z.string().max(80).optional(),
  // The client who is asking. Optional: the ask goes out either way, but with
  // these the client gets a token to come back with and hear the answer.
  requesterPhone: z.string().max(20).optional(),
  clientToken: z.string().max(64).optional(),
  sweep: z.boolean().optional(),
  mode: z.enum(['single', 'batch', 'sweep']).optional(),
  minPhotos: z.number().int().min(1).max(20).optional(),
  limit: z.number().int().min(1).max(100).optional(),
});

/**
 * The owner photo-request cooldown lives in the database, not in process memory.
 *
 * A module-level Map reset on every Worker cold start and was invisible to every
 * other isolate, so the same owner was asked again minutes later: the 20 Dec
 * sweep produced 77 messages for 27 owners, about 50 of them repeats. Each
 * request is now written to public.photo_request_log and the check reads the
 * last 24 hours back from it, so the cooldown survives a restart, another
 * isolate and a second Worker.
 */
const COOLDOWN_HOURS = 24;
const COOLDOWN_MS = COOLDOWN_HOURS * 60 * 60 * 1000;

/** Last 9 digits: stable across 01…, +201… and 00201… formatting. */
function phoneKey(raw: unknown): string {
  const digits = String(raw ?? '').replace(/[^0-9]/g, '');
  return digits.length > 9 ? digits.slice(-9) : digits;
}

interface PhotoRequestLogRow {
  unitCode?: string;
  phoneKey?: string;
}

/** Phones and units already asked inside the cooldown window. */
async function loadRecentRequests(): Promise<{ phones: Set<string>; units: Set<string> }> {
  const since = new Date(Date.now() - COOLDOWN_MS).toISOString();
  const rows = await listRecords<PhotoRequestLogRow>('photo_request_log', {
    where: [{ column: 'requestedAt', value: since, op: 'gte' }],
    limit: 5000,
    select: 'unit_code,phone_key',
  });
  const phones = new Set<string>();
  const units = new Set<string>();
  for (const row of rows) {
    if (row.phoneKey) phones.add(row.phoneKey);
    if (row.unitCode) units.add(row.unitCode.toUpperCase());
  }
  return { phones, units };
}

async function recordPhotoRequest(
  entries: Array<{ unitCode: string; phone: string; jobId?: string; source: string }>,
): Promise<void> {
  const requestedAt = new Date().toISOString();
  for (const entry of entries) {
    try {
      await insertRecord('photo_request_log', {
        unitCode: entry.unitCode.toUpperCase(),
        phoneKey: phoneKey(entry.phone),
        phoneRaw: entry.phone,
        requestedAt,
        jobId: entry.jobId,
        source: entry.source,
      });
    } catch (err) {
      logger.warn('[request-photos] failed to record the cooldown row:', err);
    }
  }
}

interface SweepUnit {
  unitCode: string;
  compound: string;
  photosCount: number;
}

/** One unit, one message: the wording owners already know. */
function singleUnitSweepMessage(unit: SweepUnit, contactName: string): string {
  const uploadUrl = `https://sierra-estates.net/upload-photos?code=${encodeURIComponent(unit.unitCode)}`;
  return [
    `مرحباً ${contactName ? contactName : 'يا فندم'} 👋`,
    `معاك المساعد الذكي لشركة Sierra Estates بخصوص وحدتكم [${unit.unitCode}]${unit.compound ? ` في ${unit.compound}` : ''}.`,
    '',
    `حرصاً على تسويق وحدتكم بأعلى معايير الجودة على منصاتنا وبروبرتي فايندر وخريطة المستثمرين، نلاحظ أن الوحدة تحتوي على (${unit.photosCount}) صور فقط (الحد الأدنى المطلوب 8-10 صور عالية الجودة).`,
    '',
    `📷 نرجو التكرم بإرسال الصور هنا عبر الواتساب، أو رفعها مباشرة من خلال الرابط المخصص:`,
    uploadUrl,
    '',
    `شاكرين حسن تعاونكم معنا 🙏`,
  ].join('\n');
}

/** Several units for the same owner: one message that lists them all. */
function groupedSweepMessage(contactName: string, units: SweepUnit[]): string {
  return [
    `مرحباً ${contactName ? contactName : 'يا فندم'} 👋`,
    `معاك المساعد الذكي لشركة Sierra Estates. عندنا ${units.length} وحدات مسجّلة بحضرتك محتاجة صور إضافية قبل ما نعرضها على منصاتنا وبروبرتي فايندر وخريطة المستثمرين:`,
    '',
    ...units.map((unit) => `• [${unit.unitCode}]${unit.compound ? ` في ${unit.compound}` : ''} — صور: ${unit.photosCount}`),
    '',
    `الحد الأدنى المطلوب 8-10 صور عالية الجودة لكل وحدة.`,
    `📷 تقدروا ترفعوا الصور مباشرة من الروابط دي:`,
    ...units.map((unit) => `${unit.unitCode}: https://sierra-estates.net/upload-photos?code=${encodeURIComponent(unit.unitCode)}`),
    '',
    `أو تبعتوها هنا على الواتساب ونحن نتولى رفعها.`,
    `شاكرين حسن تعاونكم معنا 🙏`,
  ].join('\n');
}

/** Resolve listing safely from Supabase or fallback record store. */
async function resolveListing(unitCode: string, unitId?: string): Promise<Record<string, unknown> | null> {
  // 1. Direct Supabase query
  //
  // 2026-11-01 PII hardening: owner/broker contact columns are no longer
  // grantable to the anon role, so this SERVER-SIDE resolver reads them with
  // the service-role client. The explicit publish-gate filters below preserve
  // exactly the row scope the anon client's RLS policy ("Public can view
  // active listings": status='active' AND publish_status='PUBLISHABLE')
  // enforced before — the route itself is the gate now (rate limit +
  // cooldown + response that never carries PII).
  try {
    const supabase = getSupabaseAdmin();
    let query = supabase
      .from('listings')
      .select(
        'id,code,ref_id,sbr_code,compound,location_area,owner_phone,owner_name,broker_phone,broker_name',
      )
      .eq('status', 'active')
      .eq('publish_status', 'PUBLISHABLE')
      .limit(1);
    if (unitId) {
      query = query.or(`code.eq.${unitCode},id.eq.${unitId},ref_id.eq.${unitCode},sbr_code.eq.${unitCode}`);
    } else {
      query = query.or(`code.eq.${unitCode},ref_id.eq.${unitCode},sbr_code.eq.${unitCode}`);
    }
    const { data, error } = await query;
    if (!error && data && data.length > 0) {
      return data[0];
    }
  } catch (err) {
    logger.debug('[request-photos] Supabase query fallback:', err);
  }

  // 2. Generic listRecords fallback
  for (const column of ['code', 'refId', 'referenceCode', 'id']) {
    try {
      const rows = await listRecords('listings', {
        where: [{ column, value: unitCode }],
        limit: 1,
      });
      if (rows.length > 0) return rows[0] as Record<string, unknown>;
    } catch {
      // Continue to next column check
    }
  }

  return null;
}

interface SweepResultItem {
  unitCode: string;
  compound: string;
  photosCount: number;
  contactName: string;
  jobId?: string;
  status: 'dispatched' | 'cooldown' | 'no_phone' | 'skipped';
}

async function runBatchPhotoSweep(options?: {
  minPhotos?: number;
  limit?: number;
}) {
  // HELD BY DEFAULT (2026-12-26). The drain will not send these rows either,
  // so refusing here only stops the queue filling with work nobody approved.
  if (photoSweepHeld()) {
    return {
      success: true,
      mode: 'batch-sweep',
      held: true,
      dispatchedCount: 0,
      scannedTotal: 0,
      ownersScanned: 0,
      minPhotosThreshold: options?.minPhotos ?? 8,
      items: [],
      message: 'طلب الصور للملاك موقوف حالياً لحد ما يتم البت فيه. مفيش رسالة اتبعتت ومفيش صف اتضاف.',
    };
  }

  const minPhotos = options?.minPhotos ?? 8;
  const limit = options?.limit ?? 25;

  const candidates: Array<Record<string, unknown>> = [];

  try {
    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase
      .from('listings')
      .select('id,code,ref_id,sbr_code,compound,location_area,images,owner_phone,owner_name,broker_phone,broker_name,status,publish_status')
      .eq('status', 'active')
      .limit(limit * 3);

    if (!error && Array.isArray(data)) {
      candidates.push(...data);
    }
  } catch (err) {
    logger.debug('[request-photos] Supabase sweep query fallback:', err);
  }

  // Generic fallback if Supabase returns empty
  if (candidates.length === 0) {
    try {
      const rows = await listRecords('listings', {
        where: [{ column: 'status', value: 'active' }],
        limit: limit * 2,
      });
      if (Array.isArray(rows)) {
        candidates.push(...(rows as Array<Record<string, unknown>>));
      }
    } catch {
      // fail-safe fallback
    }
  }

  // Phase 1 — collect the eligible units and group them by owner.
  //
  // One message per owner, not one per unit. The 20 Dec sweep produced 77
  // messages for 27 owners because every unit was queued separately, so an
  // owner with several units received several near-identical requests.
  const groups = new Map<
    string,
    { phone: string; contactName: string; units: Array<{ unitCode: string; compound: string; photosCount: number }> }
  >();
  const results: SweepResultItem[] = [];

  for (const item of candidates) {
    const unitCode = String(item.code || item.ref_id || item.sbr_code || item.id || '').trim();
    if (!unitCode) continue;

    const imagesArr = Array.isArray(item.images)
      ? item.images
      : (typeof item.images === 'string' && item.images ? [item.images] : []);
    const photosCount = imagesArr.length;

    // Only units below the photo floor need a request.
    if (photosCount >= minPhotos) continue;

    const phone =
      (typeof item.owner_phone === 'string' && item.owner_phone) ||
      (typeof item.ownerPhone === 'string' && item.ownerPhone) ||
      (typeof item.broker_phone === 'string' && item.broker_phone) ||
      (typeof item.brokerPhone === 'string' && item.brokerPhone) ||
      null;

    const contactName =
      (typeof item.owner_name === 'string' && item.owner_name) ||
      (typeof item.ownerName === 'string' && item.ownerName) ||
      (typeof item.broker_name === 'string' && item.broker_name) ||
      (typeof item.brokerName === 'string' && item.brokerName) ||
      '';

    const compoundName = String(item.compound || item.location_area || '');
    const key = phoneKey(phone);

    if (!key) {
      results.push({ unitCode, compound: compoundName, photosCount, contactName, status: 'no_phone' });
      continue;
    }

    const group = groups.get(key) ?? { phone: String(phone), contactName, units: [] };
    if (!group.contactName && contactName) group.contactName = contactName;
    group.units.push({ unitCode, compound: compoundName, photosCount });
    groups.set(key, group);
  }

  // Phase 2 — the cooldown, read from the database rather than process memory.
  let recent: { phones: Set<string>; units: Set<string> };
  try {
    recent = await loadRecentRequests();
  } catch {
    return {
      success: false,
      mode: 'batch-sweep',
      error: 'cooldown_log_unavailable',
      scannedTotal: candidates.length,
      dispatchedCount: 0,
      minPhotosThreshold: minPhotos,
      items: results,
      message: 'تعذّر فحص سجل طلبات الصور، فلم يُرسل أي طلب. أعد المحاولة بعد قليل.',
    };
  }

  // Phase 3 — one queued message per owner, only outside the 24h window.
  let dispatchedCount = 0;
  for (const [key, group] of groups) {
    if (dispatchedCount >= limit) break;

    const fresh = group.units.filter((unit) => !recent.units.has(unit.unitCode.toUpperCase()));
    if (recent.phones.has(key) || fresh.length === 0) {
      for (const unit of group.units) {
        results.push({
          unitCode: unit.unitCode,
          compound: unit.compound,
          photosCount: unit.photosCount,
          contactName: group.contactName,
          status: 'cooldown',
        });
      }
      continue;
    }

    const body = fresh.length === 1
      ? singleUnitSweepMessage(fresh[0], group.contactName)
      : groupedSweepMessage(group.contactName, fresh);

    let jobId: string | undefined;
    try {
      jobId = await enqueueWhatsAppJob({
        purpose: 'general-outreach',
        toPhone: group.phone,
        toName: group.contactName || 'المالك المحترم',
        body,
        metadata: {
          kind: fresh.length === 1 ? 'auto-photo-sweep' : 'auto-photo-sweep-grouped',
          unitCodes: fresh.map((unit) => unit.unitCode),
          units: fresh,
          minPhotosThreshold: minPhotos,
        },
      });
    } catch (queueErr) {
      logger.warn('[request-photos] Failed to enqueue sweep WhatsApp job:', queueErr);
    }

    await recordPhotoRequest(
      fresh.map((unit) => ({
        unitCode: unit.unitCode,
        phone: group.phone,
        jobId,
        source: 'auto-photo-sweep',
      })),
    );

    // A cooldown row is not a request. Without this, the owners the sweep
    // messages have nothing to answer against, the units never enter the
    // tracked loop, and the client's status page has no request to show -
    // the ask went out and nothing could come back (2026-12-26).
    for (const unit of fresh) {
      await createPhotoRequest({
        unitCode: unit.unitCode,
        compound: unit.compound || null,
        holderPhone: group.phone,
        source: 'auto-photo-sweep',
        jobId: jobId ?? null,
      });
    }

    dispatchedCount++;
    for (const unit of fresh) {
      results.push({
        unitCode: unit.unitCode,
        compound: unit.compound,
        photosCount: unit.photosCount,
        contactName: group.contactName,
        jobId,
        status: 'dispatched',
      });
    }
  }

  return {
    success: true,
    mode: 'batch-sweep',
    scannedTotal: candidates.length,
    ownersScanned: groups.size,
    dispatchedCount,
    minPhotosThreshold: minPhotos,
    items: results,
    message: `تم فحص الوحدات وإرسال ${dispatchedCount} رسالة إلى ${dispatchedCount} مالك بنجاح.`,
  };
}

/**
 * THE BATCH SWEEP IS NOT ANONYMOUS (2026-12-26).
 *
 * This handler takes `minPhotos` and `limit` from the query string and messages
 * that many owners through the WhatsApp queue. It had no auth and no limiter,
 * so any anonymous caller who found the URL could queue messages to the user's
 * owners and brokers - the POST below is public on purpose, this is not.
 * Behind the same secret every cron route uses, and it fails closed.
 */
export async function GET(req: NextRequest) {
  const denied = verifyCronRequest(req);
  if (denied) return denied;

  const url = new URL(req.url);
  const minPhotos = parseInt(url.searchParams.get('minPhotos') || '8', 10);
  const limit = parseInt(url.searchParams.get('limit') || '25', 10);

  const sweepOutput = await runBatchPhotoSweep({ minPhotos, limit });
  return NextResponse.json(sweepOutput);
}

export async function POST(req: NextRequest) {
  // PUBLIC ON PURPOSE. The sheet's "Request photos" button is pressed by a
  // client, not by staff, and this route used to demand a session: every real
  // client got 401 and the request never left. The request is tied to a unit
  // code, rate limited per IP below, and cooldown-limited per owner in the
  // database — that is the whole guard, and it is enough for "ask the owner
  // for photos".
  // 1. Public rate limiting per IP
  const rateLimitResponse = await publicEndpointLimiter(req);
  if (rateLimitResponse) {
    return rateLimitResponse;
  }

  try {
    const json = await req.json().catch(() => ({}));
    const parsed = bodySchema.safeParse(json);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Invalid payload', details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    // THE SWEEP IS NOT A PUBLIC ACTION (2027-01-02). This route is public on
    // purpose for one unit's "request photos". The batch sweep asks many
    // owners at once, and until now any visitor reached it from here by
    // sending sweep: true: rate limited per IP, and stopped only by the hold
    // switch. It now takes the same credential as the scheduled GET.
    if (parsed.data.sweep || parsed.data.mode === 'batch' || parsed.data.mode === 'sweep') {
      const denied = verifyCronRequest(req);
      if (denied) {
        return denied;
      }
      const sweepOutput = await runBatchPhotoSweep({
        minPhotos: parsed.data.minPhotos,
        limit: parsed.data.limit,
      });
      return NextResponse.json(sweepOutput);
    }

    const { unitCode, compound, unitId } = parsed.data;
    if (!unitCode) {
      return NextResponse.json(
        { error: 'Invalid payload', details: 'unitCode is required for single unit photo requests' },
        { status: 400 }
      );
    }

    // 2. Cooldown check — run after the contact resolves, because it is
    //    keyed on the owner's phone as well as the unit (see below).

    // 3. Resolve unit details & contact info server-side
    const listing = await resolveListing(unitCode, unitId);

    const phone =
      (typeof listing?.owner_phone === 'string' && listing.owner_phone) ||
      (typeof listing?.ownerPhone === 'string' && listing.ownerPhone) ||
      (typeof listing?.broker_phone === 'string' && listing.broker_phone) ||
      (typeof listing?.brokerPhone === 'string' && listing.brokerPhone) ||
      (typeof listing?.mobile === 'string' && listing.mobile) ||
      (typeof listing?.contact_info === 'string' && listing.contact_info) ||
      null;

    const contactName =
      (typeof listing?.owner_name === 'string' && listing.owner_name) ||
      (typeof listing?.ownerName === 'string' && listing.ownerName) ||
      (typeof listing?.broker_name === 'string' && listing.broker_name) ||
      (typeof listing?.brokerName === 'string' && listing.brokerName) ||
      '';

    const compoundName =
      compound ||
      (typeof listing?.compound === 'string' && listing.compound) ||
      (typeof listing?.location_area === 'string' && listing.location_area) ||
      '';

    // 2b. Cooldown, read from public.photo_request_log. One message per owner
    //     per 24h and per unit per 24h, across every Worker and restart.
    let recentRequests: { phones: Set<string>; units: Set<string> };
    try {
      recentRequests = await loadRecentRequests();
    } catch {
      return NextResponse.json(
        {
          success: false,
          error: 'cooldown_log_unavailable',
          message: 'تعذّر فحص سجل طلبات الصور الآن، فلم يُرسل أي طلب. أعد المحاولة بعد قليل.',
        },
        { status: 503 },
      );
    }
    if (
      recentRequests.units.has(unitCode.toUpperCase()) ||
      (phone && recentRequests.phones.has(phoneKey(phone)))
    ) {
      // The ask is already out. Give the client the way back to its answer
      // rather than a second message to the same holder.
      const open = await latestRequestForUnit(unitCode);
      return NextResponse.json({
        success: true,
        alreadyRequested: true,
        unitCode,
        ...(open?.client_token ? { clientToken: open.client_token, statusPath: `/request/${open.client_token}` } : {}),
        message: 'تم استلام طلب الصور لهذه الوحدة مسبقاً وهو قيد المتابعة من المالك والفريق.',
      });
    }

    const messageBody = [
      `أهلاً وسهلاً بحضرتك ${contactName ? contactName : 'يا فندم'} 🌸`,
      `أنا ليلى من Sierra Estates بخصوص الوحدة [${unitCode}]${compoundName ? ` في ${compoundName}` : ''}.`,
      '',
      `يوجد عدد من العملاء المهتمين بالوحدة حالياً عبر الخريطة التفاعلية 📍 ويرغبون في معاينة صور ومعلومات حديثة.`,
      `📷 برجاء تزويدنا بصور واضحة للوحدة (واجهة وداخلية) وتأكيد السعر النهائي لنتمكن من عرضها ومشاركتها مع المهتمين فوراً.`,
      '',
      `شكراً جزيلاً لتعاونكم معنا 🙏`,
    ].join('\n');

    let jobId: string | undefined;
    if (phone) {
      // Dispatches via WhatsApp queue
      try {
        jobId = await enqueueWhatsAppJob({
          purpose: 'general-outreach',
          toPhone: phone,
          toName: contactName || 'العميل',
          body: messageBody,
          unitId: unitId || (listing?.id as string | undefined),
          metadata: {
            kind: 'client-map-photo-request',
            unitCode,
            compound: compoundName,
            channel: 'interactive-map-hud',
          },
        });
      } catch (queueErr) {
        logger.warn('[request-photos] Failed to enqueue WhatsApp job, fallback logged:', queueErr);
      }
    } else {
      // Log for admin concierge team follow-up
      logger.info(`[request-photos] No phone found for unit ${unitCode}. Logged for manual concierge follow-up.`);
    }

    if (phone) {
      await recordPhotoRequest([{ unitCode, phone, jobId, source: 'client-map-photo-request' }]);
    }

    // Auto-alert Admin OS and Ops channel for high-priority GEM units missing photos
    const isGem = Boolean(listing?.is_featured_gem || listing?.isGem);
    if (isGem || !listing?.images || (Array.isArray(listing.images) && listing.images.length === 0)) {
      import('@/lib/services/telegram-controller').then(({ sendTelegramMessage }) => {
        sendTelegramMessage(
          `💎 <b>GEM / High-Priority Asset Missing Photos</b>\n` +
          `Unit: <code>${unitCode}</code>\n` +
          `Compound: ${compoundName}\n` +
          `Status: Photo request dispatched to owner/broker.\n` +
          `⚠️ <i>Alert raised in Admin OS: Monitor for upload within 15 minutes.</i>`,
          process.env.TELEGRAM_ADMIN_CHAT_ID
        ).catch(() => {});
      }).catch(() => {});
    }

    // THE LOOP (owner rule, 2026-12-26): the ask is not the end of it. Record
    // the request so the holder's reply has something to move, and hand the
    // client a token to come back with. Best-effort: the WhatsApp ask has
    // already gone out, so a database failure must not turn this into an error
    // the client reads as "nothing happened".
    const request = await createPhotoRequest({
      unitCode,
      unitId: unitId || (listing?.id as string | undefined) || null,
      compound: compoundName || null,
      holderPhone: phone,
      clientName: parsed.data.requesterName ?? null,
      clientPhone: parsed.data.requesterPhone ?? null,
      source: 'request-photos-route',
      jobId: jobId ?? null,
    });

    // SECURITY & PRIVACY: NEVER leak phone or PII in the client response
    return NextResponse.json({
      success: true,
      unitCode,
      compound: compoundName,
      hasContactOnRecord: Boolean(phone),
      ...('token' in request ? { clientToken: request.token, statusPath: `/request/${request.token}`, requestState: request.state } : {}),
      message: 'تم إرسال طلب الصور بنجاح وجارٍ التواصل مع المالك/الوسيط.',
    });
  } catch (err: unknown) {
    logger.error('[request-photos] Internal error:', err);
    return NextResponse.json(
      { error: 'Failed to process photo request' },
      { status: 500 }
    );
  }
}
