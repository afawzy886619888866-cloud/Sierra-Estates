import { readFileSync } from 'node:fs';
import path from 'node:path';
import {
  EDITABLE_FIELDS,
  GRID_FIELD_KEYS,
  isEditableField,
  validateFieldValue,
  wouldBreakPriceGate,
} from '@/lib/units-grid/fields';
import { judgePriceGate, PRICE_GATE_CEILING_EGP } from '@/lib/units-grid/gate';
import { resolveActor, writableFieldsFor } from '@/lib/server/units-grid/actor';

/**
 * The working grid's contract.
 *
 * These are the rules the page and the API both depend on: which fields may be
 * written, what a value has to look like, and when the database's publish gate
 * will refuse a write. The gate assertions mirror
 * supabase/migrations/20261218_071_publish_price_sanity_gate.sql; if that
 * trigger changes, these tests should change with it.
 */

describe('the editable field set', () => {
  it('is the small, deliberate list — not the whole table', () => {
    expect([...GRID_FIELD_KEYS]).toEqual([
      'price',
      'area_sqm',
      'bedrooms',
      'bathrooms',
      'property_type',
      'deal_type',
      'status',
      'publish_status',
      'price_currency',
    ]);
  });

  it('keeps identity, contact and verification fields out of reach', () => {
    for (const field of ['code', 'reference_code', 'compound', 'developer', 'owner_phone', 'owner_name', 'verified_by', 'verified_at', 'raw_data']) {
      expect(isEditableField(field)).toBe(false);
    }
  });

  it('states why each editable field is editable', () => {
    for (const key of GRID_FIELD_KEYS) {
      expect(EDITABLE_FIELDS[key].why.ar.length).toBeGreaterThan(10);
      expect(EDITABLE_FIELDS[key].why.en.length).toBeGreaterThan(10);
      expect(EDITABLE_FIELDS[key].label.ar.length).toBeGreaterThan(0);
    }
  });

  it('stays in step with the migration that enforces it', () => {
    const sql = readFileSync(
      path.resolve(__dirname, '../../../supabase/migrations/20261218_073_listing_change_log.sql'),
      'utf8',
    );
    const block = sql.slice(sql.indexOf('allowed constant text[] := array['));
    const allowedBlock = block.slice(0, block.indexOf('];'));
    const fields = [...allowedBlock.matchAll(/'([a-z_]+)'/g)].map((match) => match[1]);
    expect(fields.sort()).toEqual([...GRID_FIELD_KEYS].sort());
  });
});

describe('validateFieldValue', () => {
  it('accepts a price the way it is read off a sheet', () => {
    expect(validateFieldValue('price', '4,500,000')).toEqual({ ok: true, value: '4500000' });
    expect(validateFieldValue('price', '٤٥٠٠٠٠٠')).toEqual({ ok: true, value: '4500000' });
    expect(validateFieldValue('price', 4500000)).toEqual({ ok: true, value: '4500000' });
  });

  it('refuses a price that is not a positive number', () => {
    expect(validateFieldValue('price', '').ok).toBe(false);
    expect(validateFieldValue('price', '-1').ok).toBe(false);
    expect(validateFieldValue('price', 'abc').ok).toBe(false);
  });

  it('refuses a fractional bedroom count', () => {
    expect(validateFieldValue('bedrooms', '3.5').ok).toBe(false);
    expect(validateFieldValue('bedrooms', '3')).toEqual({ ok: true, value: '3' });
  });

  it('normalises an enum value to its canonical spelling and refuses anything else', () => {
    expect(validateFieldValue('publish_status', 'publishable')).toEqual({ ok: true, value: 'PUBLISHABLE' });
    expect(validateFieldValue('publish_status', 'LIVE').ok).toBe(false);
    expect(validateFieldValue('deal_type', 'RENT')).toEqual({ ok: true, value: 'rent' });
    expect(validateFieldValue('status', 'Pending Review')).toEqual({ ok: true, value: 'Pending Review' });
  });

  it('refuses an empty text field and an over-long one', () => {
    expect(validateFieldValue('property_type', '   ').ok).toBe(false);
    expect(validateFieldValue('property_type', 'x'.repeat(81)).ok).toBe(false);
    expect(validateFieldValue('property_type', 'Duplex')).toEqual({ ok: true, value: 'Duplex' });
  });
});

