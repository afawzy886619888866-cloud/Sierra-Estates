import type { Metadata } from 'next';
import PropertyPage, {
  generateMetadata as propertyMetadata,
} from '../../(site)/property/[id]/page';
import { PUBLIC_SITE_ORIGIN } from '@/lib/units-studio/share';

/**
 * /u/<UNIT_CODE> - the canonical unit address.
 *
 * Owner decision, 2026-12-30: the canonical address of a unit is /u/<UNIT_CODE>.
 * This route adds an address; it does not add a second copy of the page. The
 * read, the metadata, the 404 and the client view all stay in
 * app/(en)/(site)/property/[id], which already resolves a listing by id, code,
 * sbr_code or ref_id - so a unit reached at /u/CODE and the same unit reached
 * at /property/CODE render through one code path and cannot drift apart.
 *
 * /property/<id> is deliberately not redirected: every link already in an ad, a
 * message or an old sitemap keeps working with no extra hop. Only the canonical
 * link changes, so a crawler indexes one URL per unit instead of two.
 */
export async function generateMetadata({
  params,
}: {
  params: Promise<{ code: string }>;
}): Promise<Metadata> {
  const { code } = await params;
  const metadata = await propertyMetadata({ params: Promise.resolve({ id: code }) });
  const canonical = `${PUBLIC_SITE_ORIGIN}/u/${encodeURIComponent(code)}`;
  return {
    ...metadata,
    alternates: { ...metadata.alternates, canonical },
    openGraph: metadata.openGraph ? { ...metadata.openGraph, url: canonical } : metadata.openGraph,
  };
}

export default async function UnitPage({
  params,
  searchParams,
}: {
  params: Promise<{ code: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { code } = await params;
  return PropertyPage({ params: Promise.resolve({ id: code }), searchParams });
}
