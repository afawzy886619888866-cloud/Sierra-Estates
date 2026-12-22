/* cspell:disable */

/**
 * Bilingual copy for queue rows: which language a row shows, and what a missing
 * Arabic field means.
 *
 * WHY (2026-12-22, the owner's own rule at 16:44). A page comes in one language:
 * whoever opens it gets their language, and it does not mix. The board opens in
 * Arabic, so a row that only has English is a defect, not a fallback. These
 * helpers keep that decision in one place: the board asks for a field and a
 * language, and it is told whether what it got is the row's own Arabic or a
 * stand-in that has to be marked.
 *
 * The picker is pure, so the rule can be tested without a browser: the jest test
 * next door is what makes "the board does not mix languages" a claim with a check
 * behind it rather than a promise.
 */

export type CopyLang = 'ar' | 'en';

/** The three fields on a row that are copy rather than identifiers. */
export type CopyField = 'title' | 'next_action' | 'stop_note';

export interface CopyRow {
    title: string;
    title_ar?: string | null;
    next_action?: string | null;
    next_action_ar?: string | null;
    stop_note?: string | null;
    stop_note_ar?: string | null;
}

const AR_SUFFIX = '_ar';

function arabicOf(row: CopyRow, field: CopyField): string | null {
    const key = `${field}${AR_SUFFIX}` as keyof CopyRow;
    const value = row[key];
    return typeof value === 'string' && value.trim() ? value : null;
}

function proseOf(row: CopyRow, field: CopyField): string | null {
    const value = row[field as keyof CopyRow];
    return typeof value === 'string' && value.trim() ? value : null;
}

/**
 * What to show. In Arabic: the row's Arabic when it has one, otherwise the
 * English — and `isStandIn` says which, so the board can mark the second case
 * instead of quietly mixing two languages under one heading.
 */
export function pickCopy(
    row: CopyRow,
    field: CopyField,
    lang: CopyLang,
): { text: string | null; isStandIn: boolean } {
    const prose = proseOf(row, field);
    if (lang === 'en') return { text: prose, isStandIn: false };
    const ar = arabicOf(row, field);
    if (ar) return { text: ar, isStandIn: false };
    return { text: prose, isStandIn: prose !== null };
}

/**
 * Does this source sentence carry Latin prose?
 *
 * The test that separates "the model handed the source back" from "the row was
 * written in Arabic and the two columns matching is correct". A row whose source is
 * already Arabic has nothing to translate, so its copy equalling the source is the
 * right answer, not a failure - and treating it as a failure would keep it in the gap
 * for ever, because every retry would produce the same equal string.
 */
export function hasLatinProse(text: string | null | undefined): boolean {
    return typeof text === 'string' && /[A-Za-z]/.test(text) && /\s/.test(text);
}

/** Does this text carry Arabic letters? The test that says a row is already Arabic. */
export function hasArabicScript(text: string | null | undefined): boolean {
    return typeof text === 'string' && /[\u0600-\u06FF]/.test(text);
}

/**
 * Drop the fields that came back as the source sentence.
 *
 * WHY (2026-12-23, 00:16 EET): the model returned three English titles unchanged, the
 * writer stored them, and the gap view counted those rows as done because the column
 * was no longer empty - a green metric over English text. A field equal to its Latin
 * source is not a translation: drop it so the row stays in the gap and the next fire
 * tries again.
 */
export function dropUnchangedCopy(
    copy: { id: string; title_ar: string | null; next_action_ar: string | null; stop_note_ar: string | null },
    source: { title?: string | null; next_action?: string | null; stop_note?: string | null } | undefined,
): { id: string; title_ar: string | null; next_action_ar: string | null; stop_note_ar: string | null } {
    // A source with Arabic letters in it is already Arabic - many rows mix Arabic with
    // Latin words ("PR #462 والـmerge queue"), which is how he writes. Those rows need no
    // second Arabic version, so an identical copy is the right answer and must be kept;
    // dropping it would put the row back in the gap on every fire (migration 120).
    const unchanged = (out: string | null, src: string | null | undefined): boolean =>
        !!out && !!src && hasLatinProse(src) && !hasArabicScript(src) && out.trim() === src.trim();
    return {
        id: copy.id,
        title_ar: unchanged(copy.title_ar, source?.title) ? null : copy.title_ar,
        next_action_ar: unchanged(copy.next_action_ar, source?.next_action) ? null : copy.next_action_ar,
        stop_note_ar: unchanged(copy.stop_note_ar, source?.stop_note) ? null : copy.stop_note_ar,
    };
}

