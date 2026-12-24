/**
 * GET /api/admin/workflow-health — the honest state of the automation surface.
 *
 * Why this exists (owner instruction 2026-12-18): «صفحة أتابع وأعدّل بيها
 * الورك فلو، ولو في خطأ يبان من خلالها». The workflow page could start a job
 * and show the runner's health, but it had nothing to say about what actually
 * FAILED, and it printed "Success Rate: 100%" for jobs that had never run at
 * all. A page that cannot show a failure is not a control page.
 *
 * THREE REAL SOURCES, NOTHING INVENTED
 *   · automation_runs (migration 017) — one row per scheduled execution, with
 *     status success/failed/skipped, the error text and the timings. This is
 *     where a job failure actually lands.
 *   · webhook_logs (migration 037) — inbound WhatsApp/Telegram events with
 *     status='error' and the reason.
 *   · leads.pipeline_stage — where the demand actually sits, and how long since
 *     anything moved, which is what "a record is stuck" means.
 *
 * Every block says how many rows it looked at, and anything the schema cannot
 * answer is listed in `notAvailable` instead of being guessed. The runner's own
 * health is NOT read here: /api/admin/workflow-ops owns that, and the page
 * already shows it.
 */

import { NextRequest, NextResponse } from 'next/server';
import { listRecords } from '@sierra-estates/db';
import { verifyAdminRequest, unauthorizedResponse } from '@/lib/server/auth-guard';
import { CRM_STAGE_META } from '@/lib/crm-stages';
import { logger } from '@/lib/logger';
import { listAutomationJobNames } from '@/lib/server/automation-jobs';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** A lead that has not moved in this many days is reported as stuck. */
const STUCK_DAYS = 7;
/** How far back the run ledger is read. */
const RUN_WINDOW_DAYS = 7;
/** Cap on the rows read, so this stays cheap on the Workers CPU budget. */
const RUN_LIMIT = 500;
const LEAD_LIMIT = 3000;

interface RunRow {
  job?: string | null;
  status?: string | null;
  startedAt?: string | null;
  finishedAt?: string | null;
  durationMs?: number | null;
  error?: string | null;
  triggerSource?: string | null;
}

interface WebhookRow {
  id?: string;
  source?: string | null;
  status?: string | null;
  error?: string | null;
  createdAt?: string | null;
}

interface LeadRow {
  pipelineStage?: string | null;
  updatedAt?: string | null;
}

const daysSince = (iso: string | null | undefined, now: number): number | null => {
  if (!iso) return null;
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return null;
  return Math.max(0, Math.round(((now - t) / 86_400_000) * 10) / 10);
};

