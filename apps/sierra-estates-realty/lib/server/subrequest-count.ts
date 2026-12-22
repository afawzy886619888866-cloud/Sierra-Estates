/**
 * Subrequest accounting for one invocation (2026-12-21).
 *
 * WHY. The Workers free plan caps an invocation at 50 subrequests, and the
 * ingestion job died on that ceiling having written two rows. The arithmetic
 * from reading the code did not add up - the fixed reads summed to ~40 and the
 * run still failed - so the next run counts instead of reasoning.
 *
 * HOW. Every Supabase call, every external API call and every internal fetch
 * leaves through the same global `fetch`, so counting there counts subrequests.
 * `note(label)` moves the label; every fetch after it is attributed to that
 * label until the next one. The orchestrator announces each phase through
 * `onStep`, which is how a run reports "the dedupe index cost 1, the writes
 * cost 68" rather than a single total.
 *
 * WHAT IT IS NOT. It is a diagnostic, not a limiter: it never blocks a call and
 * never changes a result. The counters live in module scope, so a second
 * invocation in the same isolate resets them at `begin()`. Two invocations
 * interleaving in one isolate would share a counter - on a cron path that is
 * not the case today, and a slightly mixed count is still better than none.
 */

export interface SubrequestSnapshot {
    /** Every fetch counted in this invocation. */
    total: number;
    /** Fetches per label, in the order the labels were first seen. */
    byStep: Record<string, number>;
}

export interface SubrequestCounter {
    /** Attribute everything fetched from here on to `label`. */
    note(label: string): void;
    /** Run `work` with its fetches attributed to `label`. */
    step<T>(label: string, work: () => Promise<T>): Promise<T>;
    /** The counts so far. */
    snapshot(): SubrequestSnapshot;
}

const UNATTRIBUTED = 'unattributed';

let counts = new Map<string, number>();
let total = 0;
let current = UNATTRIBUTED;
/**
 * Our wrapper, so a re-patch can tell "already counting" from "fetch was
 * replaced". The second case is real: the runtime or another instrumentation
 * can swap `fetch` after this module loads, and a counter that silently stopped
 * counting would report a budget nobody spent.
 */
let wrapper: typeof fetch | null = null;
/** Set by `continueSubrequestCountAcrossBegin` for the next `begin()`. */
let keepNext = false;

function patchFetch(): void {
    const original = globalThis.fetch;
    if (typeof original !== 'function' || original === wrapper) return;
    wrapper = ((input: RequestInfo | URL, init?: RequestInit) => {
        total += 1;
        counts.set(current, (counts.get(current) ?? 0) + 1);
        return original(input as never, init as never);
    }) as typeof fetch;
    globalThis.fetch = wrapper;
}

/**
 * Make the NEXT `beginSubrequestCount()` continue the running total instead of
 * resetting it.
 *
 * The dispatcher invokes a job in-process, in the same invocation and the same
 * isolate, so the two share one 50-subrequest budget. Without this the job's
 * own `begin()` wiped the dispatcher's counts, and a run that read 48 had
 * actually spent more: the six the dispatcher used to open the ledger row, pick
 * the job and write the outcome were invisible. A budget number that leaves out
 * the caller's own spending is not a budget number.
 */
export function continueSubrequestCountAcrossBegin(): void {
    keepNext = true;
}

/**
 * The count so far, without starting or resetting anything.
 *
 * A component that has to keep a budget of its own - the ingest store reserves
 * subrequests so `finishRun` can always write - needs to know what the caller
 * already spent, because the ceiling is per INVOCATION, not per component. The
 * dispatcher, the sweep and the source fetches all draw from the same 50.
 */
export function peekSubrequestTotal(): number {
    return total;
}

export function beginSubrequestCount(): SubrequestCounter {
    patchFetch();
    const preserve = keepNext;
    keepNext = false;
    if (!preserve) {
        counts = new Map();
        total = 0;
    }
    current = UNATTRIBUTED;

    const counter: SubrequestCounter = {
        note(label: string) {
            current = label;
        },
        async step<T>(label: string, work: () => Promise<T>): Promise<T> {
            const previous = current;
            current = label;
            try {
                return await work();
            } finally {
                current = previous;
            }
        },
        snapshot(): SubrequestSnapshot {
            return { total, byStep: Object.fromEntries(counts) };
        },
    };

    return counter;
}
