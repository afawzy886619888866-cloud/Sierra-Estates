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
 *
 * BEFORE CHASING THE GATEWAY, READ THIS (2026-12-21, 23:40 UTC).
 * On that date the queue held 10,057 `pending` rows and **not one of them
 * carried an approval** (`approved_at IS NULL` on all 10,057), plus 3 `queued`
 * rows scheduled inside the send window. The station was also unreachable
 * (`/api/health` → `omnichannel degraded: whatsapp gateway unreachable
 * (HTTP 530)`), which is what a health check points at first. Both were true,
 * and neither was the whole reason nothing went out: **a healthy station and a
 * firing schedule would still have sent nothing, because the queue was never
 * approved.** Approval is a person's decision in the admin queue
 * (`whatsapp_queue.approved_at` / `approved_by`), not something this worker can
 * or should infer. If a future night looks silent, check `approved_at` on the
 * pending rows before anything else.
 *
 * Also worth knowing so a schedule is not mistaken for a bug: this job's cron is
 * `10 10-17 * * *` (12:10–19:10 Cairo, inside the send window). A last run at
 * 17:10 UTC is the LAST slot of the day, not a job that stopped being invoked.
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
