import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { recordActivity } from '@/lib/server/activity-journal';
import { WhatsAppStatusService } from '@/lib/services/WhatsAppStatusService';
import { WhatsAppParserService } from '@/lib/services/WhatsAppParserService';
import { verifySharedSecret } from '@/lib/server/webhook-auth';
import { botMediaDeclineMessage } from '@/lib/server/photo-messages';
import { mentionsCairoPlaza, withCairoPlazaNotice } from '@/lib/server/cairo-plaza-notice';
import { AugustOwnersAgentService } from '@/lib/services/AugustOwnersAgentService';
import {
  downloadOpenwaMedia,
  embeddedMediaFromEnvelope,
} from '@/lib/server/openwa-media-adapter';
import {
  logWebhookReceived,
  finalizeWebhookLog,
  type WebhookFinalStatus,
} from '@/lib/server/webhook-log';
import {
  cancelPendingFollowUps,
  gateOutbound,
  isOptedOut,
  isOptOutText,
  recordOptOut,
} from '@/lib/whatsapp/opt-out';
import { laylaScriptBody } from '@/lib/whatsapp/layla-scripts';
import { hermesClientReplyMode, queueHermesInbound } from '@/lib/server/hermes-client-replies';
import { openclawSalesMode, handleOpenClawSalesInbound } from '@/lib/server/openclaw-sales-arena';

/**
 * SIERRA ESTATES WEBHOOK ENTRY POINT
 * Receives real-time streams from Meta WhatsApp Business Cloud API, Twilio, or Automation Bridges.
 *
 * MEDIA POLICY (Phase 2 update):
 *  - DM conversations remain text-first; a media-only DM still gets the
 *    polite decline copy (photos are collected through the admin portal
 *    photo-request flow).
 *  - OWNER intake groups (August Owners) now ingest real media: embedded
 *    base64 is stored immediately; otherwise the OpenWA media adapter
 *    attempts the gateway download and records the exact blocker when the
 *    deployed gateway does not expose a media endpoint.
 */

/** Message types the conversation layer treats as media (never parsed). */
const MEDIA_MESSAGE_TYPES = new Set([
  'image', 'video', 'sticker', 'document', 'location', 'contacts', 'reaction', 'unsupported', 'template',
]);

/**
 * Verify a Meta X-Hub-Signature-256 HMAC over the raw body.
 *
 * Phase 13 hardening: this used to `return true` when the signature header or
 * the app secret was missing (fail-open), and it verified against the WHATSAPP
 * API *token* — Meta signs webhooks with the App *secret*. The route-level
 * logic now decides what "missing" means; this function ONLY answers whether
 * the presented signature is valid. Missing inputs can never validate.
 */
function verifyMetaSignature(payload: string, signatureHeader: string, appSecret: string): boolean {
  if (!signatureHeader || !appSecret) return false;
  try {
    const signature = signatureHeader.replace(/^sha256=/, '');
    const hmac = crypto.createHmac('sha256', appSecret);
    const digest = hmac.update(payload).digest('hex');
    return crypto.timingSafeEqual(Buffer.from(signature, 'hex'), Buffer.from(digest, 'hex'));
  } catch {
    return false;
  }
}

async function sendWhatsAppReply(
  toPhone: string,
  text: string,
  opts: { bypassOptOutGate?: boolean; sessionId?: string } = {},
): Promise<boolean> {
  if (!opts.bypassOptOutGate) {
    const gate = await gateOutbound(toPhone);
    if (!gate.allowed) {
      console.log(`[WhatsApp Webhook] outbound reply blocked: ${gate.reason || 'outbound_gate_unavailable'}`);
      return false;
    }
  }
  // Provider-aware reply: goes through the SAME sender chain as the queue
  // drain (OpenWA gateway first when WHATSAPP_PROVIDER=openwa, Twilio next,
  // graceful simulation last). The legacy inline Meta Graph call only worked
  // with WHATSAPP_META_TOKEN + WHATSAPP_PHONE_NUMBER_ID and silently returned
  // false under the openwa posture — auto-replies died with the bot.
  // PIN THE REPLY TO THE LINE THE CLIENT WROTE TO.
  //
  // Until now this passed no session, so sendViaOpenwaGateway fell through to
  // openwaPoolCandidatesFromEnv() and round-robined across line-1..line-8. A
  // client who wrote to line-3 could be answered from line-5: a different
  // number, a broken thread, and to the client it looks like a stranger
  // messaging them about a flat they never asked that number about.
  const { sendWhatsApp } = await import('@/lib/server/twilio-client');
  const result = await sendWhatsApp('', toPhone, text, undefined, {
    gatewaySessions: opts.sessionId ? [opts.sessionId] : undefined,
  });
  if (!result.simulated) {
    console.log(`✅ [WhatsApp Webhook] Outbound reply dispatched to ${toPhone.replace(/[\r\n]/g, '')} via ${result.provider}`);
    return true;
  }
  console.log('ℹ️ [WhatsApp Webhook] Outbound reply could not be delivered (no provider accepted it).');
  return false;
}

