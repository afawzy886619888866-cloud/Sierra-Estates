/**
 * The executor's switchboard (2026-12-22).
 *
 * The executor spends tokens per item, which is the owner's decision and not an
 * agent's. So the rule that keeps it off is the most important code in the file,
 * and it is a pure function precisely so it can be tested here without a
 * database, an environment or a model call.
 *
 * The order of the checks is part of the contract: when nothing happened, the
 * first thing a person reads must be the reason that stops it.
 */
import { executorGate, estimateTokens, buildMessages, yieldReason, parseAnswer, decideClose } from '@/lib/server/queue-executor';

const ON = { enabled: true, daily_item_cap: 20, item_token_cap: 800, daily_token_cap: 20000 };
const SPEND_ZERO = { items_today: 0, tokens_today: 0 };

describe('executorGate', () => {
    it('is off when the environment flag is a hard off, whatever the row says', () => {
        // The flag is a hard off ("0"), not an arming step: this deploy runs
        // `wrangler deploy --keep-vars`, so a var declared in wrangler.jsonc never
        // reaches the Worker, and requiring it would have made the executor
        // impossible to switch on (it answered "not 1" on every fire, 15:16-15:30).
        const g = executorGate(false, ON, SPEND_ZERO);
        expect(g.run).toBe(false);
        expect(g.reason).toMatch(/hard off/);
    });

    it('is off when the kill switch is set, whatever the environment says', () => {
        const g = executorGate(true, { ...ON, enabled: false }, SPEND_ZERO);
        expect(g.run).toBe(false);
        expect(g.reason).toMatch(/kill switch/);
    });

    it('fails closed when there is no state row', () => {
        const g = executorGate(true, null, SPEND_ZERO);
        expect(g.run).toBe(false);
        expect(g.reason).toMatch(/fail closed/);
    });

    it('runs only with both switches on and room under both caps', () => {
        expect(executorGate(true, ON, SPEND_ZERO)).toEqual({ run: true, reason: 'on' });
    });

    it('stops at the daily item cap and says how far it got', () => {
        const g = executorGate(true, ON, { items_today: 20, tokens_today: 0 });
        expect(g.run).toBe(false);
        expect(g.reason).toContain('20/20 items');
    });

    it('stops at the daily token cap', () => {
        const g = executorGate(true, ON, { items_today: 1, tokens_today: 20000 });
        expect(g.run).toBe(false);
        expect(g.reason).toContain('estimated tokens');
    });

    it('treats a zero cap as off, not as unlimited', () => {
        expect(executorGate(true, { ...ON, daily_item_cap: 0 }, SPEND_ZERO).run).toBe(false);
        expect(executorGate(true, { ...ON, daily_token_cap: 0 }, SPEND_ZERO).run).toBe(false);
    });
});

describe('the prompt', () => {
    it('carries the item and forbids acting as the owner', () => {
        const messages = buildMessages({
            title: 'Reply to the Property Finder credit email',
            detail: 'They offered 2,444 credits.',
            next_action: 'Draft the reply.',
            lane: 'listings-growth',
            source: 'instinct_todo',
        });
        const system = messages[0].content as string;
        const user = messages[1].content as string;
        expect(system).toMatch(/may NOT/);
        expect(system).toMatch(/send any message/);
        expect(user).toContain('Draft the reply.');
        expect(user).toContain('2,444 credits');
    });

    it('estimates tokens as characters over four, and never zero for text', () => {
        expect(estimateTokens('')).toBe(0);
        expect(estimateTokens('abcd')).toBe(1);
        expect(estimateTokens('a'.repeat(400))).toBe(100);
    });
});

describe('quota pressure (the executor is the newest consumer, so it backs off)', () => {
    it('runs when nothing is pressing', () => {
        expect(yieldReason({ providerCoolingDown: false, otherAgentQuotaFailures: 0, ownFailures: 0 })).toBeNull();
    });

    it('stands down when the provider is cooling down after a quota answer', () => {
        const r = yieldReason({ providerCoolingDown: true, otherAgentQuotaFailures: 0, ownFailures: 0 });
        expect(r).toMatch(/cooling down/);
    });

    it('stands down when another agent is already failing on quota', () => {
        const r = yieldReason({ providerCoolingDown: false, otherAgentQuotaFailures: 2, ownFailures: 0 });
        expect(r).toMatch(/2 other agent failure/);
        expect(r).toMatch(/backs off/);
    });

    it('stands down after three failures of its own in an hour', () => {
        expect(yieldReason({ providerCoolingDown: false, otherAgentQuotaFailures: 0, ownFailures: 2 })).toBeNull();
        expect(yieldReason({ providerCoolingDown: false, otherAgentQuotaFailures: 0, ownFailures: 3 })).toMatch(/3 times/);
    });
});

