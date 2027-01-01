import type { Metadata } from 'next';
import { resolveUnit, unitMetadata, UnitPage } from '@/lib/site/unit-page';

/**
 * /ar/property/<id> — one unit, Arabic.
 *
 * Until 2026-12-31 this route did not exist: an Arabic visitor opened a unit
 * from /ar/properties and landed on the English page. For a business whose
 * market searches in Arabic, that is the step where a client either asks about
 * a unit or leaves.
 *
 * The page is the English one - same public-surface rule, same single database
 * read, same client view, which already speaks both languages through the site
 * context. The language, the canonical and the hreflang pair are the arguments.
 */
export async function generateMetadata(
  { params }: { params: Promise<{ id: string }> },
): Promise<Metadata> {
  const { id } = await params;
  const unit = await resolveUnit(id).catch(() => null);
  return unitMetadata(unit, { lang: 'ar', id });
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
