/**
 * @jest-environment node
 *
 * /api/admin/pf-leads/bulk — handing selected Property Finder leads to a person.
 *
 * The behaviour that matters here is what the route refuses: an unauthenticated
 * caller, a body that is not an assignment, ids that are not lead ids, and a
 * target that is not an active person who can own a lead. The happy path is
 * pinned to one database statement over every selected id, because a per-row
 * loop is what leaves a book half-assigned when something fails midway.
 */
import { NextRequest } from 'next/server';

const verifyAdminRequestMock = jest.fn();
jest.mock('@/lib/server/auth-guard', () => ({
  verifyAdminRequest: (...args: unknown[]) => verifyAdminRequestMock(...args),
  unauthorizedResponse: (msg?: string) =>
    new Response(JSON.stringify({ error: msg || 'Unauthorized' }), {
      status: 401,
      headers: { 'Content-Type': 'application/json' },
    }),
}));

const getRecordMock = jest.fn();
const updateMock = jest.fn();
const inMock = jest.fn();
const selectMock = jest.fn();

jest.mock('@sierra-estates/db', () => ({
  getRecord: (...args: unknown[]) => getRecordMock(...args),
  getSupabaseAdmin: () => ({
    from: () => ({
      update: (values: unknown) => {
        updateMock(values);
        return {
          in: (column: string, ids: unknown) => {
            inMock(column, ids);
            return { select: () => selectMock() };
          },
        };
      },
    }),
  }),
}));

jest.mock('@/lib/logger', () => ({
  logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn() },
}));

const OWNER_ID = '37284816-53f2-417e-9db4-a02b16992d5d';
const LEAD_A = 'b96ab72f-258f-43df-bb7e-2fb0e80f1a35';
const LEAD_B = '0f0b6f5e-6f3a-4a5f-9a0e-6a1f2c3d4e5f';

const loadRoute = async () => {
  const mod = await import('../app/(en)/api/admin/pf-leads/bulk/route');
  return mod.POST;
};

const post = (body: unknown) =>
  new NextRequest('http://localhost:3000/api/admin/pf-leads/bulk', {
    method: 'POST',
    body: JSON.stringify(body),
  });

describe('POST /api/admin/pf-leads/bulk', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    verifyAdminRequestMock.mockResolvedValue({ authenticated: true, role: 'admin', uid: OWNER_ID });
    getRecordMock.mockResolvedValue({
      id: OWNER_ID,
      fullName: 'Ahmed Fawzy — Owner & CEO',
      email: 'a.fawzy8866@gmail.com',
      role: 'admin',
      status: 'active',
    });
    selectMock.mockResolvedValue({ data: [{ id: LEAD_A }, { id: LEAD_B }], error: null });
  });

  it('rejects an unauthenticated caller', async () => {
    verifyAdminRequestMock.mockResolvedValueOnce({ authenticated: false });
    const POST = await loadRoute();
    const res = await POST(post({ action: 'assign', ids: [LEAD_A], assignedTo: OWNER_ID }));
    expect(res.status).toBe(401);
    expect(updateMock).not.toHaveBeenCalled();
  });

  it('rejects any action other than assign', async () => {
    const POST = await loadRoute();
    const res = await POST(post({ action: 'delete', ids: [LEAD_A], assignedTo: OWNER_ID }));
    expect(res.status).toBe(400);
    expect(updateMock).not.toHaveBeenCalled();
  });

  it('rejects an empty selection', async () => {
    const POST = await loadRoute();
    const res = await POST(post({ action: 'assign', ids: [], assignedTo: OWNER_ID }));
    expect(res.status).toBe(400);
    expect(updateMock).not.toHaveBeenCalled();
  });

  it('rejects an id that is not a lead id', async () => {
    const POST = await loadRoute();
    const res = await POST(post({ action: 'assign', ids: [LEAD_A, 'DROP TABLE leads'], assignedTo: OWNER_ID }));
    expect(res.status).toBe(400);
    expect(updateMock).not.toHaveBeenCalled();
  });

  it('rejects a target that does not exist', async () => {
    getRecordMock.mockResolvedValueOnce(null);
    const POST = await loadRoute();
    const res = await POST(post({ action: 'assign', ids: [LEAD_A], assignedTo: OWNER_ID }));
    expect(res.status).toBe(400);
    expect(updateMock).not.toHaveBeenCalled();
  });

  it('rejects a target whose role cannot own a lead', async () => {
    getRecordMock.mockResolvedValueOnce({
      id: OWNER_ID,
      fullName: 'WhatsApp Concierge Bot',
      role: 'service',
      status: 'active',
    });
    const POST = await loadRoute();
    const res = await POST(post({ action: 'assign', ids: [LEAD_A], assignedTo: OWNER_ID }));
    expect(res.status).toBe(400);
    expect(updateMock).not.toHaveBeenCalled();
  });

  it('rejects an inactive target', async () => {
    getRecordMock.mockResolvedValueOnce({ id: OWNER_ID, role: 'agent', status: 'suspended' });
    const POST = await loadRoute();
    const res = await POST(post({ action: 'assign', ids: [LEAD_A], assignedTo: OWNER_ID }));
    expect(res.status).toBe(400);
    expect(updateMock).not.toHaveBeenCalled();
  });

  it('assigns every selected lead in one statement and reports the count', async () => {
    const POST = await loadRoute();
    const res = await POST(post({ action: 'assign', ids: [LEAD_A, LEAD_B, LEAD_A], assignedTo: OWNER_ID }));
    const json = (await res.json()) as { updated: number; requested: number; missing: number; assignedTo: { name: string } };

    expect(res.status).toBe(200);
    expect(updateMock).toHaveBeenCalledTimes(1);
    expect(updateMock.mock.calls[0][0]).toMatchObject({ assigned_agent_id: OWNER_ID });
    // duplicates collapse, so the database sees each lead once
    expect(inMock).toHaveBeenCalledWith('id', [LEAD_A, LEAD_B]);
    expect(json.requested).toBe(2);
    expect(json.updated).toBe(2);
    expect(json.missing).toBe(0);
    expect(json.assignedTo.name).toBe('Ahmed Fawzy — Owner & CEO');
  });

  it('reports leads that no longer exist instead of pretending they were assigned', async () => {
    selectMock.mockResolvedValueOnce({ data: [{ id: LEAD_A }], error: null });
    const POST = await loadRoute();
    const res = await POST(post({ action: 'assign', ids: [LEAD_A, LEAD_B], assignedTo: OWNER_ID }));
    const json = (await res.json()) as { updated: number; missing: number };
    expect(json.updated).toBe(1);
    expect(json.missing).toBe(1);
  });

  it('surfaces a database failure as a 500 rather than a silent success', async () => {
    selectMock.mockResolvedValueOnce({ data: null, error: { message: 'permission denied' } });
    const POST = await loadRoute();
    const res = await POST(post({ action: 'assign', ids: [LEAD_A], assignedTo: OWNER_ID }));
    expect(res.status).toBe(500);
  });
});
