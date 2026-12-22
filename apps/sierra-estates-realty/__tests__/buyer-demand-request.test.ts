/**
 * Track A Gate Tests — /request Landing Page AI Matching & Persistence
 *
 * Verifies:
 *  - Freshly harvested `whatsapp-30d-harvest` Egypt units match client requests.
 *  - Dubai / AED units are strictly isolated out of New Cairo client matches.
 *  - Owner/broker phone numbers are never leaked in `topMatches`.
 *  - Dual persistence writes real schema columns only to `client_requests`,
 *    `inquiries`, `leads`, and Google Sheets `Client_Requests`.
 */
import { NextRequest } from 'next/server';

const mockInsertRecord = jest.fn();
const mockUpdateRecord = jest.fn();
const mockListRecords = jest.fn();
const mockSyncRequestToSheet = jest.fn();
const mockSendTelegram = jest.fn();

jest.mock('@/lib/server/rate-limit', () => ({
  __esModule: true,
  applyRateLimit: jest.fn().mockResolvedValue(null),
  publicEndpointLimiter: {},
}));

jest.mock('@/lib/server/auth-guard', () => ({
  __esModule: true,
  verifyAdminRequest: jest.fn().mockResolvedValue({ authenticated: false }),
  unauthorizedResponse: () => new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401 }),
}));

jest.mock('@/lib/services/telegram-controller', () => ({
  __esModule: true,
  sendTelegramMessage: jest.fn().mockResolvedValue({ ok: true }),
}));

jest.mock('@/lib/services/TelegramNotifier', () => ({
  __esModule: true,
  sendTelegramNotification: (...args: unknown[]) => mockSendTelegram(...args),
  formatClientRequestMessage: jest.fn(() => 'HTML Telegram Alert'),
}));

jest.mock('@/lib/logger', () => ({
  __esModule: true,
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}));

jest.mock('@sierra-estates/db', () => ({
  __esModule: true,
  insertRecord: (...args: unknown[]) => mockInsertRecord(...args),
  updateRecord: (...args: unknown[]) => mockUpdateRecord(...args),
  listRecords: (...args: unknown[]) => mockListRecords(...args),
}));

jest.mock('@/lib/services/RequestSheetSyncService', () => ({
  __esModule: true,
  syncRequestToSheet: (...args: unknown[]) => mockSyncRequestToSheet(...args),
}));

import { POST as viewingRequestPost } from '@/app/(en)/api/viewing-requests/route';

