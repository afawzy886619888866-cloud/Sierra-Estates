/**
 * CRON: GET /api/cron/expire-photo-requests
 *
 * THE WAIT HAS AN END (owner rule, 2026-12-26, chat 259326370).
 *
 * A photo request is a loop with an answer, and "no answer" is one of the
 * answers. Without this sweep a request whose holder never replied sits in
 * `waiting` forever, and the client's status page says "we are waiting on the
 * holder" months later. That is the state machine pretending to work.
 *
 * What it does: every `waiting` request whose expires_at has passed becomes
 * `no_answer` — its own state, not `answered_unavailable`, because silence is
 * not a statement that the unit is gone. The client is told which of the two
 * happened.
 *
 * IDEMPOTENT BY CONSTRUCTION. The sweep only reads rows still in `waiting` and
 * past their deadline, so a second run in the same minute moves nothing; a
 * fire that lands twice costs one empty query.
 *
 * Auth: `Authorization: Bearer $CRON_SECRET`, the same as every cron route.
 * The window length is PHOTO_REQUEST_WAIT_HOURS (default 48), read where the
 * request is created — this route never guesses it.
 */
import { NextRequest, NextResponse } from 'next/server';
import { insertRecord } from '@sierra-estates/db';
import { verifyCronRequest } from '@/lib/server/cron-auth';
import { expireWaitingRequests } from '@/lib/inventory/photo-requests';
import { logger } from '@/lib/logger';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function GET(req: NextRequest) {
  const denied = verifyCronRequest(req);
  if (denied) return denied;

  try {
    const expiredCount = await expireWaitingRequests();

    if (expiredCount > 0) {
      // The activity feed is where a person sees this without opening a table.
      await insertRecord('activities', {
        type: 'photo_requests_expired',
        actorId: 'system',
        actorName: 'Photo request sweep',
        description: `${expiredCount} photo request(s) reached the end of their wait with no reply from the holder — moved to no_answer, not to unavailable`,
        text: `${expiredCount} photo request(s) reached the end of their wait with no reply from the holder — moved to no_answer, not to unavailable`,
        color: 'var(--amber-light)',
        createdAt: new Date().toISOString(),
      }).catch((err: unknown) => {
        // A feed hiccup must never fail the sweep itself.
        logger.warn(
          `[cron/expire-photo-requests] activity write failed: ${err instanceof Error ? err.message : String(err)}`,
        );
      });
    }

    // R46: a green names what it changed. `counts` is the evidence the
    // dispatcher records, and the message is the sentence a person reads.
    return NextResponse.json({
      success: true,
      expiredCount,
      counts: { expired: expiredCount },
      message: expiredCount === 0
        ? 'no request reached the end of its wait this run'
        : `${expiredCount} request(s) moved to no_answer after their wait ended with no reply`,
      timestamp: new Date().toISOString(),
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'photo request sweep interrupted';
    logger.error(`[cron/expire-photo-requests] failed: ${message}`);
    return NextResponse.json(
      { success: false, error: message, timestamp: new Date().toISOString() },
      { status: 500 },
    );
  }
}
