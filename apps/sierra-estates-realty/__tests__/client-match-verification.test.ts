/**
 * ClientMatchVerification — the Phase-3 owner-verification loop (migration 062).
 *
 * Contract under test:
 *  - buildOwnerInquiryMessage emits the owner-approved Arabic inquiry
 *    BYTE-FOR-BYTE (verbatim extraction from AvailabilityVerificationService
 *    .createBatchRequest — both senders must emit identical copy).
 *  - dispatchOwnerVerificationForPendingMatches: rows WITH an owner phone →
 *    session created + WhatsApp job enqueued (purpose 'owner-negotiation') +
 *    row flipped to inquiry_sent; rows WITHOUT a phone → no_contact (§21
 *    never texts a fabricated number); an owner with a LIVE inquiry for the
 *    same unit is linked, never re-pinged.
 *  - syncMatchVerificationFromSessions settles inquiry_sent rows from their
 *    session units (available / unavailable / no_contact).
 *  - unitStatusToVerifyStatus maps the session vocabulary honestly.
 */
const getSessionsMock = jest.fn();
const saveSessionsMock = jest.fn();
const enqueueWhatsAppJobMock = jest.fn();
const fromMock = jest.fn();

jest.mock('@/lib/services/AvailabilitySessionStore', () => ({
  getSessions: (...args: unknown[]) => getSessionsMock(...args),
  saveSessions: (...args: unknown[]) => saveSessionsMock(...args),
  sweepTimeouts: jest.fn(),
}));

jest.mock('@/lib/server/whatsapp-queue', () => ({
  enqueueWhatsAppJob: (...args: unknown[]) => enqueueWhatsAppJobMock(...args),
}));

jest.mock('@sierra-estates/db', () => ({
  getSupabaseAdmin: () => ({ from: fromMock }),
  isSupabaseAdminConfigured: () => true,
  listRecords: jest.fn().mockResolvedValue([]),
  insertRecord: jest.fn().mockResolvedValue({}),
  getRecord: jest.fn(),
}));

import {
  buildOwnerInquiryMessage,
  dispatchOwnerVerificationForPendingMatches,
  syncMatchVerificationFromSessions,
  unitStatusToVerifyStatus,
} from '../lib/services/ClientMatchVerification';

/** Pending-rows select chain: select → eq → order → limit → promise. */
function mockSelect(result: { data: unknown; error: { message: string } | null }) {
  const limit = jest.fn().mockResolvedValue(result);
  const order = jest.fn(() => ({ limit }));
  const eq = jest.fn(() => ({ order }));
  return { select: jest.fn(() => ({ eq })) };
}

/** update(...).eq('id', …) → promise (supabase-js builders are thenable). */
function mockFrom(selectChain: ReturnType<typeof mockSelect>) {
  const updateEq = jest.fn().mockResolvedValue({});
  const update = jest.fn(() => ({ eq: updateEq }));
  return {
    from: jest.fn(() => ({ select: selectChain.select, update })),
    updateEq,
    update,
  };
}

beforeEach(() => {
  jest.clearAllMocks();
  getSessionsMock.mockResolvedValue({});
  saveSessionsMock.mockResolvedValue(undefined);
  enqueueWhatsAppJobMock.mockResolvedValue('job-1');
});

describe('buildOwnerInquiryMessage — approved copy, byte-for-byte', () => {
  it('emits the exact template with compound and type phrases', () => {
    const message = buildOwnerInquiryMessage({
      contactName: 'أستاذ محمد',
      unitCode: 'SE-1',
      compound: 'ميفيدا',
      propertyType: 'شقة',
      operation: 'sale',
      priceLabel: '3,000,000 EGP',
    });
    expect(message).toBe(
      'مرحباً أستاذ محمد،\n' +
        'مع حضرتك مستشار العمليات من سييرا العقارية (Sierra Estates).\n\n' +
        'نستفسر بخصوص الوحدة كود: *SE-1* في كمبوند *ميفيدا* (شقة معروضة لـ البيع بسعر 3,000,000 EGP).\n\n' +
        '🎯 لدينا عميل مباشر يرغب في الحجز والمعاينة.\n' +
        'برجاء التكرم بالتأكيد:\n' +
        '1. هل الوحدة ما زالت متاحة حالياً؟\n' +
        '2. برجاء إرسال أحدث صور وفيديو للوحدة إن وجد.\n\n' +
        '⏱️ نرجو الرد خلال ساعة لتأكيد الحجز للعميل.\nشكراً لتعاونكم المثمر.',
    );
  });

  it('phrases around missing compound/type (§21 — never invents them)', () => {
    const message = buildOwnerInquiryMessage({
      contactName: 'Property Representative',
      unitCode: 'X-9',
      compound: '',
      propertyType: '',
      operation: 'rent',
      priceLabel: 'Price on request',
    });
    expect(message).toContain('كود: *X-9* (معروضة لـ الإيجار بسعر Price on request)');
    expect(message).not.toContain('كمبوند');
  });
});

