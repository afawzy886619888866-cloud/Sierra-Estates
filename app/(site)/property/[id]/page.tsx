import type { Metadata } from 'next';
import { cache } from 'react';
import { notFound } from 'next/navigation';
import '../../../site-styles/property.css';
import '../../../site-styles/site-refinements.css';
import PropertyDetail from './PropertyDetail';
import { readPublicListing } from '@/lib/server/public-listing-detail';
import { requestByToken } from '@/lib/inventory/photo-requests';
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
  /** Stored 3D tour embed URL, or null when the unit has none. */
  virtualTourUrl: string | null;
}

/**
 * One read per request, shared by the metadata and the page.
 *
 * The page used to render a client component that fetched the row itself, so a
 * unit outside the public surface came back as HTTP 200 with a "not found"
 * screen — a soft 404, which is exactly the thing a crawler indexes. The read
 * now happens here, `cache()` keeps generateMetadata and the page on one
 * database round trip, and a row the public surface does not carry answers a
 * real 404 status with the site's own not-found state.
 */
const resolveForMeta = cache(async (id: string): Promise<ResolvedMeta | null> => {
  {
    // A FAILED READ IS NOT A MISSING LISTING (2026-12-22). This used to catch
    // every error and return null, so a database hiccup turned a live unit into
    // a 404: measured that evening, /property/ET-R90-4S-18.5M answered 404 from
    // the page while /api/listings/ET-R90-4S-18.5M answered 503 "Listing lookup
    // unavailable" for the same code. The error now travels to the page's error
    // state, and only a row the database says does not exist is a 404.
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
      virtualTourUrl: typeof row.virtualTourUrl === 'string' && row.virtualTourUrl ? row.virtualTourUrl : null,
    };
  }
});

export async function generateMetadata(
  { params }: { params: Promise<{ id: string }> }
): Promise<Metadata> {
  const { id } = await params;
  // Metadata never takes the page down: a failed read leaves the default title.
  const p = await resolveForMeta(id).catch(() => null);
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

  // THE CANONICAL ADDRESS IS /u/<CODE> (owner decision, 2026-12-30). This page
  // keeps answering on /property/<id> — every link already in an ad, a message
  // or an old sitemap still resolves — but it declares the /u/ address as
  // canonical, so a crawler indexes one URL per unit instead of two.
  const canonicalUrl = `${PUBLIC_SITE_ORIGIN}/u/${encodeURIComponent(p.code || id)}`;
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

export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { id } = await params;
  // The client's photo request, when they arrive from their own status link.
  const query = await searchParams;
  const token = Array.isArray(query.request) ? query.request[0] : query.request;
  const request = token ? await requestByToken(token) : null;
  const requestState = request?.state ?? null;
  // THE PUBLIC SURFACE (owner decision 2026-12-18 3:41pm): a unit without a real
  // photo, or one that is not available now, has no page on this site. It is not
  // served-but-unindexed — it answers 404 here, in the same shape as a listing
  // that does not exist, and the compound sheet is where its row lives.
  // A read failure is not a missing listing (2026-12-22): it renders the client
  // view, which owns the "temporarily unavailable" state and retries, instead of
  // a 500 or a false 404. Only a row the database says does not exist is a 404.
  let resolved: Awaited<ReturnType<typeof resolveForMeta>> = null;
  try {
    resolved = await resolveForMeta(id);
  } catch {
    return <PropertyDetail id={id} requestState={requestState} />;
  }
  if (!resolved) notFound();
  return <PropertyDetail id={id} tourUrl={resolved.virtualTourUrl} requestState={requestState} />;
}
