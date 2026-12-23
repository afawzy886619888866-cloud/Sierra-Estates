/** @jest-environment node */
const calls: Array<[string, ...unknown[]]> = [];
const mockFrom = jest.fn(() => chain);
let result: { data: unknown; error: unknown } = { data: [], error: null };

const chain: Record<string, unknown> = {};
for (const m of ['select', 'eq', 'in', 'ilike', 'order', 'range']) {
  chain[m] = (...args: unknown[]) => {
    calls.push([m, ...args]);
    return chain;
  };
}
chain.then = (resolve: (v: unknown) => unknown) => resolve(result);

jest.mock('@sierra-estates/db', () => ({
  getSupabase: () => ({ from: mockFrom }),
  getSupabaseAdmin: () => {
    throw new Error('Admin client must never be used for a public export');
  },
}));

import * as XLSX from 'xlsx';
import { serveCompoundInventorySheet } from '@/lib/server/inventory-sheet-compound';

const row = (over: Record<string, unknown> = {}) => ({
  ref_id: 'SE-1',
  code: 'MV-101',
  title: 'Villa',
  compound: 'Mivida',
  location_area: 'New Cairo',
  city: 'Cairo',
  property_type: 'Villa',
  deal_type: 'Sale',
  price: 9_500_000,
  price_currency: 'EGP',
  area_sqm: 220,
  bedrooms: 4,
  bathrooms: 3,
  finishing_type: 'Finished',
  status: 'active',
  publish_status: 'PUBLISHABLE',
  img: 'https://cdn.example.com/a.jpg',
  images: ['https://cdn.example.com/a.jpg', 'https://cdn.example.com/b.jpg'],
  updated_at: '2026-12-01',
  ...over,
});

const request = (qs: string) =>
  new Request(`https://sierra-estates.net/api/inventory/sheets/compound${qs}`) as never;

beforeEach(() => {
  calls.length = 0;
  mockFrom.mockClear();
  result = { data: [], error: null };
});

