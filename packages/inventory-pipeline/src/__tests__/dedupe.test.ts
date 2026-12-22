import { describe, expect, it } from 'vitest';
import {
  AREA_TOLERANCE,
  PRICE_TOLERANCE,
  dedupeBucketKey,
  isDuplicate,
  isFingerprintable,
  normalizedPhone,
  probeDedupeIndex,
  buildDedupeIndex,
} from '../dedupe';
import {
  normalizeInventoryText,
  normalizePhone,
  normalizeUnitType,
  parseArea,
  parseBedrooms,
  normalizeDealType,
  parsePrice,
} from '../normalize';

const base = {
  compound: 'Mountain View',
  propertyType: 'apartment',
  bedrooms: 3,
  areaSqm: 200,
  price: 8_000_000,
  ownerPhone: '01001234567',
};

describe('normalizePhone', () => {
  it('lands every Egyptian spelling on the same national form', () => {
    expect(normalizePhone('01001234567')).toBe('01001234567');
    expect(normalizePhone('+20 100 123 4567')).toBe('01001234567');
    expect(normalizePhone('20 100 123 4567')).toBe('01001234567');
    expect(normalizePhone('201001234567')).toBe('01001234567');
    expect(normalizePhone('1001234567')).toBe('01001234567');
  });

  it('returns empty, never a fabricated number', () => {
    expect(normalizePhone(null)).toBe('');
    expect(normalizePhone(undefined)).toBe('');
    expect(normalizePhone('not a phone')).toBe('');
  });

  it('keeps non-Egyptian numbers as bare digits so two spellings still match', () => {
    expect(normalizePhone('+971 50 123 4567')).toBe('971501234567');
    expect(normalizePhone('00971501234567')).toBe('971501234567');
  });
});

describe('normalizeInventoryText', () => {
  it('collapses case, punctuation and whitespace', () => {
    expect(normalizeInventoryText('Mountain View')).toBe('mountain view');
    expect(normalizeInventoryText('  mountain   view ')).toBe('mountain view');
    expect(normalizeInventoryText('MOUNTAIN-VIEW')).toBe('mountain view');
  });

  it('folds accents so "Mivida" and "Mívída" bucket together', () => {
    expect(normalizeInventoryText('Mívída')).toBe(normalizeInventoryText('Mivida'));
  });

  it('trims, so a padded string is not a different compound', () => {
    expect(normalizeInventoryText(' Mountain View ')).toBe('mountain view');
  });

  it('keeps Arabic, so a compound written in Arabic has an identity', () => {
    // This used to assert the opposite, that Arabic folded to ''. That was the
    // defect written down as a rule: a row whose compound is Arabic normalized
    // to nothing, `isFingerprintable` refused it, and the ingest pipeline could
    // not write it at all. On 2026-12-22 the research sweep's units were refused
    // 2 of 2 with "no dedupe fingerprint" for exactly this reason.
    expect(normalizeInventoryText('ميفيدا')).toBe('ميفيدا');
    expect(normalizeUnitType('شقة')).toBe('شقة');
    expect(normalizeInventoryText('وايت ريزدنس')).not.toBe('');
    // Latin still folds as before: the change widens the class, it does not
    // change what the class does to Latin text.
    expect(normalizeInventoryText(' Mountain View ')).toBe('mountain view');
  });
});

describe('parsePrice / parseArea / parseBedrooms / parseDealType', () => {
  it('parses "8.34M", thousands separators and plain numbers', () => {
    expect(parsePrice('8.34M')).toBe(8_340_000);
    expect(parsePrice('8,500,000')).toBe(8_500_000);
    expect(parsePrice(12500000)).toBe(12_500_000);
  });

  it('never invents a price from "POA"', () => {
    expect(parsePrice('POA')).toBe(0);
    expect(parsePrice('')).toBe(0);
    expect(parsePrice(null)).toBe(0);
  });

  it('parses area with unit suffixes', () => {
    expect(parseArea('175 m²')).toBe(175);
    expect(parseArea('١٧٥')).toBe(0); // Arabic-Indic digits are not silently guessed
    expect(parseArea(210.5)).toBe(210.5);
  });

  it('treats studio as zero bedrooms', () => {
    expect(parseBedrooms('studio')).toBe(0);
    expect(parseBedrooms('Studio')).toBe(0);
    expect(parseBedrooms('3')).toBe(3);
    expect(parseBedrooms(null)).toBe(0);
  });

  it('detects rent from PF offering types and Arabic', () => {
    expect(normalizeDealType('RR')).toBe('rent');
    expect(normalizeDealType('rent')).toBe('rent');
    expect(normalizeDealType('ايجار')).toBe('rent');
    expect(normalizeDealType('sale')).toBe('sale');
    expect(normalizeDealType(undefined)).toBe('sale');
  });
});

