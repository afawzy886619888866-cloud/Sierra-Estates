import { NextRequest, NextResponse } from 'next/server';
import { runIngestion } from '@sierra-estates/inventory-pipeline';
import { logger } from '@/lib/logger';
import { verifyPortalRequest, verifyInventoryAgentOrAdmin } from '@/lib/server/auth-guard';
import {
  createBrokerSource,
  createOwnerSource,
  createPropertyFinderSource,
  createSupabaseStorePort,
  loadAvmBenchmarks,
} from '@/lib/inventory/tier-pipeline';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

/**
 * POST /api/admin/ingest-tiers — manual run from the admin console.
 *
 * Body:
 *   { "dry_run": true }   rehearse only (default)
 *   { "dry_run": false }  write
 *
 * Guarded the same way as the rest of the inventory console: a portal session
 * with an inventory-agent or admin role. The cron route is a separate,
 * secret-based entry point for the scheduler.
 */
export async function POST(req: NextRequest) {
  const denied = await verifyPortalRequest(req);
  if (denied) return denied;
  const forbidden = await verifyInventoryAgentOrAdmin(req);
  if (forbidden) return forbidden;

  let dryRun = true;
  try {
    const body = (await req.json().catch(() => ({}))) as { dry_run?: boolean };
    dryRun = body.dry_run !== false;
  } catch {
    dryRun = true;
  }

  try {
    const report = await runIngestion({
      owners: createOwnerSource(),
      propertyFinder: createPropertyFinderSource(),
      brokers: createBrokerSource(),
      store: createSupabaseStorePort(),
      benchmarks: await loadAvmBenchmarks(),
      mode: dryRun ? 'dry_run' : 'live',
      trigger: 'admin',
    });

    logger.info('[TIER_INGEST] admin run', {
      mode: report.mode,
      totals: report.totals,
      overrides: report.overrides.length,
    });

    return NextResponse.json({
      success: true,
      mode: report.mode,
      totals: report.totals,
      tiers: report.tiers,
      overrides: report.overrides,
      skipped: report.skipped.slice(0, 200),
      warnings: report.warnings,
      startedAt: report.startedAt,
      finishedAt: report.finishedAt,
    });
  } catch (error) {
    logger.error('[TIER_INGEST] admin run failed:', error);
    return NextResponse.json(
      { success: false, error: (error as Error).message, mode: dryRun ? 'dry_run' : 'live' },
      { status: 500 },
    );
  }
}
