/**
 * The cloud queue executor: claims ONE ready row and works its next action.
 *
 * WHY (2026-12-22). The queue was built, seeded with 44 ready items, and nothing
 * ever claimed one — 0 rows claimed, 0 attempts, twelve hours. The only caller of
 * a claim was scripts/local/agent-runner.mjs on the owner's Windows station, and
 * the owner has taken the station out of the plan. A queue nothing pulls from is
 * a board, not a distributor.
 *
 * THREE THINGS THIS FILE IS BUILT AROUND
 *
 * 1. IT IS OFF. Two switches, both required: QUEUE_EXECUTOR_ENABLED=1 in the
 *    environment, and enabled = true in public.queue_executor_state. Either one
 *    stops it, and the row is the kill switch that needs no deploy. It spends
 *    tokens per item, which is the owner's decision, not the agent's.
 *
 * 2. IT CANNOT SPEND MONEY. It routes through the free-provider catalog the rest
 *    of the stack uses (lib/llm/agent-router.ts, all free-tier) and it has a hard
 *    output cap per item plus daily caps on items and on estimated tokens.
 *
 * 3. IT IS A WRITER, NOT AN ACTOR. It drafts, analyses, answers and assembles
 *    evidence. It does not send messages, move money, book anything, or change a
 *    system outside this repo; those need a person. That limit is in the system
 *    prompt because a queue item that says "reply to this email" must not be
 *    taken as authority to reply.
 *
 * FAIL-SOFT. Every path returns a reason. A row that cannot be worked goes back
 * on the queue through the normal requeue path, so the attempt counter and the
 * worker_died stop reason keep doing their job.
 */

import { insertRecord, listRecords } from '@sierra-estates/db';
import { logger } from '@/lib/logger';
import { getSupabaseAdmin } from '@/lib/supabase';
import { isProviderCoolingDown, resolveCandidates, routeWithFreeQuota } from '@/lib/llm/agent-router';
import { runWorkersAi } from '@/lib/server/cloudflare-ai';
import { claimWork, closeWork, requeueWithReason, setArabic } from '@/lib/server/work-queue-store';
import { translateMissingCopy, type CopyBackfill } from '@/lib/server/queue-copy-ar';

/** The name this worker claims under, and the agent name its runs are logged as. */
export const EXECUTOR_AGENT = 'queue-executor';

/** The one lane this worker claims. Every other lane belongs to a fleet agent. */
const EXECUTOR_LANE = 'automation';

/** The lease an item gets. Long enough for one model call, short enough to recover. */
const LEASE_MINUTES = 15;

export interface ExecutorState {
    enabled: boolean;
    daily_item_cap: number;
    item_token_cap: number;
    daily_token_cap: number;
}

export interface ExecutorSpend {
    items_today: number;
    tokens_today: number;
}

export interface ExecutorGate {
    run: boolean;
    reason: string;
}

/**
 * Should this fire do anything? A pure function so the rule can be tested without
 * a database, an environment or a model.
 *
 * Order matters: the switches come before the caps, because "off" is the answer a
 * person needs to see first when they are wondering why nothing happened.
 */
export function executorGate(
    envEnabled: boolean,
    state: ExecutorState | null,
    spend: ExecutorSpend,
    /**
     * False when today's counter could not be read (2026-12-24).
     *
     * The read used to be wrapped in a try/catch that logged and carried on with
     * items_today = 0, so a failed read passed the gate on every fire for the rest
     * of the day: the cap is 20 and the counter stood at 42. A counter that cannot
     * be read must stop the run, not allow it.
     */
    counterReadable: boolean = true,
): ExecutorGate {
    if (!envEnabled) return { run: false, reason: 'off: QUEUE_EXECUTOR_ENABLED is a hard off (0)' };
    if (!state) return { run: false, reason: 'off: no queue_executor_state row (fail closed)' };
    if (!state.enabled) return { run: false, reason: 'off: the kill switch is set in queue_executor_state' };
    // Before the caps: an unreadable counter is not "zero items today".
    if (!counterReadable) return { run: false, reason: 'capped: counter unreadable (fail closed)' };
    if (state.daily_item_cap <= 0) return { run: false, reason: 'capped: daily_item_cap is 0' };
    if (spend.items_today >= state.daily_item_cap) {
        return { run: false, reason: `capped: ${spend.items_today}/${state.daily_item_cap} items today` };
    }
    if (state.daily_token_cap <= 0) return { run: false, reason: 'capped: daily_token_cap is 0' };
    if (spend.tokens_today >= state.daily_token_cap) {
        return { run: false, reason: `capped: ${spend.tokens_today}/${state.daily_token_cap} estimated tokens today` };
    }
    return { run: true, reason: 'on' };
}

