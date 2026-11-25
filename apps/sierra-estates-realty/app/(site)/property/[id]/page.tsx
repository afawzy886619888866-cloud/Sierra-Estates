import type { Metadata } from 'next';
import '../../../site-styles/property.css';
import '../../../site-styles/site-refinements.css';
import PropertyDetail from './PropertyDetail';
import { readPublicListing } from '@/lib/server/public-listing-detail';

async function resolveForMeta(id: string): Promise<Record<string, any> | null> {
  try { const row=await readPublicListing(id); return row ? {type:row.propertyType,cmp:row.compound,zone:row.locationArea,beds:row.beds,area:row.area} : null; } catch { return null; }
}

export async function generateMetadata(
  { params }: { params: Promise<{ id: string }> }
): Promise<Metadata> {
  const { id } = await params;
  const p = await resolveForMeta(id);
  if (!p) return { title: 'Listing' };
  const bedsPart = p.beds ? `${p.beds}-bed ` : '';
  const areaPart = p.area ? `, ${p.area} m²` : '';
  const zonePart = p.zone ? `, ${p.zone}` : '';
  return {
    title: `${p.type} in ${p.cmp}`,
    description: `${bedsPart}${String(p.type).toLowerCase()}${areaPart} in ${p.cmp}${zonePart}.`,
    openGraph: {
      title: `${p.type} in ${p.cmp} | Sierra Estates`,
      description: `${bedsPart}${String(p.type).toLowerCase()}${areaPart} in ${p.cmp}${zonePart}.`,
      type: 'website',
    },
  };
}

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <PropertyDetail id={id} />;
}
