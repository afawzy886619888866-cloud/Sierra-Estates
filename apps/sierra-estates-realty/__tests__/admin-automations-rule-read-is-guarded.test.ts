/**
 * READING AN AUTOMATION RULE IS AN ADMIN ACTION (2027-01-02)
 * ─────────────────────────────────────────────────────────────────────────────
 * /api/admin/automations/[id] guarded its PUT and DELETE with verifyAdminRequest
 * and left its GET open: the parameter was named `_req` and never looked at, so
 * anyone who knew a rule id could read its trigger, conditions, actions and
 * execution settings. The sweep of every admin route handler on 2027-01-02
 * found this to be the one handler under /api/admin with no authentication.
 *
 * `/api/admin/*` is not covered by the proxy's gates; a route there is closed
 * only by the guard it carries itself.
 */
const mockVerifyAdminRequest = jest.fn(async () => ({ authenticated: false, method: 'none' }));

jest.mock('@/lib/server/auth-guard', () => ({
  verifyAdminRequest: (...args: unknown[]) => mockVerifyAdminRequest(...(args as [])),
}));

const mockGetRecord = jest.fn(async () => ({
  id: 'rule-1',
  name: 'Nightly digest',
  actions: [{ type: 'webhook', url: 'https://example.test/hook' }],
}));

jest.mock('@sierra-estates/db', () => ({
  getRecord: (...args: unknown[]) => mockGetRecord(...(args as [])),
  updateRecord: jest.fn(),
  deleteRecord: jest.fn(),
}));

jest.mock('@/lib/logger', () => ({
  logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn() },
}));

import { GET } from '@/app/(en)/api/admin/automations/[id]/route';

function call(id = 'rule-1') {
  const req = new Request(`https://sierra-estates.net/api/admin/automations/${id}`) as never;
  return GET(req, { params: Promise.resolve({ id }) });
}

describe('GET /api/admin/automations/[id]', () => {
  beforeEach(() => {
    mockVerifyAdminRequest.mockReset();
    mockGetRecord.mockClear();
  });

  it('answers 401 to a caller with no admin session, and reads nothing', async () => {
    mockVerifyAdminRequest.mockResolvedValue({ authenticated: false, method: 'none' });

    const res = await call();

    expect(res.status).toBe(401);
    expect(mockGetRecord).not.toHaveBeenCalled();
  });

  it('returns the rule to an admin session', async () => {
    mockVerifyAdminRequest.mockResolvedValue({
      authenticated: true,
      method: 'session-cookie',
      role: 'admin',
      uid: 'operator-1',
    });

    const res = await call();
    const data = await res.json();

    expect(res.status).toBe(200);
    expect(data.success).toBe(true);
    expect(data.rule.id).toBe('rule-1');
    expect(mockGetRecord).toHaveBeenCalledWith('automation_rules', 'rule-1');
  });

  it('says 404, to an admin, when the rule does not exist', async () => {
    mockVerifyAdminRequest.mockResolvedValue({ authenticated: true, method: 'session-cookie', role: 'admin' });
    mockGetRecord.mockResolvedValueOnce(null);

    const res = await call('missing');

    expect(res.status).toBe(404);
  });
});
