/**
 * The cards showed an em dash for bathrooms on live units because they read
 * `u.bath` while /api/inventory sends `baths`. readBaths accepts either.
 */
import { readBaths } from '@/lib/site/unit-fields';

describe('readBaths', () => {
  it('reads the inventory payload field', () => {
    expect(readBaths({ baths: 4 })).toBe(4);
  });

  it('reads the catalogue field', () => {
    expect(readBaths({ bath: 3 })).toBe(3);
  });

  it('accepts numeric strings', () => {
    expect(readBaths({ baths: '5' })).toBe(5);
  });

  it('falls through zero to a real value', () => {
    expect(readBaths({ bath: 0, baths: 4 })).toBe(4);
  });

  it('returns 0 rather than NaN for missing data', () => {
    expect(readBaths({})).toBe(0);
    expect(readBaths(null)).toBe(0);
    expect(readBaths({ baths: null })).toBe(0);
    expect(readBaths({ baths: 'n/a' })).toBe(0);
  });
});
