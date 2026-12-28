/**
 * The 3-tier ingest, off the Worker (2026-12-28).
 *
 * The job is the same work the route does — owner units first, then the newest
 * Property Finder ads, then the best 50 broker units scored against the compound
 * AVM. What changes is where it runs.
 *
 * WHY. On the Cloudflare free plan an invocation gets about 50 subrequests, and
 * this run spends them: the dedupe paging, the source fetches and the per-row
 * writes all draw from one budget. The route says so itself, and the store keeps
 * a reserve so a run can still close its own ledger row. It was not enough. The
 * last runs before this existed opened a row, spent the ceiling, and were killed
 * before they could close it; the dispatcher's sweep then closed the row as
 * `{"killed":true}`, and the job's own ledger had no outcome either. The job has
 * not succeeded since 2026-12-26T02:05Z.
 *
 * The route stays exactly as it is for a deliberate manual call. It is no longer
 * the scheduled path: `automation-jobs.ts` hands the job to this workflow, the
 * same way `memory-consolidation` and `research-sweep` already do.
 *
 * Exits non-zero when the pipeline reports a failed tier or throws, so the
 * workflow is red for a real reason and the ledger row says which.
 */
// The pipeline is imported by path, not by package name (2026-12-28). The
// first version of this script used '@sierra-estates/inventory-pipeline' and the
// 10:40Z run died before the first line of work:
//   SyntaxError: The requested module '@sierra-estates/inventory-pipeline' does
//   not provide an export named 'runIngestion'
// The package's `main` is a .ts file, and from an ESM script tsx loads it as
// CommonJS, whose named-export detection cannot read TypeScript. A direct path to
// the source is the same module without that hop. The app's own imports are
// unaffected: they are CommonJS and their named imports compile to require.
import { runIngestion } from '../../packages/inventory-pipeline/src/index';
import {
  createBrokerSource,
  createOwnerSource,
  createPropertyFinderSource,
  createSupabaseStorePort,
  loadAvmBenchmarks,
} from '@/lib/inventory/tier-pipeline';

async function main() {
  const benchmarks = await loadAvmBenchmarks();
  const brokers = createBrokerSource(benchmarks);
  const store = createSupabaseStorePort();

  const report = await runIngestion({
    owners: createOwnerSource(),
    propertyFinder: createPropertyFinderSource(),
    brokers,
    store,
    benchmarks,
    mode: 'live',
    trigger: 'cron',
  });

  // A store that degraded its read has to say so in the report, not only in a log.
  report.warnings.push(...(store.takeWarnings?.() ?? []));

  const summary = {
    ok: !report.failed,
    mode: report.mode,
    totals: report.totals,
    tiers: report.tiers,
    overrides: report.overrides.length,
    warnings: report.warnings.length,
    brokerPool: brokers.lastStats(),
    skipped: report.skipped.length,
    startedAt: report.startedAt,
    finishedAt: report.finishedAt,
  };
  console.log(JSON.stringify(summary, null, 2));

  if (report.failed) {
    // R15: a tier that failed makes this a failed run, and the breakdown above
    // says which one. A 200 with written: 0 is the shape that hid four failures.
    console.error('ingest-tiers: a tier failed; the run reports failure');
    process.exit(1);
  }
  if (report.warnings.length > 0) {
    for (const w of report.warnings.slice(0, 20)) console.warn(`ingest-tiers warning: ${w}`);
  }
}

main().catch((err) => {
  console.error('ingest-tiers threw:', err instanceof Error ? err.message : String(err));
  process.exit(1);
});
