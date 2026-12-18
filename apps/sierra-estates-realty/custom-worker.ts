// Custom Worker entry (2026-12-18): the generated OpenNext worker only exports
// a fetch handler, so this file re-uses it and adds the scheduled handler the
// Cloudflare Cron Triggers call.
//
// Why: GitHub's scheduler delivers a small fraction of this repo's cron fires
// (4 of 96 for the 15-minute reminders, 0 of 1 for the daily snapshot on
// 2026-12-18). Cron Triggers run next to the Worker and do not depend on
// GitHub. See lib/server/cron-dispatch.ts for the mapping and the reasoning.
//
// The DO exports at the bottom are required: the app uses the adapter's default
// cache topology (DO queue + sharded tag cache), and dropping them would break
// caching. https://opennext.js.org/cloudflare/howtos/custom-worker
//
// eslint-disable-next-line @typescript-eslint/ban-ts-comment
// @ts-ignore `.open-next/worker.js` is generated at build time
import { default as handler } from './.open-next/worker.js';
import { runScheduledCron, type CronEnv } from './lib/server/cron-dispatch';

export default {
    fetch: handler.fetch,

    /**
     * One Cloudflare Cron Trigger firing.
     *
     * The handler's own CPU budget is 10 ms on the free plan, so it does the
     * smallest possible thing: hand the job to the existing dispatcher, which
     * runs it in a normal request invocation (same budget as a GitHub-triggered
     * dispatch) and writes the automation_runs ledger row itself. A failure is
     * logged and swallowed — a throwing scheduled handler is retried by
     * Cloudflare, and the dispatcher already has its own retry/dedupe contract.
     */
    async scheduled(
        controller: { cron: string },
        env: CronEnv,
        ctx: { waitUntil(promise: Promise<unknown>): void },
    ) {
        const run = runScheduledCron(controller.cron, env).then((result) => {
            if (result.ok) {
                console.log(
                    `[cron] ${result.cron} → ${result.job ?? 'snapshot'} ok${result.status ? ` (HTTP ${result.status})` : ''}${result.skipped ? ` skipped: ${result.skipped}` : ''}`,
                );
            } else {
                console.error(`[cron] ${result.cron} → ${result.job ?? 'snapshot'} FAILED: ${result.error ?? 'unknown'}`);
            }
            return result;
        });
        ctx.waitUntil(run);
    },
};

// Required by the adapter's default cache topology.
// eslint-disable-next-line @typescript-eslint/ban-ts-comment
// @ts-ignore `.open-next/worker.js` is generated at build time
export { DOQueueHandler, DOShardedTagCache } from './.open-next/worker.js';
