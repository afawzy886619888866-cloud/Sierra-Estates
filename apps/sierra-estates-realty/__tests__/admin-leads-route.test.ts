const listRecordsMock = jest.fn();
const verifyAdminRequestMock = jest.fn();

jest.mock('@sierra-estates/db', () => ({
  listRecords: (...args: unknown[]) => listRecordsMock(...args),
  insertRecord: jest.fn(),
}));

jest.mock('@/lib/server/auth-guard', () => ({
  verifyAdminRequest: (...args: unknown[]) => verifyAdminRequestMock(...args),
  // The leads route now serves partner accounts too (scoped reads) — the
  // legacy tests exercise it as staff, so the portal guard resolves admin.
  verifyPortalRequest: (...args: unknown[]) =>
    verifyAdminRequestMock(...args).then((r: any) =>
      r?.authenticated ? { ...r, access: 'admin', scope: null } : { authenticated: false, method: 'none' }
    ),
}));

import { GET } from '@/app/(en)/api/admin/leads/route';
import { NextRequest } from 'next/server';

const makeReq = () => new NextRequest('http://localhost:3000/api/admin/leads');

describe('GET /api/admin/leads', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    verifyAdminRequestMock.mockResolvedValue({ authenticated: true, uid: 'admin-1' });
    listRecordsMock.mockResolvedValue([]);
  });

  test('rejects unauthenticated requests', async () => {
    verifyAdminRequestMock.mockResolvedValue({ authenticated: false });

    const res = await GET(makeReq());

    expect(res.status).toBe(401);
    expect(listRecordsMock).not.toHaveBeenCalled();
  });

  test('reads the leads table exactly once, not twice', async () => {
    // Regression guard: this route used to query 'leads' a second time as if it
    // were a collection distinct from COLLECTIONS.stakeholders and merge the
    // results — COLLECTIONS.stakeholders IS 'leads', so it was fetching and
    // merging the same data with itself.
    listRecordsMock.mockResolvedValue([
      { id: 'lead-1', fullName: 'Jane', phone: '+201000000000', source: 'website' },
    ]);

    const res = await GET(makeReq());
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(listRecordsMock).toHaveBeenCalledTimes(1);
    expect(listRecordsMock.mock.calls[0][0]).toBe('leads');
    expect(body.leads).toHaveLength(1);
    expect(body.leads[0].source).toBe('website');
  });

  test('leaves archived leads out of the default list and counts them', async () => {
    // The dashboard above this list already excludes archived leads from every
    // figure. The list used to render them anyway, so a row the numbers had
    // stopped counting still appeared as a customer in front of an advisor.
    listRecordsMock.mockResolvedValue([
      { id: 'lead-1', fullName: 'Jane', phone: '+201000000000', source: 'website' },
      { id: 'lead-2', fullName: 'Instinct verification', phone: '+201000000001', archived: true },
    ]);

    const res = await GET(makeReq());
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.leads.map((l: { id: string }) => l.id)).toEqual(['lead-1']);
    expect(body.archivedCount).toBe(1);
    expect(body.includeArchived).toBe(false);
  });

  test('?includeArchived=1 shows them again', async () => {
    listRecordsMock.mockResolvedValue([
      { id: 'lead-1', fullName: 'Jane', phone: '+201000000000', source: 'website' },
      { id: 'lead-2', fullName: 'Instinct verification', phone: '+201000000001', archived: true },
    ]);

    const res = await GET(new NextRequest('http://localhost:3000/api/admin/leads?includeArchived=1'));
    const body = await res.json();

    expect(body.leads).toHaveLength(2);
    expect(body.includeArchived).toBe(true);
    expect(body.archivedCount).toBe(1);
  });
});
