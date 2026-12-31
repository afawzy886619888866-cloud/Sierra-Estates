/**
 * "Listings Live Now" must be a number in the HTML, not an ellipsis waiting on
 * the inventory walk. These pin the server count and the wiring that seeds the
 * tile from it.
 */
import fs from 'node:fs';
import path from 'node:path';
import { resolveListingCount } from '@/lib/server/public-listing-count';

const read = (rel: string) => fs.readFileSync(path.join(process.cwd(), rel), 'utf-8');

describe('resolveListingCount', () => {
  it('keeps a real count', () => {
    expect(resolveListingCount(15560)).toBe(15560);
    expect(resolveListingCount(1)).toBe(1);
  });

  it('refuses numbers that would be a claim', () => {
    expect(resolveListingCount(0)).toBeNull();
    expect(resolveListingCount(-5)).toBeNull();
    expect(resolveListingCount(null)).toBeNull();
    expect(resolveListingCount(undefined)).toBeNull();
    expect(resolveListingCount(Number.NaN)).toBeNull();
  });

  it('truncates a fractional count', () => {
    expect(resolveListingCount(12.7)).toBe(12);
  });
});

describe('home page tile wiring', () => {
  it('counts on the server and passes the number down', () => {
    const page = read('app/(en)/(site)/page.tsx');
    expect(page).toContain('await countPublicListings()');
    expect(page).toContain('<HomePage initialListingCount={initialListingCount} />');
  });

  it('seeds the tile from the server count', () => {
    const home = read('app/(en)/(site)/HomePage.tsx');
    expect(home).toContain('useState<number | null>(initialListingCount)');
    // The walk may only fill the gap, never overwrite a rendered number.
    expect(home).toContain('if (initialListingCount === null && Number.isFinite(reportedTotal)');
  });
});
