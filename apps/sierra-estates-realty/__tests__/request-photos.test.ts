/**
 * Tests for POST /api/inventory/request-photos
 *
 * Public client photo request action from interactive map / Excel HUD drawer.
 * Dispatches WhatsApp requests to owners/brokers while keeping PII server-side.
 */

jest.mock('@/lib/server/whatsapp-queue', () => ({
  enqueueWhatsAppJob: jest.fn().mockResolvedValue('job-photo-123'),
}));

jest.mock('@/lib/server/rate-limit', () => ({
  publicEndpointLimiter: jest.fn().mockResolvedValue(null),
}));

// The owner photo-request cooldown is read from public.photo_request_log, not
// from process memory, so the test keeps that table in a variable the mocks can
// write to and read back.
const mockPhotoLog: Array<{ unitCode: string; phoneKey: string }> = [];

const mockSupabaseQuery = {
  select: jest.fn().mockReturnThis(),
  eq: jest.fn().mockReturnThis(),
  limit: jest.fn().mockReturnThis(),
  or: jest.fn().mockResolvedValue({
    data: [
      {
        id: 'list-1',
        code: 'SBR-VILLA-01',
        compound: 'Mivida',
        owner_name: 'Eng. Ahmed',
        owner_phone: '+201001234567',
        status: 'active',
      },
    ],
    error: null,
  }),
};

jest.mock('@sierra-estates/db', () => ({
  // 2026-11-01 PII hardening: the route resolves owner contact server-side
  // with the service-role client (getSupabaseAdmin) — owner/broker columns
  // are no longer grantable to the anon role.
  getSupabaseAdmin: jest.fn(() => ({
    from: jest.fn(() => mockSupabaseQuery),
  })),
  getSupabase: jest.fn(() => ({
    from: jest.fn(() => mockSupabaseQuery),
  })),
  listRecords: jest.fn(async (table: string) => (table === 'photo_request_log' ? [...mockPhotoLog] : [])),
  insertRecord: jest.fn(async (table: string, data: Record<string, unknown>) => {
    if (table === 'photo_request_log') {
      mockPhotoLog.push({ unitCode: String(data.unitCode), phoneKey: String(data.phoneKey) });
    }
    return { id: 'log-1' };
  }),
}));

import { GET, POST } from '../app/(en)/api/inventory/request-photos/route';
import { NextRequest } from 'next/server';
import { enqueueWhatsAppJob } from '@/lib/server/whatsapp-queue';

// M1 hardening: these suites call guarded route handlers directly. The
// real verifyRequest requires Supabase or the module-load SBR_SECRET_KEY,
// neither available in unit tests — mock it to authenticate exactly the
// test-secret header (unauth-expectation cases still see 401).
jest.mock('@/lib/server/auth-guard', () => {
  const actual = jest.requireActual('@/lib/server/auth-guard');
  const authFrom = (req) => {
    const h = req?.headers?.get?.('x-sbr-secret-key');
    return h && h === 'test-sbr-secret'
      ? { authenticated: true, method: 'secret-key' }
      : { authenticated: false, method: 'none' };
  };
  return {
    ...actual,
    verifyRequest: jest.fn(async (req) => authFrom(req)),
    verifyAdminRequest: jest.fn(async (req) => {
      const a = authFrom(req);
      return a.authenticated ? { ...a, role: 'admin', email: 'test@example.com' } : a;
    }),
  };
});


const enqueueMock = enqueueWhatsAppJob as jest.Mock;

const createReq = (body: unknown) =>
  new NextRequest('http://localhost:3000/api/inventory/request-photos', {
    method: 'POST',
   headers: { 'x-sbr-secret-key': 'test-sbr-secret' },
    headers: { 'x-sbr-secret-key': 'test-sbr-secret', 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

describe('POST /api/inventory/request-photos', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('rejects invalid payload with 400', async () => {
    const res = await POST(createReq({}));
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error).toBe('Invalid payload');
  });

  it('successfully dispatches photo request for a valid unit and hides owner PII', async () => {
    const res = await POST(
      createReq({
        unitCode: 'SBR-VILLA-01',
        compound: 'Mivida',
      })
    );

    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.success).toBe(true);
    expect(json.unitCode).toBe('SBR-VILLA-01');
    expect(json.hasContactOnRecord).toBe(true);
    // Security check: phone must NOT be leaked to client
    expect(json.owner_phone).toBeUndefined();
    expect(json.phone).toBeUndefined();

    // Verify WhatsApp queue call
    expect(enqueueMock).toHaveBeenCalledWith(
      expect.objectContaining({
        purpose: 'general-outreach',
        toPhone: '+201001234567',
        metadata: expect.objectContaining({
          kind: 'client-map-photo-request',
          unitCode: 'SBR-VILLA-01',
        }),
      })
    );
  });

  it('enforces 24-hour cooldown for identical unit code', async () => {
    // SBR-VILLA-01 was requested in previous test
    const res = await POST(
      createReq({
        unitCode: 'SBR-VILLA-01',
        compound: 'Mivida',
      })
    );

    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.success).toBe(true);
    expect(json.alreadyRequested).toBe(true);
    expect(enqueueMock).not.toHaveBeenCalled();
  });

  it('holds a second unit for the same owner, because the cooldown is per owner', async () => {
    // Same owner phone as the first test, a different unit code.
    mockSupabaseQuery.or = jest.fn().mockResolvedValue({
      data: [
        {
          id: 'list-2',
          code: 'SBR-VILLA-02',
          compound: 'Mivida',
          owner_name: 'Eng. Ahmed',
          owner_phone: '+201001234567',
          status: 'active',
        },
      ],
      error: null,
    });

    const res = await POST(
      createReq({
        unitCode: 'SBR-VILLA-02',
        compound: 'Mivida',
      })
    );

    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.alreadyRequested).toBe(true);
    expect(enqueueMock).not.toHaveBeenCalled();
  });
});