/**
 * Ledgered entry point (public.webhook_logs — migration 037). The wrapper
 * records the inbound event, delegates to the real handler and finalizes the
 * ledger row with the processing outcome. Logging is best-effort and can
 * never alter the handler's response contract (see lib/server/webhook-log.ts).
 */

/** Last 9 digits: the same key photo_request_log stores. */
function phoneKeyOf(raw: unknown): string {
  const digits = String(raw ?? '').replace(/[^0-9]/g, '');
  return digits.length > 9 ? digits.slice(-9) : digits;
}

/**
 * Units this number has asked us for photos about in the last 24 hours.
 *
 * That is the scope of "we may accept their photo": the same window the
 * request cooldown uses, so the answer and the ask cannot disagree.
 */
async function openPhotoRequestsFor(sender: string): Promise<string[]> {
  const key = phoneKeyOf(sender);
  if (!key) return [];
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const { listRecords } = await import('@sierra-estates/db');
  const rows = await listRecords<{ unitCode?: string; unit_code?: string }>('photo_request_log', {
    where: [
      { column: 'phoneKey', value: key, op: 'eq' },
      { column: 'requestedAt', value: since, op: 'gte' },
    ],
    limit: 25,
    select: 'unit_code,phone_key',
  });
  const codes = rows
    .map((row) => String(row.unitCode ?? row.unit_code ?? '').trim())
    .filter(Boolean);
  return Array.from(new Set(codes));
}

/**
 * Attach an owner's photos to the units they were requested for.
 *
 * Same destination the admin photo route uses (public `property-media` bucket,
 * URLs on `photos`/`images`/`img`), so a photo that arrives by reply is
 * indistinguishable from one uploaded in the portal.
 */
async function attachOwnerPhotos(
  unitCodes: string[],
  media: { data: string; mimeType: string }[],
  sender: string,
): Promise<number> {
  if (unitCodes.length === 0 || media.length === 0) return 0;
  const { listRecords, updateRecord } = await import('@sierra-estates/db');
  const { StorageService } = await import('@/lib/services/StorageService');
  let attached = 0;
  for (const code of unitCodes) {
    let unit: Record<string, unknown> | null = null;
    for (const column of ['code', 'sbr_code', 'ref_id']) {
      const rows = await listRecords<Record<string, unknown>>('listings', {
        where: [{ column, value: code }],
        limit: 1,
      }).catch(() => []);
      if (rows.length > 0) { unit = rows[0]; break; }
    }
    if (!unit?.id) continue;
    const urls: string[] = [];
    for (const item of media) {
      const mime = item.mimeType || 'image/jpeg';
      if (!mime.startsWith('image/')) continue;
      const url = await StorageService.uploadPropertyMedia(
        String(unit.id),
        item.data,
        mime,
        `owner-${code}.jpg`,
      ).catch(() => null);
      if (url) urls.push(url);
    }
    if (urls.length === 0) continue;
    const existing = [
      ...(Array.isArray(unit.photos) ? (unit.photos as string[]) : []),
      ...(Array.isArray(unit.images) ? (unit.images as string[]) : []),
    ].filter((u): u is string => typeof u === 'string' && u.length > 0);
    const merged = Array.from(new Set([...existing, ...urls]));
    await updateRecord('listings', String(unit.id), {
      photos: merged,
      images: merged,
      img: merged[0] ?? null,
      photo_count: merged.length,
      updatedAt: new Date().toISOString(),
    }).catch(() => null);
    attached += urls.length;
    console.log(JSON.stringify({ evt: 'owner_photo_attached', code, photos: merged.length, from: phoneKeyOf(sender) }));
  }
  return attached;
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  const startedAt = performance.now();
  const logId = await logWebhookReceived(req, { source: 'whatsapp' });

  let res: NextResponse;
  try {
    res = await handleWhatsAppWebhook(req);
  } catch (err) {
    console.error('[WhatsApp Webhook] Unhandled error:', err);
    res = NextResponse.json({ error: 'Internal processing error' }, { status: 500 });
  }

  let finalStatus: WebhookFinalStatus;
  if (res.status >= 500) {
    finalStatus = 'error';
  } else if (res.status >= 400) {
    finalStatus = 'rejected';
  } else {
    finalStatus = 'processed';
    try {
      const peek = res.clone();
      const body = (await peek.json()) as { status?: string; duplicate?: boolean } | null;
      if (body?.status === 'duplicate' || body?.duplicate === true) finalStatus = 'duplicate';
    } catch {
      // Non-JSON or empty body — keep 'processed'.
    }
  }
  await finalizeWebhookLog(logId, finalStatus, startedAt);
  // The ledgered lane used to stop at webhook_logs, a raw payload store: no
  // dated, per-contact "who replied" record reached the journal or the sheet.
  // Journal it here too, so both inbound endpoints leave a row.
  try {
    const preview = (await req.clone().json().catch(() => null)) as Record<string, unknown> | null;
    const nested = (preview?.data && typeof preview.data === 'object' ? preview.data : {}) as Record<string, unknown>;
    const sender = String(preview?.sender ?? preview?.from ?? nested.sender ?? 'Unknown');
    const text = String(preview?.message ?? preview?.text ?? preview?.Body ?? nested.message ?? '');
    await recordActivity({
      kind: 'reply',
      channel: 'whatsapp',
      actor: sender,
      entity: 'direct',
      entityId: String(preview?.phone ?? preview?.senderPhone ?? sender),
      summary: `Inbound via ledgered webhook (${finalStatus}) from ${sender}: ${text.slice(0, 140)}`,
      details: { logId, finalStatus, path: req.nextUrl.pathname },
      source: 'webhooks/whatsapp',
    });
  } catch {
    // journaling must never change the webhook response contract
  }
  return res;
}

