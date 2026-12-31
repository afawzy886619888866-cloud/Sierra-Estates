import 'server-only';
import { listRecords, updateRecord, updateRecordsWhere } from '@sierra-estates/db';
import { recordActivity } from '@/lib/server/activity-journal';
import { sendWhatsApp, sendViaOpenwaGateway, sendMediaViaOpenwaGateway, getConfiguredWhatsAppProvider, getTwilioStatusCallbackUrl } from '@/lib/server/twilio-client';
import { chooseSessions, isClientPurpose } from '@/lib/server/client-line-guard';
import {
  getOutreachConfig,
  isWithinOperatingHours,
  ensureNumbersSeeded,
  claimEligibleNumber,
  type ClaimedNumber,
} from '@/lib/server/whatsapp-queue';
import {
  CAIRO_PLAZA_DISCLAIMER_AR,
  mentionsCairoPlaza,
  withCairoPlazaNotice,
} from '@/lib/server/cairo-plaza-notice';
import { logger } from '@/lib/logger';
import { gateOutbound } from '@/lib/whatsapp/opt-out';
import { probeWhatsAppGateway } from '@/lib/server/whatsapp-gateway-probe';
import {
  buildWhatsAppApprovalSnapshot,
  hasCurrentWhatsAppApproval,
} from '@/lib/server/whatsapp-approval';
import { isHeldWhatsAppKind } from '@/lib/server/whatsapp-holds';
import { acquireDrainLock, releaseDrainLock, drainHolderName } from '@/lib/server/whatsapp-drain-lock';

/**
 * Purposes that are business-to-business (owner-side) threads. Per the
 * disclaimer policy (announcement/DISCLAIMER-POLICY.md) and the Task-14
 * precedent in AvailabilityVerificationService, B2B owner negotiations stay
 * unwrapped — the mandatory Cairo Plaza notice applies to client-facing
 * marketing and auto-replies, not broker-to-owner negotiation pings.
 */
const NOTICE_EXEMPT_PURPOSES = new Set(['owner-negotiation']);

/** Client-facing marketing purposes — ALWAYS carry the notice, mention or not. */
const NOTICE_ALWAYS_PURPOSES = new Set(['campaign-broadcast', 'custom-outreach']);

/**
 * Transport-level defense-in-depth: guarantees the mandatory Cairo Plaza
 * Booking & Contracting notice rides on the bottom of every client-facing
 * queued message that leaves through the drain. Services that already wrap
 * their replies (AvailabilityVerificationService, the WhatsApp webhook) are
 * idempotent here — the exact-text check below skips them. Char-for-char
 * canonical text comes from announcement/DISCLAIMER.txt via cairo-plaza-notice.
 */
export function enforceOutreachNotice(
  purpose: string | null | undefined,
  body: string,
  contextText?: string | null,
): string {
  const raw = String(body ?? '');
  if (!raw) return raw;
  if (purpose && NOTICE_EXEMPT_PURPOSES.has(purpose)) return raw;
  if (raw.includes(CAIRO_PLAZA_DISCLAIMER_AR)) return raw; // already wrapped upstream
  const campaign = String(contextText ?? '');
  const always = purpose ? NOTICE_ALWAYS_PURPOSES.has(purpose) : false;
  if (always || mentionsCairoPlaza(raw) || mentionsCairoPlaza(campaign)) {
    return withCairoPlazaNotice(raw);
  }
  return raw;
}

/**
 * WhatsApp queue drain — the actual dispatch worker body, shared by two
 * triggers so the queue can never become orphaned:
 *
 *   1. /api/cron/whatsapp-dispatch  (manual / external schedulers)
 *   2. /api/cron/sync-leads         (GitHub Actions or an external scheduler
 *      piggybacks the drain right after importing fresh PF leads).
 *
 * Sends are subject to the operating-hours window (12:00–20:00 Africa/Cairo by
 * default) and per-sender quota; anything that does not fit in this run stays
 * 'queued' and rolls into the next trigger.
 *
 * Bounded at 20 (was 80): every row costs 2-4 Supabase REST subrequests and
 * the Workers free plan caps an invocation at 50 — see isSubrequestLimitError.
 * 20 rows ≈ 40-50 subrequests, which is the deepest a free-plan invocation
 * can drain; Workers Paid drains the same batch trivially and hourly runs
 * keep the throughput (gateway caps already send ≤20/hour).
 */

