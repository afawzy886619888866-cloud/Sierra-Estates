import { NextRequest, NextResponse } from 'next/server';
import { POST as runAdminBotWorkflow } from '@/app/(en)/api/admin/bots/run/route';
import { POST } from '@/app/(en)/api/admin/agents/[id]/run/route';
import { verifyAdminRequest } from '@/lib/server/auth-guard';

jest.mock('@/app/(en)/api/admin/bots/run/route', () => ({
  POST: jest.fn(),
}));

jest.mock('@/lib/server/auth-guard', () => ({
  verifyAdminRequest: jest.fn(),
  unauthorizedResponse: () => NextResponse.json({ error: 'Authentication required' }, { status: 401 }),
}));

const adminAuth = {
  authenticated: true as const,
  uid: 'staff-1',
  email: 'admin@sierra-estates.net',
  role: 'admin',
  method: 'session-cookie' as const,
};

const delegatedCalls: Array<{ workflow: string; headers: Headers }> = [];

function makeRequest(id: string, body?: string, headers: HeadersInit = {}): NextRequest {
  const requestHeaders = new Headers(headers);
  if (body !== undefined) requestHeaders.set('Content-Type', 'application/json');
  return new NextRequest(`https://sierra-estates.net/api/admin/agents/${id}/run`, {
    method: 'POST',
    headers: requestHeaders,
    ...(body === undefined ? {} : { body }),
  });
}

function routeParams(id: string) {
  return { params: Promise.resolve({ id }) };
}

describe('POST /api/admin/agents/[id]/run', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    delegatedCalls.length = 0;
    jest.mocked(verifyAdminRequest).mockResolvedValue(adminAuth);
    jest.mocked(runAdminBotWorkflow).mockImplementation(async (request) => {
      const { workflow } = (await request.json()) as { workflow: string };
      delegatedCalls.push({ workflow, headers: new Headers(request.headers) });
      return NextResponse.json({ success: true, workflow });
    });
  });

  it('rejects unauthenticated callers before dispatching to the canonical executor', async () => {
    jest.mocked(verifyAdminRequest).mockResolvedValueOnce({
      authenticated: false,
      method: 'none',
    });

    const response = await POST(makeRequest('scribe-agent'), routeParams('scribe-agent'));

    expect(response.status).toBe(401);
    expect(runAdminBotWorkflow).not.toHaveBeenCalled();
  });

  it('rejects agent IDs outside the explicit executable allowlist', async () => {
    const response = await POST(makeRequest('engine4-outreach'), routeParams('engine4-outreach'));

    expect(response.status).toBe(404);
    expect(runAdminBotWorkflow).not.toHaveBeenCalled();
  });

  it('rejects malformed, non-empty, or extra request bodies', async () => {
    for (const body of ['{', '{"workflow":"engine4_outreach"}', '[]']) {
      const response = await POST(makeRequest('scribe-agent', body), routeParams('scribe-agent'));
      expect(response.status).toBe(400);
    }
    expect(runAdminBotWorkflow).not.toHaveBeenCalled();
  });

  it.each([
    ['scribe-agent', 'scribe'],
    ['curator-agent', 'curator'],
    ['matchmaker-agent', 'matchmaker'],
    ['closer-agent', 'closer'],
  ])('delegates %s to the canonical %s workflow', async (agentId, workflow) => {
    const response = await POST(
      makeRequest(agentId, '{}', { cookie: 'staff-session', authorization: 'Bearer staff-token' }),
      routeParams(agentId),
    );

    expect(response.status).toBe(200);
    expect(delegatedCalls[0]).toMatchObject({ workflow });
    expect(delegatedCalls[0].headers.get('cookie')).toBe('staff-session');
    expect(delegatedCalls[0].headers.get('authorization')).toBe('Bearer staff-token');
    expect(verifyAdminRequest).toHaveBeenCalledTimes(1);
  });

  it('passes through the canonical executor response without masking downstream errors', async () => {
    const canonicalError = NextResponse.json({ error: 'workflow unavailable' }, { status: 503 });
    jest.mocked(runAdminBotWorkflow).mockResolvedValueOnce(canonicalError);

    const response = await POST(makeRequest('scribe-agent'), routeParams('scribe-agent'));

    expect(response).toBe(canonicalError);
    expect(response.status).toBe(503);
  });
});