async function handleWhatsAppWebhook(req: NextRequest) {
  // Shared-secret verification. This used to be `if (SECRET_KEY) { ...check... }`,
  // i.e. FAIL-OPEN: with SBR_SECRET_KEY unset the webhook accepted anything from
  // anyone and fed it straight into the listing parser. `verifySharedSecret`
  // fails closed in production (503 when unconfigured) while still allowing
  // local development without a secret — the same contract as
  // /api/ingest/whatsapp and /api/telegram/webhook.
  const denied = verifySharedSecret(req, {
    header: 'x-sbr-secret-key',
    secret: process.env.SBR_SECRET_KEY,
    name: 'SBR_SECRET_KEY',
  });
  if (denied) return denied;

  // OPPORTUNISTIC SCHEDULED-SEND DRAIN (fire-and-forget): every authenticated
  // inbound hit also nudges the outbound queue so scheduled jobs dispatch
  // within seconds of live traffic instead of waiting for the daily cron
  // piggyback. In-flight-guarded inside the drain module; never throws and
  // never blocks this request. The /api/cron/whatsapp-dispatch route remains
  // the authoritative scheduled drain.
  const { piggybackWhatsAppDrain } = await import('@/lib/server/whatsapp-drain');
  piggybackWhatsAppDrain();

  const rawBody = await req.text();

  // Meta X-Hub-Signature-256 validation (defense in depth on top of the
  // shared-secret gate above). Semantics after the Phase 13 hardening:
  //   · Signature PRESENTED but no app secret configured → 403: a caller
  //     presenting a Meta signature we cannot verify is not authenticatable.
  //   · Signature PRESENTED and app secret configured → verify or 403.
  //   · No signature header → allowed: the request already passed the
  //     fail-closed shared-secret gate (automation bridges do not sign).
  const appSecret = process.env.WHATSAPP_APP_SECRET;
  const hubSignature = req.headers.get('x-hub-signature-256');
  if (hubSignature) {
    if (!appSecret) {
      return NextResponse.json(
        { error: 'Meta signature presented but WHATSAPP_APP_SECRET is not configured' },
        { status: 403 },
      );
    }
    if (!verifyMetaSignature(rawBody, hubSignature, appSecret)) {
      return NextResponse.json({ error: 'Invalid HMAC signature' }, { status: 403 });
    }
  }

  try {
    const body = rawBody ? JSON.parse(rawBody) : {};

    // ── OpenWA gateway adapter (V3.0 wiring) ──
    // The OpenWA gateway — the local 8-line worker (apps/agents/whatsapp-multi-session,
    // :2785, exposed via cloudflared tunnel; the legacy EC2 host is retired) — posts
    // event envelopes of the shape
    //   { event: 'message.received', sessionId, data: { id, chatId, body, type, sender, hasMedia, mimetype, media } }
    // signed with X-OpenWA-Signature. The rest of this route speaks the Meta/
    // bridge shape (from/text/isGroup), so flatten the envelope ONCE here and
    // let the existing pipeline handle it unchanged.
    const openwaEnvelope = body && typeof body === 'object' && (body as any).event === 'message.received'
      ? ((body as any).data ?? null)
      : null;
    let openwaMessageId: string | undefined;
    let openwaSessionId: string | undefined;
    let openwaQuotedMessageId: string | undefined;
    let envelopeMedia: { data: string; mimeType: string }[] = [];
    let envelopeHasMedia = false;
    if (openwaEnvelope && typeof openwaEnvelope.chatId === 'string') {
      const chatId: string = openwaEnvelope.chatId;
      const isGroupChat = chatId.endsWith('@g.us');
      const participant = [
        openwaEnvelope.sender?.id,
        openwaEnvelope.sender?._serialized,
        openwaEnvelope.author,
        typeof openwaEnvelope.sender === 'string' ? openwaEnvelope.sender : undefined,
      ].find((v: unknown): v is string => typeof v === 'string' && v.length > 0);
      (body as any).from = isGroupChat ? (participant || chatId) : chatId;
      (body as any).text = openwaEnvelope.body || openwaEnvelope.caption || openwaEnvelope.text || '';
      (body as any).type = openwaEnvelope.type || 'chat';
      (body as any).isGroup = isGroupChat;
      if (isGroupChat) (body as any).groupName = openwaEnvelope.chatName || chatId;

      // PHASE 2: message-id idempotency + real media extraction. The old
      // adapter dropped `data.id` and every media field — only the caption
      // text survived, so replayed webhooks double-processed and photos were
      // structurally unreachable.
      openwaMessageId = typeof openwaEnvelope.id === 'string'
        ? openwaEnvelope.id
        : typeof (openwaEnvelope.id as any)?.id === 'string'
          ? (openwaEnvelope.id as any).id
          : undefined;
      // P0 3B correlation key #2: a reply that QUOTES an earlier message
      // resolves to the intake that earlier message produced.
      openwaQuotedMessageId = typeof openwaEnvelope.quotedMsgId === 'string'
        ? openwaEnvelope.quotedMsgId
        : typeof (openwaEnvelope.quotedMsg as any)?.id?.id === 'string'
          ? (openwaEnvelope.quotedMsg as any).id.id
          : typeof openwaEnvelope.quotedMsgId?.id === 'string'
            ? openwaEnvelope.quotedMsgId.id
            : undefined;
      openwaSessionId = typeof (body as any).sessionId === 'string' ? (body as any).sessionId : undefined;
      envelopeHasMedia = openwaEnvelope.hasMedia === true
        || /image|video|sticker|document/i.test(String(openwaEnvelope.type ?? ''));
      envelopeMedia = embeddedMediaFromEnvelope(openwaEnvelope);
    }

    // STRUCTURED, REDACTED AUDIT LOG (Phase 2 PII fix).
    // The old line printed the ENTIRE raw webhook body (phone numbers,
    // message text, group names, base64 media) into platform logs. Now only
    // envelope metadata is logged; the raw content lives in the database
    // (owner_inbound_events.raw_excerpt, redacted) — never in logs.
    console.log(JSON.stringify({
      evt: 'whatsapp_webhook_received',
      source: openwaEnvelope ? 'openwa' : 'meta/bridge',
      messageId: openwaMessageId ?? null,
      isGroup: (body as any).isGroup === true,
      messageType: (body as any).type ?? null,
      hasMedia: envelopeHasMedia,
      embeddedMediaCount: envelopeMedia.length,
      textLength: typeof (body as any).text === 'string' ? (body as any).text.length : 0,
    }));

    // Update Node Connectivity Heartbeat
    await WhatsAppStatusService.recordHeartbeat('syncing');

    // Dynamic extraction logic (Adapter Pattern)
    const metaMessageObj = body.entry?.[0]?.changes?.[0]?.value?.messages?.[0];
    const metaContactObj = body.entry?.[0]?.changes?.[0]?.value?.contacts?.[0];

    const sender = metaMessageObj?.from || metaContactObj?.wa_id || body.from || body.From || "External Signal";
    const isSenderGroup = typeof sender === 'string' && (sender.includes('@g.us') || sender.toLowerCase().includes('group'));
    const group = body.groupName || body.Source || (isSenderGroup ? sender : "WhatsApp Broker Group");
    const isGroup = body.isGroup === true || body.isGroup === 'true' || isSenderGroup;

    // Support text messages and audio/voice note messages. An image caption
    // IS conversation text (the bot accepts the conversation, not the image).
    let message =
      metaMessageObj?.text?.body ||
      metaMessageObj?.image?.caption ||
      body.message?.text ||
      body.text ||
      body.Body;
    const messageType = metaMessageObj?.type || body.type;
    const isVoiceMessage = messageType === 'audio' || messageType === 'voice';
    const isMediaMessage = MEDIA_MESSAGE_TYPES.has(String(messageType));

    if (!message && isVoiceMessage) {
      const { extractEntitiesFromTranscript } = await import('@/lib/services/voice-inventory-parser');
      // ANTI-FABRICATION: the demo transcript fallback was removed. Without a
      // real transcript the voice note is acknowledged but NOT parsed into a
      // listing — a missing transcript must not become a fake unit.
      const voiceTranscript = body.transcript;
      if (!voiceTranscript) {
        console.warn('[WhatsApp Webhook] Voice note received without transcript — skipping parse (no fabricated listings).');
        return NextResponse.json({ status: 'skipped', reason: 'voice_note_without_transcript' });
      }
      const parsedVoice = extractEntitiesFromTranscript(voiceTranscript, typeof sender === 'string' ? sender : undefined);
      message = parsedVoice.rawTranscript;
      console.log(`🎙️ [WhatsApp Webhook] Audio voice note transcribed & entity extracted:`, parsedVoice.extractedUnit.compound);
    }

    // ── MEDIA POLICY: accept the conversation, decline the media ──
    // A media message carrying no text (no caption) is acknowledged, never
    // parsed, and (in DMs) answered with the decline copy. Groups are skipped
    // silently — the bot must not spam broker groups with auto-replies.
    if (!message && isMediaMessage) {
      // ── PHASE 2: OWNER-group media-only messages are no longer dropped ──
      // Photos for the August owners intake flow through the durable intake
      // service: embedded base64 is stored; otherwise the OpenWA media
      // adapter attempts the gateway download and records the exact blocker.
      if (isGroup && AugustOwnersAgentService.isAugustOwnersGroup(group)) {
        let media = envelopeMedia;
        if (media.length === 0 && openwaMessageId) {
          const download = await downloadOpenwaMedia(openwaMessageId, openwaSessionId);
          if (download.status === 'ok') media = download.media;
          // `unsupported` is an honest, recorded blocker — the intake still
          // persists hasMedia metadata so staff can collect the photo via the
          // admin portal photo-request path.
        }
        const { OwnerListingIntakeService } = await import('@/lib/services/OwnerListingIntakeService');
        const outcome = await OwnerListingIntakeService.processOwnerMessage({
          source: 'whatsapp-august-owners',
          sender,
          groupId: (body as any).from,
          messageId: openwaMessageId,
          quotedMessageId: openwaQuotedMessageId,
          text: (body as any).groupName ? `[photo] ${(body as any).text ?? ''}`.trim() : '[photo]',
          media: media.length > 0 ? media : undefined,
        });
        // FAIL-CLOSED surface: an intake error must return 5xx so the
        // provider retries the event (the ledger keeps it retryable).
        if (outcome.action === 'error') {
          return NextResponse.json({ status: 'error', error: outcome.error }, { status: 503 });
        }
        return NextResponse.json({
          status: 'success',
          type: 'owner_group_media_ingested',
          intake: outcome.intakeCode ?? null,
          action: outcome.action,
          processed_at: new Date().toISOString(),
        });
      }

      if (isGroup) {
        return NextResponse.json({ status: 'skipped', reason: 'media_not_supported_in_group' });
      }

      // ── AN OWNER ANSWERING OUR OWN PHOTO REQUEST IS NOT SPAM ──────────
      // Text-first stays the rule for everyone else. But when we have asked
      // this number for photos in the last 24 hours, a photo arriving back is
      // the reply we asked for: download it, attach it to the unit we asked
      // about, and confirm. Declining it here is what made the request a dead
      // end (media_declined_text_only_bot).
      // Only a PHOTO can be the answer to a photo request. A video, sticker or
      // document still gets the decline copy, and the database is not touched
      // for them.
      const isPhotoReply = String(messageType) === 'image' || String(messageType) === 'photo';
      const openRequests = isPhotoReply
        ? await openPhotoRequestsFor(String(sender)).catch(() => [] as string[])
        : [];
      if (openRequests.length > 0) {
        let media = envelopeMedia;
        if (media.length === 0 && openwaMessageId) {
          const download = await downloadOpenwaMedia(openwaMessageId, openwaSessionId);
          if (download.status === 'ok') media = download.media;
        }
        if (media.length > 0) {
          const attached = await attachOwnerPhotos(openRequests, media, String(sender)).catch(() => 0);
          await sendWhatsAppReply(
            sender,
            attached > 0
              ? `وصلت ${attached} صورة واتضافت على الوحدة (${openRequests.join('، ')}). شكراً لتعاونك 🙏`
              : 'وصلتنا الصور، بس حصلت مشكلة في ربطها بالوحدة. فريقنا هيتواصل معاك.',
          );
          return NextResponse.json({
            status: 'success',
            type: attached > 0 ? 'owner_photos_attached' : 'owner_photos_failed',
            units: openRequests,
            attached,
            processed_at: new Date().toISOString(),
          });
        }
      }

      await sendWhatsAppReply(sender, botMediaDeclineMessage(), { sessionId: openwaSessionId });
      return NextResponse.json({
        status: 'success',
        type: 'media_declined_text_only_bot',
        media_type: String(messageType),
        processed_at: new Date().toISOString(),
      });
    }

    if (!message) {
      return NextResponse.json({ error: "Empty signal ignored" }, { status: 400 });
    }

    let replyText = null;

    if (isGroup) {
      // ── PHASE 2: owner intake groups use the DURABLE intake path ──
      // (August Owners group → OwnerListingIntakeService: durable record
      // before clarification, reply merging, dedupe, media storage, canonical
      // listing exactly once, REVIEW_REQUIRED staging.) Broker/other groups
      // keep the existing parser path.
      if (AugustOwnersAgentService.isAugustOwnersGroup(group)) {
        let media = envelopeMedia;
        if (media.length === 0 && envelopeHasMedia && openwaMessageId) {
          const download = await downloadOpenwaMedia(openwaMessageId, openwaSessionId);
          if (download.status === 'ok') media = download.media;
        }
        const result = await AugustOwnersAgentService.processGroupMessage({
          rawMessage: message,
          sender,
          group,
          groupId: (body as any).from,
          messageId: openwaMessageId,
          quotedMessageId: openwaQuotedMessageId,
          media: media.length > 0 ? { data: media[0].data, mimeType: media[0].mimeType } : undefined,
        });
        // FAIL-CLOSED surface: intake errors return 5xx so the provider retries.
        if (result.action === 'error') {
          return NextResponse.json({ status: 'error', error: 'intake processing failed' }, { status: 503 });
        }
        return NextResponse.json({
          status: 'success',
          type: 'owner_group_intake',
          action: result.action,
          intake: result.listingCode ?? null,
          missing_fields: result.missingFields ?? [],
          processed_at: new Date().toISOString(),
        });
      }

      // Trigger AI Neural Processing for Listings (broker groups)
      const result = await WhatsAppParserService.processIncomingMessage(message, sender, group);
      return NextResponse.json({ 
        status: "success", 
        id: result.id,
        ai_confidence: "high",
        processed_at: new Date().toISOString()
      });
    } else {
      // 0. Strict opt-out handling: record canonical number, cancel pending
      // follow-ups across all lines, and send confirmation ONCE only.
      if (isOptOutText(message)) {
        const alreadyOptedOut = await isOptedOut(sender);
        await recordOptOut({
          phone: sender,
          rawPhone: sender,
          triggerMessage: message,
          sourceLine: openwaSessionId || 'webhook',
        });
        const { cancelled } = await cancelPendingFollowUps(sender);
        if (!alreadyOptedOut && sender) {
          const confirmText =
            (await laylaScriptBody('opt_out')) ||
            'تم إلغاء تسجيل رقم حضرتك من قائمة الرسائل بنجاح، ومش هتوصل لحضرتك أي رسائل تانية مننا. بنعتذر عن أي إزعاج وبنتمنى لحضرتك يوم سعيد.';
          await sendWhatsAppReply(sender, confirmText, { bypassOptOutGate: true });
        }
        return NextResponse.json({
          status: 'success',
          type: 'opt_out_recorded',
          confirmedOnce: !alreadyOptedOut,
          cancelledFollowUps: cancelled,
          processed_at: new Date().toISOString(),
        });
      }

      // 1. Check if incoming message is an Owner/Broker replying to an Availability Request
      const { AvailabilityVerificationService } = await import('@/lib/services/AvailabilityVerificationService');
      const ownerReplyResult = await AvailabilityVerificationService.handleOwnerReply({
        fromPhone: sender,
        replyText: message,
      });

      if (ownerReplyResult) {
        return NextResponse.json({
          status: 'success',
          type: 'availability_owner_reply_processed',
          matchedUnitCode: ownerReplyResult.matchedUnitCode,
          clientNotified: ownerReplyResult.clientNotified,
          processed_at: new Date().toISOString(),
        });
      }

      // 1b. Workflow #1 Direct Owner Inbound Reply Triage (CONTACTED rows):
      // Matches +20... replies against open CONTACTED owner listings — updates
      // same unit -> VERIFIED_OWNER, appends a new coded row for a different
      // unit from the same owner, or marks UNAVAILABLE / DO_NOT_CONTACT.
      try {
        const { normalizeEgyptPhone, triageOwnerInboundReply } = await import(
          '@/lib/services/OwnerOutreachService'
        );
        const senderE164 = normalizeEgyptPhone(sender);
        if (senderE164) {
          const { listRecords, updateRecord, insertRecord } = await import('@sierra-estates/db');
          const localPhone = `0${senderE164.slice(3)}`;
          const openCandidates = await listRecords<Record<string, unknown>>('listings', {
            where: [{ column: 'owner_phone', op: 'in', value: [senderE164, localPhone, senderE164.slice(1)] }],
            limit: 20,
          }).catch(() => [] as Record<string, unknown>[]);
          const openRows = openCandidates
            .filter((r) => {
              const raw = (r.raw_data && typeof r.raw_data === 'object' ? r.raw_data : {}) as Record<string, unknown>;
              const os = String(raw.outreach_status ?? '').toUpperCase();
              return ['CONTACTED', 'NO_REPLY_1', 'NO_REPLY_2', 'CLAIMED'].includes(os);
            })
            .map((r) => {
              const raw = (r.raw_data && typeof r.raw_data === 'object' ? r.raw_data : {}) as Record<string, unknown>;
              return {
                unitCode: String(r.code ?? r.unit_code ?? r.id ?? ''),
                ownerPhone: String(r.owner_phone ?? senderE164),
                compound: String(r.compound ?? ''),
                areaSqm: Number(r.area_sqm ?? 0) || null,
                price: Number(r.price ?? 0) || null,
                dealType: String(r.deal_type ?? 'sale'),
                outreachStatus: String(raw.outreach_status ?? 'CONTACTED'),
              };
            });

          if (openRows.length > 0) {
            const decision = triageOwnerInboundReply({
              fromPhone: senderE164,
              replyText: message,
              openRows,
            });
            const nowIso = new Date().toISOString();
            if (decision.action === 'update_existing' || decision.action === 'mark_unavailable' || decision.action === 'mark_do_not_contact') {
              const matched = openCandidates.find((r) => String(r.code ?? r.unit_code ?? r.id ?? '') === decision.targetUnitCode);
              if (matched?.id) {
                const prevRaw = (matched.raw_data && typeof matched.raw_data === 'object' ? matched.raw_data : {}) as Record<string, unknown>;
                await updateRecord('listings', String(matched.id), {
                  ...(decision.outreachStatus === 'UNAVAILABLE' ? { status: 'off-market', publish_status: 'REVIEW_REQUIRED' } : {}),
                  raw_data: {
                    ...prevRaw,
                    outreach_status: decision.outreachStatus,
                    last_owner_reply: message.slice(0, 500),
                    last_owner_reply_at: nowIso,
                  },
                  updatedAt: nowIso,
                }).catch(() => null);
              }
              return NextResponse.json({
                status: 'success',
                type: 'owner_outreach_reply_triaged',
                action: decision.action,
                unitCode: decision.targetUnitCode,
                outreachStatus: decision.outreachStatus,
                processed_at: nowIso,
              });
            }
            if (decision.action === 'append_new_row' && decision.newUnitCode) {
              await insertRecord('listings', {
                code: decision.newUnitCode,
                unit_code: decision.newUnitCode,
                owner_type: 'owner',
                owner_phone: senderE164,
                status: 'pending',
                publish_status: 'REVIEW_REQUIRED',
                description: message.slice(0, 1000),
                raw_data: {
                  outreach_status: 'VERIFIED_OWNER',
                  drive_media_status: 'MISSING_PHOTOS',
                  sourced_from: 'whatsapp_owner_second_unit',
                },
                updated_at: nowIso,
              }).catch(() => null);
              return NextResponse.json({
                status: 'success',
                type: 'owner_outreach_new_unit_appended',
                action: decision.action,
                newUnitCode: decision.newUnitCode,
                outreachStatus: decision.outreachStatus,
                processed_at: nowIso,
              });
            }
          }
        }
      } catch {
        // Soft-fail so existing DM conversational / Hermes / OpenClaw handlers still run
      }

      // 2. Check if incoming message is a Client confirming a viewing date
      const lower = message.toLowerCase();
      if (lower.includes('معاينة') || lower.includes('موعد') || lower.includes('بكرة') || lower.includes('viewing') || lower.includes('schedule') || lower.includes('visit')) {
        const viewingResult = await AvailabilityVerificationService.handleClientViewingConfirmation({
          clientPhone: sender,
          clientMessage: message,
        });
        if (viewingResult.scheduled) {
          return NextResponse.json({
            status: 'success',
            type: 'client_viewing_scheduled',
            viewingId: viewingResult.viewingId,
            processed_at: new Date().toISOString(),
          });
        }
      }

      // 2a. LEILA + OPENCLAW PRIMARY/FALLBACK (line-2 live clients ONLY, shared client_memory).
      // Owner outreach lines (line-6/line-7) are hard-blocked inside handleLine2ConciergeWithFailover.
      const businessNum = String(
        body.to ||
        body.To ||
        body.entry?.[0]?.changes?.[0]?.value?.metadata?.display_phone_number ||
        '',
      );
      if (process.env.LEILA_LINE2_ENABLED === 'true' && isLeilaAllowedChannel(openwaSessionId, businessNum)) {
        const leilaResult = await handleLine2ConciergeWithFailover({
          sessionId: openwaSessionId || 'line-2',
          businessNumber: businessNum,
          clientPhone: String(sender),
          message,
        });
        if (leilaResult.handled && leilaResult.replyText) {
          const sent = await sendWhatsAppReply(String(sender), leilaResult.replyText, {
            sessionId: openwaSessionId || 'line-2',
          });
          return NextResponse.json({
            status: 'handled',
            handledBy: leilaResult.activeAgent || 'leila',
            failoverTriggered: Boolean(leilaResult.failoverTriggered),
            skillUsed: leilaResult.skillUsed,
            sent,
            processed_at: new Date().toISOString(),
          });
        }
      }

      // 2b. HERMES — optional owner-PC reply agent. Existing opt-out,
      // owner-reply and viewing handlers above retain priority. Shadow only
      // records inbound work; live intercepts here so no second bot answers.
      const hermesMode = hermesClientReplyMode();
      if (hermesMode !== 'off') {
        const providerMessageId =
          openwaMessageId ||
          (typeof metaMessageObj?.id === 'string' ? metaMessageObj.id : '') ||
          String(body.MessageSid || body.messageId || body.message_id || body.id || '');
        const queued = await queueHermesInbound({
          phone: String(sender),
          message,
          messageId: providerMessageId,
          sessionId: openwaSessionId,
          businessNumber: String(
            body.to ||
            body.To ||
            body.entry?.[0]?.changes?.[0]?.value?.metadata?.display_phone_number ||
            '',
          ),
        });
        if (queued.mode === 'live') {
          return NextResponse.json({
            status: 'queued',
            handledBy: 'hermes',
            queueId: queued.id,
            duplicate: Boolean(queued.duplicate),
            processed_at: new Date().toISOString(),
          });
        }
      }

      // 2b-ii. OPENCLAW SALES ARENA — parallel 2-line sales agent (line-4, line-5).
      // Strictly disjoint from Hermes lines (line-2, line-3); enforces identical
      // eligible-inventory, grounding, citation, and opt-out gates.
      let openclawArenaShadow: Record<string, unknown> | null = null;
      if (openclawSalesMode() !== 'off') {
        const openclawResult = await handleOpenClawSalesInbound({
          phone: String(sender),
          message,
          messageId: openwaMessageId,
          sessionId: openwaSessionId,
          businessNumber: String(
            body.to ||
            body.To ||
            body.entry?.[0]?.changes?.[0]?.value?.metadata?.display_phone_number ||
            '',
          ),
        });
        if (openclawResult.handled && openclawResult.mode === 'live') {
          return NextResponse.json({
            status: 'success',
            handledBy: 'openclaw-sales-arena',
            sessionId: openwaSessionId ?? null,
            decision: openclawResult.decision ?? 'handoff',
            groundingPassed: Boolean(openclawResult.groundingPassed),
            handoffReason: openclawResult.handoffReason ?? null,
            citedUnitIds: openclawResult.citedUnitIds ?? [],
            dispatched: Boolean(openclawResult.dispatched),
            latencyMs: openclawResult.latencyMs ?? null,
            processed_at: new Date().toISOString(),
          });
        }
        if (openclawResult.mode === 'shadow' && openclawResult.decision) {
          openclawArenaShadow = {
            mode: 'shadow',
            decision: openclawResult.decision,
            groundingPassed: openclawResult.groundingPassed,
            handoffReason: openclawResult.handoffReason ?? null,
            citedUnitIds: openclawResult.citedUnitIds ?? [],
            latencyMs: openclawResult.latencyMs ?? null,
          };
        }
      }

      // 2c. HORMUZ — legacy grounded reply agent. Hermes live mode returns
      // above, preventing two agents from answering the same client.
      let hormuzSent = false;
      let legacySent = false;
      const { runHormuz } = await import('@/lib/whatsapp/route-hook');
      const hormuz = await runHormuz({ message, sender });

      if (hormuz && hormuz.mode === 'live') {
        // Live: Hormuz's words, or a handoff line. Never the legacy path, so
        // two different answers can never reach the same client.
        // The module guarantees the notice; applying it here too costs nothing
        // now that the helper is idempotent, and covers a module that changes.
        const hormuzText = hormuz.result.text ? withCairoPlazaNotice(hormuz.result.text) : null;
        if (hormuzText) {
          // The boolean means "a message left the building", not "there was
          // text". A send that failed or degraded to the simulation provider is
          // a failed send, and it says so in the response instead of reporting
          // dispatched: true because we had something to say.
          hormuzSent = hormuzText ? await sendWhatsAppReply(sender, hormuzText, { sessionId: openwaSessionId }) : false;
        }
        return NextResponse.json({
          status: 'success',
          handledBy: 'hormuz',
          decision: hormuz.result.decision,
          handoffReason: hormuz.result.handoffReason ?? null,
          citedUnitIds: hormuz.result.citedUnitIds,
          dispatched: hormuzSent,
          sendFailed: Boolean(hormuzText) && !hormuzSent,
          processed_at: new Date().toISOString(),
        });
      }

      // 3. Fall back to standard Conversational AI for Direct Messages (ECC Memory)
      const { WhatsAppConversationalService } = await import('@/lib/services/WhatsAppConversationalService');
      replyText = await WhatsAppConversationalService.processDirectMessage(message, sender);

      // MANDATORY Cairo Plaza notice: any auto-reply that discusses (or was
      // prompted by a message discussing) Cairo Plaza El-Mataria carries the
      // official Booking & Contracting steps verbatim at the bottom —
      // announcement/DISCLAIMER-POLICY.md. Exact text, never altered.
      if (replyText && (mentionsCairoPlaza(message) || mentionsCairoPlaza(replyText))) {
        replyText = withCairoPlazaNotice(replyText);
      }
      
      // Attempt Outbound Meta Dispatch if configured
      if (replyText && sender) {
        legacySent = await sendWhatsAppReply(sender, replyText, { sessionId: openwaSessionId });
      }

      return NextResponse.json({ 
        status: "success", 
        replyMessage: replyText,
        dispatched: legacySent,
        sendFailed: !legacySent,
        // Shadow mode only: what Hormuz would have said. Nothing here reached
        // the client, and nothing here changes what the client received.
        hormuz: hormuz
          ? {
              mode: hormuz.mode,
              decision: hormuz.result.decision,
              handoffReason: hormuz.result.handoffReason ?? null,
              wouldHaveSaid: hormuz.result.text ?? null,
              citedUnitIds: hormuz.result.citedUnitIds,
            }
          : null,
        openclawArena: openclawArenaShadow,
        processed_at: new Date().toISOString()
      });
    }

  } catch (error) {
    console.error("🚨 Webhook Critical Failure:", error);
    return NextResponse.json({ error: "Internal processing error" }, { status: 500 });
  }
}

/**
 * GET Handler for Webhook Verification (Required by Meta/Twilio)
 */
export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const mode = searchParams.get('hub.mode');
  const token = searchParams.get('hub.verify_token');
  const challenge = searchParams.get('hub.challenge');

  // Verify the webhook setup
  if (mode === 'subscribe' && token === process.env.WHATSAPP_VERIFY_TOKEN) {
    return new Response(challenge, { status: 200 });
  }

  return NextResponse.json({ status: "Sierra Estates Webhook Active" });
}
