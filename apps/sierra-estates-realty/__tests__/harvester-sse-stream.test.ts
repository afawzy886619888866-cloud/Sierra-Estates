/**
 * Harvester SSE Stream Route — Unit & Integration Tests (HARV-030-003)
 *
 * Verifies:
 * 1. GET /api/harvester/stream returns 200 with text/event-stream headers.
 * 2. Emits initial 'connected' event upon stream opening.
 * 3. Correctly transmits sanitized 'opportunity' events from sharedPubSub.
 * 4. Strictly enforces zero PII (no phone numbers or private broker contacts).
 */

import { GET } from '../app/(en)/api/harvester/stream/route';
import { sharedPubSub } from '../lib/pubsub';
import { NextRequest } from 'next/server';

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


describe('GET /api/harvester/stream (HARV-030-003)', () => {
  it('returns a 200 Response with text/event-stream Content-Type', async () => {
    const req = new NextRequest('http://localhost:3000/api/harvester/stream', { headers: { 'x-sbr-secret-key': 'test-sbr-secret' } });
    const res = await GET(req);

    try {
      expect(res.status).toBe(200);
      expect(res.headers.get('Content-Type')).toContain('text/event-stream');
      expect(res.headers.get('Cache-Control')).toContain('no-cache');
    } finally {
      await res.body?.cancel();
    }
  });

  it('delivers initial connection and pubsub opportunity events through the stream', async () => {
    const req = new NextRequest('http://localhost:3000/api/harvester/stream', { headers: { 'x-sbr-secret-key': 'test-sbr-secret' } });
    const res = await GET(req);

    expect(res.body).toBeDefined();
    const reader = res.body!.getReader();
    try {
      const decoder = new TextDecoder();

      // 1. Read first chunk (initial connected event)
      const chunk1 = await reader.read();
      expect(chunk1.done).toBe(false);
      const text1 = decoder.decode(chunk1.value);
      expect(text1).toContain('event: connected');
      expect(text1).toContain('Sierra Harvester Live Stream');

      // 2. Publish an opportunity through sharedPubSub
      await sharedPubSub.publishHarvesterEvent({
        id: 'SE-TEST-HYP-001',
        compound: 'Hyde Park',
        type: 'Villa',
        price: 15500000,
        areaSqm: 320,
        pricePerSqm: 48437,
        mode: 'sale',
        discountPct: 9.5,
        hotDeal: true,
        lat: 30.008,
        lng: 31.645,
      });

      // 3. Read transmitted opportunity event
      const chunk2 = await reader.read();
      expect(chunk2.done).toBe(false);
      const text2 = decoder.decode(chunk2.value);
      expect(text2).toContain('event: opportunity');
      expect(text2).toContain('Hyde Park');
      expect(text2).toContain('15500000');
      expect(text2).toContain('"hotDeal":true');

      // Zero PII check: Ensure no phone numbers or personal keys exist in the payload
      expect(text2).not.toContain('phone');
      expect(text2).not.toContain('+20');
      expect(text2).not.toContain('brokerContact');
    } finally {
      await reader.cancel();
    }
  });
});
