import { NextRequest } from 'next/server';

const mockDrainWhatsAppQueue = jest.fn();

jest.mock('@/lib/server/whatsapp-drain', () => ({
  drainWhatsAppQueue: (...args: unknown[]) => mockDrainWhatsAppQueue(...args),
}));

import { GET } from '../app/(en)/api/cron/whatsapp-dispatch/route';

const originalCronSecret = process.env.CRON_SECRET;

function request() {
  return new NextRequest('https://sierra-estates.net/api/cron/whatsapp-dispatch', {
    headers: { authorization: 'Bearer test-cron-secret' },
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  process.env.CRON_SECRET = 'test-cron-secret';
});

afterAll(() => {
  if (originalCronSecret === undefined) delete process.env.CRON_SECRET;
  else process.env.CRON_SECRET = originalCronSecret;
});

describe('/api/cron/whatsapp-dispatch', () => {
  it('returns a failure status when any queued delivery fails', async () => {
    mockDrainWhatsAppQueue.mockResolvedValue({
      eligible: 1,
      processed: 1,
      sent: 0,
      failed: 1,
      skippedOptOut: 0,
      skippedQuota: 0,
      deferredScheduled: 0,
      timestamp: '2026-01-01T00:00:00.000Z',
    });

    const response = await GET(request());

    expect(response.status).toBe(500);
    await expect(response.json()).resolves.toMatchObject({ success: false, failed: 1 });
  });

  it('reports an all-success drain as successful', async () => {
    mockDrainWhatsAppQueue.mockResolvedValue({
      eligible: 1,
      processed: 1,
      sent: 1,
      failed: 0,
      skippedOptOut: 0,
      skippedQuota: 0,
      deferredScheduled: 0,
      timestamp: '2026-01-01T00:00:00.000Z',
    });

    const response = await GET(request());

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({ success: true, sent: 1 });
  });

  it('fails when rows were eligible and nothing was sent', async () => {
    // 2026-12-24, 17:10: this pass recorded a success with zero messages sent.
    // The gateway answering is not the work happening.
    mockDrainWhatsAppQueue.mockResolvedValue({
      eligible: 12,
      processed: 0,
      sent: 0,
      failed: 0,
      skippedOptOut: 0,
      skippedApproval: 11,
      skippedQuota: 1,
      deferredScheduled: 0,
      timestamp: '2026-01-01T00:00:00.000Z',
    });

    const response = await GET(request());

    expect(response.status).toBe(500);
    const body = await response.json();
    expect(body).toMatchObject({ success: false, sent: 0, eligible: 12 });
    expect(String(body.error)).toContain('nothing was sent');
    expect(String(body.error)).toContain('11 waiting for approval');
  });

  it('fails when the station could not be reached at all', async () => {
    mockDrainWhatsAppQueue.mockResolvedValue({
      skipped: 'gateway-unreachable',
      eligible: 0,
      processed: 0,
      sent: 0,
      failed: 0,
      skippedOptOut: 0,
      skippedApproval: 0,
      skippedQuota: 0,
      deferredScheduled: 0,
      timestamp: '2026-01-01T00:00:00.000Z',
    });

    const response = await GET(request());

    expect(response.status).toBe(500);
    await expect(response.json()).resolves.toMatchObject({ success: false, skipped: 'gateway-unreachable' });
  });

  it('stays green when the queue held nothing eligible, and the dispatcher records it as skipped', async () => {
    // Zero of zero is an idle queue, not a failure - and not a green run either:
    // the route answers 200 and the dispatcher's work counter turns it into a
    // skipped run with the reason.
    mockDrainWhatsAppQueue.mockResolvedValue({
      skipped: 'outside-operating-hours',
      eligible: 0,
      processed: 0,
      sent: 0,
      failed: 0,
      skippedOptOut: 0,
      skippedApproval: 0,
      skippedQuota: 0,
      deferredScheduled: 0,
      timestamp: '2026-01-01T00:00:00.000Z',
    });

    const response = await GET(request());

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({ success: true, sent: 0, eligible: 0 });
  });
});
