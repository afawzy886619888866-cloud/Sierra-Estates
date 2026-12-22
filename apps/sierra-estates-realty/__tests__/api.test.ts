/**
 * API smoke tests — auth boundary checks for key routes.
 * All Firebase/external services are mocked so no real credentials needed.
 */

// Mock heavy service modules so tests don't need their dependencies
jest.mock('@/lib/services/orchestrator', () => ({ OrchestratorService: { runPipeline: jest.fn().mockResolvedValue(undefined) } }));
jest.mock('@/lib/services/WhatsAppParserService', () => ({ WhatsAppParserService: { parse: jest.fn() } }));
jest.mock('@/lib/services/sheets-sync', () => ({ GoogleSheetsSync: jest.fn() }));
jest.mock('@/lib/services/coding-algorithm', () => ({ buildSierraCodeMetadata: jest.fn(() => ({})) }));
jest.mock('@/lib/server/google-sheets-rest', () => ({
  createSheets: jest.fn(() => ({ spreadsheets: { values: { get: jest.fn(), update: jest.fn(), append: jest.fn() } } })),
  loadGoogleServiceAccount: jest.fn(() => null),
  SHEETS_SCOPE: 'https://www.googleapis.com/auth/spreadsheets',
  SHEETS_READONLY_SCOPE: 'https://www.googleapis.com/auth/spreadsheets.readonly',
  CALENDAR_SCOPE: 'https://www.googleapis.com/auth/calendar',
}));

import { NextRequest } from 'next/server';

// --------------------------------------------------------------------------
// Helper: build a NextRequest-like object
// --------------------------------------------------------------------------
function makeReq(method: string, url: string, headers: Record<string, string> = {}, body?: unknown): NextRequest {
  const init: RequestInit = {
    method,
    headers: new Headers(headers),
    ...(body ? { body: JSON.stringify(body) } : {}),
  };
  return new NextRequest(new Request(`http://localhost:3000${url}`, init));
}

// --------------------------------------------------------------------------
// POST /api/orchestrate — requires X-SBR-SECRET-KEY
// --------------------------------------------------------------------------
describe('POST /api/orchestrate', () => {
  let POST: (req: NextRequest) => Promise<Response>;

  beforeAll(async () => {
    ({ POST } = await import('@/app/(en)/api/orchestrate/route'));
  });

  test('returns 401 when X-SBR-SECRET-KEY is missing', async () => {
    const req = makeReq('POST', '/api/orchestrate', {}, { docId: 'abc', collection: 'listings' });
    const res = await POST(req);
    expect(res.status).toBe(401);
  });

  test('returns 401 when X-SBR-SECRET-KEY is wrong', async () => {
    const req = makeReq('POST', '/api/orchestrate', { 'X-SBR-SECRET-KEY': 'wrong-key' }, { docId: 'abc', collection: 'listings' });
    const res = await POST(req);
    expect(res.status).toBe(401);
  });
});

