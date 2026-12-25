/**
 * CRON: POST /api/cron/job-outcome — the runner's own report about a handoff.
 *
 * WHY (2026-12-22). A job the Worker hands to GitHub Actions (research-sweep)
 * cannot know its outcome when the handoff is made. The dispatcher opens the
 * ledger row as `handed_off` before answering, and the workflow posts its
 * conclusion here when it ends. Without this, the row had to be written after
 * the response and was sometimes lost entirely: on 2026-12-22 the artifact was
 * rewritten at 03:29:47 and the ledger held no research-sweep row after 02:07.
 *
 * The row is found by id, not by job name, so two handoffs of the same job can
 * never close each other's row.
 *
 * Auth: `Authorization: Bearer $CRON_SECRET`, the same secret every cron route
 * already uses. No new secret, and the workflow already has it for the
 * automations dispatch.
 */
import { NextRequest, NextResponse } from 'next/server';
import { verifyCronRequest } from '@/lib/server/cron-auth';
import {
    closeHandoffRun,
    declaresEvidence,
    noEvidenceSentence,
    recordAutomationFailure,
    recordAutomationRun,
} from '@/lib/server/automation-run';
import { logger } from '@/lib/logger';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 30;

interface OutcomeBody {
    runId?: string;
    job?: string;
    status?: string;
    error?: string;
    durationMs?: number;
    startedAt?: string;
    /**
     * What the run counted, when the job declares a counter (R46). research-sweep
     * sends `findings` since 2026-12-25: declaring a counter and never reporting
     * it is the same silence the counter exists to end.
     */
    findings?: number;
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

    const runId = typeof body?.runId === 'string' ? body.runId.trim() : '';
    const job = typeof body?.job === 'string' ? body.job.trim() : '';
    const status = body?.status;

    // 2026-12-22: a run that fails with no run_id used to exit 0 and write
    // NOTHING — invisible to every check built today, and the exact defect class
    // the ledger exists to end. There is no row to close, so this opens one and
    // closes it in the same call: a failed run always leaves a record, even when
    // it has no handoff to report against.
    if (!runId && job && (status === 'success' || status === 'failed')) {
        const startedAt = body?.startedAt ? new Date(body.startedAt) : new Date();
        const finishedAt = new Date();
        // A success for a job with no declared counter is not a success: it is
        // the green-with-no-evidence state, recorded with its own status so it
        // is as visible as a failure and closes itself when the counter exists.
        const evidence = status !== 'success' || declaresEvidence(job);
        const recorded = status === 'success' ? (evidence ? 'success' : 'no_evidence') : 'failed';
        const recordedError = recorded === 'no_evidence' ? noEvidenceSentence(job) : undefined;
        await recordAutomationRun({
            job,
            triggerSource: 'workflow',
            status: recorded,
            startedAt: Number.isFinite(startedAt.getTime()) ? startedAt : finishedAt,
            finishedAt,
            durationMs: Math.max(0, finishedAt.getTime() - startedAt.getTime()),
            error: recordedError,
            summary: {
                error: typeof body?.error === 'string' ? body.error.slice(0, 500) : undefined,
                ...(typeof body?.findings === 'number' && Number.isFinite(body.findings)
                    ? { findings: body.findings }
                    : {}),
                note: 'reported without a run id: the dispatch carried none, so the row was opened and closed here',
            },
        });
        if (recorded === 'no_evidence') {
            await recordAutomationFailure(job, recordedError ?? noEvidenceSentence(job), { reportedBy: 'workflow' });
        }
        logger.warn('[job-outcome] run with no run id recorded directly', { job, status: recorded });
        return NextResponse.json({ ok: true, job, status: recorded, recordedWithoutRunId: true });
    }

    if (!runId || (status !== 'success' && status !== 'failed')) {
        return NextResponse.json(
            { error: 'runId and status (success|failed) are required', got: { runId: Boolean(runId), status: status ?? null } },
            { status: 400 },
        );
    }

    const findings =
        typeof body?.findings === 'number' && Number.isFinite(body.findings) ? body.findings : undefined;

    const closed = await closeHandoffRun(runId, {
        ok: status === 'success',
        // A success report for a job with no declared counter closes as
        // `no_evidence` inside closeHandoffRun, which reads the job from the row.
        error: typeof body?.error === 'string' ? body.error.slice(0, 500) : undefined,
        durationMs: typeof body?.durationMs === 'number' && Number.isFinite(body.durationMs) ? body.durationMs : undefined,
        // The counter the run reported, kept on the row so a reader can see what
        // the green means without opening the workflow log.
        summary: findings === undefined ? undefined : { findings },
    });

    if (!closed) {
        // The row could not be closed. Answering 200 here would make the
        // workflow's report look delivered when the ledger still says
        // handed_off, so this is a failure the workflow logs as a warning.
        logger.warn('[job-outcome] could not close handed-off run', { runId, status });
        return NextResponse.json({ ok: false, runId, status, error: 'run row not found or not writable' }, { status: 500 });
    }

    logger.info('[job-outcome] closed handed-off run', { runId, status });
    return NextResponse.json({ ok: true, runId, status });
}
