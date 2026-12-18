import { NextRequest, NextResponse } from 'next/server';
import { runIngestion } from '@sierra-estates/inventory-pipeline';
import { logger } from '@/lib/logger';
import { verifyCronRequest } from '@/lib/server/cron-auth';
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
 * CRON — 3-tier unit ingestion.
 *
 *   tier 1  owner             (highest priority, overrides lower tiers)
 *   tier 2  property_finder   (newest ad first)
 *   tier 3  broker_top_50     (scored against the compound AVM, capped at 50)
 *
 * ?dry_run=1 rehearses the run and writes nothing to `public.listings`.
 * This is the endpoint to call first on a fresh environment: it reports exactly
 * what a live run would insert, merge and skip, including every missing
 * credential, without touching inventory.
 */
export async function GET(req: NextRequest) {
  const denied = verifyCronRequest(req);
  if (denied) return denied;

  const dryRun = req.nextUrl.searchParams.get('dry_run') === '1';

  try {
    const report = await runIngestion({
      owners: createOwnerSource(),
      propertyFinder: createPropertyFinderSource(),
      brokers: createBrokerSource(),
      store: createSupabaseStorePort(),
      benchmarks: await loadAvmBenchmarks(),
      mode: dryRun ? 'dry_run' : 'live',
      trigger: 'cron',
    });

    logger.info('[TIER_INGEST] completed', {
      mode: report.mode,
      totals: report.totals,
      overrides: report.overrides.length,
      warnings: report.warnings.length,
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
    logger.error('[TIER_INGEST] failed:', error);
    return NextResponse.json(
      { success: false, error: (error as Error).message, mode: dryRun ? 'dry_run' : 'live' },
      { status: 500 },
    );
  }
}
