/**
 * CRON: GET /api/cron/job-liveness — turn "a job did not run" into a red check.
 *
 * WHY THIS EXISTS (2026-12-24). The staleness guard has been able to name a
 * silent job since 2026-12-22 (lib/server/job-expectations.ts, migration 100),
 * but its only reader was the 15-minute work-queue pump, and what it produced
 * was a row on the admin board. On 23 December the 05:20 Cairo inventory sync
 * did not fire at all and nothing outside the board said so: the run history
 * looked quiet, not broken. A record nobody is shown is not an alarm.
 *
 * So this route asks the same question the pump asks and answers with an HTTP
 * status a scheduler can act on: 200 when every job with an expectation has run
 * inside its window, 503 naming the ones that have not.
 * .github/workflows/job-liveness.yml calls it hourly and goes red on the 503.
 *
 * WHAT IT DOES NOT DO. It starts nothing and retries nothing. A watchdog that
 * also kicks the machine hides the fault it was built to show.
 *
 * The alarm rows it writes are the guard's own (`trigger_source =
 * 'staleness-guard'`), which `job_last_runs` excludes, so asking the question
 * cannot reset the clock it is watching. raiseStalenessAlarms() already holds
 * the six-hour repeat window, so an hourly probe does not shout every hour.
 */

import { NextRequest, NextResponse } from 'next/server';
import { verifyCronRequest } from '@/lib/server/cron-auth';
import { checkGuardLiveness, raiseStalenessAlarms } from '@/lib/server/job-expectations';
import { logger } from '@/lib/logger';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function GET(req: NextRequest) {
  const denied = verifyCronRequest(req);
  if (denied) return denied;

  try {
    // 1. Which jobs with an expectation have gone quiet.
    const silent = await raiseStalenessAlarms();

    // 2. Is the guard itself alive? It rides the work-queue pump, which is a
    //    single point of failure; if the pump stops, step 1 reads as healthy
    //    because nothing is being asked.
    const guard = await checkGuardLiveness();

    if (silent.length > 0) {
      logger.warn('job-liveness: scheduled jobs have gone quiet', {
        jobs: silent.map((job) => job.job),
      });
      return NextResponse.json(
        {
          ok: false,
          reason: `${silent.length} scheduled job${silent.length === 1 ? '' : 's'} did not run inside the window its own registry promises`,
          silent: silent.map((job) => ({
            job: job.job,
            schedule: job.schedule,
            everyMinutes: job.everyMinutes,
            silentMinutes: job.silentMinutes,
            lastStartedAt: job.lastStartedAt,
            lastSummary: job.lastSummary ?? null,
            message: job.message,
          })),
        },
        { status: 503 },
      );
    }

    if (guard.stale) {
      return NextResponse.json(
        {
          ok: false,
          reason: 'the staleness guard itself has not beaten, so "no silent jobs" is not evidence',
          guard,
        },
        { status: 503 },
      );
    }

    return NextResponse.json({
      ok: true,
      silent: 0,
      guard,
      as_of: new Date().toISOString(),
    });
  } catch (error) {
    // A watchdog that cannot read is not a pass. Say so with the status.
    return NextResponse.json(
      { ok: false, reason: (error as Error).message },
      { status: 503 },
    );
  }
}
