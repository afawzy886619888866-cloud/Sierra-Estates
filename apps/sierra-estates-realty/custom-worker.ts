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
import { cachePropertyNotFound } from './lib/server/property-404-cache';

// ---------------------------------------------------------------------------
// Range-capable serving for the careers film (2026-12-20).
//
// The generated handler answers every static asset with a 200 and the whole
// file, with no `Accept-Ranges`. A phone that opens the film therefore has to
// download all of it before the first frame appears, and cannot seek. This
// block hands any `/careers/*.mp4` request straight to the assets binding,
// which does support Range; if that binding ever answers 200 anyway, the body
// is sliced here so the browser still gets its 206. Anything unexpected falls
// through to the normal handler, so a failure here cannot take a page down.
// ---------------------------------------------------------------------------
const RANGEABLE_ASSET = /^\/careers\/[A-Za-z0-9._-]+\.mp4$/;

function parseRange(header: string, total: number): { start: number; end: number } | null {
    const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
    if (!match) return null;
    const [, rawStart, rawEnd] = match;
    if (!rawStart && !rawEnd) return null;
    let start: number;
    let end: number;
    if (!rawStart) {
        const suffix = Number(rawEnd);
        if (!Number.isFinite(suffix) || suffix <= 0) return null;
        start = Math.max(0, total - suffix);
        end = total - 1;
    } else {
        start = Number(rawStart);
        end = rawEnd ? Number(rawEnd) : total - 1;
    }
    if (!Number.isFinite(start) || !Number.isFinite(end)) return null;
    if (start > end || start >= total) return null;
    return { start, end: Math.min(end, total - 1) };
}

type WorkerEnv = Parameters<typeof handler.fetch>[1];
type WorkerCtx = Parameters<typeof handler.fetch>[2];

async function serveRangeableAsset(request: Request, env: WorkerEnv): Promise<Response | null> {
    if (request.method !== "GET" && request.method !== "HEAD") return null;
    const { pathname } = new URL(request.url);
    if (!RANGEABLE_ASSET.test(pathname)) return null;
    const assets = (env as { ASSETS?: { fetch(input: Request): Promise<Response> } } | null)?.ASSETS;
    if (!assets || typeof assets.fetch !== "function") return null;

    const range = request.headers.get("range");
    const upstream = await assets.fetch(request);
    // Nothing to do, or the asset layer already answered the range itself.
    if (!range || upstream.status !== 200) return upstream;

    const body = await upstream.arrayBuffer();
    const headers = new Headers(upstream.headers);
    headers.set("accept-ranges", "bytes");
    const span = parseRange(range, body.byteLength);
    if (!span) {
        headers.set("content-length", String(body.byteLength));
        return new Response(request.method === "HEAD" ? null : body, { status: 200, headers });
    }
    headers.set("content-range", `bytes ${span.start}-${span.end}/${body.byteLength}`);
    headers.set("content-length", String(span.end - span.start + 1));
    return new Response(request.method === "HEAD" ? null : body.slice(span.start, span.end + 1), {
        status: 206,
        headers,
    });
}


export default {
    async fetch(request: Request, env: WorkerEnv, ctx: WorkerCtx) {
        try {
            const ranged = await serveRangeableAsset(request, env);
            if (ranged) return ranged;
        } catch (error) {
            console.error(`[range] falling through for ${new URL(request.url).pathname}: ${String(error)}`);
        }
        const response = await handler.fetch(request, env, ctx);
        try {
            return await cachePropertyNotFound(request, response);
        } catch (error) {
            console.error(`[404-cache] falling through for ${new URL(request.url).pathname}: ${String(error)}`);
            return response;
        }
    },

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
        controller: { cron: string; scheduledTime?: number },
        env: CronEnv,
        ctx: { waitUntil(promise: Promise<unknown>): void },
    ) {
        // The router trigger carries five different fires in one expression, so
        // the handler is told which slot it was fired in rather than reading a
        // clock that may differ from the scheduler's.
        const firedAt = controller.scheduledTime ? new Date(controller.scheduledTime) : new Date();
        const run = runScheduledCron(controller.cron, env, fetch, firedAt).then((result) => {
            // A slot can own several jobs, so the line names every one of them
            // with its own outcome. A partial failure is the case that used to be
            // invisible: the slot ran, most jobs worked, one did not, and the
            // only trace was a single error string.
            const perJob = result.results?.length
                ? ` [${result.results.map((r) => `${r.job}:${r.ok ? 'ok' : 'FAILED'}`).join(' ')}]`
                : '';
            if (result.ok) {
                console.log(
                    `[cron] ${result.cron} → ${result.job ?? 'snapshot'} ok${result.status ? ` (HTTP ${result.status})` : ''}${result.skipped ? ` skipped: ${result.skipped}` : ''}${perJob}`,
                );
            } else {
                console.error(`[cron] ${result.cron} → ${result.job ?? 'snapshot'} FAILED: ${result.error ?? 'unknown'}${perJob}`);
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
