import { NextRequest, NextResponse } from 'next/server';
import { verifyAdminRequest, unauthorizedResponse } from '@/lib/server/auth-guard';
import { insertRecord } from '@sierra-estates/db';
import { gateOutbound } from '@/lib/whatsapp/opt-out';
import { logger } from '@/lib/logger';
import { isInternalForward } from '@/lib/server/agent-forward';
import { sendViaOpenwaGateway } from '@/lib/server/twilio-client';
import { isLineAllowedForOwnerAuto } from '@/lib/openwa-config';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';


interface RecipientItem {
  phone: string;
  name?: string;
}

/** Egyptian prefix normalization: never duplicate 00 or the country code. */
function normalizeEgyptianDigits(cleanDigits: string): string {
  let normalizedDigits = cleanDigits;
  while (normalizedDigits.startsWith('00')) {
    normalizedDigits = normalizedDigits.slice(2);
  }
  if (/^20201[0125]\d{8}$/.test(normalizedDigits)) return normalizedDigits.slice(2);
  if (/^2201[0125]\d{8}$/.test(normalizedDigits)) return normalizedDigits.slice(1);
  if (/^2001[0125]\d{8}$/.test(normalizedDigits)) return `20${normalizedDigits.slice(3)}`;
  if (/^01[0125]\d{8}$/.test(normalizedDigits)) return `20${normalizedDigits.slice(1)}`;
  if (/^1[0125]\d{8}$/.test(normalizedDigits)) return `20${normalizedDigits}`;
  return normalizedDigits;
}

/**
 * POST /api/admin/whatsapp/direct-send
 *
 * Dispatches an instant, human-simulated WhatsApp outreach message directly through
 * the active OpenWA multi-session gateway pool (port 2785) with stealth presence simulation
 * (sendSeen, simulateTyping, natural typing delay, and jitter).
 */
