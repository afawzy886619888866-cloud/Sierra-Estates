import type { Metadata } from 'next';
import PropertyPage, { generateMetadata as propertyMetadata } from '../../(site)/property/[id]/page';

/**
 * /u/<UNIT_CODE> — the canonical public unit URL (owner decision, 2026-12-30).
 *
 * WHY THIS IS A THIN RE-EXPORT. The unit page already resolves a listing by
 * code, sbr_code or ref_id (`readPublicListing`), so the only thing /u/ adds is
 * the address. Re-implementing the read, the metadata, the 404 and the client
 * view here would be a second copy of one page, and two copies drift: that is
 * how this site ended up with a catalogue of 181 units and 30 pages.
 *
 * WHAT /property/<id> DOES NOW. It keeps working exactly as before — every link
 * already in an ad, a WhatsApp message or a sitemap still resolves — and its
 * canonical tag points here. No redirect is issued from it, so nothing that
 * follows links (a crawler, a client, a share preview) meets a hop it did not
 * have before.
 *
 * THE UNAMBIGUITY QUESTION. A code is only a URL if exactly one publishable unit
 * carries it. That is a data question, checked before this route becomes
 * canonical (see the uniqueness query in the pull request); if a code turns out
 * to be ambiguous, /u/ must answer like a missing unit rather than pick one.
 */
export async function generateMetadata(
  { params }: { params: Promise<{ code: string }> },
): Promise<Metadata> {
  const { code } = await params;
  return propertyMetadata({ params: Promise.resolve({ id: code }) });
}

export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ code: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { code } = await params;
  return PropertyPage({ params: Promise.resolve({ id: code }), searchParams });
}
