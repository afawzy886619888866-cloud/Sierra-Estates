/* cspell:disable */

/**
 * The board does not mix languages.
 *
 * WHY (2026-12-22, the owner's rule at 16:44). A page comes in one language:
 * whoever opens it gets their language. The queue board opens in Arabic and every
 * row was written by an agent in English, so his own board broke his own rule. The
 * fix has three parts — the row carries its Arabic (migration 115), the writers
 * write it, and the backfill fills the rows that were already there — and this test
 * is what keeps the fourth part honest: what the board shows when the Arabic is
 * missing. It shows the English and marks it, rather than blending two languages.
 */

import { pickCopy, hasCopyGap, parseArabicCopy, buildCopyMessages, dropUnchangedCopy, fieldsToTranslate, type CopyRow } from '@/lib/queue-copy';

const real: CopyRow = {
    title: 'Pay scheme decided, so the job posts can go out',
    title_ar: 'شكل الأجر اتقرر، وإعلانات الوظائف تقدر تنزل',
    stop_note: 'Which pay scheme is the real offer: base only, base plus commission, or commission only?',
    stop_note_ar: 'أنهي شكل أجر هو العرض الحقيقي: أساسي بس، ولا أساسي وعمولة، ولا عمولة بس؟',
    next_action: null,
    next_action_ar: null,
};

describe('which language a row shows', () => {
    it('shows the Arabic on the Arabic board', () => {
        const picked = pickCopy(real, 'stop_note', 'ar');
        expect(picked.text).toBe(real.stop_note_ar);
        expect(picked.isStandIn).toBe(false);
    });

    it('shows the English on the English board, whatever Arabic exists', () => {
        expect(pickCopy(real, 'title', 'en')).toEqual({ text: real.title, isStandIn: false });
    });

    it('falls back to English and MARKS it when the Arabic is missing', () => {
        const untranslated: CopyRow = { title: 'A job posts row with no Arabic yet', title_ar: null };
        const picked = pickCopy(untranslated, 'title', 'ar');
        expect(picked.text).toBe('A job posts row with no Arabic yet');
        expect(picked.isStandIn).toBe(true);
        expect(hasCopyGap(untranslated)).toBe(true);
    });

    it('treats a blank Arabic field as missing, not as an empty title', () => {
        const blank: CopyRow = { title: 'Something to do', title_ar: '   ' };
        expect(pickCopy(blank, 'title', 'ar')).toEqual({ text: 'Something to do', isStandIn: true });
    });

    it('has no gap on a row that is fully translated', () => {
        expect(hasCopyGap(real)).toBe(false);
    });

    it('says nothing for a field the row does not have', () => {
        expect(pickCopy(real, 'next_action', 'ar')).toEqual({ text: null, isStandIn: false });
    });
});

describe('reading the translation back', () => {
    const ids = ['a', 'b'];

    it('reads the array the prompt asks for', () => {
        const out = parseArabicCopy(
            '[{"id":"a","title_ar":"عنوان","next_action_ar":null,"stop_note_ar":"سبب الوقوف"}]',
            ids,
        );
        expect(out).toEqual([{ id: 'a', title_ar: 'عنوان', next_action_ar: null, stop_note_ar: 'سبب الوقوف' }]);
    });

    it('survives a fenced block and surrounding prose', () => {
        const out = parseArabicCopy('Here you go:\n```json\n[{"id":"b","title_ar":"تاني"}]\n```\n', ids);
        expect(out[0].id).toBe('b');
    });

    it('drops an id nobody asked for, rather than writing it', () => {
        const out = parseArabicCopy('[{"id":"zzz","title_ar":"مش مطلوب"}]', ids);
        expect(out).toEqual([]);
    });

    it('drops an object with nothing in it', () => {
        expect(parseArabicCopy('[{"id":"a","title_ar":"  "}]', ids)).toEqual([]);
    });

    it('returns nothing rather than throwing on prose', () => {
        expect(parseArabicCopy('I could not translate these.', ids)).toEqual([]);
        expect(parseArabicCopy('', ids)).toEqual([]);
    });
});

