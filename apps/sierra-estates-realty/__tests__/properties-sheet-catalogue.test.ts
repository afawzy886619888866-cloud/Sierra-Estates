/**
 * /properties carries the WHOLE publish-gated catalogue, not only the
 * photographed part (owner rule, 2026-12-26: "units without a photo are read
 * like the Excel sheet, and when a client is interested in the details we get a
 * photo").
 *
 * What this pins:
 *   - a unit with no photo is in the list, as a row, not dropped;
 *   - the counts separate the two populations honestly (cards vs rows);
 *   - the filters and the paging run over both, because it is one list;
 *   - "with photos only" still means what it says.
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
  },
  {
    id: 'card-2', code: 'SE-CARD-2', compound: 'Mivida', location: 'Mivida',
    mode: 'rent', status: 'available', zone: 'New Cairo', lat: 30, lng: 31,
    propertyType: 'Villa', beds: 5, area: 400, price: 120000,
    priceCurrency: 'EGP', img: 'https://example.test/2.jpg', updatedAt: '2026-12-24T00:00:00.000Z',
  },
];

const sheetRows = [
  { id: 'row-1', code: 'SE-ROW-1', compound: 'Mivida', area: 120, beds: 2, bath: 2, price: 7500000, currency: 'EGP', type: 'Apartment', deal: 'sale', finishing: null, status: 'available', updatedAt: '2026-12-23T00:00:00.000Z' },
  { id: 'row-2', code: 'SE-ROW-2', compound: 'Madinaty', area: 90, beds: 2, bath: 1, price: 60000, currency: 'EGP', type: 'Apartment', deal: 'rent', finishing: null, status: 'available', updatedAt: '2026-12-22T00:00:00.000Z' },
  { id: 'row-3', code: 'SE-ROW-3', compound: 'Madinaty', area: 300, beds: 4, bath: 3, price: 0, currency: 'EGP', type: 'Villa', deal: 'sale', finishing: null, status: 'available', updatedAt: '2026-12-21T00:00:00.000Z' },
];

jest.mock('@/lib/server/inventory-snapshot', () => ({
  readSnapshotJson: jest.fn(async () => ({ generatedAt: '2026-12-25T00:00:00.000Z', units: snapshotUnits })),
  readSheetJson: jest.fn(async () => ({ generatedAt: '2026-12-25T00:00:00.000Z', count: sheetRows.length, rows: sheetRows })),
}));

import { parsePropertyFilters, queryProperties } from '@/lib/server/properties-query';

describe('/properties catalogue', () => {
  it('carries the photo-less units as rows beside the photographed cards', async () => {
    const result = await queryProperties(parsePropertyFilters({}));
    expect(result.ok).toBe(true);
    expect(result.total).toBe(5);
    expect(result.catalogue).toBe(5);
    expect(result.catalogueWithPhotos).toBe(2);
    expect(result.catalogueWithoutPhoto).toBe(3);
    expect(result.sheetRead).toBe(true);
    const row = result.units.find((u) => u.code === 'SE-ROW-1');
    expect(row).toBeDefined();
    expect(row?.img).toBeUndefined();
    expect(row?.price).toBe(7500000);
  });

  it('keeps "with photos only" meaning exactly that', async () => {
    const result = await queryProperties(parsePropertyFilters({ photos: '1' }));
    expect(result.total).toBe(2);
    expect(result.units.every((u) => Boolean(u.img))).toBe(true);
  });

  it('filters and sorts both populations as one list', async () => {
    const byBeds = await queryProperties(parsePropertyFilters({ beds: '2' }));
    expect(byBeds.total).toBe(2);

    const byCompound = await queryProperties(parsePropertyFilters({ compound: 'Madinaty' }));
    expect(byCompound.total).toBe(2);
    expect(byCompound.units.every((u) => u.code?.startsWith('SE-ROW'))).toBe(true);

    const cheapestFirst = await queryProperties(parsePropertyFilters({ sort: 'price-asc' }));
    expect(cheapestFirst.units[0]?.code).toBe('SE-ROW-2');
    expect(cheapestFirst.units[cheapestFirst.units.length - 1]?.code).toBe('SE-ROW-3');
  });

  it('pages on the server, because the catalogue is not 32 units', async () => {
    const result = await queryProperties(parsePropertyFilters({ show: '240' }));
    expect(result.total).toBe(5);
    expect(result.units).toHaveLength(5);
  });
});
