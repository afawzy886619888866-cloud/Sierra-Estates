const insertMock = jest.fn();
const updateMock = jest.fn();
const getMock = jest.fn();
const rateLimitMock = jest.fn();

jest.mock('@sierra-estates/db', () => ({
  insertRecord: (...args: unknown[]) => insertMock(...args),
  updateRecord: (...args: unknown[]) => updateMock(...args),
  getRecord: (...args: unknown[]) => getMock(...args),
}));

jest.mock('@/lib/server/rate-limit', () => ({
  applyRateLimit: (...args: unknown[]) => rateLimitMock(...args),
  publicEndpointLimiter: {},
}));

import { POST } from '@/app/api/leads/request-viewing/route';

const makeReq = (body: unknown) =>
  new Request('http://localhost:3000/api/leads/request-viewing', {
    method: 'POST',
    body: JSON.stringify(body),
  });

describe('POST /api/leads/request-viewing', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    insertMock.mockResolvedValue({ id: 'viewing-abc' });
    updateMock.mockResolvedValue(undefined);
    getMock.mockResolvedValue({ id: 'lead-1' });
    rateLimitMock.mockResolvedValue(null);
  });

  test('creates viewing request with valid payload', async () => {
    const res = await POST(makeReq({ leadId: 'lead-1', unitId: 'unit-1' }));
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.success).toBe(true);
    expect(body.viewingId).toBe('viewing-abc');
  });

  test('returns 400 when leadId is missing', async () => {
    const res = await POST(makeReq({ unitId: 'unit-1' }));
    const body = await res.json();

    expect(res.status).toBe(400);
    expect(body.error).toBeDefined();
    expect(insertMock).not.toHaveBeenCalled();
  });

  test('returns 400 when unitId is missing', async () => {
    const res = await POST(makeReq({ leadId: 'lead-1' }));
    const body = await res.json();

    expect(res.status).toBe(400);
    expect(body.error).toBeDefined();
    expect(insertMock).not.toHaveBeenCalled();
  });

  test('returns 400 when body is empty', async () => {
    const res = await POST(makeReq({}));
    const _body = await res.json();

    expect(res.status).toBe(400);
    expect(insertMock).not.toHaveBeenCalled();
  });

  test('accepts optional portfolioId', async () => {
    const res = await POST(makeReq({ leadId: 'l1', unitId: 'u1', portfolioId: 'p1' }));
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.success).toBe(true);
  });

  test('persists canonical viewing and lead statuses with a timestamp', async () => {
    await POST(makeReq({ leadId: 'lead-1', unitId: 'unit-1' }));

    expect(insertMock).toHaveBeenCalledWith(
      'viewings',
      expect.objectContaining({
        leadId: 'lead-1',
        unitId: 'unit-1',
        portfolioId: null,
        status: 'pending_approval',
        createdAt: expect.any(String),
        updatedAt: expect.any(String),
      }),
    );
    expect(getMock).toHaveBeenCalledWith('leads', 'lead-1');
    expect(updateMock).toHaveBeenCalledWith(
      'leads',
      'lead-1',
      expect.objectContaining({
        status: 'viewing_scheduled',
        stage: 2,
        updatedAt: expect.any(String),
      }),
    );
  });

  test('does not update a missing lead record but still creates the viewing', async () => {
    getMock.mockResolvedValueOnce(null);

    const res = await POST(makeReq({ leadId: 'missing-lead', unitId: 'unit-1' }));

    expect(res.status).toBe(200);
    expect(insertMock).toHaveBeenCalledTimes(1);
    expect(updateMock).not.toHaveBeenCalled();
  });

  test('merges portfolio engagement instead of replacing existing keys', async () => {
    getMock
      .mockResolvedValueOnce({ id: 'lead-1' })
      .mockResolvedValueOnce({ engagement: { shortlist: ['unit-1'], score: 91 } });

    const res = await POST(makeReq({
      leadId: 'lead-1',
      unitId: 'unit-9',
      portfolioId: 'portfolio-1',
    }));

    expect(res.status).toBe(200);
    expect(updateMock).toHaveBeenCalledWith(
      'concierge_selections',
      'portfolio-1',
      expect.objectContaining({
        engagement: expect.objectContaining({
          shortlist: ['unit-1'],
          score: 91,
          requestedViewing: expect.any(String),
        }),
        status: 'viewing_requested',
        lastUpdatedUnit: 'unit-9',
      }),
    );
  });

  test('creates a portfolio engagement even when the portfolio record is absent', async () => {
    getMock
      .mockResolvedValueOnce({ id: 'lead-1' })
      .mockResolvedValueOnce(null);

    const res = await POST(makeReq({
      leadId: 'lead-1',
      unitId: 'unit-9',
      portfolioId: 'portfolio-missing',
    }));

    expect(res.status).toBe(200);
    expect(updateMock).toHaveBeenCalledWith(
      'concierge_selections',
      'portfolio-missing',
      expect.objectContaining({
        engagement: expect.objectContaining({ requestedViewing: expect.any(String) }),
        status: 'viewing_requested',
      }),
    );
  });

  test('returns 429 without creating or updating records when rate limited', async () => {
    rateLimitMock.mockResolvedValue(
      new Response(JSON.stringify({ error: 'Too many requests' }), { status: 429 }),
    );
    const payload = { leadId: 'lead-1', unitId: 'unit-1' };
    const res = await POST(makeReq(payload));

    expect(res.status).toBe(429);
    expect(insertMock).not.toHaveBeenCalled();
    expect(getMock).not.toHaveBeenCalled();
    expect(updateMock).not.toHaveBeenCalled();
  });

  test('returns 500 and performs no follow-up mutations when viewing insert fails', async () => {
    insertMock.mockRejectedValueOnce(new Error('database unavailable'));

    const res = await POST(makeReq({ leadId: 'lead-1', unitId: 'unit-1' }));
    const body = await res.json();

    expect(res.status).toBe(500);
    expect(body.error).toBe('database unavailable');
    expect(getMock).not.toHaveBeenCalled();
    expect(updateMock).not.toHaveBeenCalled();
  });

  test('returns 500 for malformed JSON instead of throwing', async () => {
    const req = new Request('http://localhost:3000/api/leads/request-viewing', {
      method: 'POST',
      body: '{bad json',
    });

    const res = await POST(req);
    expect(res.status).toBe(500);
    expect(insertMock).not.toHaveBeenCalled();
  });
});
