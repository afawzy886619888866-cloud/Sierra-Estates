import 'server-only';

/**
 * Fill in the Arabic copy of queue rows that do not have it yet.
 *
 * WHY (2026-12-22). The board is Arabic-first and every row was written in
 * English by an agent, so the page mixed two languages under one Arabic heading —
 * the owner's own rule broken by his own board. The rows now carry their own
 * Arabic (migration 115) and the writers fill it as they write. This is the third
 * piece: the rows that were already on the board before any of that.
 *
 * It runs on the executor's own fire, before it claims an item, so nothing new is
 * scheduled and nothing needs a secret: the queue already has a 15-minute slot.
 * A batch is small (they are headings and one-line reasons) and bounded, so a
 * failed translation costs one fire's worth of copy, not the queue.
 *
 * It never invents: a field the model returns empty stays English, stays counted
 * in work_queue_copy_gap, and shows on the board marked as a stand-in. The gap is
 * visible until it is closed; it is never silently papered over with a guess.
 */

import { insertRecord } from '@sierra-estates/db';
import { getSupabaseAdmin } from '@/lib/supabase';
import { runWorkersAi } from '@/lib/server/cloudflare-ai';
import { logger } from '@/lib/logger';
import { buildCopyMessages, dropUnchangedCopy, fieldsToTranslate, parseArabicCopy, type CopyRow } from '@/lib/queue-copy';

/**
 * How many rows one fire translates.
 *
 * WHY 8 (2026-12-22, the first real fire). 25 rows of Arabic plus JSON framing is
 * more output than the 1,500-token cap allowed, so the answer came back truncated,
 * the parse found nothing, and the board stayed English while the fire reported
 * success. Eight rows fit comfortably; the backfill just takes more fires, and a
 * fire that moves eight rows is worth more than one that moves none.
 */
export const COPY_BATCH = 8;

/** Room for eight rows of Arabic, their ids, and the JSON around them. */
const COPY_MAX_TOKENS = 2500;

export interface CopyBackfill {
    /** Rows written this fire. */
    translated: number;
    /** Rows still missing Arabic after this fire (null when the count could not be read). */
    remaining: number | null;
    /** Why it did nothing, when it did nothing. */
    reason?: string;
}

interface GapRow extends CopyRow {
    id: string;
}

/**
 * Translate up to `limit` rows that are missing Arabic. Safe to call on every
 * fire: it only reads rows the gap view names, and writes only what came back
 * for those ids.
 */
export async function translateMissingCopy(limit: number = COPY_BATCH): Promise<CopyBackfill> {
    const db = getSupabaseAdmin();

    let rows: GapRow[] = [];
    try {
        const { data, error } = await db
            .from('work_queue_copy_gap')
            .select('id,title,title_ar,next_action,next_action_ar,stop_note,stop_note_ar')
            .limit(limit);
        if (error) {
            const failed: CopyBackfill = { translated: 0, remaining: null, reason: `could not read the copy gap: ${error.message}` };
            await recordBackfill(failed);
            return failed;
        }
        rows = (data ?? []) as GapRow[];
    } catch (err) {
        const failed: CopyBackfill = { translated: 0, remaining: null, reason: `could not read the copy gap: ${err instanceof Error ? err.message : String(err)}` };
        await recordBackfill(failed);
        return failed;
    }

    if (!rows.length) return { translated: 0, remaining: 0, reason: 'nothing missing Arabic' };

    // Only the fields still in English go to the model: a half-Arabic row made it echo
    // the Arabic title back and never translate the note (three fires, two rows).
    const asking = rows.map((row) => ({ ...row, ...fieldsToTranslate(row) }));
    const answer = await runWorkersAi(buildCopyMessages(asking), { maxTokens: COPY_MAX_TOKENS, temperature: 0.2 });
    if (!answer.ok) {
        const failed: CopyBackfill = {
            translated: 0,
            remaining: rows.length,
            reason: `no model answered (${answer.error ?? 'unknown'})`,
        };
        await recordBackfill(failed);
        return failed;
    }

    let copies = parseArabicCopy(answer.text ?? '', rows.map((r) => r.id));
    // A "translation" that is the source sentence is not a translation. The model
    // does this when a title is short and technical (2026-12-23, 00:16 EET: three
    // rows came back with the English unchanged, copyGap read 0, and the board
    // showed English rows with no marker). Dropping the field keeps the row in the
    // gap so the next fire tries again, instead of recording a success that hides
    // the English.
    const byId = new Map(rows.map((r) => [r.id, r] as const));
    copies = copies
        .map((copy) => dropUnchangedCopy(copy, byId.get(copy.id)))
        .filter((copy) => copy.title_ar || copy.next_action_ar || copy.stop_note_ar);
    if (!copies.length) {
        const failed: CopyBackfill = {
            translated: 0,
            remaining: rows.length,
            reason: `the model answered but not in the shape the board reads (${(answer.text ?? '').slice(0, 120)})`,
        };
        await recordBackfill(failed);
        return failed;
    }

    let translated = 0;
    for (const copy of copies) {
        try {
            const { error } = await db.rpc('work_queue_set_arabic', {
                p_id: copy.id,
                p_title_ar: copy.title_ar,
                p_next_action_ar: copy.next_action_ar,
                p_stop_note_ar: copy.stop_note_ar,
            });
            if (error) {
                logger.warn(`[queue-copy] could not write Arabic for ${copy.id}: ${error.message}`);
                continue;
            }
            translated += 1;
        } catch (err) {
            logger.warn(`[queue-copy] could not write Arabic for ${copy.id}: ${err instanceof Error ? err.message : String(err)}`);
        }
    }

    let remaining: number | null = null;
    try {
        const { count } = await db.from('work_queue_copy_gap').select('id', { count: 'exact', head: true });
        remaining = typeof count === 'number' ? count : null;
    } catch {
        remaining = null;
    }

    if (translated > 0) logger.warn(`[queue-copy] wrote Arabic for ${translated} row(s); ${remaining ?? '?'} still without it`);
    await recordBackfill({ translated, remaining });
    return { translated, remaining };
}

/**
 * Leave a trace a person can actually read.
 *
 * WHY (2026-12-22). The first backfill failed on its own fire and said nothing
 * anywhere a human looks: the executor logged "success", the board stayed English,
 * and the only way to find out why was to guess. agent_executions is the table the
 * admin console already browses, so the backfill writes one row per attempt with
 * the numbers and the reason. A silent backfill is the same disease as a silent
 * queue row.
 */
async function recordBackfill(result: CopyBackfill): Promise<void> {
    try {
        await insertRecord('agent_executions', {
            agent_name: 'queue-copy-ar',
            task_name: 'work_queue.copy_ar',
            status: result.translated > 0 ? 'success' : 'failed',
            input_payload: { batch: COPY_BATCH },
            output_payload: result,
            latency_ms: 0,
        });
    } catch (err) {
        logger.warn(`[queue-copy] could not record the attempt: ${err instanceof Error ? err.message : String(err)}`);
    }
}

/** How many rows would show the owner English on the Arabic board right now. */
export async function countCopyGap(): Promise<number | null> {
    try {
        const db = getSupabaseAdmin();
        const { count } = await db.from('work_queue_copy_gap').select('id', { count: 'exact', head: true });
        return typeof count === 'number' ? count : null;
    } catch {
        return null;
    }
}
