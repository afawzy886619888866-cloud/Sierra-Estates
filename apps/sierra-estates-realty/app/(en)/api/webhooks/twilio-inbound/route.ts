import { NextRequest, NextResponse } from 'next/server';
import { isValidTwilioSignature, getTwilioInboundWebhookUrl, twilioConfigured } from '@/lib/server/twilio-client';
import { OmnichannelChatService } from '@/lib/services/OmnichannelChatService';
import { logger } from '@/lib/logger';
import { hermesClientReplyMode, queueHermesInbound } from '@/lib/server/hermes-client-replies';
import { findActiveOwnerNegotiationByPhone } from '@/lib/server/whatsapp-queue';
import { cancelPendingFollowUps, isOptOutText, recordOptOut } from '@/lib/whatsapp/opt-out';

/**
 * Inbound WhatsApp webhook for the 4 real Twilio senders (register this URL —
 * NEXT_PUBLIC_SITE_URL + /api/webhooks/twilio-inbound — as each number's
 * "incoming message" webhook in the Twilio Console / Messaging Service).
 *
 * Twilio POSTs application/x-www-form-urlencoded, NOT JSON — unlike this. The
 * other inbound routes (webhooks/whatsapp, ingest/whatsapp) call req.json()
 * unconditionally, which would throw on every real Twilio inbound message;
 * this route exists specifically to parse Twilio's actual wire format and
 * validate its signature, then hands off to the same unified router
 * (OmnichannelChatService) those other routes use downstream.
 *
 * No TwiML reply is returned — outbound replies go through the async
 * queue/dispatch worker like every other send in this system, not a
 * synchronous webhook response.
 */
export async function POST(req: NextRequest) {
  try {
    const form = await req.formData();
    const params: Record<string, string> = {};
    for (const [key, value] of form.entries()) {
      params[key] = String(value);
    }

    // Signature validation used to be skipped whenever TWILIO_AUTH_TOKEN was
    // unset (FAIL-OPEN), so an unconfigured deployment accepted forged inbound
    // messages from anyone. Fail CLOSED in production, keep the unvalidated
    // path in development — same shape as lib/server/cron-auth.ts.
    if (twilioConfigured) {
      const url = getTwilioInboundWebhookUrl();
      const signature = req.headers.get('x-twilio-signature');
      if (!url || !isValidTwilioSignature(signature, url, params)) {
        logger.warn('[twilio-inbound] rejected request with invalid/missing X-Twilio-Signature');
        return NextResponse.json({ error: 'Invalid signature' }, { status: 403 });
      }
    } else if (process.env.NODE_ENV === 'production') {
      logger.error('[twilio-inbound] TWILIO_AUTH_TOKEN not set — rejecting all requests');
      return NextResponse.json({ error: 'Webhook is not configured' }, { status: 503 });
    } else {
      logger.warn('[twilio-inbound] TWILIO_AUTH_TOKEN not set — signature validation skipped (development only)');
    }

    const from = (params.From || '').replace(/^whatsapp:/, '');
    const body = params.Body || '';
    const profileName = params.ProfileName || from;

    if (!from || !body) {
      return NextResponse.json({ ok: true, ignored: 'missing From/Body' });
    }

    // Respect opt-out before queueing or invoking any conversational agent.
    if (isOptOutText(body)) {
      const recorded = await recordOptOut({
        phone: from,
        rawPhone: from,
        triggerMessage: body,
        sourceLine: params.To || 'twilio',
      });
      if (!recorded.ok) {
        logger.error('[twilio-inbound] opt-out could not be persisted; refusing further processing');
        return NextResponse.json({ error: 'Opt-out could not be persisted' }, { status: 503 });
      }
      await cancelPendingFollowUps(from).catch(() => undefined);
      return NextResponse.json({ ok: true, actionTaken: 'opt_out_recorded' });
    }

    // Owner negotiation replies remain with their existing workflow.
    let ownerNegotiation: unknown = null;
    let ownerLookupAvailable = true;
    try {
      ownerNegotiation = await findActiveOwnerNegotiationByPhone(from);
    } catch (error) {
      ownerLookupAvailable = false;
      logger.warn('[twilio-inbound] owner negotiation check failed; leaving this message on the existing route', error);
    }
    if (ownerLookupAvailable && !ownerNegotiation) {
      const mode = hermesClientReplyMode();
      if (mode !== 'off') {
        const queued = await queueHermesInbound({
          phone: from,
          message: body,
          messageId: params.MessageSid || '',
          businessNumber: params.To || '',
        });
        if (queued.mode === 'live') {
          return NextResponse.json({
            ok: true,
            status: 'queued',
            handledBy: 'hermes',
            queueId: queued.id,
            duplicate: Boolean(queued.duplicate),
          });
        }
      }
    }

    const result = await OmnichannelChatService.handleIncomingMessage({
      platform: 'whatsapp',
      senderId: from,
      senderName: profileName,
      text: body,
    });

    return NextResponse.json({ ok: true, actionTaken: result.actionTaken });
  } catch (error: any) {
    logger.error('[twilio-inbound] error:', error);
    return NextResponse.json({ error: error?.message || 'inbound processing failed' }, { status: 500 });
  }
}

export async function GET() {
  return NextResponse.json({ status: 'active', service: 'Twilio WhatsApp Inbound Webhook' });
}
