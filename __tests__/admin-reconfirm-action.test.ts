/**
 * The "Still available" action on an Inventory Command row.
 *
 * WHY THESE TESTS EXIST (2026-12-31). The freshness column (reconfirmed_at), the
 * route that writes it, and the card that prints it were all built; the control
 * that a person would press was not. A native <select> fires no change event when
 * the value it already holds is chosen again, so "this unit is still available"
 * — the one act the feature exists for — had no control at all. The button added
 * to the row is the join.
 *
 * THE ID IS THE POINT. The row is drawn with its human code and the status
 * dropdown posts that code, but the reconfirm route writes by public.listings.id.
 * The payload below is built by the same mapper the API runs, so the id these
 * tests assert on is the one the console actually holds, not one invented here.
 */
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

import { mapListingToSpa } from '../apps/sierra-estates-realty/lib/server/admin-spa-mappers';
import { reconfirmTarget } from '../apps/sierra-estates-realty/lib/admin/reconfirm-target';

const ROOT = path.resolve(__dirname, '..');
const APP = path.join(ROOT, 'apps/sierra-estates-realty');
const VIEW = path.join(APP, 'app/(en)/admin/views/InventoryCommandView.tsx');
const RECONFIRM_ROUTE = path.join(APP, 'app/(en)/api/admin/listings/[id]/reconfirm/route.ts');

/** The live row this was proved against: SE-109688-RESALE in the console. */
const LIVE_ID = '68edf4dc-39be-4b49-9e89-fb8d8314f0ae';

/** A public.listings row as the API reads it (camelCase, area_sqm → area). */
const row = {
  id: LIVE_ID,
  code: 'SE-109688-RESALE',
  compound: 'Mountain View',
  propertyType: 'apartment',
  bedrooms: 3,
  area: 160,
  price: 4_500_000,
  status: 'active',
  images: ['https://example.invalid/unit.jpg'],
  publishToClient: true,
  updatedAt: '2026-12-31T09:00:00.000Z',
};

/** Exactly what /api/admin/listings hands the row component. */
const doc = mapListingToSpa(String(row.id), row);

describe('the row payload the console really holds', () => {
  it('carries the primary key in `id` and the human code in `code`', () => {
    expect(doc.id).toBe(LIVE_ID);
    expect(doc.code).toBe('SE-109688-RESALE');
    expect(doc.code).not.toBe(doc.id);
  });

  it('resolves the confirmation to the primary key, never to the code', () => {
    expect(reconfirmTarget(doc)).toBe(LIVE_ID);
    expect(reconfirmTarget(doc)).not.toBe(doc.code);
  });

  it('refuses a row whose id is the label (the dropdown target), rather than posting it', () => {
    // This is the row shape the status dropdown posts by, and the shape a copied
    // `id` would produce if the two were ever confused again.
    const labelOnly = { ...doc, id: doc.code };
    expect(reconfirmTarget(labelOnly)).toBeNull();
  });

  it('refuses a missing, blank or non-uuid id', () => {
    expect(reconfirmTarget(null)).toBeNull();
    expect(reconfirmTarget(undefined)).toBeNull();
    expect(reconfirmTarget({})).toBeNull();
    expect(reconfirmTarget({ id: '' })).toBeNull();
    expect(reconfirmTarget({ id: '   ' })).toBeNull();
    expect(reconfirmTarget({ id: 42 })).toBeNull();
    expect(reconfirmTarget({ id: 'SE-109688-RESALE' })).toBeNull();
  });

  it('accepts a uuid in any case and trims it', () => {
    expect(reconfirmTarget({ id: ` ${LIVE_ID.toUpperCase()} ` })).toBe(LIVE_ID.toUpperCase());
  });

  it('a row with no code falls back to its uuid, which is the one case that works today', () => {
    // mapListingToSpa sets `code` to code || referenceNumber || pfReferenceNumber || id.
    // With none of the three, the row's label and its primary key are the same uuid,
    // so the console's code-based target happens to be a valid key. Give that row a
    // code and it stops being true - this test is the record of the exception, not a
    // licence to rely on it.
    const codeless = {
      ...row,
      code: undefined,
      referenceNumber: undefined,
      pfReferenceNumber: undefined,
    };
    const codelessDoc = mapListingToSpa(String(codeless.id), codeless);
    expect(codelessDoc.code).toBe(codeless.id);
    expect(reconfirmTarget(codelessDoc)).toBe(codeless.id);
  });
});

describe('the button on the row', () => {
  const source = fs.readFileSync(VIEW, 'utf8');

  it('posts to the reconfirm route that already exists, by primary key', () => {
    expect(source).toContain('reconfirmTarget');
    expect(source).toContain('/reconfirm`');
    expect(source).toContain('encodeURIComponent(target)');
  });

  it('sends an empty body, so a confirmation needs no note typed', () => {
    const handler = source.slice(source.indexOf('const confirmStillAvailable'));
    expect(handler.slice(0, handler.indexOf('const showNotice'))).toContain('JSON.stringify({})');
  });

  it('never claims success the server did not report', () => {
    const handler = source.slice(source.indexOf('const confirmStillAvailable'));
    const body = handler.slice(0, handler.indexOf('const showNotice'));
    // No optimistic local write, and success is gated on the response.
    expect(body).not.toContain('setAllUnits');
    expect(body).toContain('if (res.ok && data?.ok');
  });

  it('is offered on available rows only', () => {
    expect(source).toContain('status === "available" && confirmTarget');
  });
});

describe('the route the button calls', () => {
  const source = fs.readFileSync(RECONFIRM_ROUTE, 'utf8');

  it('is a POST that requires the manager role', () => {
    expect(source).toContain('export async function POST');
    expect(source).toContain("requireRole(req, 'manager')");
  });

  it('writes by primary key and touches only the confirmation columns', () => {
    expect(source).toContain("updateRecord('listings', id, {");
    expect(source).toContain('reconfirmedAt: now');
    // updated_at is the sync's column and is deliberately not written here.
    expect(source).not.toContain('updatedAt');
  });
});

describe('the status control on the same row', () => {
  const source = fs.readFileSync(VIEW, 'utf8');
  const handler = source.slice(source.indexOf('const applyStatus'), source.indexOf('const showNotice'));
  const bulk = source.slice(source.indexOf('const bulkSetStatus'), source.indexOf('const toggleSelect'));

  it('writes by primary key, through the same helper as the confirm button', () => {
    expect(handler).toContain('reconfirmTarget(row)');
    expect(handler).toContain('encodeURIComponent(target)');
    expect(handler).not.toContain('encodeURIComponent(unitId)');
  });

  it('is called with the row, not with the label it is drawn with', () => {
    expect(source).toContain('applyStatus(u, e.target.value)');
    expect(source).not.toContain('applyStatus(id, e.target.value)');
    expect(bulk).toContain('await applyStatus(row, label)');
  });

  it('stops blaming the database for a write the server refused', () => {
    expect(handler).not.toContain('DB unreachable');
    expect(handler).toContain('The row was put back');
    expect(handler).toContain('${res.status}');
  });

  it('puts the row back when the write fails, so the table stops lying', () => {
    expect(handler).toContain('const putBack');
    expect(handler).toContain('putBack();');
  });
});