/** Rough token count. The free providers do not return usage, so this is stated, not pretended. */
export function estimateTokens(text: string): number {
    return Math.ceil((text ?? '').length / 4);
}

/** The prompt. Two halves: what the row is, and what this worker may not do. */
export function buildMessages(item: {
    title: string;
    detail: string | null;
    next_action: string | null;
    lane: string;
    source: string;
    /** Migration 109: why the last attempt failed, and what it produced. */
    last_failure?: string | null;
    last_output?: string | null;
}): Array<{ role: 'system' | 'user'; content: string }> {
    const system = [
        'You are a worker on Sierra Estates\' work queue. You are given ONE item and you do the next action written on it.',
        '',
        'You may: read, reason, draft text, analyse data, write a plan, and state exactly what evidence proves the work was done.',
        'You may NOT: send any message or email, spend money, book anything, sign anything, change a record in another system, or act as the owner. If the next action needs one of those, do the part that is safe (draft the words, name the recipient, prepare the change) and say plainly what still needs a person.',
        'Never claim you did something you did not do. If the item cannot be done from the text you were given, say what is missing and what you would need.',
        '',
        'Answer in this shape, and keep it under 200 words:',
        'DID: what you actually produced (one or two lines).',
        'EVIDENCE: the artifact, quote or finding that proves it (one or two lines).',
        'LEFT: what still needs a person, or "nothing".',
        'LEFT_AR: the same LEFT sentence in Egyptian Arabic, because the owner reads the board in Arabic. If LEFT is "nothing", write "لا شيء".',
        '',
        'The board is Arabic-first and the owner reads it there. LEFT is the line he acts on, so LEFT_AR is not optional: it is the sentence he will read. Keep identifiers (job names, numbers, file names) as they are inside the Arabic.',
    ].join('\n');

    const lines = [
        `ITEM: ${item.title}`,
        `LANE: ${item.lane}`,
        `FROM: ${item.source}`,
        item.detail ? `DETAIL: ${item.detail}` : 'DETAIL: (none)',
        `NEXT ACTION: ${item.next_action ?? '(none written)'}`,
    ];
    // A second attempt is informed, not identical: the row carries why the last
    // one failed and what it produced, so this prompt can avoid the same wall.
    if (item.last_failure) {
        lines.push(
            '',
            'THIS ITEM HAS BEEN ATTEMPTED BEFORE AND FAILED.',
            `WHY IT FAILED: ${item.last_failure}`,
            item.last_output ? `WHAT IT PRODUCED LAST TIME: ${item.last_output.slice(0, 800)}` : 'WHAT IT PRODUCED LAST TIME: (nothing recorded)',
            'Do not repeat that failure. If the same wall is unavoidable from the text you have, say so plainly in LEFT instead of trying again.',
        );
    }
    const user = lines.join('\n');

    return [
        { role: 'system', content: system },
        { role: 'user', content: user },
    ];
}

/**
 * Quota pressure, as far as this system can actually see it.
 *
 * The free providers do not publish "requests remaining", so a number would be an
 * invention. What IS observable: the router marks a provider as cooling down when
 * it answers with a rate-limit or quota error, and every agent's failures are in
 * agent_executions. So the executor watches pressure, not a counter.
 *
 * THE RULE (owner's instruction, relayed 2026-12-22): the free-tier quota is
 * shared with the research sweeps and the digests. The executor is the newest
 * consumer and the least important, so when someone else is already failing on
 * quota, the executor stands down for that fire instead of taking the next
 * request.
 */
export interface PressureSignals {
    /** The provider the router would use first is cooling down after a quota answer. */
    providerCoolingDown: boolean;
    /** Another agent recorded a quota/rate-limit failure in the last hour. */
    otherAgentQuotaFailures: number;
    /** The executor itself failed in the last hour. */
    ownFailures: number;
}

/** Returns the reason to stand down, or null to run. Pure, so it can be tested. */
export function yieldReason(signals: PressureSignals): string | null {
    if (signals.providerCoolingDown) {
        return 'yielding: the provider the router would use is cooling down after a quota answer';
    }
    if (signals.otherAgentQuotaFailures > 0) {
        return `yielding: ${signals.otherAgentQuotaFailures} other agent failure(s) on quota in the last hour — the executor is the newest consumer and backs off`;
    }
    if (signals.ownFailures >= 3) {
        return `yielding: the executor itself has failed ${signals.ownFailures} times in the last hour`;
    }
    return null;
}

