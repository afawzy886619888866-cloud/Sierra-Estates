/**
 * Reference codes are functions of the data they name (2026-12-20).
 *
 * The failure: four places minted a reference with Math.random(), so the same
 * visitor, the same request and the same unit got a different code on every
 * render. These tests pin the replacement: same facts, same code; different
 * facts, different code; and the shapes the product already shows.
 */
import { contentCode, passCode, requestCode } from '../lib/reference-code';

describe('contentCode', () => {
  it('is deterministic', () => {
    expect(contentCode(['a', 'b', 1])).toBe(contentCode(['a', 'b', 1]));
  });

  it('separates different content, and respects order', () => {
    expect(contentCode(['a', 'b'])).not.toBe(contentCode(['b', 'a']));
    expect(contentCode(['a', 'b'])).not.toBe(contentCode(['a', 'c']));
  });

  it('treats a missing part as empty rather than inventing one', () => {
    expect(contentCode(['a', null, undefined])).toBe(contentCode(['a', '', '']));
  });

  it('honours the requested length', () => {
    expect(contentCode(['x'], 4)).toHaveLength(4);
    expect(contentCode(['x'], 6)).toHaveLength(6);
  });
});

describe('passCode', () => {
  const base = {
    campaign: 'SIERRA_CLIENT_25_OFF',
    phone: '01012345678',
    compounds: ['Mivida', 'Hyde Park'],
    mode: 'sale',
    beds: '3',
    band: 's-6-10',
  };

  it('keeps the campaign shape the product shows', () => {
    expect(passCode(base)).toMatch(/^SE-VIP25-[0-9A-Z]{6}$/);
  });

  it('gives the same visitor the same pass every time', () => {
    expect(passCode(base)).toBe(passCode({ ...base }));
  });

  it('does not depend on the order the compounds were picked in', () => {
    expect(passCode(base)).toBe(passCode({ ...base, compounds: ['Hyde Park', 'Mivida'] }));
  });

  it('separates two visitors with different numbers', () => {
    expect(passCode(base)).not.toBe(passCode({ ...base, phone: '01099999999' }));
  });

  it('normalises the phone spelling, so one number is one pass', () => {
    expect(passCode(base)).toBe(passCode({ ...base, phone: '+20 101 234 5678' }));
  });
});

describe('requestCode', () => {
  const at = new Date('2026-12-20T10:00:00Z');

  it('keeps the REQ-YYYYMMDD-XXXX shape', () => {
    expect(requestCode(at, ['01012345678', 'طلب عميل'])).toMatch(/^REQ-20261220-[0-9A-Z]{4}$/);
  });

  it('is stable within the same day and separates different requests', () => {
    const sameDay = new Date('2026-12-20T23:30:00Z');
    expect(requestCode(at, ['01012345678', 'x'])).toBe(requestCode(sameDay, ['01012345678', 'x']));
    expect(requestCode(at, ['01012345678', 'x'])).not.toBe(requestCode(at, ['01099999999', 'x']));
  });
});
