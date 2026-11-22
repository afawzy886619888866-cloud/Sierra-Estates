/**
 * lib/server/rag-freshness — flywheel P1-A freshness decay math.
 *
 * Contract: 14-day half-life, floor 0.25, unknown → 0.75 (never silently 1),
 * stable re-rank (equal weighted scores keep original similarity order),
 * inputs never mutated, raw similarity preserved on the rows.
 */

import {
  freshnessFactor,
  applyFreshnessRerank,
  FRESHNESS_HALF_LIFE_DAYS,
  MIN_FRESHNESS_FACTOR,
  UNKNOWN_FRESHNESS_FACTOR,
} from '../lib/server/rag-freshness';

const NOW = Date.parse('2026-11-22T00:00:00Z');

describe('freshnessFactor — decay math', () => {
  it('treats a listing verified less than a day ago as fully fresh', () => {
    expect(freshnessFactor('2026-11-21T12:00:00Z', NOW)).toBe(1);
  });

  it('halves after exactly one half-life (14 days)', () => {
    const factor = freshnessFactor(new Date(NOW - FRESHNESS_HALF_LIFE_DAYS * 86_400_000).toISOString(), NOW);
    expect(factor).toBeCloseTo(0.5, 3);
  });

  it('clamps ancient listings at the 0.25 floor', () => {
    const factor = freshnessFactor('2025-01-01T00:00:00Z', NOW);
    expect(factor).toBe(MIN_FRESHNESS_FACTOR);
  });

  it('never boosts future-dated rows above 1', () => {
    expect(freshnessFactor('2027-06-01T00:00:00Z', NOW)).toBe(1);
  });

  it('decays missing or invalid timestamps to the honest 0.75 penalty', () => {
    expect(freshnessFactor(null, NOW)).toBe(UNKNOWN_FRESHNESS_FACTOR);
    expect(freshnessFactor('', NOW)).toBe(UNKNOWN_FRESHNESS_FACTOR);
    expect(freshnessFactor('not-a-date', NOW)).toBe(UNKNOWN_FRESHNESS_FACTOR);
  });
});

describe('applyFreshnessRerank — stable freshness re-rank', () => {
  it('promotes fresher rows over stale ones at near-equal similarity', () => {
    const rows = [
      { id: 'stale', similarity: 0.81, updatedAt: '2026-06-01T00:00:00Z' },
      { id: 'fresh', similarity: 0.80, updatedAt: '2026-11-21T12:00:00Z' },
    ];
    const ranked = applyFreshnessRerank(rows, NOW);
    expect(ranked[0].id).toBe('fresh');
    expect(ranked[1].id).toBe('stale');
    expect(ranked[0].freshnessFactor).toBe(1);
    expect(ranked[1].freshnessFactor).toBeLessThan(0.5);
    expect(ranked[0].freshnessWeighted).toBeGreaterThan(ranked[1].freshnessWeighted);
  });

  it('keeps the original order on exact weighted ties (stable sort)', () => {
    const rows = [
      { id: 'a', similarity: 0.9, updatedAt: null },
      { id: 'b', similarity: 0.9, updatedAt: null },
    ];
    const ranked = applyFreshnessRerank(rows, NOW);
    expect(ranked.map((r) => r.id)).toEqual(['a', 'b']);
    expect(ranked[0].freshnessFactor).toBe(0.75);
  });

  it('does not mutate the input array and keeps raw similarity on rows', () => {
    const rows = [{ id: 'x', similarity: 0.7, updatedAt: '2026-10-01T00:00:00Z' }];
    const snapshot = JSON.stringify(rows);
    applyFreshnessRerank(rows, NOW);
    expect(JSON.stringify(rows)).toBe(snapshot);
    expect(applyFreshnessRerank(rows, NOW)[0].similarity).toBe(0.7);
  });

  it('handles an empty result set', () => {
    expect(applyFreshnessRerank([], NOW)).toEqual([]);
  });
});
