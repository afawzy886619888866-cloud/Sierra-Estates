/**
 * WHO SAYS A LISTING CAME FROM INSIDE (2027-01-02)
 * ─────────────────────────────────────────────
 * /api/listings/add puts a unit straight on the site when a submission is
 * internal: status active, publishStatus PUBLISHABLE, verified, publishToClient
 * (AddListingPipeline.ts). Every other submission waits in the review queue.
 *
 * "Internal" was decided by credentials OR by a `submitterRole` field in the
 * request body, and the public Add-Listing form offers the value
 * 'Internal Agent' to every visitor. Choosing that option was enough to skip
 * the review queue.
 *
 * These tests pin that the decision comes from credentials alone, and that the
 * declared role still reaches the listing so a reviewer can see it.
 */
const mockProcessAddListing = jest.fn(async () => ({
  ok: true as const,
  unitCode: 'NC-MIV-APT-F2-175M',
  listingId: 'listing-1',
  action: 'created' as const,
  photos: ['https://example.test/1.jpg'],
  sheetSync: { masterInventory: true, realAvailable: true, ownersMaster: false },
  telegram: { ok: true },
}));

jest.mock('@/lib/services/AddListingPipeline', () => ({
  processAddListing: (...args: unknown[]) => mockProcessAddListing(...(args as [])),
}));

const mockVerifyInventoryAgentOrAdmin = jest.fn(async () => ({ authenticated: false, method: 'none' }));

jest.mock('@/lib/server/auth-guard', () => ({
  verifyInventoryAgentOrAdmin: (...args: unknown[]) => mockVerifyInventoryAgentOrAdmin(...(args as [])),
}));

jest.mock('next/cache', () => ({
  revalidateTag: jest.fn(),
  revalidatePath: jest.fn(),
}));

import { POST } from '@/app/(en)/api/listings/add/route';

const COMPLETE = {
  submitterRole: 'Direct Owner',
  contactName: 'أحمد فوزي',
  phone: '01022844661',
  transaction: 'Sale',
  category: 'Apartment',
  compound: 'Mivida',
  areaSqm: 175,
  bedrooms: 3,
  bathrooms: 2,
  finishing: 'Fully Finished',
  priceEgp: 12_000_000,
  availability: 'Available',
  photos: ['data:image/jpeg;base64,AAAA'],
};

function request(body: unknown) {
  return {
    headers: { get: () => null },
    json: async () => body,
  } as unknown as Parameters<typeof POST>[0];
}

type PipelineOptions = { isInternal?: boolean };

function pipelineCall() {
  expect(mockProcessAddListing).toHaveBeenCalledTimes(1);
  const [input, options] = mockProcessAddListing.mock.calls[0] as [Record<string, unknown>, PipelineOptions];
  return { input, options };
}

describe('/api/listings/add — "internal" is decided by credentials, not by the body', () => {
  beforeEach(() => {
    mockProcessAddListing.mockClear();
    mockVerifyInventoryAgentOrAdmin.mockReset();
  });

  it('an anonymous caller who declares "Internal Agent" in the body waits for review', async () => {
    mockVerifyInventoryAgentOrAdmin.mockResolvedValue({ authenticated: false, method: 'none' });

    const res = await POST(request({ ...COMPLETE, submitterRole: 'Internal Agent' }));

    expect(res.status).toBe(201);
    expect(pipelineCall().options.isInternal).toBe(false);
  });

  it('an anonymous owner waits for review', async () => {
    mockVerifyInventoryAgentOrAdmin.mockResolvedValue({ authenticated: false, method: 'none' });

    const res = await POST(request(COMPLETE));

    expect(res.status).toBe(201);
    expect(pipelineCall().options.isInternal).toBe(false);
  });

  it('still hands the declared role to the listing, so a reviewer can see who claimed it', async () => {
    mockVerifyInventoryAgentOrAdmin.mockResolvedValue({ authenticated: false, method: 'none' });

    await POST(request({ ...COMPLETE, submitterRole: 'Internal Agent' }));

    expect(pipelineCall().input.submitterRole).toBe('Internal Agent');
  });

  it('a signed-in console operator publishes directly, whatever role the body names', async () => {
    mockVerifyInventoryAgentOrAdmin.mockResolvedValue({
      authenticated: true,
      access: 'admin',
      uid: 'operator-1',
      email: 'admin@sierra-estates.net',
      role: 'admin',
      method: 'session-cookie',
    });

    const res = await POST(request({ ...COMPLETE, submitterRole: 'Direct Owner' }));

    expect(res.status).toBe(201);
    expect(pipelineCall().options.isInternal).toBe(true);
  });
});
