import { NextRequest, NextResponse } from 'next/server';
import { runIngestion } from '@sierra-estates/inventory-pipeline';
import { logger } from '@/lib/logger';
import { verifyCronRequest } from '@/lib/server/cron-auth';
import { beginSubrequestCount } from '@/lib/server/subrequest-count';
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

  // Count what this invocation spends. The free plan allows 50 subrequests and
  // the run dies on that ceiling at `finishRun`, so a run reports its spend per
  // phase instead of being reasoned about. Declared outside the try on purpose:
  // the run that matters most is the one that fails, and a counter that only
  // reports on success would have told us nothing about the ceiling it hit.
  const subrequests = beginSubrequestCount();

  try {
    // Benchmarks are loaded once and shared: the broker source scores the pool
    // page by page as it reads it, so it needs the same AVM the pipeline scores
    // the survivors against. Loading them twice would double a 5,000-row read.
    const benchmarks = await loadAvmBenchmarks();
    const brokers = createBrokerSource(benchmarks);

    const store = createSupabaseStorePort();
    const report = await runIngestion({
      owners: createOwnerSource(),
      propertyFinder: createPropertyFinderSource(),
      brokers,
      store,
      benchmarks,
      mode: dryRun ? 'dry_run' : 'live',
      trigger: 'cron',
      onStep: (label) => subrequests.note(label),
    });

    // A store that degraded its read has to say so in the report the operator
    // and the ledger see, not only in a log line.
    report.warnings.push(...(store.takeWarnings?.() ?? []));

    const spend = subrequests.snapshot();
    logger.info('[TIER_INGEST] subrequests spent', spend);
    logger.info('[TIER_INGEST] completed', {
      mode: report.mode,
      totals: report.totals,
      overrides: report.overrides.length,
      warnings: report.warnings.length,
    });

    // R15: a tier that failed makes this a failed run. The body still carries
    // everything the run did - that is the point of the breakdown - but the
    // status is 500 and `success` is false, because a 200 with `written: 0`
    // is the shape that hid four separate failures on 2026-12-21.
    const status = report.failed ? 500 : 200;
    if (report.failed) logger.error('[TIER_INGEST] a tier failed; the run reports failure', { warnings: report.warnings });

    return NextResponse.json({
      success: !report.failed,
      failed: report.failed,
      mode: report.mode,
      totals: report.totals,
      tiers: report.tiers,
      overrides: report.overrides,
      // What the broker pool actually held, versus the 50 rows it contributed.
      // The report's own counter says the same thing; this is here so a run can
      // be read without decoding the ledger row.
      brokerPool: brokers.lastStats(),
      subrequests: spend,
      skipped: report.skipped.slice(0, 200),
      warnings: report.warnings,
      startedAt: report.startedAt,
      finishedAt: report.finishedAt,
    }, { status });
  } catch (error) {
    const spend = subrequests.snapshot();
    // A run that dies writing its ledger still did its tiers' work. Say what
    // they did instead of losing it with the exception.
    const partial = (error as { report?: { totals?: unknown; tiers?: unknown } }).report;
    logger.error('[TIER_INGEST] failed:', error);
    logger.info('[TIER_INGEST] subrequests spent before the failure', spend);
    return NextResponse.json(
      {
        success: false,
        error: (error as Error).message,
        mode: dryRun ? 'dry_run' : 'live',
        // The breakdown is the point of a failed run: it says which phase spent
        // the invocation's budget, and how much was left when it ran out.
        subrequests: spend,
        totals: partial?.totals,
        tiers: partial?.tiers,
      },
      { status: 500 },
    );
  }
}
