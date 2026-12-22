/** @jest-environment node */
import { comparePriority, priorityTier, PRIORITY_TIER } from '@/lib/inventory/priority';

/**
 * Display order (decision 2026-12-22): tier first, then the unit score inside
 * the tier, then the older tiebreaks. The tier is the owner's display grouping
 * (11 Dec); the score ranks what sits inside it. A tier is never overridden by
 * a score, and a unit with no score is never treated as a zero.
 */
const row = (over: Record<string, unknown>) =>
  ({
    segment: 'broker_rent',
    hasPhoto: true,
    price: 5_000_000,
    code: 'C',
    ...over,
  }) as never;

const scored = (score: number | null) => ({ scoreBreakdown: { score } });

describe('comparePriority', () => {
  it('keeps the tier grouping even when the lower tier scores higher', () => {
    const owner = row({ segment: 'owners_buy', tier: PRIORITY_TIER.ownerAvailable, ...scored(10) });
    const broker = row({ segment: 'broker_rent', tier: PRIORITY_TIER.rest, ...scored(99) });
    expect(comparePriority(owner, broker)).toBeLessThan(0);
    expect(comparePriority(broker, owner)).toBeGreaterThan(0);
  });

  it('orders by the score inside a tier, ahead of photo and price', () => {
    const weaker = row({ tier: PRIORITY_TIER.rest, hasPhoto: true, price: 9_000_000, ...scored(40) });
    const stronger = row({ tier: PRIORITY_TIER.rest, hasPhoto: true, price: 1_000_000, ...scored(80) });
    expect(comparePriority(stronger, weaker)).toBeLessThan(0);
    expect(comparePriority(weaker, stronger)).toBeGreaterThan(0);
  });

  it('puts a unit with no score after every scored unit in the same tier, never in as a zero', () => {
    const none = row({ tier: PRIORITY_TIER.rest, hasPhoto: true, price: 9_000_000, scoreBreakdown: { score: null } });
    const scoredLow = row({ tier: PRIORITY_TIER.rest, hasPhoto: true, price: 1_000_000, ...scored(1) });
    const unscored = row({ tier: PRIORITY_TIER.rest, hasPhoto: true, price: 9_000_000 });
    expect(comparePriority(none, scoredLow)).toBeGreaterThan(0);
    expect(comparePriority(scoredLow, none)).toBeLessThan(0);
    expect(comparePriority(unscored, scoredLow)).toBeGreaterThan(0);
  });

  it('falls back to the older tiebreaks when both units have the same score', () => {
    const photographed = row({ tier: PRIORITY_TIER.rest, hasPhoto: true, price: 1_000_000, ...scored(50) });
    const bare = row({ tier: PRIORITY_TIER.rest, hasPhoto: false, price: 1_000_000, ...scored(50) });
    expect(comparePriority(photographed, bare)).toBeLessThan(0);
    const pricier = row({ tier: PRIORITY_TIER.rest, hasPhoto: true, price: 9_000_000, ...scored(50) });
    expect(comparePriority(pricier, photographed)).toBeLessThan(0);
  });

  it('still classifies the tier when the caller did not', () => {
    expect(priorityTier({ segment: 'owners_buy' } as never)).toBe(PRIORITY_TIER.ownerAvailable);
    expect(priorityTier({ segment: 'broker_rent', featured: true } as never)).toBe(PRIORITY_TIER.premiumBroker);
    expect(priorityTier({ segment: 'broker_rent' } as never)).toBe(PRIORITY_TIER.rest);
  });
});