describe('unitStatusToVerifyStatus', () => {
  it('maps the session vocabulary honestly', () => {
    expect(unitStatusToVerifyStatus('available')).toBe('available');
    expect(unitStatusToVerifyStatus('unavailable')).toBe('unavailable');
    expect(unitStatusToVerifyStatus('expired')).toBe('unavailable');
    expect(unitStatusToVerifyStatus('no_contact_on_file')).toBe('no_contact');
    expect(unitStatusToVerifyStatus('inquiry_sent')).toBeNull();
    expect(unitStatusToVerifyStatus('anything-else')).toBeNull();
  });
});

describe('dispatchOwnerVerificationForPendingMatches', () => {
  it('pings owners with a contact on file and marks no_contact rows', async () => {
    const chain = mockSelect({
      data: [
        {
          id: 'm1',
          request_key: 'REQ-1',
          client_key: '+201001234567',
          listing_id: 'u1',
          created_at: '2026-12-05T06:10:00Z',
          listings: {
            id: 'u1', code: 'SE-1', compound: 'ميفيدا', property_type: 'apartment',
            deal_type: 'sale', price: 3_000_000, owner_phone: '+201112223334',
            owner_name: 'مالك ميفيدا', owner_type: 'Owner',
          },
        },
        {
          id: 'm2',
          request_key: 'REQ-2',
          client_key: '+201005556667',
          listing_id: 'u2',
          created_at: '2026-12-05T06:10:01Z',
          listings: {
            id: 'u2', code: 'SE-2', compound: 'Hyde Park', property_type: 'villa',
            deal_type: 'rent', price: 60_000, owner_phone: null,
          },
        },
      ],
      error: null,
    });
    const db = mockFrom(chain);
    fromMock.mockImplementation(db.from);

    const summary = await dispatchOwnerVerificationForPendingMatches();

    expect(summary).toMatchObject({
      considered: 2,
      inquirySent: 1,
      noContact: 1,
      skippedActiveInquiry: 0,
      sessionsCreated: 1,
      errors: 0,
    });

    // Owner ping went through the WhatsApp queue with the B2B purpose.
    expect(enqueueWhatsAppJobMock).toHaveBeenCalledTimes(1);
    const job = enqueueWhatsAppJobMock.mock.calls[0][0] as Record<string, unknown>;
    expect(job.purpose).toBe('owner-negotiation');
    expect(job.toPhone).toBe('+201112223334');
    expect(String(job.body)).toContain('كود: *SE-1*');
    expect((job.metadata as Record<string, unknown>).flow).toBe('client-match-verification');

    // Row flips: m1 → inquiry_sent, m2 → no_contact.
    const eqCalls = db.updateEq.mock.calls.map((call) => [call[0], call[1]]);
    expect(eqCalls).toEqual(expect.arrayContaining([['id', 'm1'], ['id', 'm2']]));
    const m1Patch = db.update.mock.calls.find(
      (call) => (call[0] as Record<string, unknown>).verify_status === 'inquiry_sent',
    )?.[0] as Record<string, unknown>;
    const m2Patch = db.update.mock.calls.find(
      (call) => (call[0] as Record<string, unknown>).verify_status === 'no_contact',
    )?.[0] as Record<string, unknown>;
    expect(m1Patch).toBeTruthy();
    expect(m1Patch.verify_session_id).toEqual(expect.stringContaining('match-verify-'));
    expect(m2Patch).toBeTruthy();

    // One session persisted with the owner unit inside.
    expect(saveSessionsMock).toHaveBeenCalledTimes(1);
    const saved = saveSessionsMock.mock.calls[0][0] as Record<
      string,
      { units: { status: string; contactPhone: string; unitCode: string }[]; clientPhone: string }
    >;
    const session = Object.values(saved).find((s) => s.units?.length);
    expect(session.units[0]).toMatchObject({
      status: 'inquiry_sent',
      contactPhone: '+201112223334',
      unitCode: 'SE-1',
    });
    expect(session.clientPhone).toBe('+201001234567');
  });

  it('links an owner with a LIVE inquiry instead of re-pinging', async () => {
    getSessionsMock.mockResolvedValue({
      'sess-existing': {
        id: 'sess-existing',
        clientName: 'Client',
        clientPhone: '+201999999999',
        createdAt: Date.now(),
        expiresAt: Date.now() + 60 * 60 * 1000,
        status: 'active',
        units: [
          {
            unitId: 'u1',
            unitCode: 'SE-1',
            compound: 'ميفيدا',
            propertyType: 'apartment',
            operation: 'sale',
            priceLabel: '3,000,000 EGP',
            price: 3_000_000,
            contactPhone: '+201112223334',
            contactName: 'مالك ميفيدا',
            ownerType: 'owner',
            status: 'inquiry_sent',
            sentAt: Date.now(),
            expiresAt: Date.now() + 60 * 60 * 1000,
            photoUrls: [],
          },
        ],
        viewingProposed: false,
        viewingScheduled: false,
      },
    });
    const chain = mockSelect({
      data: [
        {
          id: 'm3',
          request_key: 'REQ-3',
          client_key: '+201005556667',
          listing_id: 'u1',
          created_at: '2026-12-05T06:12:00Z',
          listings: {
            id: 'u1', code: 'SE-1', compound: 'ميفيدا', property_type: 'apartment',
            deal_type: 'sale', price: 3_000_000, owner_phone: '00201112223334',
          },
        },
      ],
      error: null,
    });
    const db = mockFrom(chain);
    fromMock.mockImplementation(db.from);

    const summary = await dispatchOwnerVerificationForPendingMatches();

    expect(summary).toMatchObject({ considered: 1, inquirySent: 0, skippedActiveInquiry: 1 });
    expect(enqueueWhatsAppJobMock).not.toHaveBeenCalled();
    const linkPatch = db.update.mock.calls.find(
      (call) => (call[0] as Record<string, unknown>).verify_status === 'inquiry_sent',
    )?.[0] as Record<string, unknown>;
    expect(linkPatch.verify_session_id).toBe('sess-existing');
    // Nothing new persisted (no new sessions created).
    expect(saveSessionsMock).not.toHaveBeenCalled();
  });

  it('returns an empty summary when the pending read fails', async () => {
    const limit = jest.fn().mockResolvedValue({ data: null, error: { message: 'boom' } });
    const order = jest.fn(() => ({ limit }));
    const eq = jest.fn(() => ({ order }));
    fromMock.mockImplementation(() => ({ select: jest.fn(() => ({ eq })) }));

    const summary = await dispatchOwnerVerificationForPendingMatches();
    expect(summary).toMatchObject({ considered: 0, inquirySent: 0, errors: 0 });
    expect(enqueueWhatsAppJobMock).not.toHaveBeenCalled();
  });
});

