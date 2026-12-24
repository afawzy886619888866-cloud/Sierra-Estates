import { jitteredDelay, retryDelaysFor } from '@/lib/server/research/core';

describe('jitteredDelay', () => {
  it('keeps the base delay at the middle of the spread', () => {
    expect(jitteredDelay(5_000, () => 0.5)).toBe(5_000);
  });

  it('spreads ±25% and never outside it', () => {
    expect(jitteredDelay(5_000, () => 0)).toBe(3_750);
    expect(jitteredDelay(5_000, () => 1)).toBe(6_250);
    for (const rand of [0, 0.1, 0.33, 0.5, 0.77, 1]) {
      const ms = jitteredDelay(20_000, () => rand);
      expect(ms).toBeGreaterThanOrEqual(15_000);
      expect(ms).toBeLessThanOrEqual(25_000);
    }
  });

  it('never returns a negative wait', () => {
    expect(jitteredDelay(0, () => 0)).toBe(0);
  });

  it('is applied to the same ladder the sweep already used', () => {
    // The ladder is unchanged: a 5xx still gets three waits, a 429 one.
    expect(retryDelaysFor(503)).toEqual([5_000, 20_000, 60_000]);
    expect(retryDelaysFor(429)).toEqual([3_000]);
    expect(retryDelaysFor(400)).toEqual([]);
    // Two lanes that start together do not wait the same time.
    const a = jitteredDelay(20_000, () => 0.1);
    const b = jitteredDelay(20_000, () => 0.9);
    expect(a).not.toBe(b);
  });
});
