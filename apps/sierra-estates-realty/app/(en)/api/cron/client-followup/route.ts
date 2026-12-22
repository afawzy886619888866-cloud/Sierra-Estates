import { NextRequest, NextResponse } from 'next/server';
import { verifyCronRequest } from '@/lib/server/cron-auth';
import { buildDailyPlan, MigrationMissingError } from '@/lib/server/client-followup/build';
import { FOLLOWUP_RULES } from '@/lib/server/client-followup/plan';
import { logger } from '@/lib/logger';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/**
 * CRON: build the day's client follow-up plan.
 *
 *   GET /api/cron/client-followup      → plan only (never sends)
 *
 * This route is the "what would go out today, and why" half of the follow-up
 * agent. It writes client_followup_runs + client_followup_plans and nothing
 * else: no message leaves the building until a person approves the row in
 * /admin/client-followup, and Hermes only ever pulls approved rows.
 *
 * Owner order 2026-12-20 (Telegram anchor 197036565). The run is scheduled by
 * .github/workflows/client-followup.yml; it refuses (503) rather than planning
 * against a half-applied schema.
 */
export async function GET(req: NextRequest) {
  const denied = verifyCronRequest(req);
  if (denied) return denied;

  try {
    const result = await buildDailyPlan();
    return NextResponse.json({
      success: true,
      runId: result.runId,
      counts: result.counts,
      considered: result.considered,
      summaryAr: result.summaryAr,
      batch: result.batch.map((message) => ({
        clientRef: message.clientRef,
        clientName: message.clientName,
        // Masked: this response can end up in a log line.
        phoneTail: message.phone.slice(-4),
        language: message.language,
        unitCode: message.unitCode,
        unitUrl: message.unitUrl,
        unitPriceText: message.unitPriceText,
        matchScore: message.matchScore,
        matchReasons: message.matchReasons,
        scheduledFor: message.scheduledFor,
        status: 'proposed',
      })),
      skipped: result.skipped.map((entry) => ({ ...entry, phone: `…${entry.phone.slice(-4)}` })),
      rules: FOLLOWUP_RULES,
    });
  } catch (error) {
    if (error instanceof MigrationMissingError) {
      logger.error(`[cron/client-followup] ${error.message}`);
      return NextResponse.json(
        { success: false, error: 'migration_not_applied', detail: error.message },
        { status: 503 },
      );
    }
    const message = error instanceof Error ? error.message : String(error);
    logger.error(`[cron/client-followup] ${message}`);
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}