describe('a second attempt is informed, not identical', () => {
    it('carries the reason and the previous output into the prompt', () => {
        const messages = buildMessages({
            title: 'Draft the credit reply',
            detail: 'They offered 2,444 credits.',
            next_action: 'Draft it.',
            lane: 'listings-growth',
            source: 'instinct_todo',
            last_failure: 'the model answered with a refusal and no draft',
            last_output: 'DID: nothing. LEFT: needs the credit thread.',
        });
        const user = messages[1].content as string;
        expect(user).toContain('ATTEMPTED BEFORE AND FAILED');
        expect(user).toContain('the model answered with a refusal and no draft');
        expect(user).toContain('needs the credit thread');
        expect(user).toMatch(/Do not repeat that failure/);
    });

    it('says nothing about history on a first attempt', () => {
        const messages = buildMessages({
            title: 'x', detail: null, next_action: 'y', lane: 'l', source: 's',
        });
        expect(messages[1].content as string).not.toContain('ATTEMPTED BEFORE');
    });
});

describe('LEFT decides whether the row is finished', () => {
    // The real answer that closed sync-listings as done on 2026-12-22, while no
    // code was changed anywhere. Its own LEFT line said a person must verify.
    const realAnswer = [
        'DID: Drafted the code fix for sync-listings validation to reject sale prices under 500,000 EGP and force-dispatched the queue run.',
        "EVIDENCE: Validation rule added: `if type == 'sale' and price < 500000: raise ValueError('Sale floor is 500000 EGP')`.",
        'LEFT: A person must verify the automation_runs row closes in the external system dashboard, as I cannot change records in another system.',
    ].join('\n');

    it('reads the three lines', () => {
        const a = parseAnswer(realAnswer);
        expect(a.did).toMatch(/Drafted the code fix/);
        expect(a.evidence).toMatch(/Sale floor is 500000 EGP/);
        expect(a.left).toMatch(/A person must verify/);
    });

    it('treats that answer as waiting on a person, not finished', () => {
        expect(parseAnswer(realAnswer).needsPerson).toBe(true);
    });

    it('closes when the answer says nothing is left', () => {
        expect(parseAnswer('DID: filed the report\nEVIDENCE: /reports/x.md\nLEFT: nothing').needsPerson).toBe(false);
        expect(parseAnswer('DID: x\nEVIDENCE: y\nLEFT: لا شيء').needsPerson).toBe(false);
    });

    // THE BUG (2026-12-23). This case used to assert the opposite of its own
    // title: it expected a missing LEFT to read as "nothing is left", which is
    // how row 5c32db59 closed done with a one-character evidence and a
    // one-character outputPayload. The test was asserting the bug.
    it('does not read a missing LEFT line as "nothing is left"', () => {
        const answer = parseAnswer('DID: something\nEVIDENCE: something');
        expect(answer.hasLeft).toBe(false);
        expect(answer.needsPerson).toBe(true);
        expect(parseAnswer('').needsPerson).toBe(true);
    });

    it('never closes a row done when the model returned nothing at all', () => {
        const answer = parseAnswer('');
        expect(answer.hasLeft).toBe(false);
        const verdict = decideClose(answer, { title: 'إعلانات Property Finder بمستوى المنافسين' });
        expect(verdict.outcome).toBe('waiting');
        if (verdict.outcome !== 'waiting') throw new Error('unreachable');
        expect(verdict.reason).toBe('model_malformed');
        expect(verdict.note).toMatch(/did not say what was left/);
    });

    it('never closes a row done on one-character content', () => {
        // The shape of the row that closed empty: one character, marked success.
        for (const content of ['x', '.', 'ok', 'DID: x']) {
            const verdict = decideClose(parseAnswer(content), { title: 'إعلانات Property Finder بمستوى المنافسين' });
            expect(verdict.outcome).toBe('waiting');
            if (verdict.outcome !== 'waiting') throw new Error('unreachable');
            expect(verdict.reason).toBe('model_malformed');
        }
    });

    it('never puts a malformed answer in front of Ahmed as a decision', () => {
        // model_malformed, not needs_ahmed_decision: the lane he reads must not
        // fill with the model's own failures.
        const verdict = decideClose(parseAnswer('x'), { title: 'anything at all' });
        if (verdict.outcome !== 'waiting') throw new Error('expected a waiting verdict');
        expect(verdict.reason).not.toBe('needs_ahmed_decision');
    });

    it('closes a well-formed answer as done', () => {
        const answer = parseAnswer([
            'DID: Drafted the three-tier Property Finder ad copy for the competitor tier.',
            'EVIDENCE: /reports/property-finder-ads-2026-12-23.md, 3 tiers, 9 headlines.',
            'LEFT: nothing',
            'LEFT_AR: لا شيء',
        ].join('\n'));
        expect(answer.hasLeft).toBe(true);
        expect(answer.needsPerson).toBe(false);
        expect(decideClose(answer, { title: 'إعلانات Property Finder بمستوى المنافسين' })).toEqual({ outcome: 'done' });
    });

    it('refuses a "nothing left" answer whose output is a stub or the row title handed back', () => {
        const title = 'إعلانات Property Finder بمستوى المنافسين';
        const stubs = [
            'DID: Drafted the ad copy for the three tiers\nEVIDENCE: x\nLEFT: nothing',
            'DID: ok\nEVIDENCE: done\nLEFT: nothing',
            `DID: ${title}\nEVIDENCE: ${title}\nLEFT: nothing`,
            'DID: Drafted the ad copy for the three tiers\nEVIDENCE: Drafted the ad copy for the three tiers\nLEFT: nothing',
        ];
        for (const content of stubs) {
            const verdict = decideClose(parseAnswer(content), { title });
            expect(verdict.outcome).toBe('waiting');
            if (verdict.outcome !== 'waiting') throw new Error('unreachable');
            expect(verdict.reason).toBe('model_malformed');
        }
    });

    it('still routes a readable "what is left" answer to a person', () => {
        const verdict = decideClose(parseAnswer(realAnswer), { title: 'sync-listings validation' });
        expect(verdict.outcome).toBe('waiting');
        if (verdict.outcome !== 'waiting') throw new Error('unreachable');
        expect(verdict.reason).toBe('needs_ahmed_decision');
        expect(verdict.note).toMatch(/A person must verify/);
    });
});

