/**
 * THE PUBLIC CATALOGUE IS THE PHOTOGRAPHED, PUBLISH-GATED LIST (owner ruling,
 * 2026-12-31).
 *
 * This file used to pin the opposite contract: that a unit with no photo is
 * carried on /properties as a "sheet row" beside the cards, and that the
 * filters and paging run over both populations as one list. That shipped the
 * 8,209 photo-less units - code, compound, beds, price - onto the public luxury
 * site, which the owner has now ruled must never happen.
 *
 * So these are the new rules, stated as tests rather than deleted, because a
 * rule nobody asserts is a rule that comes back:
 *   1. the list a visitor is counted and paged over is the photographed,
 *      publish-gated catalogue and nothing else;
 *   2. the sheet export never reaches it, and the query must not even read it;
 *   3. the number the page prints can never exceed the catalogue it draws;
 *   4. paging and "with photos only" operate on that one list.
 *
 * The catalogue read is mocked: these are the query's rules, not Supabase's.
 */
jest.mock('@sierra-estates/db', () => ({
  getSupabase: () => {
    throw new Error('this test reads the snapshot, not the database');
  },
}));

const snapshotUnits = [
  {
    id: 'card-1', code: 'SE-CARD-1', compound: 'Mivida', location: 'Mivida',
    mode: 'sale', status: 'available', zone: 'New Cairo', lat: 30, lng: 31,
    propertyType: 'Apartment', beds: 3, area: 140, price: 9000000,
    priceCurrency: 'EGP', img: 'https://example.test/1.jpg', updatedAt: '2026-12-25T00:00:00.000Z',
    publishToClient: true,
  },
  {
    id: 'card-2', code: 'SE-CARD-2', compound: 'Mivida', location: 'Mivida',
    mode: 'rent', status: 'available', zone: 'New Cairo', lat: 30, lng: 31,
    propertyType: 'Villa', beds: 5, area: 400, price: 120000,
    priceCurrency: 'EGP', img: 'https://example.test/2.jpg', updatedAt: '2026-12-24T00:00:00.000Z',
    publishToClient: true,
  },
  {
    // In the snapshot, publish-gated, and without a photo: the surface that
    // must not be drawn, counted or paged through on the public page.
    id: 'nophoto-1', code: 'SE-NOPHOTO-1', compound: 'Madinaty', location: 'Madinaty',
    mode: 'sale', status: 'available', zone: 'New Cairo', lat: 30, lng: 31,
    propertyType: 'Apartment', beds: 2, area: 120, price: 7500000,
    priceCurrency: 'EGP', updatedAt: '2026-12-23T00:00:00.000Z', publishToClient: true,
  },
  {
    // Photographed but withheld from clients: the gate, applied on the same
    // read that feeds the count.
    id: 'held-1', code: 'SE-HELD-1', compound: 'Mivida', location: 'Mivida',
    mode: 'sale', status: 'available', zone: 'New Cairo', lat: 30, lng: 31,
    propertyType: 'Apartment', beds: 2, area: 110, price: 6000000,
    priceCurrency: 'EGP', img: 'https://example.test/3.jpg', updatedAt: '2026-12-22T00:00:00.000Z',
    publishToClient: false,
  },
];

const sheetRows = [
  { id: 'row-1', code: 'SE-ROW-1', compound: 'Mivida', area: 120, beds: 2, bath: 2, price: 7500000, currency: 'EGP', type: 'Apartment', deal: 'sale', finishing: null, status: 'available', updatedAt: '2026-12-23T00:00:00.000Z' },
  { id: 'row-2', code: 'SE-ROW-2', compound: 'Madinaty', area: 90, beds: 2, bath: 1, price: 60000, currency: 'EGP', type: 'Apartment', deal: 'rent', finishing: null, status: 'available', updatedAt: '2026-12-22T00:00:00.000Z' },
  { id: 'row-3', code: 'SE-ROW-3', compound: 'Madinaty', area: 300, beds: 4, bath: 3, price: 0, currency: 'EGP', type: 'Villa', deal: 'sale', finishing: null, status: 'available', updatedAt: '2026-12-21T00:00:00.000Z' },
];

const readSheetJson = jest.fn(async () => ({
  generatedAt: '2026-12-25T00:00:00.000Z',
  count: sheetRows.length,
  rows: sheetRows,
}));

jest.mock('@/lib/server/inventory-snapshot', () => ({
  readSnapshotJson: jest.fn(async () => ({ generatedAt: '2026-12-25T00:00:00.000Z', units: snapshotUnits })),
  readSheetJson: (...args: unknown[]) => readSheetJson(...args),
}));

import { parsePropertyFilters, queryProperties } from '@/lib/server/properties-query';

beforeEach(() => {
  readSheetJson.mockClear();
});

describe('/properties catalogue', () => {
  it('lists only the photographed, publish-gated units', async () => {
    const result = await queryProperties(parsePropertyFilters({}));
    expect(result.ok).toBe(true);
    // Two cards; the photo-less unit and the client-withheld unit are both out.
    expect(result.total).toBe(2);
    expect(result.catalogue).toBe(2);
    expect(result.catalogueWithPhotos).toBe(2);
    expect(result.catalogueWithoutPhoto).toBe(0);
    expect(result.units.map((u) => u.code).sort()).toEqual(['SE-CARD-1', 'SE-CARD-2']);
    expect(result.units.every((u) => Boolean(u.img))).toBe(true);
  });

  it('never reads the sheet export on the public path', async () => {
    await queryProperties(parsePropertyFilters({}));
    // The regression this file exists for: re-adding the sheet merge to the
    // public query puts 8,209 photo-less units back on the site. If this fails,
    // someone has started reading the export again.
    expect(readSheetJson).not.toHaveBeenCalled();
  });

  it('cannot print a count larger than the catalogue it draws', async () => {
    const unfiltered = await queryProperties(parsePropertyFilters({}));
    expect(unfiltered.total).toBeLessThanOrEqual(unfiltered.catalogue);

    const filtered = await queryProperties(parsePropertyFilters({ beds: '3' }));
    expect(filtered.total).toBe(1);
    expect(filtered.total).toBeLessThanOrEqual(filtered.catalogue);

    // No sheet row is reachable through any filter, including the ones that
    // used to be satisfied only by sheet rows.
    const madinaty = await queryProperties(parsePropertyFilters({ compound: 'Madinaty' }));
    expect(madinaty.total).toBe(0);
    expect(madinaty.units).toHaveLength(0);
  });

  it('keeps "with photos only" meaning exactly that', async () => {
    const result = await queryProperties(parsePropertyFilters({ photos: '1' }));
    expect(result.total).toBe(2);
    expect(result.units.every((u) => Boolean(u.img))).toBe(true);
  });

  it('filters and sorts one list, and pages it on the server', async () => {
    const byCompound = await queryProperties(parsePropertyFilters({ compound: 'Mivida' }));
    expect(byCompound.total).toBe(2);
    expect(byCompound.units.every((u) => u.code?.startsWith('SE-CARD'))).toBe(true);

    const cheapestFirst = await queryProperties(parsePropertyFilters({ sort: 'price-asc' }));
    expect(cheapestFirst.units[0]?.code).toBe('SE-CARD-2');
    expect(cheapestFirst.units[cheapestFirst.units.length - 1]?.code).toBe('SE-CARD-1');

    const paged = await queryProperties(parsePropertyFilters({ show: '240' }));
    expect(paged.total).toBe(2);
    expect(paged.units).toHaveLength(2);
  });
});
