/** @jest-environment node */
const mockLimit = jest.fn();
const mockServe = jest.fn();
const mockLimiter = jest.fn();
jest.mock('@/lib/server/rate-limit', () => ({
  applyRateLimit: (...args: unknown[]) => mockLimit(...args),
  publicEndpointLimiter: (...args: unknown[]) => mockLimiter(...args),
}));
jest.mock('@/lib/server/inventory-sheet-csv', () => ({
  serveInventorySheetCsv: (...args: unknown[]) => mockServe(...args),
}));
import { GET as all } from '@/app/(en)/api/inventory/sheets/all/route';
import { GET as rent } from '@/app/(en)/api/inventory/sheets/rent/route';
import { GET as resale } from '@/app/(en)/api/inventory/sheets/resale/route';
beforeEach(() => jest.clearAllMocks());
it.each([['all', all], ['rent', rent], ['resale', resale]] as const)('%s checks rate limit before serving', async (mode, handler) => {
  const request = new Request('https://example.invalid/api/inventory/sheets/' + mode);
  const blocked = new Response('limited', { status: 429 });
  mockLimit.mockResolvedValueOnce(blocked);
  expect(await handler(request)).toBe(blocked);
  expect(mockLimit).toHaveBeenCalledWith(request, expect.any(Function));
  expect(mockServe).not.toHaveBeenCalled();
  mockLimit.mockResolvedValueOnce(null);
  const csv = new Response('safe csv');
  mockServe.mockResolvedValueOnce(csv);
  expect(await handler(request)).toBe(csv);
  expect(mockServe).toHaveBeenCalledWith(mode);
});