describe('Track A: /request AI matching against fresh harvested units & isolation', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockInsertRecord.mockResolvedValue({ id: 'rec-1', requestCode: 'REQ-TEST1' });
    mockUpdateRecord.mockResolvedValue({ id: 'rec-1' });
    mockSyncRequestToSheet.mockResolvedValue({ ok: true, id: 'REQ-TEST1' });
    mockSendTelegram.mockResolvedValue({ ok: true });
  });

  it('matches fresh whatsapp-30d-harvest Egypt units, excludes Dubai AED rows, redacts phones, and writes real schema columns', async () => {
    mockListRecords.mockResolvedValue([
      {
        id: 'dxb-1',
        code: 'SE-DXB-001',
        compound: 'Dubai Marina',
        city: 'Dubai',
        price_currency: 'AED',
        deal_type: 'rent',
        property_type: 'Apartment',
        price: 120000,
        bedrooms: 2,
        area_sqm: 130,
        status: 'available',
        images: ['https://static.shared.propertyfinder.eg/media/images/listing/qa/x/original.jpg'],
        owner_phone: '+971501234567',
        sync_source: 'whatsapp-30d-harvest',
      },
      {
        id: 'eg-fresh-1',
        code: 'SE-RNT-MVD-777',
        compound: 'Mivida',
        city: 'New Cairo',
        price_currency: 'EGP',
        deal_type: 'rent',
        property_type: 'Apartment',
        furnishing_status: 'furnished',
        price: 75000,
        bedrooms: 3,
        area_sqm: 185,
        status: 'available',
        images: ['https://static.shared.propertyfinder.eg/media/images/listing/qa/x/original.jpg'],
        owner_phone: '+201012345678',
        broker_phone: '+201099988877',
        sync_source: 'whatsapp-30d-harvest',
        ai_score: 88,
      },
      {
        id: 'eg-tier1-2',
        code: 'SE-RNT-HYD-102',
        compound: 'Hyde Park',
        city: 'New Cairo',
        price_currency: 'EGP',
        deal_type: 'rent',
        property_type: 'Apartment',
        furnishing_status: 'furnished',
        price: 65000,
        bedrooms: 3,
        area_sqm: 170,
        status: 'available',
        images: ['https://static.shared.propertyfinder.eg/media/images/listing/qa/x/original.jpg'],
        score_tier: 'tier_1_top_ad',
        owner_phone: '+201055566677',
      },
      {
        id: 'eg-3',
        code: 'SE-RNT-PRV-103',
        compound: 'Privado (Madinaty)',
        city: 'New Cairo',
        price_currency: 'EGP',
        deal_type: 'rent',
        property_type: 'Apartment',
        price: 45000,
        bedrooms: 2,
        area_sqm: 125,
        status: 'available',
        images: ['https://static.shared.propertyfinder.eg/media/images/listing/qa/x/original.jpg'],
      },
      {
        id: 'eg-4',
        code: 'SE-RNT-TAG-104',
        compound: 'Taj City',
        city: 'New Cairo',
        price_currency: 'EGP',
        deal_type: 'rent',
        property_type: 'Apartment',
        price: 55000,
        bedrooms: 3,
        area_sqm: 160,
        status: 'available',
        images: ['https://static.shared.propertyfinder.eg/media/images/listing/qa/x/original.jpg'],
      },
    ]);

    const req = new NextRequest('http://localhost/api/viewing-requests', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        mode: 'rent',
        name: 'Tarek Mansour',
        phone: '01022233344',
        compounds: ['Mivida'],
        customCompound: 'Hyde Park',
        unitType: 'Apartment',
        bedrooms: 3,
        furnishing: 'Furnished',
        budgetMax: 85000,
        campaign: 'SIERRA_CLIENT_25_OFF',
        discountPercent: 25,
        voucherCode: 'SE-VIP25-AB12',
        limit: 5,
        notes: 'Family moving in next month',
      }),
    });

    const res = await viewingRequestPost(req);
    expect(res.status).toBe(201);
    const body = await res.json();

    expect(body.ok).toBe(true);
    expect(body.matchedUnitCodes).not.toContain('SE-DXB-001');
    expect(body.matchedUnitCodes).toContain('SE-RNT-MVD-777');
    expect(body.matchedUnitCodes).toContain('SE-RNT-HYD-102');
    // Compound is now a HARD filter: the client asked for Mivida + Hyde Park,
    // so the Privado and Taj City rows no longer ride along on their tier score.
    expect(body.topMatches).toHaveLength(2);
    expect(body.matchedUnitCodes).not.toContain('SE-RNT-PRV-103');
    expect(body.matchedUnitCodes).not.toContain('SE-RNT-TAG-104');

    const freshMatch = body.topMatches.find((m: Record<string, unknown>) => m.code === 'SE-RNT-MVD-777');
    expect(freshMatch).toMatchObject({
      compound: 'Mivida',
      beds: 3,
      area: 185,
      priceFormatted: '75,000 EGP/mo',
      syncSource: 'whatsapp-30d-harvest',
    });
    expect(freshMatch.reasons).toContain('Fresh harvested inventory');

    const serializedMatches = JSON.stringify(body.topMatches);
    expect(serializedMatches).not.toContain('201012345678');
    expect(serializedMatches).not.toContain('201099988877');
    expect(serializedMatches).not.toContain('971501234567');

    // Verify clean persistence into all 3 Supabase tables + Google Sheets
    const crInsert = mockInsertRecord.mock.calls.find((c) => c[0] === 'client_requests');
    expect(crInsert?.[1]).toMatchObject({
      clientName: 'Tarek Mansour',
      phoneNormalized: '+201022233344',
      transactionType: 'Rent',
      compoundZone: 'Mivida, Hyde Park',
      budgetEgp: 85000,
      bedrooms: 3,
      status: 'New',
      source: 'website_request',
    });

    // Consent: the body above never sent the box, so the request is accepted
    // (201, above) and stored as NOT opted in. Unticked must never block a
    // submission and must never be read as a yes.
    expect(crInsert?.[1]).toMatchObject({ whatsapp_optin: false, whatsapp_optin_at: null });
    expect(String(crInsert?.[1].notes)).toContain('[WhatsApp opt-in: no]');

    const inqInsert = mockInsertRecord.mock.calls.find((c) => c[0] === 'inquiries');
    expect(inqInsert?.[1]).toBeDefined();
    expect(inqInsert?.[1].unitType).toBeUndefined();
    expect(inqInsert?.[1].matchedUnits).toBeUndefined();

    const leadInsert = mockInsertRecord.mock.calls.find((c) => c[0] === 'leads');
    expect(leadInsert?.[1]).toMatchObject({
      fullName: 'Tarek Mansour',
      phone: '+201022233344',
      channel: 'web',
      originChannel: 'website_request_landing',
    });

    expect(mockSyncRequestToSheet).toHaveBeenCalledTimes(1);
  });

  it('stores the opt-in when the visitor ticks the WhatsApp box', async () => {
    mockInsertRecord.mockClear();
    const req = new NextRequest('http://localhost/api/viewing-requests', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        mode: 'rent',
        name: 'Opted In Visitor',
        phone: '01022233355',
        compounds: ['Mivida'],
        bedrooms: 3,
        budgetMax: 85000,
        whatsappOptIn: true,
      }),
    });
    const res = await viewingRequestPost(req);
    expect(res.status).toBe(201);
    const crInsert = mockInsertRecord.mock.calls.find((c) => c[0] === 'client_requests');
    expect(crInsert?.[1]).toMatchObject({ whatsapp_optin: true });
    expect(typeof crInsert?.[1].whatsapp_optin_at).toBe('string');
    expect(String(crInsert?.[1].notes)).toContain('[WhatsApp opt-in: yes]');
  });
});