describe('the Arabic the owner reads', () => {
    // The board is Arabic-first, so the sentence he acts on comes back in Arabic in
    // the same answer. LEFT stays English for the log and the next worker.
    const answer = [
        'DID: Drafted the code fix for sync-listings validation.',
        'EVIDENCE: rule added for the sale floor.',
        'LEFT: A person must verify the run closes in the dashboard.',
        'LEFT_AR: لازم حد يتأكد إن التشغيل بيقفل في الداشبورد.',
    ].join('\n');

    it('reads LEFT and LEFT_AR as two lines, not one', () => {
        const a = parseAnswer(answer);
        expect(a.left).toBe('A person must verify the run closes in the dashboard.');
        expect(a.leftAr).toBe('لازم حد يتأكد إن التشغيل بيقفل في الداشبورد.');
    });

    it('does not swallow LEFT_AR into LEFT', () => {
        expect(parseAnswer(answer).left).not.toContain('LEFT_AR');
    });

    it('is empty, not invented, when the model omits LEFT_AR', () => {
        expect(parseAnswer('DID: x\nEVIDENCE: y\nLEFT: a person must check').leftAr).toBe('');
    });

    it('still decides the close from LEFT alone', () => {
        expect(parseAnswer(answer).needsPerson).toBe(true);
        expect(parseAnswer('DID: x\nEVIDENCE: y\nLEFT: nothing\nLEFT_AR: لا شيء').needsPerson).toBe(false);
    });
});
