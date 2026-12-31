/**
 * GET /api/admin/bots/runs — the bot_runs ledger, read back.
 *
 * Owner direction 2026-12-21: the desk claimed "every execution is ledgered in
 * public.bot_runs" while nothing in the app ever read that table, so no screen
 * could answer whether a workflow had ever completed. This route is the reader.
 *
 * Returns a per-bot summary (attempts, last run, last success, last failure)
 * plus the newest rows. A ledger that cannot be read is reported as such —
 * `available: false` — instead of failing the whole desk or, worse, reading as
 * "never run".
 */

import { NextRequest, NextResponse } from 'next/server';
import { verifyAdminRequest } from '@/lib/server/auth-guard';
import { listRecords } from '@sierra-estates/db';
import { logger } from '@/lib/logger';
import { summarizeBotRuns, type BotRunRow } from '@/lib/bot-run-summary';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const auth = await verifyAdminRequest(req);
  if (!auth.authenticated) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const rows = await listRecords<BotRunRow>('bot_runs', {
      select: 'botName,status,taskType,lastRunAt,createdAt',
      limit: 200,
      orderBy: { column: 'createdAt', ascending: false },
    });

    return NextResponse.json({
      success: true,
      available: true,
      count: rows.length,
      bots: summarizeBotRuns(rows),
      recent: rows.slice(0, 25),
    });
  } catch (err) {
    // A missing table or column must not look like "this bot never ran".
    logger.warn('[bot-runs] ledger read failed:', err instanceof Error ? err.message : err);
    return NextResponse.json({
      success: true,
      available: false,
      error: err instanceof Error ? err.message : 'bot_runs unreadable',
      count: 0,
      bots: {},
      recent: [],
    });
  }
}
