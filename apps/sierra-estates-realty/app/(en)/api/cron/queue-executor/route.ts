/**
 * CRON: GET /api/cron/queue-executor — claim ONE ready row and work its next action.
 *
 * Off by default, twice over: QUEUE_EXECUTOR_ENABLED must be 1 in the environment
 * AND queue_executor_state.enabled must be true. Either one stops it. The row is
 * the kill switch, and flipping it needs no deploy.
 *
 * It rides the same 15-minute slot as tasks-reminders and work-queue, so it costs
 * no new Cron Trigger and no new secret. See lib/server/queue-executor.ts for what
 * it may and may not do, and migration 108 for the caps.
 */
import { NextRequest, NextResponse } from 'next/server';
import { verifyCronRequest } from '@/lib/server/cron-auth';
import { runQueueExecutor } from '@/lib/server/queue-executor';
import { logger } from '@/lib/logger';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function GET(req: NextRequest) {
    const denied = verifyCronRequest(req);
    if (denied) return denied;

    try {
        const run = await runQueueExecutor();
        if (run.ran) {
            logger.info('[queue-executor]', {
                item: run.itemId,
                status: run.status,
                provider: run.provider,
                tokens: run.tokensEstimate,
            });
        }
        return NextResponse.json({ ok: true, ...run });
    } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        logger.error('[queue-executor] failed', { message });
        return NextResponse.json({ ok: false, error: message }, { status: 500 });
    }
}
