/**
 * Tests: area resolution for the research sweep (lib/server/research/area-resolver.ts).
 *
 * Context: on 2026-12-22 the sweep found six units on two live owner-units pages
 * and gate 3 dropped all six with `area_not_a_known_compound_or_area`, because
 * the gate compared the model's whole address string against the compounds
 * table. The strings below are the six, copied from the run.
 *
 * What must hold: a full address resolves to a place we hold; the compound wins
 * over the district when both are named; a compound we do not hold falls back to
 * the district instead of inventing a place; a place we do not cover resolves to
 * nothing so the gate can still refuse it; and the gate accepts what the
 * resolver returns.
 */
import {
  addressParts,
  buildAreaIndex,
  normalizePlace,
  resolveArea,
} from '../lib/server/research/area-resolver';
import { applyGates } from '../lib/server/research/core';

/** The places a run can name: the ladder's own areas plus a few compounds. */
const KNOWN = [
  'التجمع الخامس',
  'القاهرة الجديدة',
  'التجمع الثالث',
  'مدينتي',
  'الشيخ زايد',
  'Palm Hills New Cairo',
  'Lake View Residence',
  'Taj City',
  'El Rehab City',
  'Al Andalus (New Cairo)',
  'Cairo Festival City',
  'First Settlement / North Axis',
  'South Academy (New Cairo)',
];
const index = buildAreaIndex(KNOWN);

/** The six area strings the 22 Dec run produced, verbatim. */
const RUN_STRINGS = [
  'التجمع الخامس, مدينة القاهرة الجديدة, القاهرة',
  'البنفسج, التجمع الاول, مدينة القاهرة الجديدة, القاهرة',
  'مدينة القاهرة الجديدة',
  'التجمع الخامس, مدينة القاهرة الجديدة, القاهرة',
  'التجمع الاول, مدينة القاهرة الجديدة, القاهرة',
  'التجمع الخامس, مدينة القاهرة الجديدة, القاهرة',
];

describe('resolveArea', () => {
  it('places every address string from the run that gate 3 used to drop', () => {
    for (const raw of RUN_STRINGS) {
      const match = resolveArea(raw, index);
      // Jest's expect takes one argument, so the address is carried in the
      // failure itself rather than as a message argument (which only Vitest
      // accepts). A failing line names the string that did not resolve.
      if (match === null) throw new Error(`no place resolved for: ${raw}`);
      expect(KNOWN).toContain(match.canonical);
    }
  });

  it('prefers the compound over the district when the address names both', () => {
    const match = resolveArea('بالم هيلز قطامية اكستينشن, التجمع الخامس, مدينة القاهرة الجديدة, القاهرة', index);
    expect(match?.canonical).toBe('Palm Hills New Cairo');
    expect(match?.via).toBe('alias');
  });

  it('falls back to the district when the compound is not one we hold', () => {
    const match = resolveArea('لينيا, الباتيو اورو, التجمع الخامس, مدينة القاهرة الجديدة, القاهرة', index);
    expect(match?.canonical).toBe('التجمع الخامس');
  });

  it('reads an address written with the article and with alef variants', () => {
    expect(resolveArea('لايك فيو ريزيدنس, التجمع الخامس', index)?.canonical).toBe('Lake View Residence');
    expect(resolveArea('مدينة الرحاب المرحلة الثامنة, الرحاب, مدينة القاهرة الجديدة', index)?.canonical).toBe('El Rehab City');
    expect(resolveArea('الأندلس 2, حى الاندلس, مدينة القاهرة الجديدة', index)?.canonical).toBe('Al Andalus (New Cairo)');
  });

  it('returns null for a place we do not cover, so the gate can still refuse it', () => {
    expect(resolveArea('الإسكندرية, مصر', index)).toBeNull();
    expect(resolveArea('الساحل الشمالي, مطروح', index)).toBeNull();
    expect(resolveArea('مدينة نصر, القاهرة', index)).toBeNull();
  });

  it('splits an address on both comma forms', () => {
    expect(addressParts('أ, ب، ج')).toEqual(['أ', 'ب', 'ج']);
  });

  it('normalises alef, ya and ta marbuta to one form', () => {
    expect(normalizePlace('القاهرة الجديدة')).toBe(normalizePlace('القاهره الجديده'));
    expect(normalizePlace('أكتوبر')).toBe(normalizePlace('اكتوبر'));
  });
});

describe('gate 3 with a resolver', () => {
  const base = {
    title: 'شقة للبيع من المالك',
    area: 'التجمع الخامس, مدينة القاهرة الجديدة, القاهرة',
    compound: 'بالم هيلز قطامية اكستينشن',
    price_egp: 36000000,
    size_m2: 274,
    source_url: 'https://www.propertyfinder.eg/ar/ltp/apartments-for-sale-in-the-5th-settlement-from-owner',
    evidence_line: '36,000,000 جنيه',
    owner_lane: 'listings-growth',
    action: 'Verify and add to the book.',
  };
  const context = {
    fetched: new Set(['https://www.propertyfinder.eg/ar/ltp/apartments-for-sale-in-the-5th-settlement-from-owner']),
    seen: new Set<string>(),
    book: new Set<string>(),
    knownAreas: new Set(KNOWN),
    resolveArea: (raw: string) => resolveArea(raw, index)?.canonical ?? null,
  };

  it('accepts a unit whose area is a full address', () => {
    expect(applyGates(base, context).ok).toBe(true);
  });

  it('still refuses a unit whose area is a place we do not hold', () => {
    const far = { ...base, area: 'الإسكندرية, مصر' };
    const result = applyGates(far, context);
    expect(result.ok).toBe(false);
    expect(result.reason).toBe('area_not_a_known_compound_or_area');
  });

  it('keeps the old exact behaviour when no resolver is supplied', () => {
    const exactOnly = {
      fetched: context.fetched,
      seen: context.seen,
      book: context.book,
      knownAreas: context.knownAreas,
    };
    const result = applyGates(base, exactOnly);
    expect(result.ok).toBe(false);
    expect(result.reason).toBe('area_not_a_known_compound_or_area');
  });
});
