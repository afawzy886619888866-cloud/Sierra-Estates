/**
 * CRON: GET /api/cron/sync-master-sheet
 *
 * WHAT THIS ROUTE IS NOT: the sync.
 *
 * Until 2026-12-23 this route called syncMasterOwnerSheet() in-process, which
 * reads Master_Inventory with a Google service-account key. That key does not
 * exist in the Worker and must not: Google access here is keyless, through
 * Workload Identity Federation. Every call answered 502 "Private Google Sheets
 * credentials are not configured", and the ask we put to the owner (add the
 * key) was an ask for a credential that should never exist.
 *
 * The canonical pipeline is `.github/workflows/inventory-sync.yml` ->
 * `scripts/inventory/sync-master-sheet.mjs`: the same Master_Inventory tab, the
 * same mapping, the same public.listings rows, authenticated by OIDC/WIF with
 * spreadsheets.readonly. It owns the schedule (daily 03:20 UTC). This route asks
 * that workflow to run now, for a deliberate manual call, and is not scheduled.
 *
 * The success answer is 200 with status 'dispatched' (the same shape
 * research-sweep answers); the run itself is the workflow's.
 *
 * IT FAILS LOUDLY. No token, a refused dispatch, a non-2xx: 500 with the reason,
 * so the dispatcher records a failed run instead of a green that means "I could
 * not ask".
 *
 * Auth: `Authorization: Bearer $CRON_SECRET` (matches the other cron routes).
 */
import { NextRequest, NextResponse } from 'next/server';
import { verifyCronRequest } from '@/lib/server/cron-auth';
import { dispatchWorkflow, workflowRunsUrl } from '@/lib/server/dispatch-workflow';
import { logger } from '@/lib/logger';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const WORKFLOW = 'inventory-sync.yml';

export async function GET(req: NextRequest) {
  const denied = verifyCronRequest(req);
  if (denied) return denied;

  const dispatched = await dispatchWorkflow(WORKFLOW);
  const timestamp = new Date().toISOString();

  if (!dispatched.ok) {
    logger.error(`[cron/sync-master-sheet] dispatch failed: ${dispatched.detail}`);
    return NextResponse.json(
      {
        success: false,
        status: 'not_dispatched',
        workflow: WORKFLOW,
        error: dispatched.detail ?? 'the workflow was not dispatched',
        timestamp,
      },
      { status: 500 },
    );
  }

  logger.info(`[cron/sync-master-sheet] dispatched ${WORKFLOW}`);
  return NextResponse.json(
    {
      success: true,
      status: 'dispatched',
      workflow: WORKFLOW,
      runs: workflowRunsUrl(WORKFLOW),
      timestamp,
    },
    { status: 200 },
  );
}