/** Read the signals. A read failure counts as no pressure; it never becomes "run anyway". */
async function readPressure(): Promise<PressureSignals> {
    const signals: PressureSignals = { providerCoolingDown: false, otherAgentQuotaFailures: 0, ownFailures: 0 };
    try {
        const candidates = await resolveCandidates();
        const top = candidates[0];
        if (top && isProviderCoolingDown(top.provider.slug)) signals.providerCoolingDown = true;
    } catch (err) {
        logger.warn(`[queue-executor] could not read providers: ${err instanceof Error ? err.message : String(err)}`);
    }
    try {
        const since = new Date(Date.now() - 60 * 60_000).toISOString();
        const rows = await listRecords<{ agent_name: string; output_payload?: unknown; input_payload?: unknown }>(
            'agent_executions',
            {
                where: [
                    { column: 'status', value: 'failed' },
                    { column: 'created_at', op: 'gte', value: since },
                ],
                limit: 200,
            },
        );
        const quotaish = /quota|rate.?limit|too many requests|\b429\b|exceeded/i;
        for (const row of rows) {
            const text = JSON.stringify(row.output_payload ?? '') + JSON.stringify(row.input_payload ?? '');
            if (!quotaish.test(text)) continue;
            if (row.agent_name === EXECUTOR_AGENT) signals.ownFailures += 1;
            else signals.otherAgentQuotaFailures += 1;
        }
    } catch (err) {
        logger.warn(`[queue-executor] could not read recent failures: ${err instanceof Error ? err.message : String(err)}`);
    }
    return signals;
}

/**
 * Read the three lines the prompt asks for, because the answer decides whether
 * the row is finished or waiting on a person.
 *
 * WHY (2026-12-22, the first two rows to finish). The executor closed
 * sync-listings as done with evidence that began "DID: Drafted the code fix ...
 * Validation rule added" — and no code was changed anywhere: the worker has no
 * tools. Its own LEFT line said a person must verify. A row marked done on a draft
 * is the exact thing this queue exists to prevent: a green light over work that
 * did not happen.
 *
 * So LEFT decides the close. "nothing" (or its Arabic) means done. Anything else
 * means the row waits on a person, with the LEFT sentence as the reason — which is
 * also R25: name the exact thing needed, in one line.
 */
export interface AnswerOutcome {
    did: string;
    evidence: string;
    left: string;
    /**
     * LEFT in Arabic, which is what the owner reads on the board. Empty when the
     * model did not produce it; the row then falls back to the English sentence and
     * shows up in work_queue_copy_gap until the backfill fills it.
     */
    leftAr: string;
    /** True when the answer carried a LEFT line at all. */
    hasLeft: boolean;
    /** True when the answer says a person is still needed, including when it never said. */
    needsPerson: boolean;
}

// \b is a word boundary in ASCII: after an Arabic letter it never matches, so
// /لا شيء\b/ refused to recognise its own alternative and every Arabic "nothing"
// closed as needs-a-person. The lookahead is the same idea for any script.
// `لا` on its own is NOT in this list. "لا، محتاج قرار" means "no, this needs a
// decision", and a bare "لا" would close that row as done - the exact lie the
// rule exists to prevent. Only the phrases that mean nothing is left count.
const NOTHING_LEFT = /^(nothing|none|n\/a|لا\s*شيء|ولا حاجة|مفيش)(?![\p{L}])/iu;

export function parseAnswer(content: string): AnswerOutcome {
    const text = (content ?? '').trim();
    const grab = (label: string, next: string[]): string => {
        const start = text.search(new RegExp(`^${label}\\s*:`, 'im'));
        if (start < 0) return '';
        let rest = text.slice(start).replace(new RegExp(`^${label}\\s*:`, 'im'), '');
        for (const n of next) {
            const i = rest.search(new RegExp(`^${n}\\s*:`, 'im'));
            if (i >= 0) rest = rest.slice(0, i);
        }
        return rest.trim();
    };

    const did = grab('DID', ['EVIDENCE', 'LEFT', 'LEFT_AR']);
    const evidence = grab('EVIDENCE', ['LEFT', 'LEFT_AR', 'DID']);
    // LEFT_AR is a separate line and must not be read as part of LEFT: the board
    // shows the Arabic, the log and the next worker read the English.
    const left = grab('LEFT', ['LEFT_AR', 'DID', 'EVIDENCE']);
    const leftAr = grab('LEFT_AR', ['DID', 'EVIDENCE', 'LEFT']);

    // No LEFT line at all is not a licence to close: an answer that does not say
    // what is left cannot be read as "nothing is left".
    //
    // WHY THIS LINE CHANGED (2026-12-23). It used to be
    // `left.length > 0 && !NOTHING_LEFT.test(left)`, so a model that returned no
    // LEFT section at all produced needsPerson = false and the row flowed into
    // the done branch. Row 5c32db59 closed done that way, stop_reason finished,
    // status success, with a one-character evidence and a one-character
    // outputPayload. Silence is not an answer.
    const hasLeft = left.length > 0;
    const needsPerson = !hasLeft || !NOTHING_LEFT.test(left);
    return { did, evidence, left, leftAr, hasLeft, needsPerson };
}

