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
import { routeWithFreeQuota } from '@/lib/llm/agent-router';
import { claimWork, closeWork } from '@/lib/server/work-queue-store';

/** The name this worker claims under, and the agent name its runs are logged as. */
export const EXECUTOR_AGENT = 'queue-executor';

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
): ExecutorGate {
    if (!envEnabled) return { run: false, reason: 'off: QUEUE_EXECUTOR_ENABLED is not 1' };
    if (!state) return { run: false, reason: 'off: no queue_executor_state row (fail closed)' };
    if (!state.enabled) return { run: false, reason: 'off: the kill switch is set in queue_executor_state' };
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
    ].join('\n');

    const user = [
        `ITEM: ${item.title}`,
        `LANE: ${item.lane}`,
        `FROM: ${item.source}`,
        item.detail ? `DETAIL: ${item.detail}` : 'DETAIL: (none)',
        `NEXT ACTION: ${item.next_action ?? '(none written)'}`,
    ].join('\n');

    return [
        { role: 'system', content: system },
        { role: 'user', content: user },
    ];
}

export interface ExecutorRun {
    ran: boolean;
    reason: string;
    itemId?: string;
    title?: string;
    status?: 'done' | 'requeued' | 'none';
    provider?: string;
    model?: string;
    tokensEstimate?: number;
    evidence?: string;
    error?: string;
}

/**
 * One fire: claim at most one row, work it, close it.
 *
 * One row per fire is deliberate. The pump fires every 15 minutes, so the ceiling
 * is four items an hour no matter how many are ready, and a bad prompt cannot
 * become a hundred bad answers in a minute.
 */
export async function runQueueExecutor(): Promise<ExecutorRun> {
    const envEnabled = (process.env.QUEUE_EXECUTOR_ENABLED || '').trim() === '1';

    let state: ExecutorState | null = null;
    let spend: ExecutorSpend = { items_today: 0, tokens_today: 0 };
    try {
        const rows = await listRecords<ExecutorState>('queue_executor_state', { limit: 1 });
        state = rows[0] ?? null;
    } catch (err) {
        logger.warn(`[queue-executor] state read failed: ${err instanceof Error ? err.message : String(err)}`);
    }
    try {
        const { data } = await getSupabaseAdmin().from('queue_executor_today').select('*').single();
        if (data) {
            spend = {
                items_today: Number((data as Record<string, unknown>).items_today ?? 0),
                tokens_today: Number((data as Record<string, unknown>).tokens_today ?? 0),
            };
        }
    } catch (err) {
        logger.warn(`[queue-executor] spend read failed: ${err instanceof Error ? err.message : String(err)}`);
    }

    const gate = executorGate(envEnabled, state, spend);
    if (!gate.run) return { ran: false, reason: gate.reason };

    const claimed = await claimWork(EXECUTOR_AGENT, { limit: 1, leaseMinutes: LEASE_MINUTES });
    const item = claimed[0];
    if (!item) return { ran: false, reason: 'nothing ready to claim' };

    const startedAt = Date.now();
    const messages = buildMessages(item);
    const promptTokens = messages.reduce((n, m) => n + estimateTokens(m.content), 0);

    let result: Awaited<ReturnType<typeof routeWithFreeQuota>>;
    try {
        result = await routeWithFreeQuota({
            agent: EXECUTOR_AGENT,
            task: item.id,
            messages,
            maxTokens: state!.item_token_cap,
            temperature: 0.2,
        });
    } catch (err) {
        const error = err instanceof Error ? err.message : String(err);
        await safeRequeue(item.id, item.claim_token, `the model call threw: ${error.slice(0, 200)}`);
        return { ran: true, reason: 'model call failed', itemId: item.id, title: item.title, status: 'requeued', error };
    }

    if (!result.ok) {
        const error = result.error ?? 'no provider answered';
        await safeRequeue(item.id, item.claim_token, `no model answered: ${error.slice(0, 200)}`);
        await logRun(item, 'failed', { provider: result.provider, model: result.model, promptTokens }, { error }, Date.now() - startedAt);
        return { ran: true, reason: 'no model answered', itemId: item.id, title: item.title, status: 'requeued', error };
    }

    const content = (result.content ?? '').trim();
    const tokensEstimate = promptTokens + estimateTokens(content);
    const evidence = content.length > 0 ? content.slice(0, 1000) : 'the model returned an empty answer';

    try {
        await closeWork(item.id, item.claim_token, {
            outcome: 'done',
            note: `worked by ${EXECUTOR_AGENT} (${result.provider}/${result.model})`,
            evidence,
        });
    } catch (err) {
        const error = err instanceof Error ? err.message : String(err);
        logger.warn(`[queue-executor] could not close ${item.id}: ${error}`);
        return { ran: true, reason: 'worked but could not close', itemId: item.id, title: item.title, status: 'requeued', error };
    }

    await logRun(
        item,
        'success',
        { provider: result.provider, model: result.model, promptTokens, tokensEstimate },
        { content: content.slice(0, 4000) },
        Date.now() - startedAt,
    );

    return {
        ran: true,
        reason: 'worked',
        itemId: item.id,
        title: item.title,
        status: 'done',
        provider: result.provider,
        model: result.model,
        tokensEstimate,
        evidence: evidence.slice(0, 200),
    };
}

async function safeRequeue(id: string, token: string, note: string): Promise<void> {
    try {
        await closeWork(id, token, { outcome: 'requeue', note });
    } catch (err) {
        logger.warn(`[queue-executor] could not requeue ${id}: ${err instanceof Error ? err.message : String(err)}`);
    }
}

/** One row per attempt, in the table that already records every agent run. */
async function logRun(
    item: { id: string; title: string; source: string; source_ref: string },
    status: string,
    input: Record<string, unknown>,
    output: Record<string, unknown>,
    latencyMs: number,
): Promise<void> {
    try {
        await insertRecord('agent_executions', {
            agent_name: EXECUTOR_AGENT,
            task_name: item.id,
            status,
            input_payload: { ...input, source: item.source, source_ref: item.source_ref, title: item.title },
            output_payload: output,
            latency_ms: latencyMs,
        });
    } catch (err) {
        logger.warn(`[queue-executor] could not log the run: ${err instanceof Error ? err.message : String(err)}`);
    }
}
