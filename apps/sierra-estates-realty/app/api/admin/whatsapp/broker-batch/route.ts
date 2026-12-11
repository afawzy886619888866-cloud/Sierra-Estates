import { NextRequest, NextResponse } from 'next/server';
import { verifyAdminRequest, unauthorizedResponse } from '@/lib/server/auth-guard';
import { POST as directSend } from '../direct-send/route';
import {
  INTERNAL_FORWARD_HEADER,
  INTERNAL_FORWARD_SECRET,
  confirmCodeValid,
  makeConfirmCode,
} from '@/lib/server/agent-forward';
import { isSendArmed, verifyAgentToken } from '@/lib/server/agent-token-store';
import { recordActivityBatch } from '@/lib/server/activity-journal';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Exact phrase the caller must send to really dispatch. Anything else is a dry run. */
const CONFIRM_PHRASE = 'SEND_APPROVED_BROKER_MESSAGES';
/** Keep each HTTP call short: the gateway emulates typing (up to 45s per message). */
const MAX_ITEMS_PER_CALL = 3;

interface BatchItem {
  phone: string;
  name?: string;
  body: string;
}

/**
 * POST /api/admin/whatsapp/broker-batch
 *
 * Sends a DIFFERENT approved message to each recipient (the existing
 * direct-send route sends one body to everyone). Every item is delivered through
 * direct-send, so the same admin auth, opt-out gate, group guard, human typing
 * simulation, line rotation and activity log apply.
 *
 * Safety: dry run by default. Real sending needs confirm === CONFIRM_PHRASE.
 * At most MAX_ITEMS_PER_CALL items per call; the caller loops.
 */
export async function POST(req: NextRequest) {
  // Two ways in: (1) admin browser session (the UI page), (2) agent bearer token
  // (WHATSAPP_AGENT_TOKEN env, or the one saved on the broker-batch admin page) for an outside agent. Agent calls are dry-run unless
  // WHATSAPP_AGENT_SEND_ENABLED=true AND a confirmCode from a matching dry run is sent.
  const bearer = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '').trim();
  const isAgent = await verifyAgentToken(bearer);
  // The verified token itself keys the confirm-code HMAC.
  const agentToken = isAgent ? bearer : '';
  if (!isAgent) {
    const auth = await verifyAdminRequest(req);
    if (!auth.authenticated) return unauthorizedResponse('Authorized personnel only');
  }

  const json = await req.json().catch(() => ({}));
  const rawItems: unknown = json?.items;
  if (!Array.isArray(rawItems) || rawItems.length === 0) {
    return NextResponse.json({ success: false, error: 'items[] is required' }, { status: 400 });
  }
  if (rawItems.length > MAX_ITEMS_PER_CALL) {
    return NextResponse.json(
      { success: false, error: `At most ${MAX_ITEMS_PER_CALL} items per call` },
      { status: 400 },
    );
  }

  const items: BatchItem[] = [];
  const seen = new Set<string>();
  for (const it of rawItems as any[]) {
    const phone = String(it?.phone ?? '').trim();
    const body = typeof it?.body === 'string' ? it.body : '';
    const digits = phone.replace(/\D/g, '');
    if (digits.length < 8 || !body.trim()) {
      return NextResponse.json({ success: false, error: `Invalid item for phone "${phone}"` }, { status: 400 });
    }
    if (seen.has(digits)) {
      return NextResponse.json({ success: false, error: `Duplicate phone in call: ${phone}` }, { status: 400 });
    }
    seen.add(digits);
    items.push({ phone, name: it?.name ? String(it.name) : undefined, body });
  }

  let live: boolean;
  if (isAgent) {
    const enabled = await isSendArmed();
    const code = typeof json?.confirmCode === 'string' ? json.confirmCode : '';
    live = enabled && code.length > 0 && confirmCodeValid(agentToken, items, code);
    if (code && !live) {
      return NextResponse.json(
        { success: false, error: enabled ? 'confirmCode invalid or expired. Run a dry run again with the same items.' : 'Live sending is disabled (not armed on the admin page).' },
        { status: 403 },
      );
    }
  } else {
    live = json?.confirm === CONFIRM_PHRASE;
  }
  if (!live) {
    return NextResponse.json({
      success: true,
      dryRun: true,
      wouldSend: items.map((i) => ({ phone: i.phone, chars: i.body.length })),
      ...(isAgent ? { confirmCode: makeConfirmCode(agentToken, items), confirmCodeValidMinutes: 10, liveSendingEnabled: await isSendArmed() } : {}),
      message: 'Dry run only. Nothing was sent.',
    });
  }

  const results: Array<{ phone: string; ok: boolean; error?: string; messageId?: string; session?: string }> = [];
  for (const item of items) {
    const forwarded = new NextRequest(new URL('/api/admin/whatsapp/direct-send', req.url), {
      method: 'POST',
      headers: (() => {
        const h = new Headers(req.headers);
        h.set(INTERNAL_FORWARD_HEADER, INTERNAL_FORWARD_SECRET);
        return h;
      })(),
      body: JSON.stringify({
        recipients: [{ phone: item.phone, name: item.name }],
        body: item.body,
        sessionId: json?.sessionId || 'auto',
      }),
    });
    const res = await directSend(forwarded);
    const out: any = await res.json().catch(() => ({}));
    const r = Array.isArray(out?.results) ? out.results[0] : undefined;
    results.push({
      phone: item.phone,
      ok: Boolean(r?.ok),
      error: r?.ok ? undefined : r?.error || out?.error || `HTTP ${res.status}`,
      messageId: r?.messageId,
      session: r?.session,
    });
  }

  const sent = results.filter((r) => r.ok).length;
  // Journal the real sends only (this branch runs after the arm + confirm-code
  // gates); a dry run returns above and writes nothing.
  await recordActivityBatch(
    results.map((r) => ({
      kind: 'send' as const,
      channel: 'whatsapp',
      actor: 'broker-batch',
      entity: 'broker',
      entityId: r.phone,
      summary: r.ok
        ? `Broker message sent to ${r.phone}`
        : `Broker message failed for ${r.phone}: ${r.error ?? 'unknown error'}`,
      details: { ok: r.ok, messageId: r.messageId ?? null, session: r.session ?? null, batchSize: items.length },
      source: 'broker-batch',
    })),
  );
  return NextResponse.json({ success: sent > 0, dryRun: false, sent, failed: results.length - sent, results });
}
