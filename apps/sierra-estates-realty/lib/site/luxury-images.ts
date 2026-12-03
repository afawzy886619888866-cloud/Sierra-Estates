export function isStockPhotoUrl(url?: string | null): boolean {
  if (!url || typeof url !== 'string') return false;
  return /placeholder|dummyimage|shutterstock|gettyimages|istockphoto/i.test(url);
}

const CURATED_IMAGES = [
  'https://images.unsplash.com/photo-1613977257363-707ba9348227?auto=format&fit=crop&w=1200&q=80',
  'https://images.unsplash.com/photo-1600585154340-be6161a56a0c?auto=format&fit=crop&w=1200&q=80',
  'https://images.unsplash.com/photo-1600607687939-ce8a6c25118c?auto=format&fit=crop&w=1200&q=80',
  'https://images.unsplash.com/photo-1600566753376-12c8ab7fb75b?auto=format&fit=crop&w=1200&q=80',
  'https://images.unsplash.com/photo-1600047509807-ba8f99d2cdde?auto=format&fit=crop&w=1200&q=80',
];

export function getCuratedListingImage(seed?: unknown, _index?: number): string {
  const rawSeed =
    typeof seed === 'string' || typeof seed === 'number'
      ? String(seed)
      : JSON.stringify(seed ?? _index ?? '0');
  let hash = 0;
  for (let i = 0; i < rawSeed.length; i++) hash = (hash * 31 + rawSeed.charCodeAt(i)) >>> 0;
  return CURATED_IMAGES[hash % CURATED_IMAGES.length];
}
