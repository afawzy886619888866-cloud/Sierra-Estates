/**
 * /api/compounds answers with rows that exist, or says it cannot read them.
 *
 * The failure this pins (2026-12-20): when the database was unreachable the
 * route served `lib/seed.ts` instead — 7,016 lines of invented compounds,
 * listings and agents — so an outage was indistinguishable from a full
 * catalogue. The fallback is gone; these tests hold the new behaviour:
 *   - a database error is a 503 with a reason a person can read,
 *   - an empty table is an empty list,
 *   - a row is enriched only from what the row and the GIS layer actually say.
 */
jest.mock('next/server', () => ({
  NextResponse: {
    json: (
      body: unknown,
      init?: { status?: number; headers?: Record<string, string> },
    ) => ({ status: init?.status ?? 200, body, headers: init?.headers ?? {} }),
  },
}));

const listRecords = jest.fn();
jest.mock('@sierra-estates/db', () => ({
  listRecords: (...args: unknown[]) => listRecords(...args),
}));

import { GET } from '../app/(en)/api/compounds/route';
import sample from './fixtures/compounds.sample.json';

type RouteResponse = { status: number; body: any; headers: Record<string, string> };

describe('GET /api/compounds', () => {
  beforeEach(() => {
    listRecords.mockReset();
  });

  it('answers 503 with a readable reason when the database cannot be read', async () => {
    listRecords.mockRejectedValueOnce(new Error('connection refused'));
    const res = (await GET()) as unknown as RouteResponse;

    expect(res.status).toBe(503);
    expect(res.body.error).toBe('compounds_unavailable');
    expect(res.body.message).toContain('outage');
    expect(res.body.message).not.toMatch(/seed/i);
    // Never a stand-in catalogue, and never cached.
    expect(Array.isArray(res.body)).toBe(false);
    expect(res.headers['Cache-Control']).toBe('no-store');
  });

  it('answers an empty list when the table is empty', async () => {
    listRecords.mockResolvedValueOnce([]);
    const res = (await GET()) as unknown as RouteResponse;

    expect(res.status).toBe(200);
    expect(res.body).toEqual([]);
  });

  it('returns the rows it read, most featured and highest score first', async () => {
    listRecords.mockResolvedValueOnce([...sample]);
    const res = (await GET()) as unknown as RouteResponse;

    expect(res.status).toBe(200);
    expect(res.body.map((c: any) => c.id)).toEqual(['c01', 'c99']);
  });

  it('adds only what the GIS layer knows: no invented polygon, yield or price', async () => {
    listRecords.mockResolvedValueOnce([sample[1]]);
    const res = (await GET()) as unknown as RouteResponse;
    const row = res.body[0];

    // Not in the GIS layer: nothing is defaulted in its place.
    expect(row.polygon).toBeUndefined();
    expect(row.rentalYieldRange).toBeUndefined();
    expect(row.borderColor).toBeUndefined();
    expect(row.fillColor).toBeUndefined();
    // The one derived figure comes from the row itself (priceM is EGP/m2 in thousands).
    expect(row.avgPriceSqmEgp).toBe(10000);
    expect(row.centroid).toEqual([30.0, 31.5]);
  });

  it('uses the GIS polygon when the compound is known', async () => {
    listRecords.mockResolvedValueOnce([sample[0]]);
    const res = (await GET()) as unknown as RouteResponse;
    const row = res.body[0];

    expect(Array.isArray(row.polygon)).toBe(true);
    expect(row.polygon.length).toBeGreaterThan(2);
    expect(typeof row.rentalYieldRange).toBe('string');
  });
});
