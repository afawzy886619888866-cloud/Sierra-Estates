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
// THIS FILE IS .cts ON PURPOSE (2026-12-29).
//
// Everything it imports is CommonJS TypeScript: the pipeline's sources have no
// `type: module`, and so do the app's lib modules. From an ESM script tsx loads
// those as CommonJS, and a named import cannot bind to a CommonJS TypeScript
// module, because the named-export detection reads JavaScript and these files are
// TypeScript. Three runs proved it, each with a different call site:
//   10:40Z 28 Dec  SyntaxError: ... '@sierra-estates/inventory-pipeline' does not
//                   provide an export named 'runIngestion'
//   02:05Z 29 Dec  SyntaxError: ... '../../packages/inventory-pipeline/src/index'
//                   does not provide an export named 'runIngestion'
//   02:25Z 29 Dec  same, importing orchestrator.ts directly instead of index.ts
// Changing the path never mattered: the module kind did.
//
// So the consumer is made explicit instead of the imports being worked around. A
// .cts file is CommonJS, its imports compile to require, and require of a
// CommonJS module has no export-detection step to fail. The package and the app
// modules stay exactly as they are, because they are correct for what they are.
import { runIngestion } from '../../packages/inventory-pipeline/src/orchestrator';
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

  if (report.warnings.length > 0) {
    for (const w of report.warnings.slice(0, 20)) console.warn(`ingest-tiers warning: ${w}`);
  }
  if (report.failed) {
    // R15: a tier that failed makes this a failed run, and the breakdown above
    // says which one. A 200 with written: 0 is the shape that hid four failures.
    console.error('ingest-tiers: a tier failed; the run reports failure');
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('ingest-tiers threw:', err instanceof Error ? err.message : String(err));
  process.exit(1);
});
