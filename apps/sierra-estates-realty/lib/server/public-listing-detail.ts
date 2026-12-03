import { listRecords, getRecord } from '@sierra-estates/db';

export interface PublicListingMeta {
  id: string;
  code: string;
  propertyType: string;
  compound: string;
  locationArea: string;
  beds: number;
  bath: number;
  area: number;
  price: number;
  mode: 'sale' | 'rent';
  img: string;
  images: string[];
  description?: string;
  finishing?: string;
}

export async function readPublicListing(idOrCode: string): Promise<PublicListingMeta | null> {
  const key = decodeURIComponent(idOrCode).trim();
  let found = await getRecord<Record<string, unknown>>('listings', key);
  if (!found) {
    const all = await listRecords<Record<string, unknown>>('listings');
    found =
      all.find(
        (r) =>
          String(r.id ?? '').toLowerCase() === key.toLowerCase() ||
          String(r.code ?? '').toLowerCase() === key.toLowerCase(),
      ) ?? null;
  }
  if (!found) return null;

  const images = Array.isArray(found.images) ? (found.images as string[]) : [];
  const img = String(found.img ?? images[0] ?? '');
  return {
    id: String(found.id ?? key),
    code: String(found.code ?? found.id ?? key),
    propertyType: String(found.property_type ?? found.type ?? 'Apartment'),
    compound: String(found.compound ?? 'New Cairo'),
    locationArea: String(found.location_area ?? found.zone ?? 'Fifth Settlement'),
    beds: Number(found.bedrooms ?? found.beds ?? 3),
    bath: Number(found.bathrooms ?? found.bath ?? 2),
    area: Number(found.area_sqm ?? found.area ?? 160),
    price: Number(found.price ?? found.price_egp ?? 0),
    mode: String(found.mode ?? found.deal_type ?? 'sale').toLowerCase() === 'rent' ? 'rent' : 'sale',
    img,
    images: images.length > 0 ? images : img ? [img] : [],
    description: found.description ? String(found.description) : undefined,
    finishing: found.finishing ? String(found.finishing) : undefined,
  };
}
