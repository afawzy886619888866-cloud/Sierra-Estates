/**
 * THREE ROUTES NO PAGE CALLS (2027-01-02)
 * ─────────────────────────────────────
 * A sweep of every route under app/(en)/api on 2027-01-02, reading each
 * against its callers, found three that no page, component or package asks
 * for, and that were open to everyone:
 *
 *   - POST /api/concierge/analyze  sent any caller's text to the project's
 *     model gateway with the server's token: an open proxy onto the AI spend.
 *   - POST /api/closer/contract    rendered a contract under the project's
 *     name from terms the caller supplied. Its GET was admin-guarded; this
 *     was not. (Pinned in no-fabrication-routes.test.ts.)
 *   - POST /api/sync/propertyfinder answered `success: true, synced: N` after
 *     reading the listings table, having sent nothing anywhere (RULES.md R3).
 *
 * The first two now refuse a caller with no staff session or service key. The
 * third says what it is instead of reporting a sync that never happened.
 */
jest.mock('@/lib/server/openclaw', () => ({
  getOpenClawGatewayConfig: jest.fn(() => ({ baseUrl: 'http://gateway.internal', token: 'server-token' })),
}));

const listRecordsMock = jest.fn(async () => [{ id: 'listing-1' }]);

jest.mock('@sierra-estates/db', () => ({
  listRecords: (...args: unknown[]) => listRecordsMock(...(args as [])),
}));

import { POST as analyzePOST } from '@/app/(en)/api/concierge/analyze/route';
import { POST as syncPOST } from '@/app/(en)/api/sync/propertyfinder/route';

const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  new Request(`http://localhost:3000${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });

describe('POST /api/concierge/analyze — not an open proxy', () => {
  const originalFetch = global.fetch;

  afterEach(() => {
    global.fetch = originalFetch;
  });

  it('refuses a caller with no staff session or service key, and sends nothing to the model gateway', async () => {
    global.fetch = jest.fn();

    const res = await analyzePOST(post('/api/concierge/analyze', { text: 'Amara 3 beds 4m' }));

    expect(res.status).toBe(401);
    expect(global.fetch).not.toHaveBeenCalled();
  });
});

describe('POST /api/sync/propertyfinder — no success for a sync that does not happen', () => {
  it('says it does not sync, reads nothing, and does not answer success', async () => {
    const res = await syncPOST();

    expect(res.status).toBe(501);
    const data = await res.json();
    expect(data.success).toBe(false);
    expect(data.synced).toBeUndefined();
    expect(listRecordsMock).not.toHaveBeenCalled();
  });
});
