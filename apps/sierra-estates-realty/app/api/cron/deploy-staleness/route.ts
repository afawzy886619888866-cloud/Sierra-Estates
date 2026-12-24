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

/**
 * What production says it is serving.
 *
 * The first read is the artifact's own build stamp - the same value /api/version
 * serves, read from the process that is serving it, with no network in between
 * (2026-12-24). The HTTP read exists only for the case where the stamp is
 * missing from the running build, and it is the read that failed on the first
 * live run: a Worker fetching its own hostname is answered by the zone, not
 * necessarily by its own route, and that produced `unknown` in 299 ms.
 */
async function readServedCommit(): Promise<string | null> {
    const stamped = String(process.env.NEXT_PUBLIC_BUILD_SHA ?? '').trim();
    if (stamped && stamped !== 'unknown') return stamped;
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

/**
 * main's head and the age of that commit, in minutes.
 *
 * `failure` says why a read produced nothing, in a form a person can act on: the
 * endpoint, the HTTP status, and GitHub's own message. Never the token - not even
 * a prefix (2026-12-24). "could not be read" every fifteen minutes is a row
 * people learn to scroll past; "HTTP 401: Bad credentials" is one they fix.
 */
async function readMainHead(): Promise<{ sha: string | null; ageMinutes: number | null; failure: string | null }> {
    // NO CREDENTIAL FIRST (2026-12-24). This read shipped sending
    // GITHUB_DISPATCH_TOKEN, which the Worker does not hold: every fire answered
    // "main's head could not be read", the job went red every fifteen minutes,
    // and job-liveness reported it as a job that had stopped. The repository is
    // public, so the read needs no token at all.
    //
    // A token, if one is ever set, is a fallback only: an unauthenticated read
    // that succeeds is the whole proof, and a token that is present but refused
    // must not turn a working public read into a failure.
    const token = (process.env.GITHUB_DISPATCH_TOKEN ?? process.env.GITHUB_TOKEN ?? '').trim();
    try {
        const read = (auth: boolean) => fetch(`https://api.github.com/repos/${repo()}/commits/main`, {
            headers: {
                accept: 'application/vnd.github+json',
                // GitHub refuses a Worker request with no User-Agent (403,
                // "Request forbidden by administrative rules"). The header names
                // this job, so their logs say which caller we were (2026-12-24).
                'user-agent': 'sierra-estates-deploy-staleness (Worker cron; github.com/afawzy886619888866-cloud/Sierra-Estates)',
                ...(auth && token ? { authorization: `Bearer ${token}` } : {}),
            },
            signal: AbortSignal.timeout(15_000),
        });
        let res = await read(false);
        if (!res.ok && token && (res.status === 401 || res.status === 403)) {
            res = await read(true);
        }
        if (!res.ok) {
            const detail = await res.text().catch(() => '');
            let message = '';
            try {
                message = String((JSON.parse(detail) as { message?: unknown })?.message ?? '');
            } catch {
                message = detail.slice(0, 120);
            }
            const failure = `HTTP ${res.status} from GET /repos/${repo()}/commits/main${message ? `: ${message.slice(0, 160)}` : ''}`;
            logger.warn(`[deploy-staleness] ${failure}`);
            return { sha: null, ageMinutes: null, failure };
        }
        const body = (await res.json()) as {
            sha?: string;
            commit?: { committer?: { date?: string }; author?: { date?: string } };
        };
        const sha = String(body?.sha ?? '').trim() || null;
        const dateText = body?.commit?.committer?.date ?? body?.commit?.author?.date ?? null;
        const ageMinutes = dateText ? Math.max(0, (Date.now() - Date.parse(dateText)) / 60_000) : null;
        if (!sha) {
            return { sha: null, ageMinutes, failure: `GET /repos/${repo()}/commits/main answered 200 with no sha in the body` };
        }
        return { sha, ageMinutes, failure: null };
    } catch (err) {
        const failure = `GET /repos/${repo()}/commits/main threw: ${err instanceof Error ? err.message : String(err)}`;
        logger.warn(`[deploy-staleness] ${failure}`);
        return { sha: null, ageMinutes: null, failure };
    }
}

/**
 * Is a deploy for main queued or running right now?
 *
 * null is "could not be read", which the reading reports as such rather than
 * resolving to the reassuring answer.
 */
async function readDeployQueue(): Promise<{ queued: boolean | null; queuedForMinutes: number | null }> {
    // Same rule as readMainHead: the public API, no credential. Workflow runs of
    // a public repository are readable without one.
    try {
        const res = await fetch(
            `https://api.github.com/repos/${repo()}/actions/workflows/${DEPLOY_WORKFLOW}/runs?branch=main&per_page=20`,
            {
                headers: {
                    accept: 'application/vnd.github+json',
                    'user-agent': 'sierra-estates-deploy-staleness (Worker cron; github.com/afawzy886619888866-cloud/Sierra-Estates)',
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

    // "unknown" is a fact about our reading, not about the world, and a person
    // cannot act on it. When the token is the reason, the sentence says so.
    const hasToken = Boolean((process.env.GITHUB_DISPATCH_TOKEN ?? process.env.GITHUB_TOKEN ?? '').trim());
    const sentence =
        reading.verdict === 'unreadable' && !hasToken
            ? "GITHUB_DISPATCH_TOKEN is not configured on the Worker, so main's head cannot be read and whether main is deployed cannot be decided. Set the token on the Worker; until then this check cannot pass and will not pretend to."
            : reading.verdict === 'unreadable' && main.failure
              ? `main's head could not be read (${main.failure}), so whether the deployed commit is current cannot be decided. Cannot decide is not a pass.`
              : reading.sentence;

    const body = {
        ok: !reading.stale,
        success: !reading.stale,
        verdict: reading.verdict,
        lagMinutes: reading.lagMinutes,
        thresholdMinutes: STALE_AFTER_MINUTES,
        served: reading.servedShort,
        mainHead: reading.mainShort,
        tokenConfigured: hasToken,
        sentence,
        ...(reading.stale ? { error: sentence } : {}),
    };

    if (reading.stale) {
        // Not a throw: the dispatcher records the failure from the body, and the
        // sentence is what lands in the ledger and the DLQ row.
        logger.warn(`[deploy-staleness] ${reading.verdict}: ${sentence}`);
    }

    return NextResponse.json(body);
}
