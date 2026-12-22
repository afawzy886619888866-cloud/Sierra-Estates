/**
 * POST /api/admin/agent/dispatch — hand one admin task to the agent.
 *
 * The first link of the pickup path: an admin task becomes a row in THE queue.
 *
 * 2026-12-22 — it writes `public.work_queue`, not a queued `agent_executions`
 * row. There used to be two pickup paths with different rules: this one, which
 * nobody could see from the queue board and which had no lease and no stop
 * reason, and the queue itself. The owner's order was one queue, one lease, one
 * stop reason, so this route now puts the task in the queue with a written next
 * action, and the PC claims it from there through `/api/local/agent/claim`.
 * `agent_executions` is now only the ledger of a run, written when a worker
 * takes the item — never a second queue.
 *
 * Deliberately explicit: nothing auto-queues the 38,000 followups in this
 * table. One call, one task, chosen by a person. If that ever changes it will
 * be a separate, bounded decision.
 *
 * Auth: admin session or admin API key (verifyAdminRequest) — the same guard
 * the rest of the admin surface uses.
 */
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getRecord, insertRecord } from '@sierra-estates/db';
import { verifyAdminRequest } from '@/lib/server/auth-guard';
import { recordActivity } from '@/lib/server/activity-journal';
import { putWorkItem } from '@/lib/server/work-queue-store';
import { logger } from '@/lib/logger';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const BodySchema = z.object({
    taskId: z.string().min(1).max(80),
    agentName: z.string().min(1).max(60).default('openclaw'),
    instructions: z.string().max(4_000).optional(),
});

interface TaskRow {
    id: string;
    title?: string;
    notes?: string | null;
    status?: string | null;
    priority?: string | null;
    dueAt?: string | null;
    leadId?: string | null;
}

export async function POST(req: NextRequest) {
    const auth = await verifyAdminRequest(req);
    if (!auth.authenticated) {
        return NextResponse.json({ success: false, error: 'Authorized personnel only' }, { status: 401 });
    }

    let raw: unknown;
    try {
        raw = await req.json();
    } catch {
        return NextResponse.json({ success: false, error: 'body must be JSON' }, { status: 400 });
    }
    const parsed = BodySchema.safeParse(raw);
    if (!parsed.success) {
        return NextResponse.json(
            { success: false, error: 'invalid payload', issues: parsed.error.issues.slice(0, 5) },
            { status: 400 },
        );
    }
    const { taskId, agentName, instructions } = parsed.data;

    const task = await getRecord<TaskRow>('followups', taskId, 'id').catch(() => null);
    if (!task) {
        return NextResponse.json({ success: false, error: 'task not found' }, { status: 404 });
    }
    if (task.status === 'completed') {
        return NextResponse.json({ success: false, error: 'task is already completed' }, { status: 409 });
    }

    let workItemId: string | null = null;
    try {
        const written = await putWorkItem({
            source: 'staff_task',
            sourceRef: taskId,
            title: task.title ?? taskId,
            detail: task.notes ?? null,
            lane: 'automation',
            // The instructions ARE the next action. Without one the row lands in
            // the queue as `no_next_action` with a sentence, which is honest:
            // nobody has said what the bot should do.
            nextAction: instructions ?? null,
            priority: task.priority === 'urgent' ? 50 : task.priority === 'high' ? 20 : 0,
        });
        workItemId = written.id;
    } catch (err) {
        logger.error('[agent-dispatch] could not put the task in the queue', err);
        return NextResponse.json({ success: false, error: 'could not queue the task' }, { status: 500 });
    }

    await recordActivity({
        kind: 'system',
        channel: 'agent',
        actor: 'admin',
        entity: 'work_queue',
        entityId: workItemId ?? taskId,
        summary: `Task "${task.title ?? taskId}" put in the work queue for ${agentName}`,
        details: { taskId, agentName, workItemId },
        source: 'agent-dispatch',
    });

    return NextResponse.json({
        success: true,
        workItemId,
        taskId,
        agentName,
        // The old field, kept so an older caller does not crash on undefined. It
        // is null on purpose: there is no queued execution row any more.
        executionId: null,
    });
}