describe('the publish gate as the trigger applies it', () => {
  const live = {
    code: 'REH-S-2120',
    publish_status: 'PUBLISHABLE',
    price: 4_500_000,
    area_sqm: 100,
    price_currency: 'EGP',
    verified_by: null,
    verified_at: null,
  };

  it('blocks a row that becomes publishable above the ceiling', () => {
    const verdict = judgePriceGate(
      { ...live, publish_status: 'REVIEW_REQUIRED' },
      { ...live, publish_status: 'PUBLISHABLE', price: 650_000_000 },
    );
    expect(verdict.blocked).toBe(true);
    if (verdict.blocked) {
      expect(verdict.reason).toContain('price-sanity gate');
      expect(verdict.reason).toContain('REH-S-2120');
    }
  });

  it('blocks a price change on a row that is already live', () => {
    expect(judgePriceGate(live, { ...live, price: 650_000_000 }).blocked).toBe(true);
  });

  it('never blocks a metadata-only edit on an already-live row', () => {
    expect(judgePriceGate(live, { ...live, status: 'reserved' }).blocked).toBe(false);
    expect(judgePriceGate(live, { ...live, bedrooms: 4 }).blocked).toBe(false);
  });

  it('lets human verification outrank the gate', () => {
    expect(judgePriceGate(live, { ...live, price: 650_000_000, verified_by: 'Ahmed' }).blocked).toBe(false);
    expect(
      judgePriceGate(live, { ...live, price: 650_000_000, verified_at: '2026-12-18T10:00:00Z' }).blocked,
    ).toBe(false);
  });

  it('judges only what it can judge', () => {
    expect(judgePriceGate(live, { ...live, price: 650_000_000, price_currency: 'USD' }).blocked).toBe(false);
    expect(judgePriceGate(live, { ...live, price: 650_000_000, area_sqm: 0 }).blocked).toBe(false);
    expect(judgePriceGate(live, { ...live, publish_status: 'REVIEW_REQUIRED', price: 650_000_000 }).blocked).toBe(false);
  });

  it('uses the same ceiling the page warns with', () => {
    const atCeiling = judgePriceGate(live, { ...live, price: PRICE_GATE_CEILING_EGP * 100 });
    expect(atCeiling.blocked).toBe(false);
    const overCeiling = judgePriceGate(live, { ...live, price: PRICE_GATE_CEILING_EGP * 100 + 1 });
    expect(overCeiling.blocked).toBe(true);
  });

  it('agrees with the page’s warning for the same row', () => {
    expect(wouldBreakPriceGate({ ...live, price: 650_000_000 })).toBe(true);
    expect(wouldBreakPriceGate(live)).toBe(false);
  });
});

describe('who made the change', () => {
  it('reports the email of a signed-in person', () => {
    expect(
      resolveActor({ authenticated: true, method: 'session-cookie', email: 'a.fawzy8866@gmail.com', role: 'admin' }),
    ).toEqual({ actor: 'a.fawzy8866@gmail.com', kind: 'human' });
  });

  it('reports the scoped inventory agent as an agent', () => {
    expect(
      resolveActor({
        authenticated: true,
        method: 'session-cookie',
        email: 'sierraestatesrealty@gmail.com',
        role: 'agent',
        scopeMode: 'inventory_agent',
        botName: 'inventory-bot',
      }),
    ).toEqual({ actor: 'inventory-bot', kind: 'agent' });
  });

  it('reports a shared-secret caller as a bot, with no invented identity', () => {
    expect(resolveActor({ authenticated: true, method: 'secret-key' })).toEqual({ actor: 'service key', kind: 'bot' });
  });

  it('says unknown rather than guessing when the writer is unidentified', () => {
    expect(resolveActor(null)).toEqual({ actor: 'unknown', kind: 'unknown' });
    expect(resolveActor({ authenticated: false, method: 'none' })).toEqual({ actor: 'unknown', kind: 'unknown' });
    expect(resolveActor({ authenticated: true, method: 'session-cookie' })).toEqual({ actor: 'unknown', kind: 'unknown' });
  });

  it('does not widen the scoped agent beyond status', () => {
    expect(
      writableFieldsFor({
        authenticated: true,
        method: 'session-cookie',
        email: 'sierraestatesrealty@gmail.com',
        scopeMode: 'inventory_agent',
      }),
    ).toEqual(['status']);
    expect(writableFieldsFor({ authenticated: true, method: 'session-cookie', email: 'a.fawzy8866@gmail.com' })).toEqual([
      ...GRID_FIELD_KEYS,
    ]);
  });
});
