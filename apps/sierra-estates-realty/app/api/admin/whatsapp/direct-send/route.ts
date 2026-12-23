import { NextRequest, NextResponse } from 'next/server';
import { verifyAdminRequest, unauthorizedResponse } from '@/lib/server/auth-guard';
import { insertRecord } from '@sierra-estates/db';
import { gateOutbound } from '@/lib/whatsapp/opt-out';
import { logger } from '@/lib/logger';
import { isInternalForward } from '@/lib/server/agent-forward';
import { sendViaOpenwaGateway } from '@/lib/server/twilio-client';
import { isLineAllowedForOwnerAuto } from '@/lib/openwa-config';
import { SiteConfig } from '@/lib/config';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';


interface RecipientItem {
  phone: string;
  name?: string;
  compound?: string;
  code?: string;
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
    const {
      recipients: rawRecipients,
      body: rawBody,
      sessionId = 'auto',
      sessionIds: rawSessionIds,
      limit: rawLimit,
    } = json;

    const requestedSessionIds: string[] = Array.isArray(rawSessionIds)
      ? Array.from(
          new Set(
            rawSessionIds
              .map((s) => String(s || '').trim())
              .filter((s) => Boolean(s) && s !== 'auto'),
          ),
        )
      : [];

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
          recipients.push({
            phone: String(item.phone).trim(),
            name: item.name ? String(item.name).trim() : undefined,
            compound: item.compound ? String(item.compound).trim() : undefined,
            code: item.code ? String(item.code).trim() : undefined,
          });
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

    // Max batch limit for direct instant dispatch to prevent accidental mass blast.
    // Callers may pass `limit` (e.g., "send first 40") capped cleanly at 60.
    const MAX_DIRECT_BATCH = 60;
    const requestedCap =
      typeof rawLimit === 'number' && Number.isFinite(rawLimit) && rawLimit > 0
        ? Math.min(Math.floor(rawLimit), MAX_DIRECT_BATCH)
        : MAX_DIRECT_BATCH;
    const batch = recipients.slice(0, requestedCap);
    const truncated = recipients.length > batch.length;

    // Recipient checks that must answer before the gateway is consulted. A group
    // recipient gets "Group messaging blocked" whether or not the gateway is up,
    // and the gateway's session-role check below only governs sends that could
    // actually leave.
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

    // Resolve safe owner-only pool lazily (only after group/opt-out guardrails pass)
    // so VIP (SiteConfig.contact.whatsappE164 / line-4) and 011 client lines are NEVER picked by round-robin.
    let explicitPool: string[] | undefined =
      requestedSessionIds.length > 0
        ? requestedSessionIds
        : sessionId && sessionId !== 'auto'
          ? [String(sessionId)]
          : undefined;
    const resolveSafeOwnerPool = async (): Promise<{ pool?: string[]; error?: string }> => {
      if (explicitPool) return { pool: explicitPool };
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
            error: 'Cannot verify line roles on gateway for auto dispatch — select a specific line or restore gateway connectivity',
          };
        }
        const list = (await sRes.json().catch(() => null)) as Array<{ id?: string; phone?: string | null; status?: string }> | null;
        if (!Array.isArray(list)) {
          return {
            error: 'Malformed gateway sessions list — refusing auto dispatch to protect VIP/client lines',
          };
        }
        const safeOwners = list
          .filter((s) => s?.id && String(s.status || '').toLowerCase() === 'ready' && isLineAllowedForOwnerAuto(String(s.id), s.phone))
          .map((s) => String(s.id));
        if (safeOwners.length === 0) {
          return {
            error: `No ready 010 owner/scraping line available for auto dispatch (VIP ${SiteConfig.contact.whatsappE164} and 011 client lines are protected)`,
          };
        }
        explicitPool = safeOwners;
        return { pool: explicitPool };
      } catch (err) {
        return {
          error: `Gateway unreachable for role verification: ${(err as Error)?.message || 'timeout'}`,
        };
      }
    };

    const bySession: Record<string, { sent: number; failed: number }> = {};
    let rrIdx = 0;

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
      if (recipient.compound) {
        personalizedText = personalizedText.replace(/\{\{compound\}\}/gi, recipient.compound);
      }
      if (recipient.code) {
        personalizedText = personalizedText.replace(/\{\{code\}\}/gi, recipient.code);
      }

      // Send through the shared OpenWA gateway helper. When multiple lines are
      // chosen explicitly, distribute recipients evenly round-robin.
      try {
        const resolved = await resolveSafeOwnerPool();
        if (!resolved.pool || resolved.pool.length === 0) {
          results.push({
            phone: recipient.phone,
            ok: false,
            error: resolved.error || 'Cannot verify safe owner line pool',
          });
          continue;
        }
        const targetPool =
          resolved.pool.length > 1
            ? [resolved.pool[rrIdx++ % resolved.pool.length]]
            : resolved.pool;
        const gw = await sendViaOpenwaGateway(
          chatId,
          personalizedText,
          targetPool,
        );

        const attemptedSession = gw.session || targetPool[0] || sessionId;
        if (!bySession[attemptedSession]) {
          bySession[attemptedSession] = { sent: 0, failed: 0 };
        }

        if (!gw.ok) {
          bySession[attemptedSession].failed += 1;
          results.push({
            phone: recipient.phone,
            ok: false,
            session: attemptedSession,
            error: gw.error || 'gateway send failed',
          });
          continue;
        }

        const msgId = gw.sid || `msg_${Date.now()}`;
        const usedSession = attemptedSession;
        bySession[usedSession].sent += 1;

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
      totalInput: recipients.length,
      truncated,
      bySession,
      results,
      message: `Direct dispatch completed: ${sentCount} sent, ${failedCount} failed`,
    });
  } catch (error: any) {
    logger.error('[WHATSAPP_DIRECT_SEND]', error.message);
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}
