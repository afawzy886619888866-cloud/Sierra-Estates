/**
 * POST /api/admin/agent/dispatch — hand one admin task to the agent.
 *
 * The first link of the pickup path: an admin task becomes an agent execution.
 * The route reads the task from `public.followups`, refuses anything that is
 * already done, and writes an `agent_executions` row with status `queued`. The
 * owner's PC then claims it through `/api/local/agent/claim` and reports back
 * through `/api/local/agent/result`.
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

    const id = `exec-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    try {
        await insertRecord('agent_executions', {
            id,
            agentName,
            taskName: task.title ?? taskId,
            status: 'queued',
            inputPayload: {
                taskId,
                title: task.title ?? '',
                notes: task.notes ?? null,
                priority: task.priority ?? null,
                dueAt: task.dueAt ?? null,
                leadId: task.leadId ?? null,
                instructions: instructions ?? null,
                queuedBy: auth.method ?? 'admin',
                queuedAt: new Date().toISOString(),
            },
            createdAt: new Date().toISOString(),
        });
    } catch (err) {
        logger.error('[agent-dispatch] could not queue the execution', err);
        return NextResponse.json({ success: false, error: 'could not queue the task' }, { status: 500 });
    }

    await recordActivity({
        kind: 'system',
        channel: 'agent',
        actor: 'admin',
        entity: 'agent_executions',
        entityId: id,
        summary: `Task "${task.title ?? taskId}" queued for ${agentName}`,
        details: { taskId, agentName },
        source: 'agent-dispatch',
    });

    return NextResponse.json({ success: true, executionId: id, taskId, agentName });
}
