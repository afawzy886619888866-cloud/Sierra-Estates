import type { Metadata } from 'next';
import { cache } from 'react';
import { notFound } from 'next/navigation';
import '../../app/site-styles/property.css';
import '../../app/site-styles/site-refinements.css';
import PropertyDetail from '../../app/(en)/(site)/property/[id]/PropertyDetail';
import { readPublicListing } from '@/lib/server/public-listing-detail';
import { requestByToken } from '@/lib/inventory/photo-requests';
import { MONEY_UNKNOWN, formatMoney } from '@/lib/format/money';
import { PUBLIC_SITE_ORIGIN } from '@/lib/units-studio/share';
import { arabicPropertyType } from '@/lib/site/inventory-terms-ar';

/**
 * One unit page, rendered by both trees.
 *
 * The English page at /property/<id> and the Arabic page at /ar/property/<id>
 * are the same page with a different language: same public-surface rule (a unit
 * without a real photo or no longer available answers 404), same single database
 * read shared by the metadata and the body, same client view. The only things
 * that differ are the strings, the canonical and the hreflang pair - so they are
 * arguments here rather than a second copy that drifts.
 *
 * 2026-12-31: the Arabic tree had no unit page at all. An Arabic visitor opened
 * a unit from /ar/properties and landed on the English page, which is the step
 * where a client either asks about a unit or leaves.
 */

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
  virtualTourUrl: string | null;
}

export const resolveUnit = cache(async (id: string): Promise<ResolvedMeta | null> => {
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


/**
 * The metadata for one unit, in the language of the route that asked for it.
 * Relative canonical and hreflang resolve against the metadata base the shared
 * shell sets, so both trees produce absolute URLs.
 */
export function unitMetadata(
  p: ResolvedMeta | null,
  { lang, id }: { lang: 'en' | 'ar'; id: string },
): Metadata {
  if (!p) return { title: lang === 'ar' ? 'وحدة' : 'Listing' };

  const compoundLabel = p.cmp || p.zone || '';
  // The type word is English in the row; the Arabic page says it in Arabic.
  const typeWord = lang === 'ar' ? arabicPropertyType(p.type) : p.type;
  const title = lang === 'ar'
    ? `${typeWord}${compoundLabel ? ` في ${compoundLabel}` : ''}${p.code ? ` · ${p.code}` : ''}`
    : `${typeWord}${compoundLabel ? ` in ${compoundLabel}` : ''}${p.code ? ` · ${p.code}` : ''}`;
  const formattedPrice = formatMoney(p.price, p.priceCurrency);
  const isRent = p.mode.toLowerCase() === 'rent';

  const parts: string[] = [];
  parts.push(lang === 'ar' ? (isRent ? 'للإيجار' : 'للبيع') : (isRent ? 'For Rent' : 'For Sale'));
  if (formattedPrice !== MONEY_UNKNOWN) {
    parts.push(`${formattedPrice}${isRent ? (lang === 'ar' ? '/شهر' : '/mo') : ''}`);
  }
  if (p.beds > 0) parts.push(lang === 'ar' ? `${p.beds} غرف` : `${p.beds} Beds`);
  if (p.bath > 0) parts.push(lang === 'ar' ? `${p.bath} حمام` : `${p.bath} Baths`);
  if (p.area > 0) parts.push(`${p.area} m²`);
  if (p.finishing) parts.push(p.finishing);
  if (p.zone && p.zone !== p.cmp) parts.push(p.zone);

  const rawDesc = p.description.replace(/\s+/g, ' ').trim();
  const snippet = rawDesc ? ` — ${rawDesc.slice(0, 140)}` : '';
  const description = `${parts.join(' · ')}${snippet}`.slice(0, 220);

  const path = lang === 'ar'
    ? `/ar/property/${encodeURIComponent(p.code || id)}`
    : `/property/${encodeURIComponent(p.code || id)}`;
  const pair = {
    en: `/property/${encodeURIComponent(p.code || id)}`,
    ar: `/ar/property/${encodeURIComponent(p.code || id)}`,
  };

  const rawImages = p.images.length > 0 ? p.images : p.img && /^https?:\/\//i.test(p.img) ? [p.img] : [];
  const ogImages = rawImages.slice(0, 4).map((url) => ({ url, alt: title }));

  return {
    title,
    description,
    alternates: { canonical: path, languages: pair },
    openGraph: {
      title: `${title} | Sierra Estates`,
      description,
      url: `${PUBLIC_SITE_ORIGIN}${path}`,
      siteName: 'Sierra Estates',
      type: 'website',
      locale: lang === 'ar' ? 'ar_EG' : 'en_US',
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

/** The page body, shared by both trees. */
export async function UnitPage({
  id,
  searchParams,
}: {
  id: string;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const query = await searchParams;
  const token = Array.isArray(query.request) ? query.request[0] : query.request;
  const request = token ? await requestByToken(token) : null;
  const requestState = request?.state ?? null;
  let resolved: Awaited<ReturnType<typeof resolveUnit>> = null;
  try {
    resolved = await resolveUnit(id);
  } catch {
    return <PropertyDetail id={id} requestState={requestState} />;
  }
  if (!resolved) notFound();
  return <PropertyDetail id={id} tourUrl={resolved.virtualTourUrl} requestState={requestState} />;
}