export async function GET(req: NextRequest) {
  const auth = await verifyAdminRequest(req);
  if (!auth.authenticated) return unauthorizedResponse();

  const now = Date.now();
  const runSince = new Date(now - RUN_WINDOW_DAYS * 86_400_000).toISOString();
  const dayAgo = new Date(now - 86_400_000).toISOString();

  // Each source is read independently: one table being unavailable (a missing
  // migration, a slow query) must not blank the whole page.
  const unavailable: string[] = [];

  let runs: RunRow[] = [];
  try {
    runs = (await listRecords<RunRow>('automation_runs', {
      select: 'job,status,startedAt,finishedAt,durationMs,error,triggerSource',
      where: [{ column: 'startedAt', op: 'gte', value: runSince }],
      orderBy: { column: 'startedAt', ascending: false },
      limit: RUN_LIMIT,
    })) as RunRow[];
  } catch (err) {
    unavailable.push('automation_runs');
    logger.error('[workflow-health] automation_runs read failed', err);
  }

  let webhookErrors: WebhookRow[] = [];
  try {
    webhookErrors = (await listRecords<WebhookRow>('webhook_logs', {
      select: 'id,source,status,error,createdAt',
      where: [{ column: 'status', op: 'eq', value: 'error' }],
      orderBy: { column: 'createdAt', ascending: false },
      limit: 100,
    })) as WebhookRow[];
  } catch (err) {
    unavailable.push('webhook_logs');
    logger.error('[workflow-health] webhook_logs read failed', err);
  }

  let leads: LeadRow[] = [];
  try {
    leads = (await listRecords<LeadRow>('leads', {
      select: 'pipelineStage,updatedAt',
      limit: LEAD_LIMIT,
    })) as LeadRow[];
  } catch (err) {
    unavailable.push('leads');
    logger.error('[workflow-health] leads read failed', err);
  }

  // ── Runs, per job ────────────────────────────────────────────────────────
  const byJob = new Map<
    string,
    {
      job: string;
      runs: number;
      failed: number;
      skipped: number;
      /** R46: greens that named no effect. Counted apart from success on purpose. */
      noEvidence: number;
      lastAt: string | null;
      lastStatus: string | null;
      lastError: string | null;
    }
  >();
  for (const run of runs) {
    const job = String(run.job ?? 'unknown');
    const entry =
      byJob.get(job) ??
      { job, runs: 0, failed: 0, skipped: 0, noEvidence: 0, lastAt: null, lastStatus: null, lastError: null };
    entry.runs += 1;
    if (run.status === 'failed') entry.failed += 1;
    if (run.status === 'skipped') entry.skipped += 1;
    if (run.status === 'no_evidence') entry.noEvidence += 1;
    // runs are ordered newest first, so the first sighting of a job is its latest
    if (entry.lastAt === null) {
      entry.lastAt = run.startedAt ?? null;
      entry.lastStatus = run.status ?? null;
      entry.lastError = run.error ?? null;
    }
    byJob.set(job, entry);
  }

  /**
   * R48 (2026-12-24): a failure from a job that is no longer scheduled is not a
   * live failure, and the station printed one as "Latest workflow failure" for
   * hours after the job was taken out of its slot.
   *
   * `automation_runs` keeps history; the registry (`AUTOMATION_JOBS`) is what
   * says a job is still meant to run. deploy-staleness was removed from the
   * cron slot on 2026-12-24 and its last failed row kept surfacing on the
   * WhatsApp station with an error from a job that no longer had anything to
   * fail at. A true sentence about a thing that is no longer true is the same
   * defect as a zero where the count failed.
   *
   * The registry is the filter, not a hand-kept list: a job that comes back to
   * a slot starts reporting failures again the moment it is registered, and a
   * job taken out of the registry stops the moment it is removed. Jobs that are
   * absent because the registry could not be read are not filtered - an empty
   * set here would blank every failure, so the read is guarded below.
   */
  const scheduled = new Set(listAutomationJobNames());
  const isScheduled = (job: unknown) => scheduled.size === 0 || scheduled.has(String(job ?? ''));

  /**
   * R49 (2026-12-24): a failure the job has since recovered from is not the
   * latest failure, and the station printed one as if it were.
   *
   * On 2026-12-24 the WhatsApp station read "Latest workflow failure: work-queue
   * - work-queue pump failed: ingest: close cron:agent-fleet..." for four hours
   * after the pump had stopped failing. The sentence was true when it was
   * written and false by the time he read it, which is the same defect as a zero
   * where the count failed: a true sentence about a thing that is no longer true
   * is a lie in practice.
   *
   * The rule: a failed run is only presented as a live failure when the job has
   * not succeeded since it. `runs` is newest first, so one pass collects each
   * job's latest success and the filter compares against it. A job with no
   * success in the window keeps its failure - absence of a success is not
   * recovery. A job that has recovered keeps the failure in `recovered`, so the
   * page can say when it last failed instead of pretending it never did.
   */
  const lastSuccessAt = new Map<string, number>();
  for (const run of runs) {
    if (run.status !== 'success') continue;
    const job = String(run.job ?? '');
    const at = run.startedAt ? Date.parse(run.startedAt) : NaN;
    if (!Number.isFinite(at)) continue;
    const seen = lastSuccessAt.get(job);
    if (seen === undefined || at > seen) lastSuccessAt.set(job, at);
  }
  const hasRecoveredSince = (run: (typeof runs)[number]): boolean => {
    const at = run.startedAt ? Date.parse(run.startedAt) : NaN;
    const ok = lastSuccessAt.get(String(run.job ?? ''));
    // No success to point at, or a failure with no readable time: it stays a
    // live failure, because "cannot tell" is not "recovered".
    if (!Number.isFinite(at) || ok === undefined) return false;
    return ok > at;
  };

  const recovered = runs
    .filter((run) => run.status === 'failed' && isScheduled(run.job) && hasRecoveredSince(run))
    .slice(0, 25)
    .map((run) => ({
      job: String(run.job ?? 'unknown'),
      failedAt: run.startedAt ?? null,
      error: (run.error ?? '').slice(0, 400) || null,
    }));

  const failures = runs
    .filter((run) => run.status === 'failed' && isScheduled(run.job) && !hasRecoveredSince(run))
    .slice(0, 25)
    .map((run) => ({
      job: String(run.job ?? 'unknown'),
      at: run.startedAt ?? null,
      error: (run.error ?? '').slice(0, 400) || null,
      durationMs: run.durationMs ?? null,
      trigger: run.triggerSource ?? null,
    }));

  /**
   * R46 (2026-12-24): the greens that named no evidence, listed here and not
   * folded into `failures`.
   *
   * A `no_evidence` run is not a failure - nothing here says the job broke - and
   * it is not a success either, which is why it cannot stay out of this list.
   * Before this change these runs were recorded as `success` and counted in the
   * number that says how much of the system ran, so the board was green about
   * jobs whose answers prove nothing. Listing them beside the failures is the
   * whole point: the state has to be as visible as failed, or the rule changes
   * nothing. The owner is named in the row because "somebody should look at
   * this" is how a state becomes amber that nobody reads.
   */
  const noEvidenceRuns = runs
    .filter((run) => run.status === 'no_evidence')
    .slice(0, 25)
    .map((run) => ({
      job: String(run.job ?? 'unknown'),
      at: run.startedAt ?? null,
      owner: 'the registry entry in lib/server/automation-jobs.ts: add counts: [...] naming the fields in this job\'s body that say what moved',
      sentence: (run.error ?? '').slice(0, 400) || null,
      trigger: run.triggerSource ?? null,
    }));

  // ── Pipeline stages: where the demand sits, and what has not moved ────────
  const stageAgg = new Map<string, { count: number; oldestDays: number | null; stale: number }>();
  for (const lead of leads) {
    const stage = String(lead.pipelineStage ?? '') || 'unknown';
    const entry = stageAgg.get(stage) ?? { count: 0, oldestDays: null, stale: 0 };
    entry.count += 1;
    const age = daysSince(lead.updatedAt, now);
    if (age !== null) {
      if (entry.oldestDays === null || age > entry.oldestDays) entry.oldestDays = age;
      if (age >= STUCK_DAYS) entry.stale += 1;
    }
    stageAgg.set(stage, entry);
  }

  const stages = CRM_STAGE_META.map((meta) => {
    const agg = stageAgg.get(meta.id) ?? { count: 0, oldestDays: null, stale: 0 };
    return {
      stage: meta.id,
      label: meta.label,
      short: meta.short,
      tone: meta.tone,
      count: agg.count,
      stale: agg.stale,
      oldestDays: agg.oldestDays,
      stuck: agg.oldestDays !== null && agg.oldestDays >= STUCK_DAYS,
    };
  });

  // Stages the data carries that the canonical vocabulary does not know about:
  // reported, never silently folded into a real stage.
  const unknownStages = Array.from(stageAgg.entries())
    .filter(([stage]) => !CRM_STAGE_META.some((meta) => meta.id === stage))
    .map(([stage, agg]) => ({ stage, count: agg.count }));

  // ── The watcher itself (2026-12-22) ──────────────────────────────────────
  // The staleness guard writes a row every ~45 minutes and says nothing when
  // every job is on time. That silence is the point, and it is also the
  // weakness: if the guard stops, nothing else reports it. So the board says
  // out loud when the watcher last ran, in a sentence rather than a badge.
  const watcherEntry = byJob.get('staleness-guard') ?? null;
  const watcherLastAt = watcherEntry?.lastAt ?? null;
  const watcherMs = watcherLastAt ? Date.parse(watcherLastAt) : NaN;
  const watcherMinutes = Number.isNaN(watcherMs) ? null : Math.max(0, Math.round((now - watcherMs) / 60000));
  const watcherStale = watcherMinutes === null || watcherMinutes > 120;
  const watcherClock = (() => {
    if (Number.isNaN(watcherMs)) return null;
    try {
      return new Intl.DateTimeFormat('en-GB', {
        hour: '2-digit',
        minute: '2-digit',
        timeZone: 'Africa/Cairo',
      }).format(new Date(watcherMs));
    } catch {
      return new Date(watcherMs).toISOString().slice(11, 16);
    }
  })();
  const watcher = {
    job: 'staleness-guard',
    lastAt: watcherLastAt,
    minutesAgo: watcherMinutes,
    stale: watcherStale,
    sentenceEn: watcherLastAt && watcherClock
      ? watcherStale
        ? `The job watcher has not run since ${watcherClock}; it is the thing that tells you when work stops.`
        : `The job watcher last ran at ${watcherClock}, ${watcherMinutes} minutes ago. It is the thing that tells you when work stops.`
      : 'The job watcher has never run. Nothing is telling you when work stops.',
    sentenceAr: watcherLastAt && watcherClock
      ? watcherStale
        ? `متابع التشغيل ما اشتغلش من ${watcherClock}؛ ده اللي بيقولك إن الشغل وقف.`
        : `متابع التشغيل آخر مرة اشتغل ${watcherClock}، قبل ${watcherMinutes} دقيقة. ده اللي بيقولك إن الشغل وقف.`
      : 'متابع التشغيل ما اشتغلش ولا مرة. مفيش حاجة بتقولك إن الشغل وقف.',
  };

  const webhookErrors24h = webhookErrors.filter((row) => (row.createdAt ?? '') >= dayAgo);
  const lastWebhookError = webhookErrors.length > 0 ? webhookErrors[0] : null;

  return NextResponse.json({
    ok: true,
    window: { runsHours: RUN_WINDOW_DAYS * 24, webhookHours: 24, stuckDays: STUCK_DAYS },
    runs: {
      read: runs.length,
      total: runs.length,
      // Same filter as the failures list, or the number and the list disagree:
      // a count of 1 above an empty list is the kind of contradiction that
      // makes a reader stop trusting both (R48).
      failed: runs.filter((run) => run.status === 'failed' && isScheduled(run.job) && !hasRecoveredSince(run)).length,
      skipped: runs.filter((run) => run.status === 'skipped').length,
      succeeded: runs.filter((run) => run.status === 'success').length,
      // Not in `succeeded`: a green that names no effect is not a run that did
      // anything this system can check (R46).
      noEvidence: runs.filter((run) => run.status === 'no_evidence').length,
      jobs: Array.from(byJob.values()).sort((a, b) => b.runs - a.runs),
    },
    failures,
    // Failures the job has since succeeded past (R49). Kept so the page can say
    // when it last failed instead of either hiding it or presenting it as now.
    recovered,
    noEvidence: {
      count: runs.filter((run) => run.status === 'no_evidence').length,
      rows: noEvidenceRuns,
      sentenceEn:
        'These jobs answered green and named nothing they changed. They are not counted as runs that worked until their registry entry says what to count.',
      sentenceAr:
        'الوظائف دي ردّت بنجاح من غير ما تقول إنها غيّرت حاجة. مش محسوبة كشغل ناجح لحد ما سجلها في الكود يقول تعدّ إيه.',
    },
    watcher,
    webhooks: {
      read: webhookErrors.length,
      errors24h: webhookErrors24h.length,
      last: lastWebhookError
        ? {
            source: lastWebhookError.source ?? null,
            at: lastWebhookError.createdAt ?? null,
            error: (lastWebhookError.error ?? '').slice(0, 300) || null,
          }
        : null,
    },
    stages: {
      read: leads.length,
      capped: leads.length >= LEAD_LIMIT,
      rows: stages,
      unknown: unknownStages,
      stuck: stages.reduce((sum, stage) => sum + stage.stale, 0),
    },
    notAvailable: [
      ...(unavailable.length
        ? [`لم نقرأ: ${unavailable.join(' · ')} — الجدول مش موجود أو الاستعلام فشل.`]
        : []),
      'سبب تعطّل الجلسة نفسها (runner) مش هنا — ده في /api/admin/workflow-ops.',
      'مدة كل خطوة جوه الجوب مش مسجّلة، فالتأخير بيتقاس على مستوى الجوب مش على مستوى الخطوة.',
    ],
    generatedAt: new Date(now).toISOString(),
  });
}