export async function POST(req: NextRequest) {
  // In-process forward from broker-batch, which has already authenticated the caller.
  const auth = isInternalForward(req)
    ? { authenticated: true, uid: 'agent-token', email: 'whatsapp-agent' }
    : await verifyAdminRequest(req);
  if (!auth.authenticated) {
    return unauthorizedResponse('Authorized personnel only');
  }

  try {
    const json = await req.json().catch(() => ({}));
    const { recipients: rawRecipients, body: rawBody, sessionId = 'auto' } = json;

    if (!rawBody || typeof rawBody !== 'string' || !rawBody.trim()) {
      return NextResponse.json({ success: false, error: 'Message body is required' }, { status: 400 });
    }

    if (!rawRecipients || (!Array.isArray(rawRecipients) && typeof rawRecipients !== 'string')) {
      return NextResponse.json({ success: false, error: 'Recipients list is required' }, { status: 400 });
    }

    // Normalize recipients
    const recipients: RecipientItem[] = [];
    if (Array.isArray(rawRecipients)) {
      for (const item of rawRecipients) {
        if (typeof item === 'string' && item.trim()) {
          recipients.push({ phone: item.trim() });
        } else if (item && typeof item === 'object' && item.phone) {
          recipients.push({ phone: String(item.phone).trim(), name: item.name ? String(item.name).trim() : undefined });
        }
      }
    } else if (typeof rawRecipients === 'string') {
      const parts = rawRecipients.split(/[\n,;]+/).map((p) => p.trim()).filter((p) => p.length >= 6);
      for (const p of parts) {
        recipients.push({ phone: p });
      }
    }

    if (recipients.length === 0) {
      return NextResponse.json({ success: false, error: 'No valid recipient phone numbers provided' }, { status: 400 });
    }

    // Max batch limit for direct instant dispatch to prevent accidental mass blast
    const MAX_DIRECT_BATCH = 20;
    const batch = recipients.slice(0, MAX_DIRECT_BATCH);

<<<<<<< HEAD
    // Resolve safe owner-only pool lazily (only after group/opt-out guardrails pass)
    // so VIP (+201092048333 / line-2) and 011 client lines are NEVER picked by round-robin.
    let explicitPool: string[] | undefined =
      sessionId && sessionId !== 'auto' ? [String(sessionId)] : undefined;
    const resolveSafeOwnerPool = async (): Promise<{ pool?: string[]; status?: number; error?: string }> => {
      if (explicitPool) return { pool: explicitPool };
=======
    // Recipient checks that must answer before the gateway is consulted. A group
    // recipient gets "Group messaging blocked" whether or not the gateway is up,
    // and the gateway's session-role check below only governs sends that could
    // actually leave. The group guardrail used to sit inside the send loop, which
    // put it after the session-role fetch and turned it into a 503 whenever the
    // gateway was unreachable.
    const results: Array<{
      phone: string;
      ok: boolean;
      messageId?: string;
      session?: string;
      error?: string;
    }> = [];

    const pending: Array<{ recipient: RecipientItem; normalizedDigits: string }> = [];
    for (const recipient of batch) {
      const cleanDigits = recipient.phone.replace(/\D/g, '');
      if (cleanDigits.length < 8) {
        results.push({ phone: recipient.phone, ok: false, error: 'Invalid phone number format' });
        continue;
      }

      const normalizedDigits = normalizeEgyptianDigits(cleanDigits);
      const chatId = `${normalizedDigits}@c.us`;

      // Group safety guardrail
      if (chatId.includes('@g.us') || chatId.startsWith('120363')) {
        results.push({ phone: recipient.phone, ok: false, error: 'Group messaging blocked by safety guard' });
        continue;
      }

      pending.push({ recipient, normalizedDigits });
    }

    // Resolve safe owner-only pool when sessionId === 'auto' so VIP (+201092048333 / line-2)
    // and 011 client lines are NEVER picked by round-robin.
    let explicitPool: string[] | undefined =
      sessionId && sessionId !== 'auto' ? [String(sessionId)] : undefined;
    // Nothing left to send (every recipient was refused above): the gateway's
    // session roles are irrelevant, so do not turn a blocked batch into a 503.
    if (pending.length > 0 && !explicitPool) {
>>>>>>> ce8fd7f1886cd546db50582a823d8b2075fc6e07
      const gwBase = (
        process.env.WHATSAPP_API_URL ||
        process.env.WHATSAPP_GATEWAY_URL ||
        'http://127.0.0.1:2785'
      ).replace(/\/+$/, '');
      const gwKey = process.env.OPENWA_ADMIN_API_KEY || process.env.WHATSAPP_API_KEY || '';
      try {
        const sRes = await fetch(`${gwBase}/api/sessions`, {
          headers: gwKey ? { 'X-API-Key': gwKey } : {},
          signal: AbortSignal.timeout(4000),
          cache: 'no-store',
        });
        if (!sRes.ok) {
          return {
            status: 503,
            error: 'Cannot verify line roles on gateway for auto dispatch — select a specific line or restore gateway connectivity',
          };
        }
        const list = (await sRes.json().catch(() => null)) as Array<{ id?: string; phone?: string | null; status?: string }> | null;
        if (!Array.isArray(list)) {
          return {
            status: 502,
            error: 'Malformed gateway sessions list — refusing auto dispatch to protect VIP/client lines',
          };
        }
        const safeOwners = list
          .filter((s) => s?.id && String(s.status || '').toLowerCase() === 'ready' && isLineAllowedForOwnerAuto(String(s.id), s.phone))
          .map((s) => String(s.id));
        if (safeOwners.length === 0) {
          return {
            error: 'No ready 010 owner/scraping line available for auto dispatch (VIP +201092048333 and 011 client lines are protected)',
          };
        }
        explicitPool = safeOwners;
        return { pool: explicitPool };
      } catch (err) {
        return {
          status: 503,
          error: `Gateway unreachable for role verification: ${(err as Error)?.message || 'timeout'}`,
        };
      }
    };

    for (const { recipient, normalizedDigits } of pending) {
      const chatId = `${normalizedDigits}@c.us`;

      // Strict opt-out guardrail
      const gate = await gateOutbound(normalizedDigits);
      if (!gate.allowed) {
        results.push({ phone: recipient.phone, ok: false, error: gate.reason || 'outbound_gate_unavailable' });
        continue;
      }

      // Personalize message body
      let personalizedText = rawBody;
      if (recipient.name) {
        personalizedText = personalizedText.replace(/\{\{name\}\}/gi, recipient.name);
      }

      // Send through the shared OpenWA gateway helper. The previous inline fetch
      // sent NO gateway API key, so the gateway answered 403 for every recipient
      // (and it could not resolve a session). The helper attaches X-API-Key,
      // resolves the session id and honours the 4-line pool. `chatId` is passed
      // through verbatim because it is already a normalized `<digits>@c.us` id.
      try {
        const resolved = await resolveSafeOwnerPool();
        if (!resolved.pool) {
          results.push({
            phone: recipient.phone,
            ok: false,
            error: resolved.error || 'Cannot verify safe owner line pool',
          });
          continue;
        }
        const gw = await sendViaOpenwaGateway(
          chatId,
          personalizedText,
          resolved.pool,
        );

        if (!gw.ok) {
          results.push({
            phone: recipient.phone,
            ok: false,
            error: gw.error || 'gateway send failed',
          });
          continue;
        }

        const msgId = gw.sid || `msg_${Date.now()}`;
        const usedSession = gw.session || sessionId;

        results.push({
          phone: recipient.phone,
          ok: true,
          messageId: msgId,
          session: usedSession,
        });

        // Record activity log in database for full audit observability
        const now = new Date().toISOString();
        await insertRecord('activities', {
          type: 'whatsapp_direct_sent',
          actorId: auth.uid || 'admin',
          actorName: auth.email || 'Admin Workstation',
          description: `Direct WhatsApp message sent to ${recipient.phone} via line ${usedSession}`,
          relatedId: msgId,
          relatedType: 'whatsapp_message',
          metadata: {
            phone: recipient.phone,
            session: usedSession,
            messageId: msgId,
            bodySnippet: personalizedText.slice(0, 100),
          },
          createdAt: now,
        }).catch((e: Error) => logger.warn(`[DIRECT_SEND] Activity log write skipped: ${e.message}`));
      } catch (sendErr: any) {
        results.push({
          phone: recipient.phone,
          ok: false,
          error: sendErr?.message || 'Failed to dispatch via gateway',
        });
      }
    }

    const sentCount = results.filter((r) => r.ok).length;
    const failedCount = results.filter((r) => !r.ok).length;

    return NextResponse.json({
      success: sentCount > 0,
      sentCount,
      failedCount,
      totalRequested: batch.length,
      results,
      message: `Direct dispatch completed: ${sentCount} sent, ${failedCount} failed`,
    });
  } catch (error: any) {
    logger.error('[WHATSAPP_DIRECT_SEND]', error.message);
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}