/**
 * The batch sweep messages owners, so it is not anonymous (2026-12-26).
 *
 * The GET beside the public POST takes minPhotos/limit from the query string
 * and queues a WhatsApp ask per owner. Before this it had no auth at all: an
 * anonymous caller could message the user's owners and brokers. These tests
 * pin the refusal, and that nothing is queued on the way to it.
 */
describe('GET /api/inventory/request-photos — the batch sweep is not anonymous', () => {
  const savedSecret = process.env.CRON_SECRET;

  afterEach(() => {
    if (savedSecret === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = savedSecret;
  });

  const getReq = (headers: Record<string, string> = {}) =>
    new NextRequest('http://localhost:3000/api/inventory/request-photos', {
      method: 'GET',
      headers,
    });

  it('refuses an anonymous caller before anything is queued', async () => {
    process.env.CRON_SECRET = 'cron-test-secret';
    const res = await GET(getReq());
    expect(res.status).toBe(401);
    expect(enqueueMock).not.toHaveBeenCalled();
  });

  it('refuses the wrong secret', async () => {
    process.env.CRON_SECRET = 'cron-test-secret';
    const res = await GET(getReq({ authorization: 'Bearer not-the-secret' }));
    expect(res.status).toBe(401);
    expect(enqueueMock).not.toHaveBeenCalled();
  });

  it('fails closed in production when no secret is configured', async () => {
    delete process.env.CRON_SECRET;
    const env = process.env as Record<string, string | undefined>;
    const savedNodeEnv = env.NODE_ENV;
    env.NODE_ENV = 'production';
    try {
      const res = await GET(getReq());
      expect(res.status).toBe(503);
    } finally {
      env.NODE_ENV = savedNodeEnv;
    }
    expect(enqueueMock).not.toHaveBeenCalled();
  });
});

/**
 * THE SWEEP IS NOT REACHABLE THROUGH THE PUBLIC POST EITHER (2027-01-02)
 *
 * The POST above is public on purpose, for one unit. It also accepted
 * `sweep: true` (or `mode: 'batch'`) and ran the same batch sweep as the GET,
 * with a per-IP limit as its only guard. The GET's refusal was pinned here on
 * 2026-11; this door next to it was not. No page sends the flag: the public
 * sheet sends `mode: 'sale' | 'rent'`, which is a deal type.
 */
describe('POST /api/inventory/request-photos — the batch sweep needs the cron credential', () => {
  const savedSecret = process.env.CRON_SECRET;

  afterEach(() => {
    if (savedSecret === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = savedSecret;
  });

  const postReq = (headers: Record<string, string> = {}) =>
    new NextRequest('http://localhost:3000/api/inventory/request-photos', {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify({ sweep: true, minPhotos: 8, limit: 25 }),
    });

  it('refuses an anonymous caller who asks for a sweep, before anything is queued', async () => {
    process.env.CRON_SECRET = 'cron-test-secret';
    const res = await POST(postReq());
    expect(res.status).toBe(401);
    expect(enqueueMock).not.toHaveBeenCalled();
  });

  it('refuses the wrong secret', async () => {
    process.env.CRON_SECRET = 'cron-test-secret';
    const res = await POST(postReq({ authorization: 'Bearer not-the-secret' }));
    expect(res.status).toBe(401);
    expect(enqueueMock).not.toHaveBeenCalled();
  });

  it('fails closed in production when no secret is configured', async () => {
    delete process.env.CRON_SECRET;
    const env = process.env as Record<string, string | undefined>;
    const savedNodeEnv = env.NODE_ENV;
    env.NODE_ENV = 'production';
    try {
      const res = await POST(postReq());
      expect(res.status).toBe(503);
    } finally {
      env.NODE_ENV = savedNodeEnv;
    }
    expect(enqueueMock).not.toHaveBeenCalled();
  });

  it('judges the flag, not the word: a unit request whose deal type is a mode is not refused as a sweep', async () => {
    process.env.CRON_SECRET = 'cron-test-secret';
    const res = await POST(
      new NextRequest('http://localhost:3000/api/inventory/request-photos', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ unitCode: 'SBR-VILLA-01', mode: 'sale' }),
      })
    );
    expect(res.status).not.toBe(401);
  });
});
