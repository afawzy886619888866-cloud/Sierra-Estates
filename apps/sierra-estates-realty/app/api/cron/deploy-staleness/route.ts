/**
 * CRON: GET /api/cron/deploy-staleness — R47, the check that cannot be static.
 *
 * A merge on main that production is not serving is the fourth shape of the
 * same failure R46 names: a signal that looks like completion and is not. A
 * green merge is not a deployment. Nothing is red while it happens, because a
 * deploy run that was replaced in the queue never started, and a run that never
 * started cannot fail.
 *
 * This route reads two facts and compares them:
 *   - the commit production says it is serving (/api/version, the same read the
 *     deploy's own read-back uses);
 *   - main's head, and how long that commit has existed.
 * Past STALE_AFTER_MINUTES it also asks GitHub whether a deploy is queued or
 * running for main, because "slow queue" and "nothing queued" need different
 * actions from whoever reads the alarm.
 *
 * It declares `lagMinutes` as its work counter, so R46's run-time half reads it
 * like any other job: a pass with lag 0 is an honest skip ("main and production
 * agree"), a pass inside the window is work, and a stale read is a failure with
 * the sentence in the ledger. A checker that cannot be read as a no-evidence
 * green is the point - the thing watching for silence must not be silent.
 *
 * Auth: `Authorization: Bearer $CRON_SECRET`, the same secret every cron route
 * uses. No new secret.
 */
import { NextRequest, NextResponse } from 'next/server';
import { verifyCronRequest } from '@/lib/server/cron-auth';
import { logger } from '@/lib/logger';
import { classifyDeployLag, STALE_AFTER_MINUTES } from '@/lib/server/deploy-staleness';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const DEFAULT_REPO = 'afawzy886619888866-cloud/Sierra-Estates';
const DEPLOY_WORKFLOW = 'deploy-cloudflare.yml';

function repo(): string {
    return process.env.GITHUB_REPOSITORY?.trim() || DEFAULT_REPO;
}

function siteUrl(): string {
    return (process.env.SITE_URL?.trim() || 'https://sierra-estates.net').replace(/\/+$/, '');
}

/** What production says it is serving. Null when it will not say. */
async function readServedCommit(): Promise<string | null> {
    const url = `${siteUrl()}/api/version?t=${Date.now()}`;
    try {
        const res = await fetch(url, {
            headers: { 'cache-control': 'no-cache', pragma: 'no-cache' },
            signal: AbortSignal.timeout(15_000),
        });
        if (!res.ok) {
            logger.warn(`[deploy-staleness] /api/version answered HTTP ${res.status}`);
            return null;
        }
        const body = (await res.json()) as { commit?: unknown };
        const commit = String(body?.commit ?? '').trim();
        return commit && commit !== 'unknown' ? commit : null;
    } catch (err) {
        logger.warn(`[deploy-staleness] /api/version read failed: ${err instanceof Error ? err.message : String(err)}`);
        return null;
    }
}

/** main's head and the age of that commit, in minutes. */
async function readMainHead(): Promise<{ sha: string | null; ageMinutes: number | null }> {
    const token = process.env.GITHUB_DISPATCH_TOKEN?.trim();
    try {
        const res = await fetch(`https://api.github.com/repos/${repo()}/commits/main`, {
            headers: {
                accept: 'application/vnd.github+json',
                ...(token ? { authorization: `Bearer ${token}` } : {}),
            },
            signal: AbortSignal.timeout(15_000),
        });
        if (!res.ok) {
            logger.warn(`[deploy-staleness] commits/main answered HTTP ${res.status}`);
            return { sha: null, ageMinutes: null };
        }
        const body = (await res.json()) as {
            sha?: string;
            commit?: { committer?: { date?: string }; author?: { date?: string } };
        };
        const sha = String(body?.sha ?? '').trim() || null;
        const dateText = body?.commit?.committer?.date ?? body?.commit?.author?.date ?? null;
        const ageMinutes = dateText ? Math.max(0, (Date.now() - Date.parse(dateText)) / 60_000) : null;
        return { sha, ageMinutes };
    } catch (err) {
        logger.warn(`[deploy-staleness] commits/main read failed: ${err instanceof Error ? err.message : String(err)}`);
        return { sha: null, ageMinutes: null };
    }
}

/**
 * Is a deploy for main queued or running right now?
 *
 * null is "could not be read", which the reading reports as such rather than
 * resolving to the reassuring answer.
 */
async function readDeployQueue(): Promise<{ queued: boolean | null; queuedForMinutes: number | null }> {
    const token = process.env.GITHUB_DISPATCH_TOKEN?.trim();
    try {
        const res = await fetch(
            `https://api.github.com/repos/${repo()}/actions/workflows/${DEPLOY_WORKFLOW}/runs?branch=main&per_page=20`,
            {
                headers: {
                    accept: 'application/vnd.github+json',
                    ...(token ? { authorization: `Bearer ${token}` } : {}),
                },
                signal: AbortSignal.timeout(15_000),
            },
        );
        if (!res.ok) {
            logger.warn(`[deploy-staleness] workflow runs answered HTTP ${res.status}; the queue state is unknown`);
            return { queued: null, queuedForMinutes: null };
        }
        const body = (await res.json()) as {
            workflow_runs?: { status?: string; created_at?: string }[];
        };
        const live = (body?.workflow_runs ?? []).filter((run) =>
            ['queued', 'in_progress', 'waiting', 'pending', 'requested'].includes(String(run.status ?? '')),
        );
        if (live.length === 0) return { queued: false, queuedForMinutes: null };
        const oldest = live
            .map((run) => (run.created_at ? Date.parse(run.created_at) : Date.now()))
            .sort((a, b) => a - b)[0];
        return { queued: true, queuedForMinutes: Math.max(0, (Date.now() - oldest) / 60_000) };
    } catch (err) {
        logger.warn(`[deploy-staleness] workflow runs read failed: ${err instanceof Error ? err.message : String(err)}`);
        return { queued: null, queuedForMinutes: null };
    }
}

export async function GET(req: NextRequest) {
    const denied = verifyCronRequest(req);
    if (denied) return denied;

    const served = await readServedCommit();
    const main = await readMainHead();

    // Only ask GitHub about the queue when the age alone already says this might
    // be stale: two reads instead of three on the quiet runs, which is most of
    // them, and the answer only matters past the threshold.
    const mightBeStale =
        served !== null &&
        main.sha !== null &&
        served !== main.sha &&
        main.ageMinutes !== null &&
        main.ageMinutes >= STALE_AFTER_MINUTES;
    const queue = mightBeStale ? await readDeployQueue() : { queued: null, queuedForMinutes: null };

    const reading = classifyDeployLag({
        served,
        mainHead: main.sha,
        headAgeMinutes: main.ageMinutes,
        deployQueued: queue.queued,
        queuedForMinutes: queue.queuedForMinutes,
    });

    const body = {
        ok: !reading.stale,
        success: !reading.stale,
        verdict: reading.verdict,
        lagMinutes: reading.lagMinutes,
        thresholdMinutes: STALE_AFTER_MINUTES,
        served: reading.servedShort,
        mainHead: reading.mainShort,
        sentence: reading.sentence,
        ...(reading.stale ? { error: reading.sentence } : {}),
    };

    if (reading.stale) {
        // Not a throw: the dispatcher records the failure from the body, and the
        // sentence is what lands in the ledger and the DLQ row.
        logger.warn(`[deploy-staleness] ${reading.verdict}: ${reading.sentence}`);
    }

    return NextResponse.json(body);
}