export const MAX_PER_RUN = 20;

/**
 * Gateway-mode rate caps (WHATSAPP_PROVIDER=openwa). The gateway historically
 * sent from ONE paired device — the Sierra Estates number — so the 4-sender
 * WABA quota model did not apply. With the 4-line pool (Oct 2026) the caps
 * remain GLOBAL counters derived from the queue itself (sent rows since the
 * window start — stateless and crash-safe): scale gatewayHourlyCap /
 * gatewayDailyCap in system_config whatsapp_outreach once the extra lines are
 * linked (e.g. 80/hr · 320/day for 4 lines). Per-line fairness is handled by
 * the round-robin in the gateway client; per-line caps land in v2 using the
 * metadata.gatewaySession stamp. Both caps are overridable through
 * system_config whatsapp_outreach as the numbers warm up.
 */
const GATEWAY_HOURLY_CAP_DEFAULT = 20;
const GATEWAY_DAILY_CAP_DEFAULT = 80;

async function countSentSince(sinceIso: string): Promise<number> {
  const rows = await listRecords<{ id: string }>('whatsapp_queue', {
    where: [
      { column: 'status', value: 'sent' },
      { column: 'sentAt', op: 'gte', value: sinceIso },
    ],
    limit: 1000,
    select: 'id',
  });
  return rows.length;
}

export interface WhatsAppDrainSummary {
  skipped?: string;
  /** On a lease refusal, the station that holds the drain. */
  drainHolder?: string | null;
  /**
   * Queue rows this pass actually looked at.
   *
   * WHY IT IS HERE (2026-12-24). The dispatcher's idea of success used to be
   * "the route answered", so a pass that examined nothing - or examined rows and
   * sent none - recorded a green run. `eligible` is the denominator that makes
   * "sent 0" readable: 0 of 0 is an idle queue, 0 of 12 is a pass that should
   * have sent something and did not.
   */
  eligible: number;
  processed: number;
  sent: number;
  failed: number;
  skippedOptOut: number;
  skippedApproval: number;
  /** Rows the photo-sweep hold kept in the queue (2026-12-26). */
  skippedHeld?: number;
  skippedQuota: number;
  deferredScheduled: number;
  /**
   * Set when the run stopped early: to stay inside the invocation's subrequest
   * budget, or because the gateway disappeared mid-pass and the remaining
   * rows were left queued rather than recorded as sent.
   */
  aborted?: 'subrequest-limit' | 'gateway-simulated';
  timestamp: string;
}

/**
 * Cloudflare Workers caps the subrequests (fetch calls) a single invocation
 * may make: 50 on the Free plan, 1000 on Workers Paid. Every queue row costs
 * 2-4 Supabase REST calls (claim + status flips), so an unbounded drain
 * against a large backlog dies mid-flight with "Too many subrequests" — the
 * whole route answers 500, the dispatch records a failure, and NOTHING is
 * drained (observed live 2026-12-04: the 5134-message backlog could never
 * drain on the free plan for exactly this reason). The drain therefore runs
 * in a bounded batch and STOPS CLEANLY at the limit, returning the partial
 * summary instead of throwing. On Workers Paid the same code simply drains
 * deeper per run.
 */
function isSubrequestLimitError(err: unknown): boolean {
  return err instanceof Error && err.message.includes('Too many subrequests');
}

export const STALE_SENDING_TIMEOUT_MS = 10 * 60 * 1000;

/**
 * Recovers jobs stuck in 'sending' state due to container restart, timeout, or crash.
 * If attempts >= 3, moves to 'failed'; otherwise resets to 'queued' so they can be dispatched.
 */
