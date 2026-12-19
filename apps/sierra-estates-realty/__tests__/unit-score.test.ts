/** @jest-environment node */
import { scoreUnit, compoundMedians, canonicalCompound, scoreCell, SCORE_WEIGHTS } from '@/lib/inventory/unit-score';
import type { InventoryUnit } from '@/lib/inventory/types';

/**
 * The unit score (owner decision 2026-12-19). These tests pin the six parts,
 * the flags for what is missing, and the one guard: a unit with neither price
 * nor area is unrankable however fresh or well-sourced it is.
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
    updatedAt: new Date().toISOString(),
    ...over,
  } as InventoryUnit);

// A compound whose median is exactly 50,000/m²: five rows at that price.
const peer = (i: number) => u({ id: `p${i}` });
const medians = compoundMedians([peer(0), peer(1), peer(2), peer(3), peer(4)]);

describe('scoreUnit', () => {
  it('gives full value points at 20% under the compound median, half at the median, none at 20% over', () => {
    const under = scoreUnit(u({ id: 'a', price: 4_000_000, area: 100 }), { medians });
    const at = scoreUnit(u({ id: 'b', price: 5_000_000, area: 100 }), { medians });
    const over = scoreUnit(u({ id: 'c', price: 6_000_000, area: 100 }), { medians });
    expect(under.breakdown.value).toBe(SCORE_WEIGHTS.value);
    expect(at.breakdown.value).toBe(15);
    expect(over.breakdown.value).toBe(0);
  });

  it('scores photos in the tiers it states', () => {
    expect(scoreUnit(u({ id: 'a', images: [], img: null, hasPhoto: false }), { medians }).breakdown.photos).toBe(0);
    expect(scoreUnit(u({ id: 'b', images: ['https://cdn.example.com/1.jpg'] }), { medians }).breakdown.photos).toBe(8);
    expect(scoreUnit(u({ id: 'c', images: Array.from({ length: 5 }, (_, i) => `https://x.example.com/${i}.jpg`) }), { medians }).breakdown.photos).toBe(12);
    expect(scoreUnit(u({ id: 'd', images: Array.from({ length: 12 }, (_, i) => `https://x.example.com/${i}.jpg`) }), { medians }).breakdown.photos).toBe(15);
  });

  it('decays freshness and flags a stale unit', () => {
    const fresh = scoreUnit(u({ id: 'a' }), { medians });
    const month = new Date(Date.now() - 30 * 86_400_000).toISOString();
    const older = scoreUnit(u({ id: 'b', updatedAt: month }), { medians });
    const ancient = scoreUnit(u({ id: 'c', updatedAt: '2020-01-01T00:00:00Z' }), { medians });
    expect(fresh.breakdown.freshness).toBe(10);
    expect(older.breakdown.freshness).toBeGreaterThan(0);
    expect(older.breakdown.freshness).toBeLessThan(10);
    expect(ancient.breakdown.freshness).toBe(0);
    expect(ancient.flags).toContain('stale');
  });

  it('scores source the way the owner ranked it', () => {
    expect(scoreUnit(u({ id: 'a', segment: 'owners_buy' } as never), { medians }).breakdown.source).toBe(10);
    expect(
      scoreUnit(u({ id: 'b', segment: 'owners_buy', sourceChannel: 'whatsapp_owner' } as never), { medians }).breakdown.source,
    ).toBe(8);
    expect(scoreUnit(u({ id: 'c', segment: 'broker_rent' } as never), { medians }).breakdown.source).toBe(3);
    expect(
      scoreUnit(u({ id: 'd', segment: 'broker_buy', sourceChannel: 'property_finder' } as never), { medians }).breakdown.source,
    ).toBe(1);
    const unknown = scoreUnit(u({ id: 'e' }), { medians });
    expect(unknown.breakdown.source).toBe(0);
    expect(unknown.flags).toContain('unknown_source');
  });

  it('says "no demand recorded" instead of inventing demand', () => {
    const none = scoreUnit(u({ id: 'a' }), { medians });
    expect(none.breakdown.demand).toBe(0);
    expect(none.flags).toContain('no_demand_recorded');

    const some = scoreUnit(u({ id: 'b' }), { medians, demand: { matchesSaved: 2, viewings: 1 } });
    const lots = scoreUnit(u({ id: 'c' }), { medians, demand: { matchesSaved: 4, matchesViewed: 4, viewings: 4, interactions: 6 } });
    expect(some.breakdown.demand).toBeGreaterThan(0);
    expect(lots.breakdown.demand).toBeGreaterThan(some.breakdown.demand);
    expect(lots.breakdown.demand).toBeLessThanOrEqual(SCORE_WEIGHTS.demand);
  });

  it('names every missing input and still produces a score', () => {
    const bare = scoreUnit(u({ id: 'a', price: 0, area: 0, beds: 0, compound: '', location: '', images: [], hasPhoto: false }), { medians });
    expect(bare.flags).toEqual(
      expect.arrayContaining(['no_price', 'no_area', 'no_compound', 'no_photo', 'unknown_source', 'no_demand_recorded']),
    );
    expect(bare.score).toBeGreaterThanOrEqual(0);
    expect(bare.unrankable).toBe(true);
  });

  it('does not let an unpriced unit outrank a priced one on freshness and source alone', () => {
    const priced = scoreUnit(u({ id: 'priced', segment: 'broker_rent', price: 5_000_000 } as never), { medians });
    const unpriced = scoreUnit(
      u({ id: 'unpriced', segment: 'owners_buy', price: 0, area: 0, images: Array.from({ length: 12 }, (_, i) => `https://x.example.com/${i}.jpg`) } as never),
      { medians },
    );
    expect(unpriced.unrankable).toBe(true);
    expect(priced.unrankable).toBe(false);
  });

  it('writes one line for the sheet with the parts and the flags', () => {
    const r = scoreUnit(u({ id: 'a' }), { medians });
    const cell = scoreCell(r);
    expect(cell).toContain(String(r.score));
    expect(cell).toContain('value');
    expect(cell).toContain('no_demand_recorded');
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
