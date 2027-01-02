import type { Metadata } from 'next';
import { resolveUnit, unitMetadata, UnitPage } from '@/lib/site/unit-page';

/**
 * /property/<id> — one unit, English.
 *
 * The page itself lives in lib/site/unit-page.tsx because the Arabic tree
 * renders the same one at /ar/property/<id>. Everything that differs between
 * the two is passed in: the language, the canonical and the hreflang pair.
 */
export async function generateMetadata(
  { params }: { params: Promise<{ id: string }> },
): Promise<Metadata> {
  const { id } = await params;
  // Metadata never takes the page down: a failed read leaves the default title.
  const unit = await resolveUnit(id).catch(() => null);
  return unitMetadata(unit, { lang: 'en', id });
}

export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { id } = await params;
  return <UnitPage id={id} searchParams={searchParams} />;
}