const ARABIC_LETTERS = /[\u0600-\u06FF]/;

/**
 * Does this field still need work? It does when its source has no Arabic letters at
 * all: a field already written in Arabic is what the board shows, and asking for a
 * second Arabic version of it is a loop with no end (the same test migration 121 puts
 * in the gap view, so the writer and the counter agree).
 */
function needsWork(row: CopyRow, field: CopyField): boolean {
    const prose = proseOf(row, field);
    if (!prose) return false;
    if (ARABIC_LETTERS.test(prose)) return false;          // already Arabic: nothing to do
    const ar = arabicOf(row, field);
    return !ar || ar.trim() === prose.trim();              // missing, or just the source copied back
}

/**
 * What is left to translate on this row.
 *
 * WHY (2026-12-23, 01:33 EET). Two rows sat in the gap through three fires: their titles
 * were written in Arabic to begin with and only the note was English. The model was
 * handed a half-Arabic row, answered with the Arabic title unchanged, and 119's rule
 * dropped that as a copy — so the note was never translated and the row came straight
 * back. Sending only the fields that are still English removes the ambiguity: there is
 * nothing for the model to echo, and the EN badge then means "this field is untranslated"
 * rather than "something in this row is".
 */
export function fieldsToTranslate(row: CopyRow): CopyRow {
    // `null` here is the prompt's own "skip this field", and it survives JSON.stringify
    // as null. CopyRow types title as string because the database column is NOT NULL, so
    // the cast is the one place that difference lives rather than widening the row type
    // for every caller.
    const skip = (value: string | null) => value as unknown as string;
    return {
        title: skip(needsWork(row, 'title') ? row.title : null),
        title_ar: null,
        next_action: needsWork(row, 'next_action') ? row.next_action ?? null : null,
        next_action_ar: null,
        stop_note: needsWork(row, 'stop_note') ? row.stop_note ?? null : null,
        stop_note_ar: null,
    };
}

/** True when this row would show the owner English on the Arabic board. */
export function hasCopyGap(row: CopyRow): boolean {
    return (['title', 'next_action', 'stop_note'] as CopyField[]).some(
        (field) => pickCopy(row, field, 'ar').isStandIn,
    );
}

/**
 * The translation request. One call for a batch of rows: they are short, and a
 * batch keeps the free Workers AI budget for the work items themselves.
 *
 * The rules in the prompt are the ones that keep the output usable as console
 * copy: Egyptian Arabic (what he writes and reads), identifiers untouched,
 * numbers as they are, nothing added that the row did not say.
 */
