import type { Metadata } from 'next';
import SiteShell from '@/components/site/SiteShell';
import PropertiesView from '../../../(en)/(site)/properties/PropertiesView';
import { parsePropertyFilters, queryProperties } from '@/lib/server/properties-query';

/**
 * /ar/properties — the Arabic properties page, same server-rendered filter.
 *
 * WHY (2026-12-24). The filter lives in the URL so a filtered list can be sent
 * on WhatsApp. Half the links sent in this market are Arabic, and /ar/properties
 * did not exist: an Arabic filtered link opened the English page, which is a
 * worse first impression than no link at all. Same component and the same query
 * as /properties, so the count and the cards cannot drift between the two.
 */
export const metadata: Metadata = {
  title: 'وحدات متاحة · Sierra Estates',
  description: 'وحدات للإيجار والبيع في التجمع الخامس والقاهرة الجديدة، بصور ومساحات وأسعار موثّقة.',
  alternates: {
    canonical: 'https://sierra-estates.net/ar/properties',
    languages: {
      'ar-EG': 'https://sierra-estates.net/ar/properties',
      'en-EG': 'https://sierra-estates.net/properties',
    },
  },
};

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const filters = parsePropertyFilters(params);
  const result = await queryProperties(filters);
  return (
    <SiteShell active="properties">
      {/* unitBasePath is deliberately NOT overridden any more (2027-01-01). The
        Arabic unit route was taken down because it misstated a rental as a sale,
        so a card here must point at the English unit page rather than at a URL
        that now 404s. It comes back the day the unit page reads offer type
        correctly in both languages. */}
      <PropertiesView result={result} basePath="/ar/properties" />
    </SiteShell>
  );
}
