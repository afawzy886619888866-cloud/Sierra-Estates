/** @jest-environment node */
import { scoreUnit, compareByScore, compoundMedians, canonicalCompound, scoreCell, SCORE_WEIGHTS, MIN_MEASURED_WEIGHT } from '@/lib/inventory/unit-score';
import type { InventoryUnit } from '@/lib/inventory/types';

/**
 * The unit score (owner decision 2026-12-19; six components set 2026-12-22).
 * These tests pin the six measured components, the flags for what is missing,
 * the coverage rule (no number below MIN_MEASURED_WEIGHT), and the ordering
 * rule: a unit with no score goes after every scored unit, never in as a zero.
 *
 * Two things are deliberately absent and are pinned as absent: recorded demand
 * (it measures exposure, not quality) and source (it is a tiebreak on the row,
 * and weighting it here would count it twice).
 */
const u = (over: Partial<InventoryUnit> & { id: string }): InventoryUnit =>
  ({
    code: `C-${over.id}`,
    compound: 'Mivida',
    location: 'Mivida',
    price: 5_000_000,
    area: 100, // 50,000 / m²
    beds: 3,
    images: ['https://cdn.example.com/a.jpg', 'https://cdn.example.com/b.jpg', 'https://cdn.example.com/c.jpg'],
    hasPhoto: true,
    finishing: 'Fully Finished',
    furnishing: 'furnished',
    amenities: ['pool', 'gym', 'security'],
    updatedAt: new Date().toISOString(),
    ...over,
  } as unknown as InventoryUnit);

// A compound whose median is exactly 50,000/m²: five rows at that price.
const peer = (i: number) => u({ id: `p${i}` });
const medians = compoundMedians([peer(0), peer(1), peer(2), peer(3), peer(4)]);