describe('dedupeBucketKey', () => {
  it('is stable across compound spelling and phone formatting', () => {
    expect(dedupeBucketKey({ ...base, compound: 'mountain  view', ownerPhone: '+201001234567' }))
      .toBe(dedupeBucketKey(base));
  });

  it('changes when the seller changes', () => {
    expect(dedupeBucketKey({ ...base, ownerPhone: '01115556666' }))
      .not.toBe(dedupeBucketKey(base));
  });

  it('changes when the unit type or bedroom count changes', () => {
    expect(dedupeBucketKey({ ...base, propertyType: 'villa' })).not.toBe(dedupeBucketKey(base));
    expect(dedupeBucketKey({ ...base, bedrooms: 4 })).not.toBe(dedupeBucketKey(base));
  });
});

describe('isDuplicate — the composite rule', () => {
  it('matches an identical unit', () => {
    expect(isDuplicate(base, { ...base }).duplicate).toBe(true);
  });

  it('matches inside the ±3 % area window', () => {
    expect(isDuplicate(base, { ...base, areaSqm: 206 }).duplicate).toBe(true);
    expect(isDuplicate(base, { ...base, areaSqm: 194 }).duplicate).toBe(true);
  });

  it('rejects outside the ±3 % area window', () => {
    const decision = isDuplicate(base, { ...base, areaSqm: 207 });
    expect(decision.duplicate).toBe(false);
    expect(decision.reason).toBe('area_out_of_tolerance');
  });

  it('matches inside the ±5 % price window', () => {
    expect(isDuplicate(base, { ...base, price: 8_400_000 }).duplicate).toBe(true);
    expect(isDuplicate(base, { ...base, price: 7_600_000 }).duplicate).toBe(true);
  });

  it('rejects outside the ±5 % price window', () => {
    const decision = isDuplicate(base, { ...base, price: 8_400_001 });
    expect(decision.duplicate).toBe(false);
    expect(decision.reason).toBe('price_out_of_tolerance');
  });

  it('rejects a different seller even when everything else matches', () => {
    const decision = isDuplicate(base, { ...base, ownerPhone: '01115556666' });
    expect(decision.duplicate).toBe(false);
    expect(decision.reason).toBe('phone_mismatch');
  });

  it('rejects a different compound', () => {
    expect(isDuplicate(base, { ...base, compound: 'Palm Hills' }).reason).toBe('compound_mismatch');
  });

  it('rejects a different bedroom count', () => {
    expect(isDuplicate(base, { ...base, bedrooms: 2 }).reason).toBe('bedrooms_mismatch');
  });

  it('exposes the measured deltas so a reviewer can see why', () => {
    const decision = isDuplicate(base, { ...base, areaSqm: 204 });
    expect(decision.areaDeltaPct).toBeCloseTo(0.02, 5);
    expect(decision.priceDeltaPct).toBe(0);
  });

  it('is order-insensitive for the tolerance check', () => {
    const a = { ...base, areaSqm: 100 };
    const b = { ...base, areaSqm: 102.9 };
    expect(isDuplicate(a, b).duplicate).toBe(true);
    expect(isDuplicate(b, a).duplicate).toBe(true);
  });
});

describe('isFingerprintable', () => {
  it('refuses to fingerprint a row with no area or price', () => {
    expect(isFingerprintable(base)).toBe(true);
    expect(isFingerprintable({ ...base, areaSqm: 0 })).toBe(false);
    expect(isFingerprintable({ ...base, price: 0 })).toBe(false);
    expect(isFingerprintable({ ...base, compound: '' })).toBe(false);
  });
});

describe('probeDedupeIndex', () => {
  it('prefers the owner row when both an owner and a broker copy match', () => {
    const index = buildDedupeIndex([
      { ...base, id: 'broker-row', sourceTier: 'broker_top_50' },
      { ...base, id: 'owner-row', sourceTier: 'owner' },
    ]);
    const result = probeDedupeIndex(base, index);
    expect(result.match?.id).toBe('owner-row');
    expect(result.decision.duplicate).toBe(true);
  });

  it('reports a phone mismatch rather than a silent no-match', () => {
    const index = buildDedupeIndex([{ ...base, id: 'row' }]);
    const result = probeDedupeIndex({ ...base, ownerPhone: '01115556666' }, index);
    expect(result.match).toBeNull();
    expect(result.decision.reason).toBe('phone_mismatch');
  });

  it('adopts a phoneless row when the candidate carries a phone', () => {
    const index = buildDedupeIndex([{ ...base, id: 'unowned', ownerPhone: null }]);
    const result = probeDedupeIndex({ ...base, ownerPhone: '01001234567' }, index);
    expect(result.match?.id).toBe('unowned');
    expect(result.decision.duplicate).toBe(true);
  });
});

describe('tolerance constants', () => {
  it('are the owner-specified values', () => {
    expect(AREA_TOLERANCE).toBe(0.03);
    expect(PRICE_TOLERANCE).toBe(0.05);
  });
});
