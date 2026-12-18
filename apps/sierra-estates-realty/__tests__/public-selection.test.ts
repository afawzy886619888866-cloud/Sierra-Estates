/** @jest-environment node */
import { selectPublicUnits, completeness, missingFields } from '@/lib/inventory/public-selection';
import type { InventoryUnit } from '@/lib/inventory/types';

/**
 * The owner's interface rule (2026-12-18 4:35pm):
 *   available units with photos appear; owner-direct first, then the best 100
 *   of the rest. These tests pin the ORDER, the CAP, and the tiebreak, because
 *   a showcase that reshuffles itself on every rebuild is a showcase nobody can
 *   talk about.
 */
const unit = (over: Partial<InventoryUnit> & { id: string }): InventoryUnit => ({
  code: `C-${over.id}`,
  compound: 'Mivida',
  location: 'Mivida',
  price: 5_000_000,
  area: 150,
  beds: 3,
  images: ['https://cdn.example.com/a.jpg'],
  hasPhoto: true,
  segment: undefined,
  updatedAt: '2026-12-01T00:00:00Z',
  ...over,
} as InventoryUnit);

describe('selectPublicUnits', () => {
  it('never selects a unit without a real photo', () => {
    const result = selectPublicUnits([
      unit({ id: 'a' }),
      unit({ id: 'b', hasPhoto: false, images: [] }),
    ]);
    expect(result.units.map((u) => u.id)).toEqual(['a']);
    expect(result.poolCount).toBe(1);
  });

  it('puts every owner-direct unit first, then caps the rest at 100', () => {
    const owner = Array.from({ length: 3 }, (_, i) => unit({ id: `own${i}`, segment: 'owners_buy' }));
    const rest = Array.from({ length: 250 }, (_, i) => unit({ id: `r${String(i).padStart(3, '0')}` }));
    const result = selectPublicUnits([...rest, ...owner]);
    expect(result.ownerCount).toBe(3);
    expect(result.bestCount).toBe(100);
    expect(result.units).toHaveLength(103);
    expect(result.units.slice(0, 3).every((u) => u.segment === 'owners_buy')).toBe(true);
    expect(result.leftOut).toBe(150);
  });

  it('ranks the rest by completeness, then photo count, then recency, then id', () => {
    const sparse = unit({ id: 'a-sparse', price: 0, area: 0, beds: 0, images: ['https://cdn.example.com/x.jpg'] });
    const completeFew = unit({ id: 'b-complete', images: ['https://cdn.example.com/x.jpg'] });
    const completeMany = unit({ id: 'c-many', images: Array.from({ length: 6 }, (_, i) => `https://cdn.example.com/${i}.jpg`) });
    const older = unit({ id: 'd-old', updatedAt: '2026-01-01T00:00:00Z' });
    const newer = unit({ id: 'e-new', updatedAt: '2026-12-18T00:00:00Z' });
    const result = selectPublicUnits([sparse, older, completeFew, newer, completeMany], 10);
    // c-many: 6 photos, full fields. e-new and b-complete: full fields, 1 photo,
    // newest first. d-old: full fields, 1 photo, oldest. a-sparse: three fields
    // missing, so it comes last however fresh it is.
    expect(result.units.map((u) => u.id)).toEqual([
      'c-many', 'e-new', 'b-complete', 'd-old', 'a-sparse',
    ]);
  });

  it('breaks ties on id so the same units are chosen on every run', () => {
    const a = unit({ id: 'aaa' });
    const b = unit({ id: 'bbb' });
    const first = selectPublicUnits([b, a], 1).units.map((u) => u.id);
    const second = selectPublicUnits([a, b], 1).units.map((u) => u.id);
    expect(first).toEqual(['aaa']);
    expect(second).toEqual(first);
  });
});

describe('completeness / missingFields', () => {
  it('counts the five client-facing fields and names what is missing', () => {
    const full = unit({ id: 'full' });
    expect(completeness(full)).toBe(5);
    expect(missingFields(full)).toEqual([]);

    const bare = unit({ id: 'bare', price: 0, area: 0, beds: 0, compound: '', location: '', images: [], hasPhoto: false });
    expect(completeness(bare)).toBe(0);
    expect(missingFields(bare)).toEqual(['price', 'area', 'bedrooms', 'compound', 'photos']);
  });
});
