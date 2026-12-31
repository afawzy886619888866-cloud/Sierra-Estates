/**
 * PAGING A FILTERED LIST.
 *
 * Two things break a pager: a page that drops the filters it was reached
 * through, and a page number past the end that renders an empty grid. Both are
 * decided here, in the arithmetic and the URL, so the page component only has
 * to draw what it is given.
 */
import { DEFAULT_SHOW, filtersToQuery, pageWindow, type PropertyFilters } from '@/lib/inventory/properties-contract';
import { parsePropertyFilters } from '@/lib/server/properties-query';

const base: PropertyFilters = {
  mode: 'all',
  priceMin: null,
  priceMax: null,
  beds: null,
  areaMin: null,
  areaMax: null,
  compound: null,
  type: null,
  finishing: null,
  furnished: null,
  photosOnly: false,
  sort: 'newest',
  show: DEFAULT_SHOW,
  page: 1,
};

describe('pageWindow', () => {
  it('draws 24 units a page from a 139-unit catalogue', () => {
    expect(pageWindow(139, DEFAULT_SHOW, 1)).toEqual({ page: 1, pageCount: 6, offset: 0, perPage: 24 });
    expect(pageWindow(139, DEFAULT_SHOW, 2)).toEqual({ page: 2, pageCount: 6, offset: 24, perPage: 24 });
    expect(pageWindow(139, DEFAULT_SHOW, 6)).toEqual({ page: 6, pageCount: 6, offset: 120, perPage: 24 });
  });

  it('clamps a page past the end to the last page instead of an empty grid', () => {
    expect(pageWindow(139, DEFAULT_SHOW, 40).page).toBe(6);
    expect(pageWindow(139, DEFAULT_SHOW, 40).offset).toBe(120);
    expect(pageWindow(139, DEFAULT_SHOW, 0).page).toBe(1);
    expect(pageWindow(139, DEFAULT_SHOW, -3).page).toBe(1);
  });

  it('treats an empty result as one page, so the pager never divides by zero', () => {
    expect(pageWindow(0, DEFAULT_SHOW, 4)).toEqual({ page: 1, pageCount: 1, offset: 0, perPage: 24 });
  });

  it('counts the last page from the remainder, not the page size', () => {
    expect(pageWindow(140, DEFAULT_SHOW, 6).offset).toBe(120);
    expect(pageWindow(141, DEFAULT_SHOW, 6).pageCount).toBe(6);
    expect(pageWindow(145, DEFAULT_SHOW, 6).pageCount).toBe(7);
  });
});

describe('the URL keeps the filters when it turns a page', () => {
  const filtered: PropertyFilters = { ...base, compound: 'Mivida', priceMax: 8000000, beds: 3 };

  it('page 2 of a filtered list carries the filter and the page', () => {
    const q = new URLSearchParams(filtersToQuery({ ...filtered, page: 2 }));
    expect(q.get('page')).toBe('2');
    expect(q.get('compound')).toBe('Mivida');
    expect(q.get('priceMax')).toBe('8000000');
    expect(q.get('beds')).toBe('3');
  });

  it('page 1 is the default and stays out of the URL', () => {
    const q = new URLSearchParams(filtersToQuery({ ...filtered, page: 1 }));
    expect(q.get('page')).toBeNull();
    expect(q.get('compound')).toBe('Mivida');
  });

  it('round-trips: a link a visitor sends opens on the same page and filter', () => {
    const q = filtersToQuery({ ...filtered, page: 3 });
    const back = parsePropertyFilters(Object.fromEntries(new URLSearchParams(q)));
    expect(back.page).toBe(3);
    expect(back.compound).toBe('Mivida');
    expect(back.priceMax).toBe(8000000);
    expect(back.beds).toBe(3);
  });

  it('reads a missing or nonsense page as page 1', () => {
    expect(parsePropertyFilters({}).page).toBe(1);
    expect(parsePropertyFilters({ page: 'abc' }).page).toBe(1);
    expect(parsePropertyFilters({ page: '0' }).page).toBe(1);
    expect(parsePropertyFilters({ page: '2' }).page).toBe(2);
  });
});
