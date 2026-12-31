/**
 * Tests: /api/admin/applicants — archived rows stay out of the funnel.
 *
 * Why (2026-12-21). The rule on this database is archive, never delete: a real
 * lead was once destroyed by an agent testing DELETE. career_applications had
 * nowhere to record that, so test rows could only be left visible or deleted.
 * Migration 083 adds `archived`, and the console needs two things to be true:
 * archived rows are excluded by default, and they are still reachable when
 * someone asks for them.
 */
const listRecords = jest.fn();
const verifyAdminRequest = jest.fn();

jest.mock('@sierra-estates/db', () => ({ listRecords: (...a: unknown[]) => listRecords(...a) }));
jest.mock('@/lib/server/auth-guard', () => ({
  verifyAdminRequest: (...a: unknown[]) => verifyAdminRequest(...a),
  unauthorizedResponse: () => new Response('unauthorized', { status: 401 }),
}));
jest.mock('@/lib/logger', () => ({ logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() } }));

import { GET } from '../app/(en)/api/admin/applicants/route';

function request(query = '') {
  return new Request(`https://admin.sierra-estates.net/api/admin/applicants${query}`) as never;
}

beforeEach(() => {
  jest.clearAllMocks();
  verifyAdminRequest.mockResolvedValue({ authenticated: true });
  listRecords.mockResolvedValue([]);
});

it('excludes archived rows by default', async () => {
  await GET(request());
  const [, options] = listRecords.mock.calls[0] as [string, { where: { column: string; value: unknown }[] }];
  expect(options.where).toContainEqual({ column: 'archived', value: false });
});

it('includes them when asked, so an archived row is never unreachable', async () => {
  await GET(request('?archived=1'));
  const [, options] = listRecords.mock.calls[0] as [string, { where: { column: string; value: unknown }[] }];
  expect(options.where.some((entry) => entry.column === 'archived')).toBe(false);
});

it('keeps the status filter alongside the archived one', async () => {
  await GET(request('?status=hired'));
  const [, options] = listRecords.mock.calls[0] as [string, { where: { column: string; value: unknown }[] }];
  expect(options.where).toContainEqual({ column: 'status', value: 'hired' });
  expect(options.where).toContainEqual({ column: 'archived', value: false });
});

it('still works when the database is behind the code and has no archived column', async () => {
  listRecords
    .mockRejectedValueOnce(new Error('column applicants.archived does not exist'))
    .mockResolvedValueOnce([]);
  const res = await GET(request());
  expect(res.status).toBe(200);
  // The retry drops both the column and the filter rather than failing the page.
  const [, retry] = listRecords.mock.calls[1] as [string, { where: { column: string }[] }];
  expect(retry.where.some((entry) => entry.column === 'archived')).toBe(false);
});