describe('scoreUnit — the six components', () => {
  it('scores value against the same compound and deal type: full at 0.8x, half at the median, none at 1.2x', () => {
    const under = scoreUnit(u({ id: 'a', price: 4_000_000, area: 100 }), { medians });
    const at = scoreUnit(u({ id: 'b', price: 5_000_000, area: 100 }), { medians });
    const over = scoreUnit(u({ id: 'c', price: 6_000_000, area: 100 }), { medians });
    expect(under.components.value.measured).toBe(true);
    expect(under.components.value.points).toBe(1);
    expect(at.components.value.points).toBeCloseTo(0.5, 5);
    expect(over.components.value.points).toBe(0);
    expect(under.components.value.weight).toBe(SCORE_WEIGHTS.value);
  });

  it('refuses to score a price that is a data error, not a bargain', () => {
    // 0.03x the compound median: the mid-build failure that crowned a unit at
    // 98.4 because it was "cheap".
    const error = scoreUnit(u({ id: 'a', price: 150_000, area: 100 }), { medians });
    expect(error.components.value.measured).toBe(false);
    expect(error.flags).toContain('price_implausible_low');
    expect(error.components.value.basis).toContain('0.03x');
  });

  it('marks value unmeasured when there is no benchmark to measure against', () => {
    const thin = scoreUnit(u({ id: 'a' }), { medians: new Map() });
    expect(thin.components.value.measured).toBe(false);
    expect(thin.flags).toContain('thin_compound_median');
  });

  it('splits finishing and furnishing out of the one dirty column', () => {
    const tiers: [string, number][] = [
      ['Ultra Super Lux', 1],
      ['Super Lux', 0.85],
      ['Fully Finished', 0.7],
      ['Semi Finished', 0.45],
      ['Standard', 0.3],
      ['something unmapped', 0.4],
    ];
    for (const [value, points] of tiers) {
      const r = scoreUnit(u({ id: 'a', finishing: value }), { medians });
      expect(r.components.finishing.measured).toBe(true);
      expect(r.components.finishing.points).toBeCloseTo(points, 5);
    }
    // A furnishing word in finishing_type is not a finishing value.
    const routed = scoreUnit(u({ id: 'b', finishing: 'furnished', furnishing: undefined }), { medians });
    expect(routed.components.finishing.measured).toBe(false);
    expect(routed.components.furnishing.measured).toBe(true);
    expect(routed.components.furnishing.points).toBe(1);
  });

  it('scores furnishing from its own column, and falls back to finishing_type', () => {
    expect(scoreUnit(u({ id: 'a', furnishing: 'unfurnished' }), { medians }).components.furnishing.points).toBe(0.3);
    expect(scoreUnit(u({ id: 'b', furnishing: 'half furnished' }), { medians }).components.furnishing.points).toBe(0.6);
    const fallback = scoreUnit(u({ id: 'c', furnishing: undefined, finishing: 'unfurnished' }), { medians });
    expect(fallback.components.furnishing.measured).toBe(true);
    expect(fallback.components.furnishing.points).toBe(0.3);
    expect(scoreUnit(u({ id: 'd', furnishing: undefined, finishing: undefined }), { medians }).components.furnishing.measured).toBe(false);
  });

  it('scores amenities one fifth each, capped at five', () => {
    expect(scoreUnit(u({ id: 'a', amenities: [] }), { medians }).components.amenities.measured).toBe(false);
    expect(scoreUnit(u({ id: 'b', amenities: ['pool'] }), { medians }).components.amenities.points).toBeCloseTo(0.2, 5);
    expect(scoreUnit(u({ id: 'c', amenities: ['a', 'b', 'c'] }), { medians }).components.amenities.points).toBeCloseTo(0.6, 5);
    expect(scoreUnit(u({ id: 'd', amenities: Array.from({ length: 9 }, (_, i) => `a${i}`) }), { medians }).components.amenities.points).toBe(1);
  });

  it('scores look and recency: photos first, then how fresh the row is', () => {
    const noPhotos = scoreUnit(u({ id: 'a', images: [], img: null, hasPhoto: false }), { medians });
    expect(noPhotos.flags).toContain('no_photo');
    const many = scoreUnit(u({ id: 'b', images: Array.from({ length: 12 }, (_, i) => `https://x.example.com/${i}.jpg`) }), { medians });
    expect(many.components.recency.points).toBeGreaterThan(noPhotos.components.recency.points);
    const ancient = scoreUnit(u({ id: 'c', updatedAt: '2020-01-01T00:00:00Z' }), { medians });
    expect(ancient.flags).toContain('stale');
    expect(ancient.components.recency.points).toBeLessThan(many.components.recency.points);
  });
});

describe('scoreUnit — coverage, not a number at any price', () => {
  it('gives no number at all below MIN_MEASURED_WEIGHT, and says why', () => {
    const bare = scoreUnit(
      u({ id: 'a', price: 0, area: 0, compound: '', location: '', images: [], hasPhoto: false, finishing: undefined, furnishing: undefined, amenities: [] }),
      { medians },
    );
    expect(bare.score).toBeNull();
    expect(bare.coverage).toBeLessThan(MIN_MEASURED_WEIGHT / 100);
    expect(bare.unmeasured).toEqual(expect.arrayContaining(['value', 'finishing', 'furnishing', 'amenities']));
    expect(bare.flags).toEqual(expect.arrayContaining(['no_price', 'no_photo']));
    expect(scoreCell(bare)).toContain('no score');
  });

  it('rescales the score over the weight that was measured, and reports the coverage', () => {
    // No finishing, no furnishing, no amenities: 40 value + 20 location + 5
    // recency = 65 of the weight, so the number is out of 65 rescaled to 100.
    const partial = scoreUnit(u({ id: 'a', finishing: undefined, furnishing: undefined, amenities: [] }), { medians });
    expect(partial.coverage).toBeCloseTo(0.65, 5);
    expect(partial.score).not.toBeNull();
    expect(partial.unmeasured).toEqual(['finishing', 'furnishing', 'amenities']);
    expect(scoreCell(partial)).toContain('65% of weight');
  });

  it('scores a fully measured unit over the whole hundred', () => {
    const full = scoreUnit(u({ id: 'a' }), { medians });
    expect(full.coverage).toBe(1);
    // 20 value + 10 location + 10.5 finishing + 10 furnishing + 6 amenities + recency
    expect(full.score).toBeGreaterThan(50);
    expect(full.score).toBeLessThan(70);
  });

  it('holds a unit with neither price nor area below every unit whose value we know', () => {
    const priced = scoreUnit(u({ id: 'priced', price: 5_000_000 }), { medians });
    const unpriced = scoreUnit(
      u({ id: 'unpriced', price: 0, area: 0, images: Array.from({ length: 12 }, (_, i) => `https://x.example.com/${i}.jpg`) }),
      { medians },
    );
    expect(unpriced.unrankable).toBe(true);
    expect(priced.unrankable).toBe(false);
    expect(compareByScore({ unit: u({ id: 'x', price: 0, area: 0 }), score: unpriced }, { unit: u({ id: 'y' }), score: priced })).toBe(1);
  });
});

