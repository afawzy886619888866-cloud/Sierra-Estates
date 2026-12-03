import { isStockPhotoUrl } from '@/lib/site/luxury-images';

export function listingPhotoLinks(primary?: string | null, extra?: string[] | null): string[] {
  const list = [primary, ...(Array.isArray(extra) ? extra : [])];
  return Array.from(
    new Set(
      list.filter(
        (v): v is string =>
          typeof v === 'string' &&
          v.startsWith('http') &&
          !isStockPhotoUrl(v),
      ),
    ),
  );
}