describe('the translation request', () => {
    const messages = buildCopyMessages([{ id: 'a', ...real }]);

    it('asks for Egyptian Arabic and JSON only', () => {
        expect(messages[0].content).toMatch(/Egyptian/);
        expect(messages[0].content).toMatch(/JSON array/);
        expect(messages[0].content).toMatch(/Keep every identifier/);
    });

    // The rule that replaced a list of banned words, after «المراحل البشرية» got
    // through the first batch: a rendering that only makes sense once you translate
    // it back is wrong. The check is that the prompt still says so, because the
    // prompt is the only place this rule can live.
    it('carries the back-translation test and the example that taught it', () => {
        expect(messages[0].content).toMatch(/only makes sense after you translate it back/);
        expect(messages[0].content).toMatch(/محتاجة بني آدم/);
    });

    // Second pass, same rule: rows that came back in Modern Standard Arabic read like
    // a form, not like him. The tells are named so the model cannot drift back.
    it('names the MSA tells it must not use', () => {
        expect(messages[0].content).toMatch(/Not Modern Standard Arabic/);
        expect(messages[0].content).toMatch(/يجب أن/);
        expect(messages[0].content).toMatch(/بلّغ عن مشكلة/);
    });

    // A rule that bans a word and then uses it in its own "Right:" example is the
    // failure this file exists to prevent: the model is told never to write ينسخ and
    // shown ينسخ as correct two lines later. The banned list and the examples must
    // agree, so the examples are checked against the list rather than read by eye.
    it('never uses a banned tell inside its own Right: example', () => {
        // Same list the SQL filter in migration 118 uses, so the prompt and the data
        // clear agree on what a tell is.
        const tells = ['يجب أن', 'يتم ', 'الشخص', 'ينسخ', 'الخاص بالفريق'];
        const content = messages[0].content as string;
        // The examples sit on lines that carry both halves ("Wrong: … Right: …"), so the
        // check is on the text after "Right:", not on the whole line.
        const rightParts = content
            .split('\n')
            .map((line) => {
                const at = line.indexOf('Right:');
                if (at >= 0) return line.slice(at + 'Right:'.length);
                const ex = line.indexOf('Example of right');
                return ex >= 0 ? line.slice(ex + 'Example of right'.length) : null;
            })
            .filter((part): part is string => part !== null);
        expect(rightParts.length).toBeGreaterThan(0);
        for (const part of rightParts) {
            for (const tell of tells) {
                expect(part).not.toContain(tell);
            }
        }
    });

    it('sends the id with every row so the answer can be matched back', () => {
        const payload = JSON.parse(messages[1].content) as Array<Record<string, unknown>>;
        expect(payload[0]).toMatchObject({ id: 'a', title: real.title, stop_note: real.stop_note });
    });
});

