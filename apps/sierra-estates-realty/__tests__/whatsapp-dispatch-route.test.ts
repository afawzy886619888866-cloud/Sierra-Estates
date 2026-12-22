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
});
