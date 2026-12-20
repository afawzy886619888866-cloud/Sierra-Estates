/**
 * A route that cannot work on the deployed Worker says so (2026-12-20, R7).
 *
 * Five routes read files relative to process.cwd() and answered an empty list
 * or `skipped: true` when the file was not there, which reads as "nothing
 * there". The shared answer is a 503 that names the route, the path and the
 * change that would make it work.
 */
jest.mock('next/server', () => ({
  NextResponse: {
    json: (body: unknown, init?: { status?: number; headers?: Record<string, string> }) => ({
      status: init?.status ?? 200,
      body,
      headers: init?.headers ?? {},
    }),
  },
}));

import {
  HOST_FILESYSTEM_UNAVAILABLE,
  hostFileUnavailable,
} from '../lib/server/host-files';

describe('hostFileUnavailable', () => {
  const res = hostFileUnavailable({
    route: '/api/inventory/download',
    reads: 'the "9k" inventory export',
    path: '/var/task/data/master-inventory-9k.json',
    realFix: 'serve the export from the database instead of a file',
  }) as unknown as { status: number; body: any; headers: Record<string, string> };

  it('is a failure, not an empty result', () => {
    expect(res.status).toBe(503);
    expect(res.body.success).toBe(false);
    expect(res.body.error).toBe(HOST_FILESYSTEM_UNAVAILABLE);
  });

  it('names the route, the path, and what would fix it', () => {
    expect(res.body.route).toBe('/api/inventory/download');
    expect(res.body.message).toContain('/var/task/data/master-inventory-9k.json');
    expect(res.body.message).toContain('not "nothing there"');
    expect(res.body.realFix).toBe('serve the export from the database instead of a file');
  });

  it('is never cached', () => {
    expect(res.headers['Cache-Control']).toBe('no-store');
  });
});