describe('syncMatchVerificationFromSessions', () => {
  it('settles rows from their session units', async () => {
    const replyAt = Date.now() - 60_000;
    getSessionsMock.mockResolvedValue({
      'sess-1': {
        id: 'sess-1',
        clientName: 'Client',
        clientPhone: '+201001234567',
        createdAt: Date.now() - 30 * 60 * 1000,
        expiresAt: Date.now() + 30 * 60 * 1000,
        status: 'active',
        units: [
          { unitId: 'u1', unitCode: 'SE-1', status: 'available', contactPhone: '+2011', replyReceivedAt: replyAt },
          { unitId: 'u2', unitCode: 'SE-2', status: 'unavailable', contactPhone: '+2012', replyReceivedAt: replyAt },
          { unitId: 'u3', unitCode: 'SE-3', status: 'inquiry_sent', contactPhone: '+2013' },
        ],
        viewingProposed: false,
        viewingScheduled: false,
      },
    });
    const chain = mockSelect({
      data: [
        { id: 'm1', listing_id: 'u1', verify_session_id: 'sess-1' },
        { id: 'm2', listing_id: 'u2', verify_session_id: 'sess-1' },
        { id: 'm3', listing_id: 'u3', verify_session_id: 'sess-1' },
        { id: 'm4', listing_id: 'u9', verify_session_id: 'sess-missing' },
      ],
      error: null,
    });
    const db = mockFrom(chain);
    fromMock.mockImplementation(db.from);

    const summary = await syncMatchVerificationFromSessions();

    expect(summary).toMatchObject({ rowsSettled: 2, available: 1, unavailable: 1, errors: 0 });
    const settledIds = db.updateEq.mock.calls.map((call) => call[1]);
    expect(settledIds).toEqual(expect.arrayContaining(['m1', 'm2']));
    expect(settledIds).not.toContain('m3'); // still awaiting the owner
    expect(settledIds).not.toContain('m4'); // unknown session — left alone
    const availablePatch = db.update.mock.calls.find(
      (call) => (call[0] as Record<string, unknown>).verify_status === 'available',
    )?.[0] as Record<string, unknown>;
    expect(availablePatch.verified_at).toBe(new Date(replyAt).toISOString());
  });
});