export async function recoverStaleSendingJobs(staleTimeoutMs = STALE_SENDING_TIMEOUT_MS): Promise<number> {
  const staleThresholdIso = new Date(Date.now() - staleTimeoutMs).toISOString();
  try {
    const sendingJobs = await listRecords<Record<string, any>>('whatsapp_queue', {
      where: [
        { column: 'status', value: 'sending' },
        { column: 'updatedAt', op: 'lte', value: staleThresholdIso },
      ],
      // Subrequest budget: each recovery is one REST update, and the drain
      // shares the same invocation budget as everything below it. 10 keeps
      // the pre-drain recovery pass comfortably inside the free-plan cap.
      limit: 10,
    });

    let recovered = 0;
    for (const job of sendingJobs) {
      const attempts = Number(job.attempts || 0);
      if (attempts >= 3) {
        await updateRecord('whatsapp_queue', job.id, {
          status: 'failed',
          errorMessage: 'Stale sending timeout exceeded (3 attempts reached)',
          updatedAt: new Date().toISOString(),
        });
      } else {
        await updateRecord('whatsapp_queue', job.id, {
          status: 'queued',
          errorMessage: 'Recovered from stale sending state',
          updatedAt: new Date().toISOString(),
        });
      }
      recovered++;
    }
    return recovered;
  } catch (err: any) {
    logger.warn('[whatsapp-drain] Failed to recover stale sending jobs:', err?.message);
    return 0;
  }
}

/**
 * Queued/pending jobs that were due this long ago and still have not been
 * dispatched are dead weight: a viewing reminder or a follow-up from a week
 * back is stale the moment its moment has passed. Aligned with
 * scripts/check-thresholds.ts (7d stale backlog metric) so the daily
 * maintenance cron keeps the backlog honest and under the 250 alert cap.
 *
 * Age is measured from scheduledFor (which the schema defaults to NOW() at
 * enqueue time), so a job deliberately scheduled for a future date is never
 * touched — only due-long-ago rows are. Uses ONE batched updateRecordsWhere
 * (2 REST subrequests total per 500-row batch instead of 501) so the Cloudflare
 * Workers Free 50-subrequest ceiling never stalls cleanup on a large backlog.
 */
export const STALE_QUEUED_JOB_EXPIRY_MS = 7 * 24 * 60 * 60 * 1000;

/** Rows flipped per pass — keeps the maintenance cron inside its request budget. */
export const EXPIRY_BATCH_LIMIT = 500;

export async function expireStaleQueuedJobs(
  expiryMs: number = STALE_QUEUED_JOB_EXPIRY_MS,
): Promise<number> {
  const cutoffIso = new Date(Date.now() - expiryMs).toISOString();
  const days = Math.round(expiryMs / 86_400_000);
  try {
    const overdue = await listRecords<Record<string, any>>('whatsapp_queue', {
      where: [
        { column: 'status', op: 'in', value: ['queued', 'pending'] },
        { column: 'scheduledFor', op: 'lt', value: cutoffIso },
      ],
      orderBy: { column: 'scheduledFor', ascending: true },
      limit: EXPIRY_BATCH_LIMIT,
      select: 'id',
    });
    if (overdue.length === 0) return 0;

    const ids = overdue.map((job) => job.id).filter(Boolean);
    if (ids.length === 0) return 0;

    const expired = await updateRecordsWhere(
      'whatsapp_queue',
      [
        { column: 'id', op: 'in', value: ids },
        { column: 'status', op: 'in', value: ['queued', 'pending'] },
      ],
      {
        status: 'expired',
        errorMessage: `expired by maintenance: due ${cutoffIso} never dispatched within ${days}d`,
        updatedAt: new Date().toISOString(),
      },
    );
    logger.info(`[whatsapp-drain] expired ${expired} stale queued job(s) older than ${days}d`);
    return expired;
  } catch (err: any) {
    logger.warn('[whatsapp-drain] Failed to expire stale queued jobs:', err?.message);
    return 0;
  }
}

/**
 * Drain the WhatsApp queue, but only while this process holds the drain lease.
 *
 * ONE DRAINER AT A TIME (2026-12-31). The station moves to AWS with the owner's
 * PC kept as a backup, and a backup that can still drain is not a backup: two
 * drainers send the same message to the same owner twice, and that cannot be
 * taken back. So the lease in public.whatsapp_drain_lock is taken before a
 * single row is claimed, and a second drainer is REFUSED here — not made
 * unlikely, made impossible while a live lease exists. The refusal names the
 * holder so the answer to "who is draining" comes from the database.
 *
 * The lease is released in a finally. If this process dies mid-pass the lease
 * expires on its own TTL, so a crash delays the queue by at most that long
 * instead of stopping it.
 */
