/**
 * Tests: a counter that cannot be read stops the run (2026-12-24).
 *
 * Production: daily_item_cap 20, items_today 42. The check runs and the counter
 * is a database view, so "never runs" and "resets on restart" are both out. What
 * was left is the read: it sat in a try/catch that logged "spread read failed"
 * and carried on with items_today = 0, so a failed read passed the gate on every
 * fire for the rest of the day.
 */
import { executorGate } from '@/lib/server/queue-executor';

const STATE = {
    enabled: true,
    daily_item_cap: 20,
    item_token_cap: 200_000,
    daily_token_cap: 2_000_000,
} as never;

const SPEND = { items_today: 3, tokens_today: 100 };

describe('executorGate and an unreadable counter', () => {
    it('refuses the run and says why', () => {
        const gate = executorGate(true, STATE, SPEND, false);
        expect(gate.run).toBe(false);
        expect(gate.reason).toBe('capped: counter unreadable (fail closed)');
    });

    it('still runs when the counter was read', () => {
        expect(executorGate(true, STATE, SPEND, true).run).toBe(true);
    });

    it('keeps the old behaviour when no flag is passed, so existing callers and tests stand', () => {
        expect(executorGate(true, STATE, SPEND).run).toBe(true);
    });

    it('puts the counter check before the caps, so a broken read never reads as zero items', () => {
        const gate = executorGate(true, STATE, { items_today: 0, tokens_today: 0 }, false);
        expect(gate.reason).toContain('counter unreadable');
    });
});
