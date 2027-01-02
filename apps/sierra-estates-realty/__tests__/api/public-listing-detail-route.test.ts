const readPublicListingMock = jest.fn();

jest.mock('@/lib/server/public-listing-detail', () => ({
  readPublicListing: (...args: unknown[]) => readPublicListingMock(...args),
}));

import { GET } from '@/app/(en)/api/listings/[id]/route';

describe('GET /api/listings/[id]', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('allows public CDNs to cache successful listing detail responses', async () => {
    readPublicListingMock.mockResolvedValueOnce({
      id: 'listing-1',
      code: 'PF-1',
      title: 'Apartment',
    });

    const response = await GET(
      new Request('http://localhost/api/listings/listing-1'),
      { params: Promise.resolve({ id: 'listing-1' }) },
    );

    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe(
      'public, max-age=60, s-maxage=300, stale-while-revalidate=600',
    );
  });

  it('allows public CDNs to cache missing listings but never outages', async () => {
    readPublicListingMock.mockResolvedValueOnce(null);

    const notFound = await GET(
      new Request('http://localhost/api/listings/missing'),
      { params: Promise.resolve({ id: 'missing' }) },
    );
    expect(notFound.status).toBe(404);
    expect(notFound.headers.get('cache-control')).toBe(
      'public, max-age=60, s-maxage=300, stale-while-revalidate=600',
    );

    readPublicListingMock.mockRejectedValueOnce(new Error('outage'));
    const unavailable = await GET(
      new Request('http://localhost/api/listings/listing-1'),
      { params: Promise.resolve({ id: 'listing-1' }) },
    );
    expect(unavailable.status).toBe(503);
    expect(unavailable.headers.get('cache-control')).toBe('no-store');
  });
});