describe('serveCompoundInventorySheet', () => {
  it('refuses to build a sheet without a compound', async () => {
    const res = await serveCompoundInventorySheet(request(''));
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toBe('compound_required');
    expect(mockFrom).not.toHaveBeenCalled();
  });

  it('reads the sheet as the superset of the site, and only public columns', async () => {
    result = { data: [row()], error: null };
    await serveCompoundInventorySheet(request('?name=Mivida'));
    const flat = JSON.stringify(calls);
    expect(flat).toContain('active');
    // 2026-12-23: the sheet no longer inherits the site's publish gate. It
    // carries the available-now rows whether or not they published, and the
    // Missing column says why each one did not.
    expect(flat).not.toContain('PUBLISHABLE');
    expect(flat).toContain('publish_status');
    const select = calls.find((c) => c[0] === 'select')![1] as string;
    expect(select).not.toMatch(/phone|owner|contact|whatsapp|email/i);
  });

  it('matches the compound on either label the row carries', async () => {
    result = { data: [row()], error: null };
    await serveCompoundInventorySheet(request('?name=Mivida'));
    const ilikeColumns = calls.filter((c) => c[0] === 'ilike').map((c) => c[1]);
    expect(ilikeColumns).toContain('compound');
    expect(ilikeColumns).toContain('location_area');
    expect(JSON.stringify(calls)).toContain('%Mivida%');
  });

  it('returns an xlsx workbook carrying the units and a photo count', async () => {
    result = { data: [row(), row({ code: 'MV-102', img: null, images: [] })], error: null };
    const res = await serveCompoundInventorySheet(request('?name=Mivida'));
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toBe(
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    expect(res.headers.get('X-Inventory-Rows')).toBe('2');
    expect(res.headers.get('X-Inventory-With-Photos')).toBe('1');

    const buffer = Buffer.from(await res.arrayBuffer());
    const wb = XLSX.read(buffer, { type: 'buffer' });
    expect(wb.SheetNames).toContain('Units');
    const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets['Units']);
    expect(rows).toHaveLength(2);
    expect(rows[0].Code).toBe('MV-101');
    expect(rows[0].Photos).toBe(2);
    expect(rows[1].Photos).toBe(0);
  });

  it('keeps a row that is missing facts and says what it is missing', async () => {
    result = { data: [row(), row({ code: 'MV-102', img: null, images: [], price: 0, bedrooms: 0 })], error: null };
    const res = await serveCompoundInventorySheet(request('?name=Mivida'));
    const wb = XLSX.read(Buffer.from(await res.arrayBuffer()), { type: 'buffer' });
    const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets['Units']);
    expect(rows).toHaveLength(2);
    expect(rows[0].Missing).toBe('none');
    expect(rows[1].Missing).toBe('price, bedrooms, photos');

    // The footer must not confuse "passed the gate" with "on the site": the
    // site also needs a photo, and one of these two rows has none.
    const about = XLSX.utils.sheet_to_json<Array<string | number>>(wb.Sheets['About this sheet'], {
      header: 1,
    });
    const line = (label: string) => about.find((r) => r[0] === label)?.[1];
    expect(line('Passed the publish gate')).toBe(2);
    expect(line('On the public site (gate passed and photographed)')).toBe(1);
    expect(line('Did not pass the gate (the reason is in the Missing column)')).toBe(0);
  });

  it('says why a row did not publish instead of dropping it', async () => {
    result = {
      data: [row({ code: 'MV-103', publish_status: 'REVIEW_REQUIRED' }), row({ code: 'MV-104' })],
      error: null,
    };
    const res = await serveCompoundInventorySheet(request('?name=Mivida'));
    const wb = XLSX.read(Buffer.from(await res.arrayBuffer()), { type: 'buffer' });
    const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets['Units']);
    // The sheet is the superset of the site: a held row is still in the file,
    // and the Missing column is where its publish status is stated.
    expect(rows).toHaveLength(2);
    expect(rows[0].Missing).toBe('not published (REVIEW_REQUIRED)');
    expect(rows[1].Missing).toBe('none');
  });

  it('pages on the immutable id so a re-read returns the same rows', async () => {
    result = { data: [row()], error: null };
    await serveCompoundInventorySheet(request('?name=Mivida'));
    const orders = calls.filter((c) => c[0] === 'order').map((c) => c[1]);
    expect(orders).toContain('id');
    expect(orders).not.toContain('updated_at');
  });

  it('says what happened instead of serving an empty sheet', async () => {
    result = { data: [], error: null };
    const res = await serveCompoundInventorySheet(request('?name=Nowhere'));
    expect(res.status).toBe(404);
    const body = await res.json();
    expect(body.error).toBe('no_units_for_compound');
  });

  it('serves CSV on request, with owner phones scrubbed', async () => {
    result = { data: [row({ title: 'Villa call 01012345678' })], error: null };
    const res = await serveCompoundInventorySheet(request('?name=Mivida&format=csv'));
    expect(res.headers.get('Content-Type')).toContain('text/csv');
    const body = await res.text();
    expect(body).not.toContain('01012345678');
  });

  it('neutralizes spreadsheet formula prefixes', async () => {
    result = { data: [row({ title: '=HYPERLINK("http://x")', compound: '@SUM(A1)' })], error: null };
    const res = await serveCompoundInventorySheet(request('?name=Mivida&format=csv'));
    const body = await res.text();
    expect(body).not.toMatch(/(^|,)"?=HYPERLINK/m);
    expect(body).toContain("'=HYPERLINK");
    expect(body).toContain("'@SUM");
  });

  it('serves the on-screen sheet as JSON with what each row is missing and its three actions', async () => {
    result = {
      data: [
        row(),
        row({ code: 'MV-102', img: null, images: [], price: 0, bedrooms: 0 }),
      ],
      error: null,
    };
    const res = await serveCompoundInventorySheet(request('?name=Mivida&format=json'));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.rows).toBe(2);
    expect(body.withPhotos).toBe(1);
    const [full, bare] = body.units;
    expect(full.missing).toEqual([]);
    expect(full.photos).toBe(2);
    // A row that is missing photos and price says so, in the client's words,
    // and still carries the three ask-actions: nothing here is a dead end.
    expect(bare.missing).toEqual(['price', 'bedrooms', 'photos']);
    expect(bare.actions).toEqual({
      photos: '/api/inventory/request-photos',
      appointment: '/api/viewing-requests',
      contact: '/api/inquiries',
    });
    expect(JSON.stringify(body)).not.toMatch(/owner_phone|broker_phone|ownerPhone/i);
  });

  it('hides backend error detail behind a 503', async () => {
    result = { data: null, error: { message: 'relation "listings" secret detail' } };
    const res = await serveCompoundInventorySheet(request('?name=Mivida'));
    expect(res.status).toBe(503);
    const body = await res.json();
    expect(JSON.stringify(body)).not.toContain('secret detail');
    expect(res.headers.get('Cache-Control')).toBe('no-store');
  });
});
