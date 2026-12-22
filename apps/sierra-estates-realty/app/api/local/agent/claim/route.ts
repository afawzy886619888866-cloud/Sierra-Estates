/**
 * POST /api/local/agent/claim — the owner's PC asks for one item of work.
 *
 * 2026-12-22 — IT CLAIMS FROM THE QUEUE, NOT FROM A SECOND ONE.
 *
 * This route used to scan `agent_executions` for a row with status `queued` and
 * flip it to `claimed`. That was a queue with no lease, no stop reason and no
 * visibility: work put there never appeared on /admin/queue, so the PC could be
 * working something no one else could see, and a run that died held the row
 * forever. The owner's order was one queue, one lease, one stop reason.
 *
 * So the PC now claims from `public.work_queue` through `work_queue_claim()`
 * (FOR UPDATE SKIP LOCKED, a lease, a token). The claim is opened in
 * `agent_executions` too, because that table is the ledger of a run — it is what
 * proves the work happened — and the result route closes both.
 *
 * Auth: x-heartbeat-key or the agent bearer token (lib/server/local-agent-auth).
 * The PC polls this on its own schedule; nothing here calls the PC.
 */
import { NextRequest, NextResponse } from 'next/server';
import { insertRecord } from '@sierra-estates/db';
import { verifyLocalAgent } from '@/lib/server/local-agent-auth';
import { claimWork } from '@/lib/server/work-queue-store';
import { logger } from '@/lib/logger';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const NO_STORE = { 'Cache-Control': 'no-store, no-cache, must-revalidate' };

/** The name this worker claims under, so the board shows who holds what. */
const WORKER = 'pc-agent';
/** Long enough for a real task, short enough that a dead PC releases it. */
const LEASE_MINUTES = 45;

export async function POST(req: NextRequest) {
    const auth = await verifyLocalAgent(req);
    if (!auth.ok) {
        return NextResponse.json({ ok: false, error: auth.error }, { status: auth.status, headers: NO_STORE });
    }

    try {
        const claimed = await claimWork(WORKER, { limit: 1, leaseMinutes: LEASE_MINUTES });
        const item = claimed[0];
        if (!item) {
            // Empty is an answer, and the queue's own sentence says what
            // everything else is waiting on.
            return NextResponse.json({ ok: true, task: null, note: 'Nothing eligible for this worker.' }, { headers: NO_STORE });
        }

        const executionId = `exec-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
        await insertRecord('agent_executions', {
            id: executionId,
            agentName: WORKER,
            taskName: item.title,
            status: 'claimed',
            inputPayload: {
                workQueueId: item.id,
                claimToken: item.claim_token,
                leaseExpiresAt: item.lease_expires_at,
                source: item.source,
                sourceRef: item.source_ref,
                nextAction: item.next_action,
                // A staff task still closes on its own followups row when the
                // result lands, exactly as it did before the queue owned the
                // claim. Without this the task would be done in the queue and
                // still open on the staff board.
                ...(item.source === 'staff_task' ? { taskId: item.source_ref } : {}),
                claimedAt: new Date().toISOString(),
            },
            createdAt: new Date().toISOString(),
        });

        return NextResponse.json(
            {
                ok: true,
                executionId,
                task: {
                    id: executionId,
                    agentName: WORKER,
                    name: item.title,
                    notes: item.detail,
                    // What the queue hands over: the id and token it needs to
                    // report back, and the one step somebody wrote for it.
                    workQueueId: item.id,
                    claimToken: item.claim_token,
                    leaseExpiresAt: item.lease_expires_at,
                    nextAction: item.next_action,
                    lane: item.lane,
                },
            },
            { headers: NO_STORE },
        );
    } catch (err) {
        logger.error('[local-agent] claim failed', err);
        return NextResponse.json({ ok: false, error: 'could not claim work' }, { status: 500, headers: NO_STORE });
    }
}
