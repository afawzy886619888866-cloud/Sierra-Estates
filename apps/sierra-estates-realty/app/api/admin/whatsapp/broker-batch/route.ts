import { NextRequest, NextResponse } from 'next/server';
import { verifyAdminRequest, unauthorizedResponse } from '@/lib/server/auth-guard';
import { POST as directSend } from '../direct-send/route';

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
  const auth = await verifyAdminRequest(req);
  if (!auth.authenticated) return unauthorizedResponse('Authorized personnel only');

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

  const live = json?.confirm === CONFIRM_PHRASE;
  if (!live) {
    return NextResponse.json({
      success: true,
      dryRun: true,
      wouldSend: items.map((i) => ({ phone: i.phone, chars: i.body.length })),
      message: 'Dry run only. Nothing was sent.',
    });
  }

  const results: Array<{ phone: string; ok: boolean; error?: string; messageId?: string; session?: string }> = [];
  for (const item of items) {
    const forwarded = new NextRequest(new URL('/api/admin/whatsapp/direct-send', req.url), {
      method: 'POST',
      headers: req.headers,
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
  return NextResponse.json({ success: sent > 0, dryRun: false, sent, failed: results.length - sent, results });
}