export function buildCopyMessages(rows: Array<{ id: string } & CopyRow>): Array<{ role: 'system' | 'user'; content: string }> {
    const system = [
        'You translate console copy for a real-estate operations board into Egyptian colloquial Arabic.',
        '',
        'Rules:',
        '- Egyptian Arabic as people actually write it, not Modern Standard Arabic. Keep it short, the way a heading reads.',
        '- Write it the way he would say it out loud. If a phrase only makes sense after you translate it back to English, it is wrong: rewrite it instead of rendering the words.',
        '  Example of wrong: "المراحل البشرية" for "human stages" — it means nothing in Arabic and a reader stops there.',
        '  Example of right: "المراحل اللي محتاجة بني آدم" — the stages that need a person rather than a bot.',
        '- Put the verb where he puts it. "وسجل في العنصر رقم المرحلة" is word-for-word from English; "وسجّل في العنصر رقم المرحلة اللي اتحركت" is how it is said.',
        '- Not Modern Standard Arabic. Never «يجب أن», «يتم», «الشخص», «ينسخ», «الخاص بالفريق», or passive formality of that kind. A person says «لازم», «انقل», «بلّغ عن مشكلة».',
        '  Wrong: "الشخص يجب أن ينسخ هذه المسودة إلى نظام تتبع الأخطاء". Right: "لازم حد ينقل المسودة دي في نظام تتبع الأخطاء".',
        '  Wrong: "بلاغ بغل في أداة الـ Sheets للـ team". Right: "بلّغ عن مشكلة في أداة Sheets للفريق".',
        '- Keep every identifier, code, URL, file name and number exactly as it is (cron:sync-listings, PR #804, 500,000 EGP, WhatsApp).',
        '- Translate what the row says, do not add advice, do not explain, do not summarize away the specifics.',
        '- If a field is null, return null for it. Never invent a sentence for a field that was empty.',
        '- Only translate the fields that are not null. Some rows already have their Arabic title and only need the note; do not repeat the title back.',
        '',
        'Return ONLY a JSON array, one object per row, in this exact shape:',
        '[{"id":"<the id you were given>","title_ar":"...","next_action_ar":"...","stop_note_ar":"..."}]',
        'No prose before or after the array, no code fences.',
    ].join('\n');

    const payload = rows.map((r) => ({
        id: r.id,
        title: proseOf(r, 'title'),
        next_action: proseOf(r, 'next_action'),
        stop_note: proseOf(r, 'stop_note'),
    }));

    return [
        { role: 'system', content: system },
        { role: 'user', content: JSON.stringify(payload) },
    ];
}

export interface ArabicCopy {
    id: string;
    title_ar: string | null;
    next_action_ar: string | null;
    stop_note_ar: string | null;
}

function clean(value: unknown): string | null {
    if (typeof value !== 'string') return null;
    const text = value.trim();
    return text ? text : null;
}

/**
 * Read the model's answer. Strict on purpose: a batch that comes back with an id
 * nobody asked for, or with prose instead of JSON, is dropped rather than written
 * — the columns are what the owner reads, so a half-parsed answer must not land.
 */
export function parseArabicCopy(text: string, ids: string[]): ArabicCopy[] {
    const wanted = new Set(ids);
    let body = (text ?? '').trim();
    const fence = body.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fence) body = fence[1].trim();
    const start = body.indexOf('[');
    const end = body.lastIndexOf(']');
    if (start < 0) return [];

    let parsed: unknown;
    if (end > start) {
        try {
            parsed = JSON.parse(body.slice(start, end + 1));
        } catch {
            parsed = undefined;
        }
    }
    // A batch of Arabic is token-heavy and the model can be cut off mid-array. A
    // truncated answer is not a wrong answer: salvage the objects that did arrive
    // instead of throwing the whole batch away, which is what left 68 rows in
    // English on the first real fire (2026-12-22, 17:31Z).
    if (!Array.isArray(parsed)) {
        const salvaged: unknown[] = [];
        for (const m of body.matchAll(/\{[^{}]*\}/g)) {
            try {
                salvaged.push(JSON.parse(m[0]));
            } catch {
                // an object cut in half is not usable; the next one might be whole
            }
        }
        parsed = salvaged;
    }
    if (!Array.isArray(parsed)) return [];

    const out: ArabicCopy[] = [];
    for (const item of parsed) {
        if (!item || typeof item !== 'object') continue;
        const row = item as Record<string, unknown>;
        const id = typeof row.id === 'string' ? row.id : '';
        if (!wanted.has(id)) continue;
        const copy: ArabicCopy = {
            id,
            title_ar: clean(row.title_ar),
            next_action_ar: clean(row.next_action_ar),
            stop_note_ar: clean(row.stop_note_ar),
        };
        if (!copy.title_ar && !copy.next_action_ar && !copy.stop_note_ar) continue;
        out.push(copy);
    }
    return out;
}
