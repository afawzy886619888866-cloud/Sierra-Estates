/**
 * Memory consolidation, off the Worker (2026-12-19).
 *
 * The Super Broker Memory growth pass used to be dispatched through the Worker
 * like every other cron job. On the free plan it answered 503 before the route
 * could even run - four retries, every fire, and because the dispatcher's step
 * exits non-zero it turned the whole Automations workflow red while four of its
 * five targets had succeeded. That is exactly how a real failure hides.
 *
 * The work is a table read plus an optional LLM call, which is what GitHub
 * Actions is for: it costs nothing, it has a real time budget, and a failure
 * here is a failure of this job alone. Same pattern as the inventory snapshot.
 *
 * The route stays where it is for manual use from Admin -> Super Broker Memory.
 * Nothing in the app changes.
 *
 * Exits non-zero when the consolidation reports a failure, so the workflow is
 * red for a real reason and green only when a digest was actually written.
 */
import { soulConsolidate } from '@/lib/memory/broker-soul';

async function main() {
  const period = (process.env.CONSOLIDATE_PERIOD === 'week' ? 'week' : 'day') as 'day' | 'week';
  const result = await soulConsolidate(period);
  const summary = {
    period,
    ok: result.ok,
    entryCount: result.entryCount,
    llmSummarized: result.llmSummarized,
    provider: (result as { provider?: string }).provider ?? null,
    error: (result as { error?: string }).error ?? null,
    at: new Date().toISOString(),
  };
  console.log(JSON.stringify(summary, null, 2));
  if (!result.ok) {
    console.error(`memory-consolidation failed: ${summary.error ?? 'unknown error'}`);
    process.exit(1);
  }
  // A run with no entries is a real answer (nothing to distill), not a failure.
  if (result.entryCount === 0) {
    console.log('nothing to consolidate for this period - no digest written');
  }
}

main().catch((err) => {
  console.error('memory-consolidation threw:', err instanceof Error ? err.message : String(err));
  process.exit(1);
});
