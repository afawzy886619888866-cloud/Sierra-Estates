import type { Metadata } from 'next';
import '../../../site-styles/property.css';
import '../../../site-styles/site-refinements.css';
import PropertyDetail from './PropertyDetail';
import { readPublicListing } from '@/lib/server/public-listing-detail';
import { MONEY_UNKNOWN, formatMoney } from '@/lib/format/money';
import { PUBLIC_SITE_ORIGIN } from '@/lib/units-studio/share';

interface ResolvedMeta {
  id: string;
  code: string;
  title: string;
  type: string;
  cmp: string;
  zone: string;
  beds: number;
  bath: number;
  area: number;
  price: number;
  priceCurrency: string;
  mode: string;
  finishing: string;
  furnishing: string;
  description: string;
  img: string;
  images: string[];
}

async function resolveForMeta(id: string): Promise<ResolvedMeta | null> {
  try {
    const row = await readPublicListing(id);
    if (!row) return null;
    const images = Array.isArray(row.images)
      ? row.images.filter((src): src is string => typeof src === 'string' && /^https?:\/\//i.test(src))
      : [];
    return {
      id: String(row.id ?? id),
      code: String(row.code ?? id),
      title: String(row.title ?? ''),
      type: String(row.propertyType ?? 'Property'),
      cmp: String(row.compound ?? ''),
      zone: String(row.locationArea ?? ''),
      beds: Number(row.bedrooms) || 0,
      bath: Number(row.bathrooms) || 0,
      area: Number(row.areaSqm) || 0,
      price: Number(row.price) || 0,
      priceCurrency: String(row.priceCurrency ?? 'EGP') || 'EGP',
      mode: String(row.dealType ?? row.mode ?? ''),
      finishing: String(row.finishing ?? ''),
      furnishing: String(row.furnishing ?? ''),
      description: String(row.description ?? ''),
      img: String(row.img ?? images[0] ?? ''),
      images,
    };
  } catch {
    return null;
  }
}

export async function generateMetadata(
  { params }: { params: Promise<{ id: string }> }
): Promise<Metadata> {
  const { id } = await params;
  const p = await resolveForMeta(id);
  if (!p) return { title: 'Listing' };

  // No invented location: when the listing has neither a compound nor a zone
  // the title says the property type alone. The guard in
  // __tests__/phase13-security-sweep.test.ts exists to stop exactly this.
  const compoundLabel = p.cmp || p.zone || '';
  const title = `${p.type}${compoundLabel ? ` in ${compoundLabel}` : ''}${p.code ? ` · ${p.code}` : ''}`;
  const formattedPrice = formatMoney(p.price, p.priceCurrency);
  const isRent = p.mode.toLowerCase() === 'rent';

  const parts: string[] = [];
  parts.push(isRent ? 'For Rent' : 'For Sale');
  if (formattedPrice !== MONEY_UNKNOWN) {
    parts.push(`${formattedPrice}${isRent ? '/mo' : ''}`);
  }
  if (p.beds > 0) parts.push(`${p.beds} Beds`);
  if (p.bath > 0) parts.push(`${p.bath} Baths`);
  if (p.area > 0) parts.push(`${p.area} m²`);
  if (p.finishing) parts.push(p.finishing);
  if (p.zone && p.zone !== p.cmp) parts.push(p.zone);

  const rawDesc = p.description.replace(/\s+/g, ' ').trim();
  const snippet = rawDesc ? ` — ${rawDesc.slice(0, 140)}` : '';
  const description = `${parts.join(' · ')}${snippet}`.slice(0, 220);

  const canonicalUrl = `${PUBLIC_SITE_ORIGIN}/property/${encodeURIComponent(p.code || id)}`;
  const rawImages = p.images.length > 0 ? p.images : p.img && /^https?:\/\//i.test(p.img) ? [p.img] : [];
  const ogImages = rawImages.slice(0, 4).map((url) => ({ url, alt: title }));

  return {
    title,
    description,
    openGraph: {
      title: `${title} | Sierra Estates`,
      description,
      url: canonicalUrl,
      siteName: 'Sierra Estates',
      type: 'website',
      ...(ogImages.length ? { images: ogImages } : {}),
    },
    twitter: {
      card: ogImages.length ? 'summary_large_image' : 'summary',
      title: `${title} | Sierra Estates`,
      description,
      ...(ogImages.length ? { images: [ogImages[0].url] } : {}),
    },
  };
}

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <PropertyDetail id={id} />;
}
