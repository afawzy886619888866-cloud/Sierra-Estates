import { NextRequest, NextResponse } from 'next/server';
import { drainWhatsAppQueue } from '@/lib/server/whatsapp-drain';
import { verifyCronRequest } from '@/lib/server/cron-auth';

/**
 * CRON: WhatsApp dispatch worker.
 *
 * End-to-end Supabase architecture:
 * This worker drains `public.whatsapp_queue` in Supabase Postgres, and both
 * the enqueue side (`enqueueWhatsAppJob` in `lib/server/whatsapp-queue.ts`) and
 * the sender-number quota bookkeeping (`ensureNumbersSeeded` / `claimEligibleNumber`,
 * backed by `public.whatsapp_numbers`) operate authoritatively on Supabase Postgres.
 *
 * Drains the queue subject to operating hours (12:00–20:00 Africa/Cairo,
 * see DEFAULT_OUTREACH_CONFIG) and per-number quota (40/hour window,
 * 80/day across the senders). The heavy lifting lives in
 * lib/server/whatsapp-drain.ts so the daily sync-leads cron can piggyback
 * the same drain — GitHub Actions or external scheduling guarantees a daily drain.
 */
export async function GET(req: NextRequest) {
  const denied = verifyCronRequest(req);
  if (denied) return denied;

  try {
    const summary = await drainWhatsAppQueue();
    const success = summary.failed === 0;
    return NextResponse.json(
      { success, ...summary },
      { status: success ? 200 : 500 },
    );
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error?.message || 'dispatch failed' },
      { status: 500 },
    );
  }
}
