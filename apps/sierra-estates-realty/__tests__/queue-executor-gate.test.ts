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
import { executorGate, estimateTokens, buildMessages, yieldReason } from '@/lib/server/queue-executor';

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
