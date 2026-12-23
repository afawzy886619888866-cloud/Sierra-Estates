import { NextRequest, NextResponse } from 'next/server';
import { dispatchWorkflow, workflowRunsUrl } from '@/lib/server/dispatch-workflow';
import { applyRateLimit, publicEndpointLimiter } from '@/lib/server/rate-limit';
import { verifyRequest, unauthorizedResponse } from '@/lib/server/auth-guard';
import { logger } from '@/lib/logger';

/**
 * Manual trigger for the master-sheet sync, from the admin console.
 *
 * It asks GitHub Actions to run `.github/workflows/inventory-sync.yml`, the one
 * writer of public.listings from Master_Inventory (keyless Google auth through
 * Workload Identity Federation, Supabase key already in CI). The route used to
 * read the sheet in-process with a service-account key the Worker does not
 * have, so it could only fail; that path is gone, not credentialled.
 *
 * The answer is queued, not a row count: the rows land when the workflow
 * finishes, about three minutes later, and its log is the receipt.
 *
 * Auth: Firebase Bearer token, or X-SBR-SECRET-KEY for service/cron callers,
 * same contract as the other ingest routes.
 */
const WORKFLOW = 'inventory-sync.yml';

export async function POST(req: NextRequest) {
  const rateLimitResponse = await applyRateLimit(req, publicEndpointLimiter);
  if (rateLimitResponse) return rateLimitResponse;

  const auth = await verifyRequest(req);
  if (!auth.authenticated) return unauthorizedResponse();

  const dispatched = await dispatchWorkflow(WORKFLOW);
  if (!dispatched.ok) {
    logger.error(`[sync/master-sheet] dispatch failed: ${dispatched.detail}`);
    return NextResponse.json(
      {
        success: false,
        queued: false,
        workflow: WORKFLOW,
        error: dispatched.detail ?? 'the workflow was not dispatched',
      },
      { status: 502 },
    );
  }

  return NextResponse.json({
    success: true,
    queued: true,
    workflow: WORKFLOW,
    runs: workflowRunsUrl(WORKFLOW),
    message: `Queued the master-sheet sync in GitHub Actions (${WORKFLOW}). Rows land in public.listings when that run finishes.`,
  });
}

export async function GET(req: NextRequest) {
  const rateLimitResponse = await applyRateLimit(req, publicEndpointLimiter);
  if (rateLimitResponse) return rateLimitResponse;

  return NextResponse.json({
    success: true,
    endpoint: '/api/sync/master-sheet',
    workflow: WORKFLOW,
    runs: workflowRunsUrl(WORKFLOW),
    description:
      'Queues the canonical master-sheet sync (.github/workflows/inventory-sync.yml) in GitHub Actions. POST to trigger it.',
  });
}