describe('compareByScore', () => {
  it('orders a unit with no score after every scored unit, never as a zero', () => {
    const scored = scoreUnit(u({ id: 'a' }), { medians });
    // Rankable (it has a price) but too thinly measured: no benchmark for its
    // compound, and no finishing, furnishing or amenities to score instead.
    const none = scoreUnit(
      u({ id: 'b', compound: 'Nowhere', location: 'Nowhere', finishing: undefined, furnishing: undefined, amenities: [] }),
      { medians },
    );
    expect(none.score).toBeNull();
    expect(none.unrankable).toBe(false);
    expect(compareByScore({ unit: u({ id: 'b' }), score: none }, { unit: u({ id: 'a' }), score: scored })).toBe(1);
    expect(compareByScore({ unit: u({ id: 'a' }), score: scored }, { unit: u({ id: 'b' }), score: none })).toBe(-1);
  });

  it('breaks a tie on id so a rebuild does not reshuffle the list', () => {
    const a = scoreUnit(u({ id: 'aaa' }), { medians });
    const b = scoreUnit(u({ id: 'bbb' }), { medians });
    expect(compareByScore({ unit: u({ id: 'aaa' }), score: a }, { unit: u({ id: 'bbb' }), score: b })).toBeLessThan(0);
  });
});

describe('compoundMedians', () => {
  it('treats the three spellings of one place as one label', () => {
    const set = [
      ...['a', 'b', 'c', 'd', 'e'].map((id) => u({ id, compound: 'New Cairo', price: 5_000_000, area: 100 })),
      u({ id: 'f', compound: 'new-cairo', price: 5_000_000, area: 100 }),
      u({ id: 'g', compound: 'New Cairo (General)', price: 5_000_000, area: 100 }),
      u({ id: 'h', compound: 'Luxury Villa w/ Garden & Pool for Rent in Mivida', price: 8_000_000, area: 100 }),
    ];
    const m = compoundMedians(set);
    expect(m.get('new cairo|sale')).toBe(50_000);
    // A listing title in the compound column resolves to the place inside it,
    // so the title rows join the same benchmark as the plain ones.
    expect(canonicalCompound('Luxury Villa w/ Garden & Pool for Rent in Mivida')).toBe('mivida');
    expect(canonicalCompound('new-cairo')).toBe('new cairo');
    expect(canonicalCompound('New Cairo (General)')).toBe('new cairo');
    expect(canonicalCompound('Mevida')).toBe('mivida');
  });

  it('refuses to call two rows a benchmark', () => {
    const thin = compoundMedians([u({ id: 'a' }), u({ id: 'b' })]);
    expect(thin.size).toBe(0);
  });

  it('computes a median per compound from priced and measured rows only', () => {
    const set = [
      ...['a', 'b', 'c', 'd', 'e'].map((id) => u({ id, price: 5_000_000, area: 100 })),
      u({ id: 'f', compound: 'Other', price: 0, area: 100 }),
    ];
    const m = compoundMedians(set);
    // Keyed by compound AND deal type: a sale and a rent in the same compound
    // are not the same market, so they never share a median.
    expect(m.get('mivida|sale')).toBe(50_000);
    expect(m.has('other|sale')).toBe(false);
    expect(m.has('mivida|rent')).toBe(false);
  });
});
