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

    // A PASS THAT SENT NOTHING IS NOT A SUCCESS (2026-12-24).
    //
    // This route used to answer 200 whenever `failed === 0`, so a pass that
    // examined twelve approved rows and sent none recorded a green run, and a
    // pass that could not reach the station at all recorded a green run too.
    // The dispatcher believed both, and he read a dashboard of successes over
    // months of silence.
    //
    // Three answers now, and only one of them is green:
    //   · sent > 0                     → success.
    //   · eligible > 0 and sent === 0  → failure, naming what held the rows
    //                                    back (approval, quota, or the gateway).
    //   · eligible === 0               → success with zero work, which the
    //                                    dispatcher records as `skipped` with
    //                                    the reason, not as a green run.
    const gatewayDown = summary.skipped === 'gateway-unreachable';
    // A refused pass is the lease doing its job, and the green has to say so
    // rather than look like an idle queue: the other station is the drainer.
    const lockedElsewhere = summary.skipped === 'drain-locked-elsewhere';
    const heldBack = summary.eligible > 0 && summary.sent === 0;
    const success = summary.failed === 0 && !gatewayDown && !heldBack;

    const error = gatewayDown
      ? 'the WhatsApp station could not be reached, so nothing was claimed and no row was touched'
      : heldBack
        ? `nothing was sent: ${summary.eligible} row(s) were eligible, ${summary.skippedApproval} waiting for approval, ${summary.skippedQuota} quota-skipped, ${summary.deferredScheduled} scheduled for later${summary.aborted ? `, pass stopped early (${summary.aborted})` : ''}`
        : undefined;

    return NextResponse.json(
      {
        success,
        ...summary,
        ...(lockedElsewhere
          ? {
              note: `another station holds the drain (${summary.drainHolder ?? 'unnamed'}); this pass claimed nothing on purpose`,
            }
          : {}),
        ...(error ? { error } : {}),
      },
      { status: success ? 200 : 500 },
    );
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error?.message || 'dispatch failed' },
      { status: 500 },
    );
  }
}