describe('a truncated answer is salvaged, not thrown away', () => {
    // The first real backfill fire (2026-12-22, 17:31Z) came back cut off: 25 rows of
    // Arabic is more than the token cap allowed, the array never closed, and the parse
    // found nothing, so the board stayed English while the fire reported success.
    const truncated =
        '[{"id":"a","title_ar":"عنوان أول","next_action_ar":null,"stop_note_ar":"سبب"},' +
        '{"id":"b","title_ar":"عنوان تاني","next_action_ar":null,"stop_note_ar":null},' +
        '{"id":"c","title_ar":"نص مقط';

    it('keeps the objects that arrived whole', () => {
        const out = parseArabicCopy(truncated, ['a', 'b', 'c']);
        expect(out.map((o) => o.id)).toEqual(['a', 'b']);
    });

    it('does not invent the row that was cut in half', () => {
        expect(parseArabicCopy(truncated, ['a', 'b', 'c']).some((o) => o.id === 'c')).toBe(false);
    });

    it('still refuses prose', () => {
        expect(parseArabicCopy('I cannot translate this.', ['a'])).toEqual([]);
    });

describe('a copy that is the source sentence is not a copy', () => {
    const source = { title: 'Automation blockers: two fixed', next_action: 'Ask him about the two', stop_note: null };

    it('drops a field the model handed back unchanged', () => {
        const out = dropUnchangedCopy(
            { id: 'a', title_ar: 'Automation blockers: two fixed', next_action_ar: 'اسأله عن الاتنين', stop_note_ar: null },
            source,
        );
        expect(out.title_ar).toBeNull();
        expect(out.next_action_ar).toBe('اسأله عن الاتنين');
    });

    it('keeps a real translation', () => {
        const out = dropUnchangedCopy(
            { id: 'a', title_ar: 'مشاكل الأتمتة: اتنين اتصلحوا', next_action_ar: null, stop_note_ar: null },
            source,
        );
        expect(out.title_ar).toBe('مشاكل الأتمتة: اتنين اتصلحوا');
    });

    it('leaves an Arabic source alone, because matching it is the right answer', () => {
        // Clearing this would put the row in the gap for ever: every retry produces the
        // same equal string. The test is Latin prose in the source, not equality alone.
        const arabic = { title: 'طابور شغل واحد: البوتات تسحب منه', next_action: 'صلّح التحقق', stop_note: null };
        const out = dropUnchangedCopy(
            { id: 'b', title_ar: arabic.title, next_action_ar: arabic.next_action, stop_note_ar: null },
            arabic,
        );
        expect(out.title_ar).toBe(arabic.title);
        expect(out.next_action_ar).toBe(arabic.next_action);
    });

    it('keeps an identical copy when the source already has Arabic in it', () => {
        // The board's own rows look like this: Arabic with Latin words inside. Migration
        // 120 says such a row needs no second version, so the backfill must not drop the
        // copy it just wrote - otherwise the row returns to the gap on every fire.
        const mixed = { title: 'PR #462 والـmerge queue', next_action: 'قاعدة في الـbrain: أي بوت فاضي', stop_note: null };
        const out = dropUnchangedCopy(
            { id: 'd', title_ar: mixed.title, next_action_ar: mixed.next_action, stop_note_ar: null },
            mixed,
        );
        expect(out.title_ar).toBe(mixed.title);
        expect(out.next_action_ar).toBe(mixed.next_action);
    });

    it('treats a single latin token without a space as a name, not prose', () => {
        const out = dropUnchangedCopy({ id: 'c', title_ar: 'Mivida', next_action_ar: null, stop_note_ar: null }, { title: 'Mivida' });
        expect(out.title_ar).toBe('Mivida');
    });
});
});

describe('only the fields that are still English are sent', () => {
    // The two rows that sat in the gap for three fires (2026-12-23, 01:33 EET): Arabic
    // title, English note. Handed the whole row, the model echoed the Arabic title back
    // and never translated the note, so the row returned to the gap every fire.
    const looping: CopyRow = {
        title: 'قاعدة في الـbrain: أي بوت فاضي بتوكن مجاني',
        title_ar: null,
        next_action: 'Prove R16 end to end: run one idle agent',
        next_action_ar: null,
        stop_note: null,
        stop_note_ar: null,
    };

    it('does not send a title that is already Arabic', () => {
        expect(fieldsToTranslate(looping).title).toBeNull();
    });

    it('does send the English note', () => {
        expect(fieldsToTranslate(looping).next_action).toBe('Prove R16 end to end: run one idle agent');
    });

    it('sends nothing for a row that is already translated', () => {
        const done: CopyRow = { title: 'Pay scheme decided', title_ar: 'نظام الأجر اتقرر', next_action: null, stop_note: 'why', stop_note_ar: 'ليه' };
        const f = fieldsToTranslate(done);
        expect([f.title, f.next_action, f.stop_note]).toEqual([null, null, null]);
    });

    it('still sends a field whose Arabic is just the source copied back', () => {
        const copied: CopyRow = { title: 'Automation blockers: two fixed', title_ar: 'Automation blockers: two fixed' };
        expect(fieldsToTranslate(copied).title).toBe('Automation blockers: two fixed');
    });
});