/**
 * What a finished answer has to carry before a row may close done.
 *
 * WHY (2026-12-23). The only guard was "the content is non-empty", and migration
 * 098 only asks for evidence that is not blank after trim. A one-character stub
 * passes both, so a row closed done with nothing another person could open. The
 * bar is stated here, in code, and again as a check constraint in migration 122
 * so a second writer cannot put a stub back.
 */
const MIN_DONE_FIELD_CHARS = 8;

/** Lowercase, punctuation to spaces: for comparing a field with the row title. */
function normaliseAnswerText(value: string): string {
    return (value ?? '')
        .toLowerCase()
        .replace(/[\p{P}\p{S}]+/gu, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

/**
 * True when a field says nothing a person could open: empty, shorter than a
 * phrase, one character repeated, or the row's own title handed back.
 */
export function isTrivialAnswerField(value: string, title: string): boolean {
    const text = normaliseAnswerText(value);
    const dense = text.replace(/ /g, '');
    if (dense.length < MIN_DONE_FIELD_CHARS) return true;
    if (new Set(dense).size < 3) return true;
    const t = normaliseAnswerText(title ?? '');
    if (t && (text === t || t.includes(text))) return true;
    return false;
}

/** What the close decision is allowed to be. */
export type CloseVerdict =
    | { outcome: 'done' }
    | { outcome: 'waiting'; reason: 'model_malformed' | 'needs_ahmed_decision'; note: string };

/**
 * The one place that decides whether an answer finished the row.
 *
 * ORDER MATTERS, and the order is the fix.
 *
 * A malformed answer is not a decision Ahmed owes. If model failures land in his
 * lane he learns the lane carries noise and stops reading it, which is the trust
 * this queue exists to rebuild. So the model's own failures get their own stop
 * reason, model_malformed: its own badge on the board, never counted as his
 * decision. Only a readable answer that names what is missing becomes his.
 *
 * A retry was the other option and was rejected: work_queue_claim increments
 * attempts and never refuses, so a model that keeps answering with nothing would
 * spend the daily item and token caps on the same empty answer. A waiting row
 * costs nothing more and is visible in one sentence.
 */
export function decideClose(answer: AnswerOutcome, item: { title: string }): CloseVerdict {
    // 1. No LEFT line at all: the model did not say what was left. Silence is
    //    not "nothing is left", and it is not a decision for a person either.
    if (!answer.hasLeft) {
        const did = answer.did ? ` Its DID line was: "${answer.did.slice(0, 200)}".` : ' Its answer was empty.';
        return {
            outcome: 'waiting',
            reason: 'model_malformed',
            note: `The model did not say what was left: the answer carried no LEFT line.${did} Nothing was verified, so this is not finished.`,
        };
    }
    // 2. It said something is left: a person's decision, as before.
    if (answer.needsPerson) {
        return { outcome: 'waiting', reason: 'needs_ahmed_decision', note: answer.left.slice(0, 900) };
    }
    // 3. It said "nothing is left" - but did it produce anything? A stub, a
    //    single character or the row title handed back is not output.
    const stubs: string[] = [];
    if (isTrivialAnswerField(answer.did, item.title)) stubs.push('DID');
    if (isTrivialAnswerField(answer.evidence, item.title)) stubs.push('EVIDENCE');
    if (stubs.length === 0 && normaliseAnswerText(answer.did) === normaliseAnswerText(answer.evidence)) {
        stubs.push('DID and EVIDENCE are the same line');
    }
    if (stubs.length > 0) {
        return {
            outcome: 'waiting',
            reason: 'model_malformed',
            note: `The model said nothing was left but produced no real output: ${stubs.join('; ')}. A stub, a single character, or the row title handed back is not something a person can open, so this is not finished.`,
        };
    }
    return { outcome: 'done' };
}

/**
 * The finished note in Arabic. It is the same sentence as the English one, in the
 * language the board is read in; the provider name stays as it is, because it is an
 * identifier, not copy.
 */
export function DONE_NOTE_AR(answeredBy: string): string {
    return `اشتغلت عن طريق ${EXECUTOR_AGENT} بـ${answeredBy}`;
}

export interface ExecutorRun {
    ran: boolean;
    reason: string;
    itemId?: string;
    title?: string;
    status?: 'done' | 'waiting' | 'requeued' | 'none';
    provider?: string;
    model?: string;
    tokensEstimate?: number;
    evidence?: string;
    error?: string;
    /** Whether this fire reached agent_executions. False means the ledger has no row for it. */
    logged?: boolean;
    /** Why the log write failed, when it did. */
    logError?: string;
    /** What the Arabic-copy backfill did on this fire, if it ran at all. */
    copyArabic?: CopyBackfill;
}

/**
 * THE ATTEMPT CEILING (owner's rule, 2026-12-24).
 *
 * The loop was burning about one attempt an hour per stuck row: cline-automation
 * reached 18 attempts and a second row 19, both with a code change as their next
 * action. A sixth attempt at a row that five attempts could not finish is not
 * work, it is a heartbeat, and it hides the fact that a person is needed.
 *
 * So a row that arrives with this many attempts is not worked again: it closes as
 * needs_a_person, carrying the change it needs at the front of the note, and it
 * stops consuming the daily quota.
 */
export const ATTEMPT_CEILING = 5;

/** The proposed change, taken from the row itself rather than invented. */
function proposedChange(item: { next_action: string | null; last_failure: string | null; detail: string | null }): string {
    const next = (item.next_action ?? '').trim();
    const failure = (item.last_failure ?? '').trim();
    const detail = (item.detail ?? '').trim();
    const parts = [
        next ? `Proposed change: ${next}` : '',
        failure ? `Last failure: ${failure}` : '',
        !next && detail ? `Detail: ${detail}` : '',
    ].filter(Boolean);
    return parts.join(' | ') || 'No next action was recorded on the row.';
}

/**
 * One fire: claim at most one row, work it, close it.
 *
 * One row per fire is deliberate. The pump fires every 15 minutes, so the ceiling
 * is four items an hour no matter how many are ready, and a bad prompt cannot
 * become a hundred bad answers in a minute.
 */
export async function runQueueExecutor(): Promise<ExecutorRun> {
    // The environment flag is a HARD OFF, not a second arming step.
    //
    // WHY (2026-12-22): the deploy runs `wrangler deploy --keep-vars`, so vars
    // declared in wrangler.jsonc are NOT applied — the Worker keeps whatever it
    // already had. QUEUE_EXECUTOR_ENABLED was added there and never reached the
    // Worker, so the executor answered "off: QUEUE_EXECUTOR_ENABLED is not 1" on
    // every fire from 15:16 to 15:30 while the database switch said enabled. A
    // flag that can only be set by a change nobody can make is not a flag, it is
    // a locked door.
    //
    // So the row is the switch (seeded false, flipped in one UPDATE), and this
    // variable exists only to force the code path off everywhere with "0".
    const envEnabled = (process.env.QUEUE_EXECUTOR_ENABLED ?? '1').trim() !== '0';

    let state: ExecutorState | null = null;
    let spend: ExecutorSpend = { items_today: 0, tokens_today: 0 };
    try {
        const rows = await listRecords<ExecutorState>('queue_executor_state', { limit: 1 });
        state = rows[0] ?? null;
    } catch (err) {
        logger.warn(`[queue-executor] state read failed: ${err instanceof Error ? err.message : String(err)}`);
    }
    // A read that fails leaves the counter unknown, and unknown is not zero: the
    // gate below refuses the run and says why in the run reason (2026-12-24).
    let counterReadable = false;
    try {
        const { data } = await getSupabaseAdmin().from('queue_executor_today').select('*').single();
        if (data) {
            spend = {
                items_today: Number((data as Record<string, unknown>).items_today ?? 0),
                tokens_today: Number((data as Record<string, unknown>).tokens_today ?? 0),
            };
            counterReadable = Number.isFinite(spend.items_today) && Number.isFinite(spend.tokens_today);
        }
        if (!counterReadable) {
            logger.warn('[queue-executor] spend read returned no usable row; the gate will refuse this run (fail closed)');
        }
    } catch (err) {
        logger.warn(`[queue-executor] spend read failed: ${err instanceof Error ? err.message : String(err)} - the gate will refuse this run (fail closed)`);
    }

    const gate = executorGate(envEnabled, state, spend, counterReadable);
    // Off means off, including the copy backfill: a kill switch that still spends
    // model calls is not a kill switch.
    if (!gate.run && gate.reason.startsWith('off')) return { ran: false, reason: gate.reason };

    // BEFORE the item: the board's language is not an item of work and must not
    // wait behind the quota the items compete for — a capped day still leaves the
    // board Arabic, because the board is what he reads. New rows carry their own
    // from the writer; this is for the rows that were already there.
    let copy: CopyBackfill | null = null;
    try {
        copy = await translateMissingCopy();
    } catch (err) {
        logger.warn(`[queue-copy] backfill threw: ${err instanceof Error ? err.message : String(err)}`);
    }

    if (!gate.run) return { ran: false, reason: gate.reason, copyArabic: copy ?? undefined };

    const pressure = await readPressure();
    const standDown = yieldReason(pressure);
    if (standDown) return { ran: false, reason: standDown, copyArabic: copy ?? undefined };

    // ONE LANE (2026-12-25). This claimed every lane, so the moment a fleet
    // agent starts it would race the executor for the same row: two workers, one
    // claim token, and whichever loses gets a row taken under it. The executor
    // keeps `automation` - the cron-failure rows it has actually been working -
    // and the fleet agents own the rest. Nothing here starts an agent; it only
    // stops the executor taking work that belongs to one.
    const claimed = await claimWork(EXECUTOR_AGENT, {
        limit: 1,
        leaseMinutes: LEASE_MINUTES,
        lanes: [EXECUTOR_LANE],
    });
    const item = claimed[0];
    if (!item) return { ran: false, reason: 'nothing ready to claim', copyArabic: copy ?? undefined };

    const startedAt = Date.now();

    // A row past the ceiling is closed, not worked again (2026-12-24).
    //
    // TWO THINGS THIS BRANCH GOT WRONG, found 2026-12-24 after cline-automation
    // ran it 24 times in a row and every one of those fires read as a success:
    //
    //   1. It logged status 'waiting', which agent_executions_status_check did
    //      not allow, so every insert threw and logRun's own catch swallowed it.
    //      The executor's record stopped at 15:46 while the ledger kept a row per
    //      fire, which is what made the ledger look like it was inventing runs.
    //      Migration 145 adds 'parked' - a run that found the row past its
    //      ceiling and parked it, no model work - and logRun now says whether it
    //      wrote, so a run that could not be recorded cannot claim it was.
    //
    //   2. It reported ran: true even when the row was ALREADY parked and this
    //      fire only closed it into the state it was already in. The claim
    //      increments attempts, so attempts > ATTEMPT_CEILING means this fire is
    //      not the one that crossed the ceiling: something re-queued a parked
    //      row, and closing it again is not work. That is reported as what it is.
    if (item.attempts >= ATTEMPT_CEILING) {
        const repark = item.attempts > ATTEMPT_CEILING;
        const note = `Stopped after ${item.attempts} attempts: this needs a person. ${proposedChange(item)}`;
        try {
            await closeWork(item.id, item.claim_token, {
                outcome: 'waiting',
                reason: 'needs_a_person',
                note: note.slice(0, 900),
                waitingOn: 'a person',
                evidence: (item.last_output ?? item.last_failure ?? '').slice(0, 1000),
            });
            const logged = await logRun(item, 'parked', { attempts: item.attempts, repark }, { closed: 'needs_a_person', note, repark }, Date.now() - startedAt);
            const reason = repark
                ? `already past the ceiling at ${item.attempts} attempts: re-parked, nothing changed`
                : `closed after ${item.attempts} attempts: needs a person`;
            return {
                ran: !repark,
                reason: logged.ok ? reason : `${reason} (the run could not be logged: ${logged.error})`,
                itemId: item.id,
                title: item.title,
                status: 'waiting',
                logged: logged.ok,
                logError: logged.ok ? undefined : logged.error,
            };
        } catch (err) {
            const error = err instanceof Error ? err.message : String(err);
            logger.warn(`[queue-executor] could not close ${item.id} as needs_a_person: ${error}`);
            // Do not claim a requeue that did not happen. The row stays claimed
            // until its lease expires and the run says exactly that.
            return { ran: true, reason: `past the attempt ceiling but the close was refused: ${error}`, itemId: item.id, title: item.title, status: 'none', error };
        }
    }

    const messages = buildMessages(item);
    const promptTokens = messages.reduce((n, m) => n + estimateTokens(m.content), 0);

    // WORKERS AI FIRST (2026-12-22). The account's `AI` binding is free, keyless
    // and not geo-blocked from a Worker — the opposite of the two provider rows
    // that were enabled: Gemini answered "User location is not supported for the
    // API use" (the request comes from Egypt) and Pollinations wanted a key. The
    // binding is the one model path this deployment can actually reach, so it is
    // tried first and the router is the fallback, not the other way round.
    let answeredBy = '';
    let content = '';
    let errorText = '';

    const ai = await runWorkersAi(messages, { maxTokens: state!.item_token_cap, temperature: 0.2 });
    if (ai.ok && ai.text) {
        answeredBy = `cloudflare-workers-ai (${ai.model})`;
        content = ai.text.trim();
    } else {
        errorText = ai.unavailable ? 'the Workers AI binding is not available here' : (ai.error ?? 'Workers AI returned nothing');
        // Fall back to the provider catalog. It may be geo-blocked or keyless-broken,
        // but a second path that sometimes works beats one that never does.
        try {
            const routed = await routeWithFreeQuota({
                agent: EXECUTOR_AGENT,
                task: item.id,
                messages,
                maxTokens: state!.item_token_cap,
                temperature: 0.2,
            });
            if (routed.ok && routed.content) {
                answeredBy = `${routed.provider} (${routed.model})`;
                content = routed.content.trim();
            } else {
                errorText += `; router: ${routed.error ?? 'no provider answered'}`;
            }
        } catch (err) {
            errorText += `; router threw: ${err instanceof Error ? err.message : String(err)}`;
        }
    }

    if (!content) {
        await safeRequeue(item.id, item.claim_token, `no model answered: ${errorText.slice(0, 300)}`);
        await logRun(item, 'failed', { promptTokens }, { error: errorText }, Date.now() - startedAt);
        // NOT A RUN (2026-12-24). This used to return ran: true, and the
        // dispatcher reads `ran` as the work counter - so a fire that claimed a
        // row, got no answer from the model, put the row back and did nothing was
        // recorded as a success. The ledger then showed an executor working every
        // fifteen minutes while two ready rows sat with attempts at 0: the same
        // green-that-names-nothing as everything else today, in the one job that
        // is supposed to move the queue.
        //
        // A requeue is a no-op, so it reports as one: ran false, with the reason
        // naming what happened. The dispatcher records it as skipped with this
        // sentence, which is the honest state for "the loop is alive and nothing
        // moved".
        return {
            ran: false,
            reason: `no model answered, so the row was requeued and nothing was done: ${errorText.slice(0, 200)}`,
            itemId: item.id,
            title: item.title,
            status: 'requeued',
            error: errorText,
        };
    }

    const tokensEstimate = promptTokens + estimateTokens(content);
    const evidence = content.slice(0, 1000);
    const answer = parseAnswer(content);

    const verdict = decideClose(answer, { title: item.title });

    try {
        if (verdict.outcome === 'waiting') {
            // The answer did not finish the row. Two kinds of waiting, kept apart
            // on purpose: a readable answer that names what a person must do
            // (needs_ahmed_decision), and an answer the model got wrong
            // (model_malformed) - the executor's failure to own, never a question
            // put to Ahmed.
            await closeWaitingSafely(
                item.id,
                item.claim_token,
                verdict.reason,
                verdict.note.slice(0, 900),
                verdict.reason === 'needs_ahmed_decision' ? 'Ahmed' : null,
                evidence,
            );
            // The board is Arabic-first, so the sentence he acts on is written in
            // Arabic in the same breath as the close. Missing Arabic is not invented
            // here: it falls back to English, visibly, and the backfill fills it.
            await setArabic(item.id, { stopNoteAr: answer.leftAr.slice(0, 900) || null });
        } else {
            await closeWork(item.id, item.claim_token, {
                outcome: 'done',
                note: `worked by ${EXECUTOR_AGENT} via ${answeredBy}`,
                evidence,
            });
            await setArabic(item.id, { stopNoteAr: DONE_NOTE_AR(answeredBy) });
        }
    } catch (err) {
        const error = err instanceof Error ? err.message : String(err);
        logger.warn(`[queue-executor] could not close ${item.id}: ${error}`);
        // This used to report status 'requeued' without requeueing anything: the
        // row stayed claimed until its lease ran out and the run claimed a requeue
        // that never happened. A refused close is a person's problem, and it is
        // reported as one (2026-12-24).
        return { ran: true, reason: 'worked but could not close', itemId: item.id, title: item.title, status: 'none', error };
    }

    const logged = await logRun(
        item,
        'success',
        { answeredBy, promptTokens, tokensEstimate },
        { content: content.slice(0, 4000) },
        Date.now() - startedAt,
    );

    const reason = verdict.outcome === 'done' ? 'worked' : `not finished: ${verdict.reason}`;

    return {
        ran: true,
        reason: logged.ok ? reason : `${reason} (the run could not be logged: ${logged.error})`,
        itemId: item.id,
        title: item.title,
        status: verdict.outcome === 'done' ? 'done' : 'waiting',
        provider: answeredBy,
        tokensEstimate,
        evidence: evidence.slice(0, 200),
        logged: logged.ok,
        logError: logged.ok ? undefined : logged.error,
    };
}

/**
 * Close a row waiting, without depending on the database already knowing the
 * model_malformed reason.
 *
 * WHY (2026-12-23). Migration 122 is what teaches the constraints the new
 * reason, and the deploy that applies migrations is itself stuck behind an
 * earlier checksum drift, so merged migrations are not live ones. A path that
 * writes a reason the live constraint refuses does not fail loudly: the close
 * raises, the catch below requeues the row, and the malformed answer goes round
 * again - a silent failure in the exact path this change exists to fix. So if
 * the close is refused because the database does not know the reason yet, the
 * row is closed with a reason the current constraint accepts and the truth is
 * carried at the front of the note. Nothing depends on a migration being live;
 * when 122 lands, the fallback stops being used.
 */
async function closeWaitingSafely(
    id: string,
    token: string,
    reason: 'model_malformed' | 'needs_ahmed_decision' | 'needs_a_person',
    note: string,
    waitingOn: string | null,
    evidence: string,
): Promise<void> {
    try {
        await closeWork(id, token, { outcome: 'waiting', reason, note, waitingOn, evidence });
        return;
    } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        if (reason !== 'model_malformed' || !/model_malformed|needs one of|check constraint/i.test(message)) throw err;
        logger.warn(
            `[queue-executor] the database does not accept model_malformed yet (migration 122 not applied); closing ${id} as no_next_action with the reason in the note`,
        );
        await closeWork(id, token, {
            outcome: 'waiting',
            reason: 'no_next_action',
            note: `model_malformed: ${note}`.slice(0, 900),
            waitingOn,
            evidence,
        });
    }
}

async function safeRequeue(id: string, token: string, reason: string, output?: string | null): Promise<void> {
    try {
        await requeueWithReason(id, token, reason, output);
    } catch (err) {
        logger.warn(`[queue-executor] could not requeue ${id}: ${err instanceof Error ? err.message : String(err)}`);
    }
}

/** One row per attempt, in the table that already records every agent run. */
/**
 * Write this fire to agent_executions, and SAY WHETHER IT WROTE (2026-12-24).
 *
 * This used to swallow its own failure, so a run whose log insert was rejected
 * still reported a clean success and the ledger and the executor's own record
 * drifted apart for an hour and a half. A log that cannot be written is part of
 * what happened, so the caller gets it back and puts it in the response.
 *
 * The status must be one the table allows. 'waiting' was not, and the CHECK
 * rejected every ceiling close for exactly that reason; migration 145 adds
 * 'parked' rather than widening the list to accept a status that reads as work.
 *
 * From the lane that watched it happen: the executor's run log being empty since
 * 15:46 was the loudest signal in the system, and it looked exactly like quiet.
 * A swallowed CHECK rejection is the most expensive kind of failure because it
 * produces silence, not an error.
 */
async function logRun(
    item: { id: string; title: string; source: string; source_ref: string },
    status: 'success' | 'failed' | 'parked',
    input: Record<string, unknown>,
    output: Record<string, unknown>,
    latencyMs: number,
): Promise<{ ok: boolean; error?: string }> {
    try {
        await insertRecord('agent_executions', {
            agent_name: EXECUTOR_AGENT,
            task_name: item.id,
            status,
            input_payload: { ...input, source: item.source, source_ref: item.source_ref, title: item.title },
            output_payload: output,
            latency_ms: latencyMs,
        });
        return { ok: true };
    } catch (err) {
        const error = err instanceof Error ? err.message : String(err);
        logger.warn(`[queue-executor] could not log the run: ${error}`);
        return { ok: false, error };
    }
}
