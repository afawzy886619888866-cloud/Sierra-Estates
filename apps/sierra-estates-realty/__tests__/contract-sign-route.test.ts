const guardMock = jest.fn();
const getRecordMock = jest.fn();
const writeMemoryMock = jest.fn();
const renderContractMock = jest.fn();

jest.mock('@/lib/server/route-guard', () => ({
  requireStaffOrServiceKey: (...args: unknown[]) => guardMock(...args),
}));

jest.mock('@sierra-estates/db', () => ({
  getRecord: (...args: unknown[]) => getRecordMock(...args),
}));

jest.mock('@sierra-estates/memory-engine', () => ({
  sharedMemory: {
    write: (...args: unknown[]) => writeMemoryMock(...args),
  },
}));

jest.mock('@/lib/services/digital-contracts', () => ({
  renderBilingualContractHtml: (...args: unknown[]) => renderContractMock(...args),
}));

import { GET, POST } from '@/app/api/contracts/[id]/sign/route';

const context = (id: string) => ({ params: Promise.resolve({ id }) });
const request = (body?: unknown) =>
  new Request('http://localhost/api/contracts/c-1/sign', {
    method: body === undefined ? 'GET' : 'POST',
    body: body === undefined ? undefined : JSON.stringify(body),
  });

describe('/api/contracts/[id]/sign', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    guardMock.mockResolvedValue(null);
    renderContractMock.mockReturnValue('<html>contract</html>');
  });

  it('rejects unauthenticated GET and POST before database or memory access', async () => {
    guardMock.mockResolvedValue(
      new Response(JSON.stringify({ error: 'unauthorized' }), { status: 401 }),
    );

    const getRes = await GET(request() as never, context('c-1'));
    const postRes = await POST(request({ signerName: 'Sam', role: 'buyer' }) as never, context('c-1'));

    expect(getRes.status).toBe(401);
    expect(postRes.status).toBe(401);
    expect(getRecordMock).not.toHaveBeenCalled();
    expect(writeMemoryMock).not.toHaveBeenCalled();
  });

  it('renders an existing contract from Supabase', async () => {
    const contract = { contractId: 'c-1', parties: {}, property: {} };
    getRecordMock.mockResolvedValueOnce(contract);

    const res = await GET(request() as never, context('c-1'));

    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/html');
    await expect(res.text()).resolves.toBe('<html>contract</html>');
    expect(getRecordMock).toHaveBeenCalledWith('contracts', 'c-1');
    expect(renderContractMock).toHaveBeenCalledWith(contract);
  });

  it('returns 404 instead of inventing a contract', async () => {
    getRecordMock.mockResolvedValueOnce(null);

    const res = await GET(request() as never, context('missing'));
    const body = await res.json();

    expect(res.status).toBe(404);
    expect(body).toEqual({ success: false, error: 'Contract missing not found' });
  });

  it('returns 502 when the contract lookup fails', async () => {
    getRecordMock.mockRejectedValueOnce(new Error('database unavailable'));

    const res = await GET(request() as never, context('c-1'));
    const body = await res.json();

    expect(res.status).toBe(502);
    expect(body).toEqual({ success: false, error: 'Contract lookup failed' });
  });

  it('rejects an unnamed signer and does not write an audit event', async () => {
    const res = await POST(request({ signerName: '   ', role: '' }) as never, context('c-1'));
    const body = await res.json();

    expect(res.status).toBe(400);
    expect(body).toMatchObject({
      success: false,
      missing: ['signerName', 'role'],
    });
    expect(writeMemoryMock).not.toHaveBeenCalled();
  });

  it('persists a real signature event before returning success', async () => {
    writeMemoryMock.mockResolvedValueOnce(undefined);

    const res = await POST(
      request({ signerName: '  Karim Mansour  ', role: '  buyer  ' }) as never,
      context('c-1'),
    );
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body).toMatchObject({
      success: true,
      contractId: 'c-1',
      status: 'signed',
      signedBy: 'Karim Mansour',
      role: 'buyer',
      auditKey: expect.stringMatching(/^contract_sign:c-1:/),
    });
    expect(writeMemoryMock).toHaveBeenCalledWith(
      body.auditKey,
      expect.objectContaining({
        contractId: 'c-1',
        signerName: 'Karim Mansour',
        role: 'buyer',
        signedAt: body.signedAt,
      }),
      expect.objectContaining({
        author: 'sierra-ops',
        tags: ['contract_signature', 'c-1', 'buyer'],
      }),
    );
  });

  it('returns 500 and does not claim success when the audit write fails', async () => {
    writeMemoryMock.mockRejectedValueOnce(new Error('memory unavailable'));

    const res = await POST(
      request({ signerName: 'Karim Mansour', role: 'buyer' }) as never,
      context('c-1'),
    );
    const body = await res.json();

    expect(res.status).toBe(500);
    expect(body).toEqual({
      success: false,
      error: 'Signature event could not be recorded to the audit trail',
    });
  });
});
