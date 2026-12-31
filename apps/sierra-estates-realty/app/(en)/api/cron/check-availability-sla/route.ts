import { NextRequest, NextResponse } from 'next/server';
import { verifyCronRequest } from '@/lib/server/cron-auth';
import { logger } from '@/lib/logger';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  // Verify authorization header or cron secret
  const denied = verifyCronRequest(req);
  if (denied) return denied;

  // Automation enhancement 2026-11-20: import the LIGHT AvailabilitySessionStore
  // lazily and INSIDE the handler. The heavy AvailabilityVerificationService
  // (Gemini, WhatsApp, 6.7 MB inventory snapshot) used to sit in this module's
  // static import graph — its cold-start parse blew Cloudflare's FREE-plan
  // 10 ms CPU cap and intermittently killed the worker (error 1101) before the
  // sweep ran. The sweep itself only needs the session store.
  try {
    const { sweepTimeouts } = await import('@/lib/services/AvailabilitySessionStore');
    const result = await sweepTimeouts();

    // Phase-3 wiring (migration 062): settle client_matches verify rows from
    // their sessions after the sweep — available / unavailable / no_contact.
    // Soft-fail: the sweep results always win.
    let matchSync: import('@/lib/services/ClientMatchVerification').SyncSummary | null = null;
    try {
      const { syncMatchVerificationFromSessions } = await import(
        '@/lib/services/ClientMatchVerification'
      );
      matchSync = await syncMatchVerificationFromSessions();
    } catch (syncErr) {
      logger.warn('[cron/check-availability-sla] client-match settle skipped:', (syncErr as Error).message);
    }

    // Workflow #1 24h Owner SLA Alarm: flag any Direct Owner row stuck in
    // CONTACTED or MISSING_PHOTOS for >24h and send a Telegram alarm to main.
    const ownerSla24h: { checked: number; breaches: number; sampleCodes: string[]; telegramAlertSent: boolean } = {
      checked: 0,
      breaches: 0,
      sampleCodes: [],
      telegramAlertSent: false,
    };
    try {
      const { getSupabaseAdmin } = await import('@sierra-estates/db');
      const supabase = getSupabaseAdmin();
      if (supabase) {
        const cutoffIso = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
        const { data: overdueRows, error: slaErr } = await supabase
          .from('listings')
          .select('code,compound,updated_at,raw_data')
          .eq('owner_type', 'owner')
          .lte('updated_at', cutoffIso)
          .or('raw_data->>outreach_status.eq.CONTACTED,raw_data->>drive_media_status.eq.MISSING_PHOTOS')
          .limit(200);
        if (!slaErr && Array.isArray(overdueRows)) {
          ownerSla24h.checked = overdueRows.length;
          const breached = overdueRows.filter((row: Record<string, unknown>) => {
            const raw = (row.raw_data && typeof row.raw_data === 'object' ? row.raw_data : {}) as Record<string, unknown>;
            const os = String(raw.outreach_status ?? '').toUpperCase();
            const ms = String(raw.drive_media_status ?? '').toUpperCase();
            return os === 'CONTACTED' || ms === 'MISSING_PHOTOS';
          });
          ownerSla24h.breaches = breached.length;
          ownerSla24h.sampleCodes = breached
            .slice(0, 10)
            .map((r: Record<string, unknown>) => String(r.code || 'UNKNOWN'));

          if (breached.length > 0) {
            const botToken = process.env.TELEGRAM_BOT_TOKEN?.trim();
            const chatId = (process.env.TELEGRAM_ADMIN_CHAT_ID || process.env.TELEGRAM_CHAT_ID || '').trim();
            if (botToken && chatId) {
              const alarmText =
                `⏰ <b>Sierra Estates 24h Owner SLA Alarm</b>\n` +
                `Flagged <b>${breached.length}</b> Direct Owner unit(s) stuck in <code>CONTACTED</code> or <code>MISSING_PHOTOS</code> for &gt;24h.\n` +
                `Sample codes: <code>${ownerSla24h.sampleCodes.join(', ')}</code>`;
              const tgRes = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ chat_id: chatId, text: alarmText, parse_mode: 'HTML' }),
                signal: AbortSignal.timeout(5000),
              }).catch(() => null);
              ownerSla24h.telegramAlertSent = Boolean(tgRes?.ok);
            }
          }
        }
      }
    } catch (slaCatchErr) {
      logger.warn('[cron/check-availability-sla] 24h owner SLA sweep skipped:', (slaCatchErr as Error).message);
    }

    // Super Broker Memory: the availability engine remembers the SLA sweep
    // (lazy import keeps this cold start light, mirroring the sweep above).
    try {
      const { soulRemember } = await import('@/lib/memory/broker-soul');
      await soulRemember({
        agent: 'availability-engine',
        kind: 'event',
        scope: 'global',
        subject: 'availability-sla',
        content: `SLA sweep marked ${result.expiredUnitsCount} unresponsive unit(s) unavailable across ${result.updatedSessions} session(s); 24h owner SLA breaches=${ownerSla24h.breaches}.`,
        importance: result.expiredUnitsCount > 0 || ownerSla24h.breaches > 0 ? 3 : 2,
        confidence: 0.9,
        source: 'cron/check-availability-sla',
      });
    } catch (soulErr) {
      logger.warn('[cron/check-availability-sla] Soul remember skipped:', (soulErr as Error).message);
    }
    return NextResponse.json({
      success: true,
      timestamp: new Date().toISOString(),
      expiredUnitsCount: result.expiredUnitsCount,
      updatedSessions: result.updatedSessions,
      ownerSla24h,
      clientMatchVerification: matchSync,
      message: `Availability SLA evaluation complete: ${result.expiredUnitsCount} unresponsive units marked unavailable; ${ownerSla24h.breaches} 24h owner SLA breach(es) flagged (checked ${ownerSla24h.checked}).`,
    });
  } catch (err) {
    console.error('[cron/check-availability-sla] Error:', (err as Error).message);
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  return GET(req);
}