export async function drainWhatsAppQueue(): Promise<WhatsAppDrainSummary> {
  const holder = drainHolderName();
  const { lock, refusal } = await acquireDrainLock(holder);

  if (!lock) {
    logger.warn(
      `[whatsapp-drain] refused: the drain lease is held by ${refusal?.holder ?? 'another drainer'}` +
        `${refusal?.expiresAt ? ` until ${refusal.expiresAt}` : ''} — nothing claimed, no row touched`,
    );
    return {
      skipped: 'drain-locked-elsewhere',
      drainHolder: refusal?.holder ?? null,
      eligible: 0,
      processed: 0,
      sent: 0,
      failed: 0,
      skippedOptOut: 0,
      skippedApproval: 0,
      skippedQuota: 0,
      deferredScheduled: 0,
      timestamp: new Date().toISOString(),
    };
  }

  try {
    return await drainWhatsAppQueueLocked();
  } finally {
    await releaseDrainLock(lock.token);
  }
}

/**
 * The drain, once this process holds the drain lease. Callers go through
 * drainWhatsAppQueue() above, which takes and releases the lease around this.
 */
async function drainWhatsAppQueueLocked(): Promise<WhatsAppDrainSummary> {
  // Automatically recover stale in-flight claims before processing new queue items
  await recoverStaleSendingJobs();

  const config = await getOutreachConfig();
  const provider = getConfiguredWhatsAppProvider();

  if (!isWithinOperatingHours(config)) {
    return {
      skipped: 'outside-operating-hours',
      eligible: 0,
      processed: 0,
      sent: 0,
      failed: 0,
      skippedOptOut: 0,
      skippedApproval: 0,
      skippedQuota: 0,
      deferredScheduled: 0,
      timestamp: new Date().toISOString(),
    };
  }

  // Gateway reachability, before anything is claimed. A down gateway used to
  // degrade to a simulated send that the drain recorded as 'sent' — a queue
  // that lies about who was contacted is worse than a queue that waits. When
  // the gateway cannot answer, touch nothing and say why (2026-12-18).
  if (provider === 'openwa') {
    const probe = await probeWhatsAppGateway();
    if (probe.gateway !== 'reachable' || (probe.lines ?? 0) === 0) {
      logger.warn(
        `[whatsapp-drain] gateway not usable (${probe.gateway}${probe.error ? `: ${probe.error}` : ''}, lines=${probe.lines ?? 'unknown'}) — nothing claimed, no row touched`,
      );
      return {
        skipped: 'gateway-unreachable',
        eligible: 0,
        processed: 0,
        sent: 0,
        failed: 0,
        skippedOptOut: 0,
        skippedApproval: 0,
        skippedQuota: 0,
        deferredScheduled: 0,
        timestamp: new Date().toISOString(),
      };
    }
  }

  // Gateway mode: ONE paired sender, quota counted from the queue itself.
  // Legacy mode: seed + claim from the 4 WABA sender rows as before.
  const gatewayMode = provider === 'openwa';
  if (gatewayMode) {
    const hourAgoIso = new Date(Date.now() - 60 * 60_000).toISOString();
    const dayStartCairoIso = (() => {
      // Start of today in Africa/Cairo expressed as a UTC instant: take now,
      // shift by the Cairo offset (+02:00/+03:00 via Intl), floor to midnight.
      const nowMs = Date.now();
      const parts = new Intl.DateTimeFormat('en-US', {
        timeZone: config.timezone || 'Africa/Cairo',
        year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
      }).formatToParts(new Date(nowMs));
      const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? '0');
      const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second'));
      const offsetMs = asUtc - nowMs;
      return new Date(nowMs - offsetMs - (nowMs - offsetMs) % 86_400_000).toISOString();
    })();

    const [sentLastHour, sentToday] = await Promise.all([
      countSentSince(hourAgoIso),
      countSentSince(dayStartCairoIso),
    ]);
    const hourlyCap = (config as unknown as Record<string, unknown>).gatewayHourlyCap as number | undefined ?? GATEWAY_HOURLY_CAP_DEFAULT;
    const dailyCap = (config as unknown as Record<string, unknown>).gatewayDailyCap as number | undefined ?? GATEWAY_DAILY_CAP_DEFAULT;

    if (sentLastHour >= hourlyCap || sentToday >= dailyCap) {
      logger.warn(`[whatsapp-drain] gateway quota reached (hour ${sentLastHour}/${hourlyCap}, day ${sentToday}/${dailyCap})`);
      return {
        skipped: 'gateway-quota-reached',
        eligible: 0,
        processed: 0,
        sent: 0,
        failed: 0,
        skippedOptOut: 0,
        skippedApproval: 0,
        skippedQuota: 1,
        deferredScheduled: 0,
        timestamp: new Date().toISOString(),
      };
    }
  } else {
    await ensureNumbersSeeded(config);
  }

  const statusCallback = getTwilioStatusCallbackUrl();

  const queued = await listRecords<Record<string, any>>('whatsapp_queue', {
    where: [{ column: 'status', value: 'queued' }],
    limit: MAX_PER_RUN,
  });

  let sent = 0;
  let failed = 0;
  let skippedOptOut = 0;
  let skippedApproval = 0;
  let skippedHeld = 0;
  let skippedQuota = 0;
  let deferredScheduled = 0;
  let aborted: 'subrequest-limit' | 'gateway-simulated' | undefined;
  const nowMs = Date.now();

  for (const job of queued) {
    // If job is scheduled for a future time/date, leave it queued for later dispatch
    if (job.scheduledFor) {
      const scheduledTimeMs = typeof job.scheduledFor?.toMillis === 'function'
        ? job.scheduledFor.toMillis()
        : new Date(job.scheduledFor).getTime();

      if (!isNaN(scheduledTimeMs) && scheduledTimeMs > nowMs) {
        deferredScheduled++;
        continue;
      }
    }

    const campaignName: string | undefined =
      job.templateParams?.campaignName ?? job.metadata?.campaignName ?? undefined;
    const outboundBody = enforceOutreachNotice(job.purpose, job.messageBody, campaignName);

    const gate = await gateOutbound(String(job.recipientPhone ?? ''));
    if (!gate.allowed) {
      if (gate.reason === 'blocked_opt_out' || gate.reason === 'invalid_phone') {
        await updateRecord('whatsapp_queue', job.id, {
          status: 'failed',
          errorMessage: gate.reason,
          updatedAt: new Date().toISOString(),
        });
        if (gate.reason === 'blocked_opt_out') skippedOptOut++;
        else failed++;
        continue;
      }
      throw new Error(gate.reason ?? 'opt_out_check_unavailable');
    }

    // THE HOLD COMES BEFORE APPROVAL (2026-12-26). A row of a held kind is
    // left exactly as it is: same status, same body, same place. Nothing is
    // deleted and no text is rewritten, so releasing the hold later sends the
    // rows that are already there rather than losing them.
    if (isHeldWhatsAppKind((job.metadata as Record<string, unknown> | null | undefined)?.kind)) {
      await updateRecord('whatsapp_queue', job.id, {
        status: 'pending',
        errorMessage: 'held: photo sweep paused until the owner decides; row and text untouched',
        updatedAt: new Date().toISOString(),
      });
      skippedHeld++;
      continue;
    }

    const approvalSnapshot = buildWhatsAppApprovalSnapshot(job, outboundBody);
    if (!approvalSnapshot || !(await hasCurrentWhatsAppApproval(job, approvalSnapshot))) {
      await updateRecord('whatsapp_queue', job.id, {
        status: 'pending',
        errorMessage: approvalSnapshot ? 'approval_required_or_payload_changed' : 'approval_requires_text_message',
        updatedAt: new Date().toISOString(),
      });
      skippedApproval++;
      continue;
    }

    let claim: ClaimedNumber | null = null;
    if (!gatewayMode) {
      claim = await claimEligibleNumber(config);
      if (!claim) {
        // No sender has remaining quota this window — leave the rest queued.
        skippedQuota = queued.length - sent - failed - skippedOptOut - skippedApproval;
        break;
      }
    }
    // Pre-send claim flip. A subrequest-limit failure here means the
    // invocation's REST budget is exhausted: stop CLEANLY (partial summary,
    // honest `aborted` flag) rather than throwing 500 and draining nothing.
    try {
      await updateRecord('whatsapp_queue', job.id, {
        status: 'sending',
        ...(claim ? { assignedNumberId: claim.id } : {}),
        updatedAt: new Date().toISOString(),
      });
    } catch (claimErr) {
      if (isSubrequestLimitError(claimErr)) {
        aborted = 'subrequest-limit';
        break;
      }
      throw claimErr;
    }

    try {
      // Disclaimer choke point — see enforceOutreachNotice above. Campaign name
      // (when the job was enqueued through /api/admin/whatsapp/schedule) rides
      // in templateParams/metadata; it participates in the mention evidence.
      // Client-line guard: client-* purposes go out ONLY from
      // WHATSAPP_CLIENT_SESSION; every other purpose is kept off that line.
      const configuredPool = (config as unknown as Record<string, unknown>).gatewaySessions as string[] | undefined;
      const choice = gatewayMode ? chooseSessions(job.purpose, configuredPool) : { sessions: undefined };
      if (choice.error) throw new Error(choice.error);

      const isMedia = job.messageType === 'image' && job.mediaUrl;
      if (isMedia && !(gatewayMode && choice.sessions?.length === 1 && isClientPurpose(job.purpose))) {
        throw new Error('media_only_supported_on_the_client_line');
      }
      const result = isMedia
        ? await (async () => {
            const g = await sendMediaViaOpenwaGateway(job.recipientPhone, String(job.mediaUrl), String(job.messageBody ?? ''), choice.sessions![0]);
            if (!g.ok) throw new Error(g.error || 'media send failed');
            return { sid: g.sid as string, provider: 'openwa', session: g.session };
          })()
        : isClientPurpose(job.purpose)
        ? await (async () => {
            // Client messages never degrade to Twilio/simulated: that would
            // send from a different number than the approved client line.
            if (!gatewayMode) throw new Error('client_messages_require_openwa_gateway_mode');
            const g = await sendViaOpenwaGateway(job.recipientPhone, outboundBody, choice.sessions);
            if (!g.ok) throw new Error(g.error || 'client line send failed');
            return { sid: g.sid as string, provider: 'openwa', session: g.session };
          })()
        : await sendWhatsApp(
            gatewayMode ? '' : claim!.e164Phone,
            job.recipientPhone,
            outboundBody,
            statusCallback,
            gatewayMode ? { gatewaySessions: choice.sessions } : undefined,
          );
      // Belt and braces behind the pre-flight probe: a simulated send is never
      // a send. If the gateway dies mid-pass and the degrade chain produces a
      // SIMULATED_ sid, put the row back where it was and stop — do not record
      // a delivery that never happened.
      if ((result as { simulated?: boolean }).simulated) {
        await updateRecord('whatsapp_queue', job.id, {
          status: 'queued',
          errorMessage: 'gateway unreachable mid-pass — simulated send refused, row returned to queued',
          updatedAt: new Date().toISOString(),
        });
        aborted = 'gateway-simulated';
        logger.error('[whatsapp-drain] simulated send refused — stopping the pass with the row returned to queued');
        break;
      }
      await updateRecord('whatsapp_queue', job.id, {
        status: 'sent',
        twilioMessageSid: result.sid,
        sentAt: new Date().toISOString(),
        attempts: (job.attempts ?? 0) + 1,
        // Observability: record the real delivering channel on the job so the
        // admin outbox can show openwa vs twilio vs simulated per message —
        // and with the 4-line pool, WHICH line carried it (metadata.gatewaySession).
        metadata: {
          ...(typeof job.metadata === 'object' && job.metadata ? job.metadata : {}),
          sentVia: result.provider || 'unknown',
          ...(result.session ? { gatewaySession: result.session } : {}),
        },
        updatedAt: new Date().toISOString(),
      });
      // Journal every real dispatch: this is the row that makes "who was
      // contacted, when, on which line" answerable later.
      await recordActivity({
        kind: 'send',
        channel: 'whatsapp',
        actor: 'queue-drain',
        entity: 'whatsapp_queue',
        entityId: String(job.id),
        summary: `Sent WhatsApp message to ${job.recipientPhone} via ${result.provider || 'unknown'}`,
        details: {
          provider: result.provider ?? null,
          session: result.session ?? null,
          messageSid: result.sid ?? null,
          gatewayMode,
          purpose: (job as { purpose?: string }).purpose ?? null,
        },
        source: 'whatsapp-drain',
      });
      sent++;
    } catch (err: any) {
      // The message itself may have been delivered and only the status-flip
      // REST call hit the invocation's subrequest budget — never mark a sent
      // message 'failed' in that case; stop cleanly and let the next pass
      // reconcile from the provider-side state (row stays 'sending').
      if (isSubrequestLimitError(err)) {
        aborted = 'subrequest-limit';
        break;
      }
      // Mark the row failed; if THAT write hits the subrequest limit, stop
      // cleanly — the send result is already recorded by the provider, and
      // the next drain pass re-evaluates the row from its persisted state.
      try {
        await updateRecord('whatsapp_queue', job.id, {
          status: 'failed',
          errorMessage: err?.message || String(err),
          attempts: (job.attempts ?? 0) + 1,
          updatedAt: new Date().toISOString(),
        });
        failed++;
      } catch (markErr) {
        if (isSubrequestLimitError(markErr)) {
          aborted = 'subrequest-limit';
          break;
        }
        throw markErr;
      }
      logger.error(`[whatsapp-drain] send failed for job ${job.id}:`, err);
      await recordActivity({
        kind: 'send',
        channel: 'whatsapp',
        actor: 'queue-drain',
        entity: 'whatsapp_queue',
        entityId: String(job.id),
        summary: `Send failed for ${job.recipientPhone}: ${err?.message || String(err)}`,
        details: { error: err?.message || String(err), attempts: (job.attempts ?? 0) + 1 },
        source: 'whatsapp-drain',
      });
    }
  }

  if (aborted) {
    logger.warn(
      `[whatsapp-drain] stopped early (${aborted}): sent ${sent}, failed ${failed} of ${queued.length} — the rest roll into the next pass (Workers subrequest budget)`,
    );
  }

  return {
    eligible: queued.length,
    processed: sent + failed,
    sent,
    failed,
    skippedOptOut,
    skippedApproval,
    skippedHeld,
    skippedQuota,
    deferredScheduled,
    ...(aborted ? { aborted } : {}),
    timestamp: new Date().toISOString(),
  };
}

