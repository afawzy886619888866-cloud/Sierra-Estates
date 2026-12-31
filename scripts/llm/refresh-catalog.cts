/**
 * The free-LLM catalog refresh, off the Worker (2026-12-30).
 *
 * The job is the same work the route does — probe GET /models on every enabled
 * provider, store the discovered ids and the health — and it calls the same
 * function, so nothing about the refresh itself changes. What changes is where
 * it runs.
 *
 * WHY. On the Cloudflare free plan an invocation gets about 50 subrequests, and
 * this job spends roughly four per provider: the probe, the health write, often
 * a second write for the default model, and the awaited heartbeat. There is no
 * budget in the loop and no reserve for the ledger row, so the run cannot stop
 * before the ceiling; the ceiling stops it. The isolate is killed mid-job, the
 * row it opened is never closed, and the dispatcher's sweep closes it five
 * minutes later as `{"killed":true}`. That is the row the liveness guard found
 * on 2026-12-30: llm-catalog-refresh had not succeeded for 4.6 h, its newest
 * row said killed, and its last success was 01:25Z.
 *
 * This is the same disease ingest-tiers had on 2026-12-28 and it is cured the
 * same way: `automation-jobs.ts` hands the job to this workflow (fireAndForget
 * + handoffWorkflow) and it runs on a runner with a real time budget. The route
 * stays exactly as it is for a deliberate manual call; it is no longer the
 * scheduled path.
 *
 * A provider that is unhealthy is health, not a failed job: the route reports
 * it as `providerFailures` for the same reason, so this exits 0 when every
 * provider was probed, whether or not it answered.
 */
// .cts on purpose, for the reason scripts/ingest/run-tiers.cts records at
// length: the app's lib modules are CommonJS TypeScript, and a named import
// from an ESM script cannot bind to one. Require has no export-detection step.
import { refreshCatalog } from '@/lib/llm/agent-router';

async function main() {
  const summary = await refreshCatalog();

  console.log(JSON.stringify(summary, null, 2));

  if (summary.checked === 0) {
    // Nothing to probe means the admin switched every provider off, which is a
    // real answer and not a successful refresh. Say it as a failure so the
    // ledger row is not a green that means "did nothing".
    console.error('llm-catalog-refresh: no enabled provider to probe');
    process.exit(1);
  }

  // Super Broker Memory: the router remembers its fleet health so other agents
  // recall which free providers are alive before routing. Same call, same
  // fail-soft, as the route makes.
  try {
    const { soulRemember } = await import('@/lib/memory/broker-soul');
    await soulRemember({
      agent: 'llm-router',
      kind: 'event',
      scope: 'global',
      subject: 'llm-fleet-health',
      content: `Catalog refresh: ${summary.ok}/${summary.checked} free providers healthy, ${summary.totalModels} models discovered${summary.failed ? `, ${summary.failed} failed` : ''}.`,
      importance: 2,
      confidence: 0.95,
      source: 'cron/llm-catalog-refresh',
    });
  } catch (err) {
    console.warn('llm-catalog-refresh: soul remember skipped:', err instanceof Error ? err.message : String(err));
  }

  console.log(
    `llm-catalog-refresh: ${summary.ok}/${summary.checked} providers healthy, ${summary.totalModels} models discovered` +
      (summary.failed ? `, ${summary.failed} provider(s) unhealthy` : ''),
  );
}

main().catch((err) => {
  console.error('llm-catalog-refresh threw:', err instanceof Error ? err.message : String(err));
  process.exit(1);
});
