/**
 * R47 — a merge that is not deployed has to say so (2026-12-24).
 *
 * THE FOURTH SHAPE OF THE SAME FAILURE. R46 says a green must name what it
 * changed. Three of its shapes live in a response body and one does not: a
 * green merge is not a deployment. deploy-cloudflare.yml keeps one production
 * queue and never cancels a deploy that has started (line 60), and GitHub keeps
 * only one PENDING run per group - so when three merges land in a row, the
 * third replaces the second before it ever starts. Nothing is red: a run that
 * never began cannot fail, the merge that was never deployed still shows green,
 * and for several minutes on 2026-12-24 main was ahead of production with every
 * light in the building green.
 *
 * No static check can see this, because there is no wrong line to find. It is a
 * comparison between two facts that live in different systems and changes over
 * time: main's head, and the commit production says it is serving.
 *
 * The comparison is deliberately dumb. Everything interesting is in the
 * sentence it produces, because the person reading it needs to know which of
 * two situations they are in: the deploy is queued and slow, or nothing is
 * queued at all and the merge is never going to ship on its own. Those need
 * different actions, so the check names which one it observed rather than
 * saying "stale".
 *
 * This module is pure on purpose: the reading is a function of four numbers, so
 * it can be proven in a test and in a shell without a network.
 */

/**
 * How long a merge may sit undeployed before this is an alarm.
 *
 * A number in the code, not a feeling, and deliberately longer than a deploy
 * takes: the deploy job has a 40-minute timeout and a normal one runs well
 * inside that, and a merge that is queued for two minutes is a queue doing its
 * job. Twenty minutes is past any normal deploy and short enough that a stuck
 * queue is caught the same hour it happens.
 */
export const STALE_AFTER_MINUTES = 20;

export type DeployLagVerdict =
    /** Production serves main's head. Nothing to say. */
    | 'current'
    /** Main moved, but inside the window a deploy legitimately takes. */
    | 'within-window'
    /** Past the window, and a deploy is queued or running. A slow queue. */
    | 'stale-queued'
    /** Past the window, and nothing is queued. This merge is not going to ship. */
    | 'stale-nothing-queued'
    /** Production would not say what it serves. Cannot decide, which is not a pass. */
    | 'unreadable';

export interface DeployLagInput {
    /** The commit /api/version says the Worker was built from. */
    served: string | null;
    /** main's head at the moment of the check. */
    mainHead: string | null;
    /** How long main's head commit has existed, in minutes. */
    headAgeMinutes: number | null;
    /** True when a deploy run for main is queued or in progress; null when unread. */
    deployQueued: boolean | null;
    /** How long that queued run has been waiting, in minutes, when known. */
    queuedForMinutes?: number | null;
    /** Override for tests. Production uses STALE_AFTER_MINUTES. */
    thresholdMinutes?: number;
}

export interface DeployLagReading {
    verdict: DeployLagVerdict;
    /** True when this run must be recorded as a failure. */
    stale: boolean;
    /** The number the ledger row carries as evidence of this run. */
    lagMinutes: number;
    servedShort: string;
    mainShort: string;
    sentence: string;
}

function shortSha(value: string | null): string {
    const trimmed = String(value ?? '').trim();
    if (!trimmed || trimmed === 'unknown') return 'unknown';
    return trimmed.slice(0, 12);
}

export function classifyDeployLag(input: DeployLagInput): DeployLagReading {
    const threshold = input.thresholdMinutes ?? STALE_AFTER_MINUTES;
    const servedShort = shortSha(input.served);
    const mainShort = shortSha(input.mainHead);

    // A commit that cannot be read is a failure to prove, never a pass. The
    // deploy's own read-back learned this on 2026-12-22: a check that cannot
    // read the tag warned and exited 0, so it reported a pass for a deploy that
    // had shipped the wrong commit.
    if (servedShort === 'unknown' || mainShort === 'unknown') {
        return {
            verdict: 'unreadable',
            stale: true,
            lagMinutes: input.headAgeMinutes === null ? 0 : Math.max(0, Math.round(input.headAgeMinutes)),
            servedShort,
            mainShort,
            sentence:
                servedShort === 'unknown'
                    ? 'production did not say which commit it is serving, so whether main is deployed cannot be decided. Cannot decide is not a pass.'
                    : 'main\'s head could not be read, so whether the deployed commit is current cannot be decided. Cannot decide is not a pass.',
        };
    }

    if (servedShort === mainShort) {
        return {
            verdict: 'current',
            stale: false,
            lagMinutes: 0,
            servedShort,
            mainShort,
            sentence: `production is serving ${servedShort}, which is main's head.`,
        };
    }

    const age = input.headAgeMinutes === null ? null : Math.max(0, Math.round(input.headAgeMinutes));
    if (age === null) {
        return {
            verdict: 'unreadable',
            stale: true,
            lagMinutes: 0,
            servedShort,
            mainShort,
            sentence: `main is at ${mainShort} and production is serving ${servedShort}, but the age of main's head could not be read, so how long it has waited is unknown.`,
        };
    }

    if (age < threshold) {
        return {
            verdict: 'within-window',
            stale: false,
            lagMinutes: age,
            servedShort,
            mainShort,
            sentence: `main is at ${mainShort} and production is serving ${servedShort}; that commit is ${age} minutes old, inside the ${threshold}-minute window a normal deploy needs.`,
        };
    }

    if (input.deployQueued === true) {
        const waiting =
            input.queuedForMinutes === null || input.queuedForMinutes === undefined
                ? ''
                : ` (${Math.max(0, Math.round(input.queuedForMinutes))} minutes so far)`;
        return {
            verdict: 'stale-queued',
            stale: true,
            lagMinutes: age,
            servedShort,
            mainShort,
            sentence: `main is at ${mainShort} and production is serving ${servedShort}. That commit has been undeployed for ${age} minutes, past the ${threshold}-minute window. A deploy for it is queued or running${waiting}, so this is a slow queue rather than a stuck one - but nothing will change until it finishes.`,
        };
    }

    if (input.deployQueued === false) {
        return {
            verdict: 'stale-nothing-queued',
            stale: true,
            lagMinutes: age,
            servedShort,
            mainShort,
            sentence: `main is at ${mainShort} and production is serving ${servedShort}. That commit has been undeployed for ${age} minutes and no deploy is queued or running for main, so nothing is going to ship that merge on its own.`,
        };
    }

    // The queue could not be read. Say that, rather than picking the reassuring
    // half: a report that guesses "queued" is the same silence in a new place.
    return {
        verdict: 'stale-nothing-queued',
        stale: true,
        lagMinutes: age,
        servedShort,
        mainShort,
        sentence: `main is at ${mainShort} and production is serving ${servedShort}. That commit has been undeployed for ${age} minutes, past the ${threshold}-minute window, and whether a deploy is queued could not be read - so treat it as nothing queued until somebody looks.`,
    };
}
