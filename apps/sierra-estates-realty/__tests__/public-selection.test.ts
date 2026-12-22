/** @jest-environment node */
import { selectPublicUnits, selectPublicSurface, completeness, missingFields } from '@/lib/inventory/public-selection';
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
  // Enough measured weight for the score to exist at all (2026-12-22): value,
  // location, finishing, furnishing, amenities and recency, in that order of
  // weight. A fixture with only price and area now carries no score.
  finishing: 'Fully Finished',
  furnishing: 'furnished',
  amenities: ['pool', 'gym', 'security'],
  updatedAt: '2026-12-01T00:00:00Z',
  ...over,
} as unknown as InventoryUnit);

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

  it('ranks the rest by the score, and holds an unpriced unmeasured unit last', () => {
    // The ranking is the unit score (owner decision 2026-12-19; six measured
    // components 2026-12-22): value against the compound, location, finishing,
    // furnishing, amenities, look and recency. These fixtures share a compound
    // and a deal type, so the median is theirs. c-many is the cheapest per m²
    // and the best documented, so it leads; a-sparse has neither price nor
    // area, so it is unrankable and goes last whatever else it has.
    const sparse = unit({ id: 'a-sparse', price: 0, area: 0, beds: 0, images: ['https://cdn.example.com/x.jpg'] });
    const priced = Array.from({ length: 5 }, (_, i) => unit({ id: `b${i}`, price: 5_000_000 }));
    const completeMany = unit({ id: 'c-many', price: 4_000_000, images: Array.from({ length: 6 }, (_, i) => `https://cdn.example.com/${i}.jpg`) });
    const older = unit({ id: 'd-old', price: 5_000_000, updatedAt: '2026-01-01T00:00:00Z' });
    const newer = unit({ id: 'e-new', price: 5_000_000, updatedAt: '2026-12-18T00:00:00Z' });
    const result = selectPublicUnits([sparse, older, ...priced, newer, completeMany], 20);
    expect(result.units[result.units.length - 1].id).toBe('a-sparse');
    expect(result.units[0].id).toBe('c-many');
    expect(result.units.slice(0, -1).every((u) => u.id !== 'a-sparse')).toBe(true);
  });

  it('breaks ties on id so the same units are chosen on every run', () => {
    const a = unit({ id: 'aaa' });
    const b = unit({ id: 'bbb' });
    const first = selectPublicUnits([b, a], 1).units.map((u) => u.id);
    const second = selectPublicUnits([a, b], 1).units.map((u) => u.id);
    expect(first).toEqual(second);
    expect(first).toHaveLength(1);
  });
});

describe('selectPublicSurface', () => {
  it('carries every photographed unit, not just the curated hundred', () => {
    // The site carries the whole available-with-photos surface (owner decision
    // 2026-12-18 3:41pm). The 4:35pm ranking decides what the map shows first;
    // it does not decide which units are allowed a page.
    const rest = Array.from({ length: 250 }, (_, i) => unit({ id: `r${String(i).padStart(3, '0')}` }));
    const surface = selectPublicSurface(rest);
    expect(surface.units).toHaveLength(250);
    expect(surface.curatedIds.size).toBe(100);
    expect(surface.leftOut).toBe(150);
    // Every curated unit is on the surface, so the map can never pin a unit the
    // catalogue does not carry.
    for (const id of surface.curatedIds) {
      expect(surface.units.some((u) => u.id === id)).toBe(true);
    }
  });

  it('keeps the owner tier whole and first, and still never surfaces an unphotographed unit', () => {
    const owners = Array.from({ length: 3 }, (_, i) => unit({ id: `own${i}`, segment: 'owners_buy' }));
    const rest = Array.from({ length: 120 }, (_, i) => unit({ id: `r${String(i).padStart(3, '0')}` }));
    const noPhoto = unit({ id: 'nophoto', hasPhoto: false, images: [] });
    const surface = selectPublicSurface([...rest, ...owners, noPhoto]);
    expect(surface.units).toHaveLength(123);
    expect(surface.units.slice(0, 3).every((u) => u.segment === 'owners_buy')).toBe(true);
    expect(surface.units.some((u) => u.id === 'nophoto')).toBe(false);
    expect(surface.curatedIds.has('nophoto')).toBe(false);
    expect(surface.curatedIds.size).toBe(103);
  });
});

describe('unusable codes', () => {
  it('never surfaces a unit whose code cannot be a URL or is a placeholder', () => {
    // Owner report 2026-12-22: the sitemap listed 22 pages that answered 404 —
    // codes with a space, a plus or a dollar — and six placeholder UNIT-WA-*
    // pages that should never have existed. The rule is the surface's, not the
    // sitemap's, so the payload and the count lose them too.
    const good = unit({ id: 'ok', code: 'MV-101' });
    const spaced = unit({ id: 'sp', code: 'Miv R 1 ' });
    const plus = unit({ id: 'pl', code: 'MI-S-4F-38M+G+P' });
    const dollar = unit({ id: 'dl', code: 'OR2-5R-2M$' });
    const placeholder = unit({ id: 'ph', code: 'UNIT-WA-009' });
    const surface = selectPublicSurface([good, spaced, plus, dollar, placeholder]);
    expect(surface.units.map((u) => u.id)).toEqual(['ok']);
    expect(surface.curatedIds.size).toBe(1);
  });
});

describe('staff moderation', () => {
  it('never surfaces a unit a person switched off for clients', () => {
    // publish_to_client was stored, granted to the anon role, and read by no
    // public surface: three live pages served rows a person had switched off.
    const on = unit({ id: 'on', publishToClient: true });
    const off = unit({ id: 'off', publishToClient: false });
    const absent = unit({ id: 'absent' });
    const surface = selectPublicSurface([on, off, absent]);
    expect(surface.units.map((u) => u.id).sort()).toEqual(['absent', 'on']);
    expect(surface.curatedIds.has('off')).toBe(false);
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