// ─── Webhook piggyback drain ─────────────────────────────────────────

let piggybackInFlight = false;

/**
 * Fire-and-forget drain triggered by inbound WhatsApp traffic.
 *
 * GitHub Actions and external cron scheduling are the supported Cloudflare-era
 * triggers, so between the daily sync-leads piggyback and external cron pings the queue could sit
 * up to a full day even when jobs are DUE. Every inbound WhatsApp webhook hit
 * now opportunistically drains due jobs ~2s later (same serverless invocation
 * lifetime permitting), which makes scheduled sends dispatch within seconds
 * of any live conversation — exactly when the operating-hours window is open.
 *
 * Guarded by a module-level in-flight flag so a burst of inbound messages
 * cannot stampede the queue; the scheduled cron remains the authoritative
 * drain. Never throws.
 */
export function piggybackWhatsAppDrain(delayMs = 2000): void {
  if (piggybackInFlight) return;
  piggybackInFlight = true;
  const timer = setTimeout(() => {
    piggybackInFlight = false;
    drainWhatsAppQueue()
      .then((summary) => {
        if (summary.processed > 0) {
          logger.info(`[whatsapp-drain] piggyback drain: ${summary.sent} sent, ${summary.failed} failed`);
        }
      })
      .catch((err) => logger.debug(`[whatsapp-drain] piggyback skipped: ${err?.message}`));
  }, delayMs);
  // Don't hold the serverless event loop open just for this — if the
  // invocation ends first, the next trigger (cron / next webhook) drains.
  timer.unref?.();
}
