/**
 * POST /api/local/agent/result — the owner's PC reports what it did with a task.
 *
 * The other half of the pickup path. The PC claims a task from
 * `/api/local/agent/claim`, works it, and posts here:
 *
 *   { executionId, status: 'succeeded' | 'failed', output, latencyMs?, tokensUsed?, error? }
 *
 * What lands where, so the owner can actually see it:
 *   - `agent_executions`: the row is closed with its output, latency and status
 *     (the queue and the audit trail in one table — no schema change).
 *   - `activity_journal`: one entry, which the admin already shows.
 *   - the task itself (`public.followups`), when the execution carries a
 *     `taskId`: the result is appended to its notes, and a successful run marks
 *     it completed with `completed_at`. That is the visible outcome in the
 *     admin task list — the reason this exists.
 *
 * Idempotent: a result posted twice for the same execution is accepted once;
 * the second call answers `already_reported` and writes nothing. A result for
 * an unknown execution is a 404, never a silent success.
 *
 * Auth: x-heartbeat-key or the agent bearer token (lib/server/local-agent-auth).
 *
 * 2026-12-22 — it also closes the QUEUE item. When the claim came from
 * `work_queue`, the same result closes it: success is `done` with the execution
 * row as its evidence, and a failure puts it back in the queue with one more
 * attempt on it, so a task that keeps failing stops after three with a reason
 * instead of being retried forever or silently dropped.
 */
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getRecord, updateRecord } from '@sierra-estates/db';
import { verifyLocalAgent } from '@/lib/server/local-agent-auth';
import { closeWork } from '@/lib/server/work-queue-store';
import { recordActivity } from '@/lib/server/activity-journal';
import { logger } from '@/lib/logger';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const NO_STORE = { 'Cache-Control': 'no-store, no-cache, must-revalidate' };

const BodySchema = z.object({
    executionId: z.string().min(1).max(80),
    status: z.enum(['succeeded', 'failed']),
    output: z.string().max(20_000).optional(),
    error: z.string().max(4_000).optional(),
    latencyMs: z.number().int().min(0).max(86_400_000).optional(),
    tokensUsed: z.number().int().min(0).max(100_000_000).optional(),
});

interface ExecutionRow {
    id: string;
    agentName?: string;
    taskName?: string;
    status?: string;
    inputPayload?: {
        taskId?: string;
        title?: string;
        /** Set when the item was claimed from the queue (2026-12-22 onward). */
        workQueueId?: string;
        claimToken?: string;
    } | null;
    outputPayload?: Record<string, unknown> | null;
}

interface TaskRow {
    id: string;
    title?: string;
    notes?: string | null;
    status?: string | null;
}

export async function POST(req: NextRequest) {
    const auth = await verifyLocalAgent(req);
    if (!auth.ok) {
        return NextResponse.json({ ok: false, error: auth.error }, { status: auth.status, headers: NO_STORE });
    }

    let raw: unknown;
    try {
        raw = await req.json();
    } catch {
        return NextResponse.json({ ok: false, error: 'body must be JSON' }, { status: 400, headers: NO_STORE });
    }
    const parsed = BodySchema.safeParse(raw);
    if (!parsed.success) {
        return NextResponse.json(
            { ok: false, error: 'invalid result payload', issues: parsed.error.issues.slice(0, 5) },
            { status: 400, headers: NO_STORE },
        );
    }
    const body = parsed.data;

    const execution = await getRecord<ExecutionRow>('agent_executions', body.executionId, 'id').catch(() => null);
    if (!execution) {
        return NextResponse.json({ ok: false, error: 'unknown executionId' }, { status: 404, headers: NO_STORE });
    }
    if (execution.status === 'succeeded' || execution.status === 'failed') {
        return NextResponse.json({ ok: true, alreadyReported: true, status: execution.status }, { headers: NO_STORE });
    }

    const nowIso = new Date().toISOString();
    const outputText = body.status === 'succeeded' ? body.output ?? '' : body.error ?? body.output ?? '';

    try {
        await updateRecord('agent_executions', execution.id, {
            status: body.status,
            output_payload: {
                ...(execution.outputPayload ?? {}),
                text: outputText,
                reportedAt: nowIso,
                reportedVia: auth.via,
            },
            latency_ms: body.latencyMs ?? null,
            tokens_used: body.tokensUsed ?? null,
        });
    } catch (err) {
        logger.error('[local-agent] could not close the execution row', err);
        return NextResponse.json({ ok: false, error: 'could not store the result' }, { status: 500, headers: NO_STORE });
    }

    // Close the queue item, if this claim came from the queue.
    const workQueueId = execution.inputPayload?.workQueueId;
    const claimToken = execution.inputPayload?.claimToken;
    let queueClosed: string | null = null;
    if (workQueueId && claimToken) {
        try {
            if (body.status === 'succeeded') {
                await closeWork(workQueueId, claimToken, {
                    outcome: 'done',
                    note: 'The PC agent reported success.',
                    evidence: `agent_executions/${execution.id}: ${outputText.slice(0, 1_500) || 'no output text'}`,
                });
                queueClosed = 'done';
            } else {
                // Back in the queue with one more attempt. The lease sweep stops
                // it as worker_died after three, with a sentence naming the item.
                await closeWork(workQueueId, claimToken, { outcome: 'requeue' });
                queueClosed = 'requeued';
            }
        } catch (err) {
            // The execution row is already closed and the result is stored. A
            // queue close that fails (an expired lease, most likely) must not
            // turn a reported result into an error the PC retries forever — but
            // it is logged, and the lease sweep takes the item back anyway.
            logger.warn('[local-agent] result stored but the queue item could not be closed', err);
        }
    }

    // Land the result where the owner looks: the task itself.
    const taskId = execution.inputPayload?.taskId;
    let taskUpdated = false;
    if (taskId) {
        try {
            const task = await getRecord<TaskRow>('followups', taskId, 'id').catch(() => null);
            if (task) {
                const stamp = body.status === 'succeeded' ? 'agent result' : 'agent failed';
                const line = `[${stamp} ${nowIso}] ${outputText.slice(0, 1_500)}`.trim();
                await updateRecord('followups', taskId, {
                    notes: task.notes ? `${task.notes}\n\n${line}` : line,
                    ...(body.status === 'succeeded'
                        ? { status: 'completed', completedAt: nowIso, updatedAt: nowIso }
                        : { updatedAt: nowIso }),
                });
                taskUpdated = true;
            }
        } catch (err) {
            // The execution row is already closed; a task write failure must not
            // turn a reported result into an error the PC would retry forever.
            logger.warn('[local-agent] result stored but the task could not be updated', err);
        }
    }

    await recordActivity({
        kind: 'system',
        channel: 'agent',
        actor: execution.agentName || 'openclaw',
        entity: 'agent_executions',
        entityId: execution.id,
        summary:
            body.status === 'succeeded'
                ? `Agent completed "${execution.taskName ?? taskId ?? 'task'}"`
                : `Agent failed "${execution.taskName ?? taskId ?? 'task'}": ${outputText.slice(0, 200)}`,
        details: {
            status: body.status,
            taskId: taskId ?? null,
            latencyMs: body.latencyMs ?? null,
            via: auth.via,
            taskUpdated,
        },
        source: 'local-agent-result',
    });

    return NextResponse.json({ ok: true, status: body.status, taskUpdated, queue: queueClosed }, { headers: NO_STORE });
}
