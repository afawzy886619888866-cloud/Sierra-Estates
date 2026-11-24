import { listingPhotoLinks } from '@/lib/inventory/photo-links';
import { mapPublicInventoryPage } from '@/lib/inventory/public-page-map';

describe('published photo gallery projection', () => {
  it('preserves real listing links, deduplicates and rejects stock/placeholder images', () => {
    const photo = 'https://example.com/unit-a.jpg';
    const next = 'https://example.com/unit-a-2.jpg';
    const [unit] = mapPublicInventoryPage([{ id: 'photo-1', code: 'PHOTO-1', compound: 'Mivida', price: 12000000, price_currency: 'EGP', deal_type: 'sale', img: photo, images: [photo, next, 'https://images.unsplash.com/photo-demo', 'https://example.com/placeholder.jpg', null] }]);
    expect(unit.img).toBe(photo);
    expect(unit.images).toEqual([photo, next]);
    expect(unit.hasPhoto).toBe(true);
  });
  it('does not create gallery photos for an unphotographed unit', () => {
    const [unit] = mapPublicInventoryPage([{ id: 'none', code: 'NONE', compound: 'Mivida', images: [] }]);
    expect(unit.images).toEqual([]);
    expect(unit.img).toBeUndefined();
    expect(unit.hasPhoto).toBe(false);
  });
  it('caps gallery size to keep paginated payloads bounded', () => {
    const [unit] = mapPublicInventoryPage([{ id: 'many', images: Array.from({length: 80}, (_,i) => `https://example.com/unit-${i}.jpg`) }]);
    expect(unit.images).toHaveLength(40);
  });
});

describe('legacy image link normalization',()=>{it('splits pipe-delimited fields rather than requesting a broken URL',()=>{expect(listingPhotoLinks('https://example.com/1.jpg | https://example.com/2.jpg',[])).toEqual(['https://example.com/1.jpg','https://example.com/2.jpg']);});it('rejects malformed and unsafe schemes',()=>{expect(listingPhotoLinks('javascript:alert(1)',['broken','http://example.com/plain.jpg'])).toEqual([]);});});
