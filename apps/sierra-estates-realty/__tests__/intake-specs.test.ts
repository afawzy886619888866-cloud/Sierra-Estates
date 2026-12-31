/**
 * THE INTAKE RULE (owner decision, 2026-12-28 morning)
 * ────────────────────────────────────────────────────
 * "أي وحدة بتدخل بصورها ومواصفاتها كاملة، مش صور بس" — every unit comes in
 * with its photos AND its full specs, not photos alone.
 *
 * These tests pin the two halves of that sentence:
 *
 *   1. what the door asks for, and what it must NOT ask for, so a rule that no
 *      source can satisfy never becomes a stopped pipeline;
 *   2. that /api/listings/add refuses an incomplete unit with an Arabic message
 *      a person can act on, instead of saving it into the review queue and
 *      leaving them to find out later.
 *
 * The database side of the same rule lives in
 * supabase/migrations/20261228_159_publish_gate_requires_bedrooms.sql and is
 * pinned by gate-reasons.test.ts (every code the gate emits has an Arabic
 * label).
 */
import {
  INTAKE_GAP_LABEL_AR,
  intakeGapListAr,
  intakeGaps,
  intakeRefusalAr,
  intakeRefusalEn,
} from '@/lib/inventory/intake-specs';

const mockProcessAddListing = jest.fn(async () => ({
  ok: true as const,
  unitCode: 'NC-MIV-APT-F2-175M',
  listingId: 'listing-1',
  action: 'created' as const,
  photos: ['https://example.test/1.jpg'],
  sheetSync: { masterInventory: true, realAvailable: true, ownersMaster: false },
  telegram: { ok: true },
}));

jest.mock('@/lib/services/AddListingPipeline', () => ({
  processAddListing: (...args: unknown[]) => mockProcessAddListing(...(args as [])),
}));

jest.mock('@/lib/server/auth-guard', () => ({
  verifyInventoryAgentOrAdmin: jest.fn(async () => ({ authenticated: false })),
}));

jest.mock('next/cache', () => ({
  revalidateTag: jest.fn(),
  revalidatePath: jest.fn(),
}));

import { POST } from '@/app/(en)/api/listings/add/route';

const COMPLETE = {
  submitterRole: 'Direct Owner',
  contactName: 'أحمد فوزي',
  phone: '01022844661',
  transaction: 'Sale',
  category: 'Apartment',
  compound: 'Mivida',
  areaSqm: 175,
  bedrooms: 3,
  bathrooms: 2,
  finishing: 'Fully Finished',
  priceEgp: 12_000_000,
  availability: 'Available',
  photos: ['data:image/jpeg;base64,AAAA'],
};

function request(body: unknown) {
  return {
    headers: { get: () => null },
    json: async () => body,
  } as unknown as Parameters<typeof POST>[0];
}

describe('the intake rule — what a unit may not come in without', () => {
  it('asks for photos and the bedroom count, and nothing else', () => {
    expect(intakeGaps({ photos: 0, bedrooms: 3 })).toEqual(['photos']);
    expect(intakeGaps({ photos: 2, bedrooms: 0 })).toEqual(['bedrooms']);
    expect(intakeGaps({ photos: 0, bedrooms: 0 })).toEqual(['photos', 'bedrooms']);
    expect(intakeGaps({ photos: 1, bedrooms: 1 })).toEqual([]);
  });

  it('treats a missing count the same as zero', () => {
    expect(intakeGaps({ photos: 1, bedrooms: null })).toEqual(['bedrooms']);
    expect(intakeGaps({ photos: 1, bedrooms: undefined })).toEqual(['bedrooms']);
    expect(intakeGaps({ photos: 1, bedrooms: '' })).toEqual(['bedrooms']);
  });

  it('does not ask for the fields the site does not use', () => {
    // Bathrooms, type, floor, finishing, furnishing, description, coordinates:
    // the page renders each of these only when it is there, and the sheet
    // carries no type column and almost no bathroom counts. A gap here would
    // hold back rows that are perfectly showable.
    const gaps = intakeGaps({ photos: 1, bedrooms: 2 });
    expect(gaps).toEqual([]);
  });

  it('names the gap in Arabic at the door, with an English gloss', () => {
    const both = intakeGaps({ photos: 0, bedrooms: 0 });
    expect(intakeGapListAr(both)).toBe('صور الوحدة وعدد غرف النوم');
    expect(INTAKE_GAP_LABEL_AR.bedrooms).toBe('عدد غرف النوم');
    expect(intakeRefusalAr(both)).toContain('صور الوحدة وعدد غرف النوم');
    expect(intakeRefusalAr(both)).toContain('مش هتتحفظ');
    expect(intakeRefusalEn(both)).toContain('unit photos and bedroom count');
  });

  it('says one gap without a stray conjunction', () => {
    expect(intakeGapListAr(['bedrooms'])).toBe('عدد غرف النوم');
  });
});

describe('/api/listings/add — the rule at the point the unit is added', () => {
  beforeEach(() => mockProcessAddListing.mockClear());

  it('refuses a unit with photos but no bedroom count, in Arabic', async () => {
    const res = await POST(request({ ...COMPLETE, bedrooms: 0 }));
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.ok).toBe(false);
    expect(body.missing).toEqual(['bedrooms']);
    expect(body.error).toContain('عدد غرف النوم');
    expect(body.error_en).toContain('bedroom count');
    // Nothing was written: the person is told before the unit is saved.
    expect(mockProcessAddListing).not.toHaveBeenCalled();
  });

  it('refuses a unit with specs but no photos, in Arabic', async () => {
    const res = await POST(request({ ...COMPLETE, photos: [] }));
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.missing).toEqual(['photos']);
    expect(body.error).toContain('صور الوحدة');
    expect(mockProcessAddListing).not.toHaveBeenCalled();
  });

  it('accepts a complete unit', async () => {
    const res = await POST(request(COMPLETE));
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.ok).toBe(true);
    expect(body.unitCode).toBe('NC-MIV-APT-F2-175M');
    expect(mockProcessAddListing).toHaveBeenCalledTimes(1);
  });
});
