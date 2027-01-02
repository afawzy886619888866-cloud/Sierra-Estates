jest.mock('server-only', () => ({}));

import {
  buildWhatsAppCatalogDeck,
  normalizeCatalogUnit,
} from '@/lib/server/openclaw-whatsapp-tools';

describe('openclaw-whatsapp-tools', () => {
  it('builds a grounded Arabic catalog deck with R2 cover photos and public /u/ links', () => {
    const deck = buildWhatsAppCatalogDeck(
      [
        {
          id: '11111111-1111-1111-1111-111111111111',
          code: 'SE-SL-1042',
          compound: 'Mivida',
          deal_type: 'sale',
          property_type: 'Apartment',
          price: 11500000,
          area_sqm: 185,
          bedrooms: 3,
          photos: ['https://media.sierra-estates.net/units/SE-SL-1042/0.webp'],
        },
        {
          id: '22222222-2222-2222-2222-222222222222',
          code: 'SE-RNT-2088',
          compound: 'Hyde Park',
          deal_type: 'rent',
          property_type: 'Villa',
          price: 85000,
          area_sqm: 310,
          bedrooms: 4,
          img: 'https://media.sierra-estates.net/units/SE-RNT-2088/0.webp',
        },
      ],
      { lang: 'ar', maxUnits: 5 },
    );

    expect(deck.units).toHaveLength(2);
    expect(deck.mediaItems).toHaveLength(2);
    expect(deck.summaryText).toContain('SE-SL-1042');
    expect(deck.summaryText).toContain('Mivida');
    expect(deck.summaryText).toContain('11,500,000');
    expect(deck.summaryText).toContain('/u/SE-SL-1042');
    expect(deck.mediaItems[0].url).toBe('https://media.sierra-estates.net/units/SE-SL-1042/0.webp');
  });

  it('omits /u/ link when code is a raw UUID fallback', () => {
    const unit = normalizeCatalogUnit({
      id: '33333333-3333-3333-3333-333333333333',
      compound: 'Eastown',
      price: 9000000,
    });
    expect(unit.publicLink).toBeNull();
    expect(unit.coverPhoto).toBeNull();
  });

  it('returns an honest empty catalog message when no rows match', () => {
    const deck = buildWhatsAppCatalogDeck([], { lang: 'en' });
    expect(deck.units).toEqual([]);
    expect(deck.mediaItems).toEqual([]);
    expect(deck.summaryText).toContain('No currently eligible units');
  });
});
