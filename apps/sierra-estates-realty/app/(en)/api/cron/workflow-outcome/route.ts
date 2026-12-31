/**
 * CRON: POST /api/cron/workflow-outcome — a GitHub Actions workflow records its
 * own result in the automation ledger.
 *
 * WHY (2026-12-22). Nine scheduled workflows run in GitHub Actions and none of
 * them wrote anything to `automation_runs`: inventory-sync, inventory-snapshot,
 * memory-consolidation, docs-rag-eval, stack-health, protection-check,
 * production-smoke, agent-fleet and the daily brief. Their runs and their
 * failures lived only in GitHub, so the one place that answers "what ran and did
 * it work" was blind to them. inventory-sync failed on its schedule on 12-21 and
 * nothing in the product noticed.
 *
 * Each of those workflows now ends with the composite action
 * `.github/actions/report-outcome`, which posts here with the workflow's own
 * `job.status`. The row lands with trigger_source `github-actions`, the same way
 * a dispatch does, so the admin board and the DLQ read one table.
 *
 * Auth: `Authorization: Bearer $CRON_SECRET`, the secret every cron route and the
 * automations dispatcher already use.
 */
import { NextRequest, NextResponse } from 'next/server';
import { verifyCronRequest } from '@/lib/server/cron-auth';
import { recordAutomationFailure, recordAutomationRun, resolveAutomationFailures } from '@/lib/server/automation-run';
import { logger } from '@/lib/logger';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 30;

/** A job name is a short slug: the ledger groups by it and humans read it. */
const JOB_PATTERN = /^[a-z0-9][a-z0-9-]{1,60}$/;

interface OutcomeBody {
    job?: string;
    status?: string;
    error?: string;
    runUrl?: string;
}

export async function POST(req: NextRequest) {
    const denied = verifyCronRequest(req);
    if (denied) return denied;

    let body: OutcomeBody | null = null;
    try {
        body = (await req.json()) as OutcomeBody;
    } catch {
        body = null;
    }

    const job = typeof body?.job === 'string' ? body.job.trim().toLowerCase() : '';
    const status = body?.status;
    if (!JOB_PATTERN.test(job) || (status !== 'success' && status !== 'failed')) {
        return NextResponse.json(
            { error: 'job (a slug) and status (success|failed) are required', got: { job, status: status ?? null } },
            { status: 400 },
        );
    }

    const now = new Date();
    const error = typeof body?.error === 'string' ? body.error.slice(0, 500) : undefined;
    const runUrl = typeof body?.runUrl === 'string' ? body.runUrl.slice(0, 500) : undefined;

    // Written as its own row, not as a closure of a handed-off row: this workflow
    // was scheduled by GitHub, so there is no dispatch row to close.
    //
    // A failed report is passed through with whatever cause it carried, empty
    // included: the ledger decides the sentence for a failure that names no cause
    // (failureCause), so that decision has exactly one home. This route used to
    // substitute "the workflow reported a failure" here, which is how a row ended
    // up shaped like a cause and naming none.
    await recordAutomationRun({
        job,
        triggerSource: 'github-actions',
        status,
        startedAt: now,
        finishedAt: now,
        durationMs: 0,
        summary: runUrl ? { runUrl, reportedBy: 'workflow' } : { reportedBy: 'workflow' },
        error: status === 'failed' ? (error ?? '') : undefined,
    });

    if (status === 'failed') {
        await recordAutomationFailure(job, error ?? '', { runUrl, reportedBy: 'workflow' });
    } else {
        await resolveAutomationFailures(job, runUrl ?? null);
    }

    logger.info('[workflow-outcome] recorded', { job, status });
    return NextResponse.json({ ok: true, job, status });
}
