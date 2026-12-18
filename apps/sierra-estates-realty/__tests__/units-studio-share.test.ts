import {
  PUBLIC_SITE_ORIGIN,
  buildFacebookShareUrl,
  buildUnitPublicUrl,
  buildUnitShareText,
  buildWhatsAppShareUrl,
  type ShareableUnit,
} from '@/lib/units-studio/share';

const SAMPLE_UNIT: ShareableUnit = {
  id: '000b38cf-94bd-4cff-99f9-b6fbf7acd839',
  reference: 'MT-B14 3U',
  compound: 'Mivida',
  zone: 'Fifth Settlement',
  type: 'Apartment',
  bedrooms: 3,
  bathrooms: 2,
  sqm: 185,
  price: 12500000,
  currency: 'EGP',
  mode: 'sale',
  finishing: 'Ultra Super Lux',
};

describe('units-studio share link & social payload helpers', () => {
  it('builds a canonical public property URL preferring reference over uuid id', () => {
    expect(buildUnitPublicUrl(SAMPLE_UNIT)).toBe(
      `${PUBLIC_SITE_ORIGIN}/property/MT-B14%203U`,
    );
    expect(
      buildUnitPublicUrl({ id: SAMPLE_UNIT.id, reference: null }),
    ).toBe(`${PUBLIC_SITE_ORIGIN}/property/${SAMPLE_UNIT.id}`);
  });

  it('builds Arabic and English share copy with Western-digit price, specs, and URL', () => {
    const arText = buildUnitShareText(SAMPLE_UNIT, 'ar');
    expect(arText).toContain('Mivida');
    expect(arText).toContain('EGP 12,500,000');
    expect(arText).toContain('3 غرف');
    expect(arText).toContain('185 م²');
    expect(arText).toContain('https://sierra-estates.net/property/MT-B14%203U');

    const enText = buildUnitShareText(
      { ...SAMPLE_UNIT, mode: 'rent', price: 65000 },
      'en',
    );
    expect(enText).toContain('For Rent');
    expect(enText).toContain('EGP 65,000 / month');
    expect(enText).toContain('Ultra Super Lux');
    expect(enText).toContain('https://sierra-estates.net/property/MT-B14%203U');
  });

  it('handles zero or missing prices honestly without fabricating values', () => {
    const text = buildUnitShareText({ ...SAMPLE_UNIT, price: 0 }, 'en');
    expect(text).toContain('Price on request');
    expect(text).not.toContain('EGP 0');
  });

  it('builds WhatsApp and Facebook share intents pointing to the public unit page', () => {
    const waUrl = buildWhatsAppShareUrl(SAMPLE_UNIT, 'en');
    expect(waUrl.startsWith('https://wa.me/?text=')).toBe(true);
    expect(decodeURIComponent(waUrl)).toContain(
      'https://sierra-estates.net/property/MT-B14%203U',
    );

    const fbUrl = buildFacebookShareUrl(SAMPLE_UNIT);
    expect(fbUrl).toBe(
      `https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(
        'https://sierra-estates.net/property/MT-B14%203U',
      )}`,
    );
  });
});
