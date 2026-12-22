/**
 * POST /api/local/agent/claim — the owner's PC asks for one task to work on.
 *
 * This is the missing half of "the agent picks up a task from the board". The
 * board is the admin task list (`public.followups`); a task is handed to the
 * agent by `/api/admin/agent/dispatch`, which writes a row into
 * `public.agent_executions` with status `queued`. This route claims the oldest
 * queued row and returns it, flipping it to `claimed` so two runs can never
 * take the same task.
 *
 * No schema change: `agent_executions` already has id, agent_name, task_name,
 * status, input_payload, output_payload, latency_ms, tokens_used, cost_usd,
 * created_at — enough for a queue, a result and an audit trail.
 *
 * Auth: x-heartbeat-key or the agent bearer token (lib/server/local-agent-auth).
 * The PC polls this on its own schedule; nothing here calls the PC.
 */
import { NextRequest, NextResponse } from 'next/server';
import { listRecords, updateRecord } from '@sierra-estates/db';
import { verifyLocalAgent } from '@/lib/server/local-agent-auth';
import { logger } from '@/lib/logger';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const NO_STORE = { 'Cache-Control': 'no-store, no-cache, must-revalidate' };

interface ExecutionRow {
    id: string;
    agentName?: string;
    taskName?: string;
    status?: string;
    inputPayload?: Record<string, unknown> | null;
    createdAt?: string;
}

export async function POST(req: NextRequest) {
    const auth = await verifyLocalAgent(req);
    if (!auth.ok) {
        return NextResponse.json({ ok: false, error: auth.error }, { status: auth.status, headers: NO_STORE });
    }

    try {
        const queued = await listRecords<ExecutionRow>('agent_executions', {
            where: [{ column: 'status', value: 'queued' }],
            orderBy: { column: 'created_at', ascending: true },
            limit: 1,
        });
        const next = queued[0];
        if (!next) {
            return NextResponse.json({ ok: true, task: null }, { headers: NO_STORE });
        }

        // Claim before answering: a second runner must not get the same task.
        await updateRecord('agent_executions', next.id, {
            status: 'claimed',
        });

        return NextResponse.json(
            {
                ok: true,
                executionId: next.id,
                task: {
                    id: next.id,
                    agentName: next.agentName ?? 'openclaw',
                    name: next.taskName ?? '',
                    ...(next.inputPayload ?? {}),
                },
            },
            { headers: NO_STORE },
        );
    } catch (err) {
        logger.error('[local-agent] claim failed', err);
        return NextResponse.json({ ok: false, error: 'could not claim a task' }, { status: 500, headers: NO_STORE });
    }
}
