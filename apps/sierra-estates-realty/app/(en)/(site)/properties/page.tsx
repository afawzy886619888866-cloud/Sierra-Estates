import type { Metadata } from 'next';
import SiteShell from '@/components/site/SiteShell';
import PropertiesView from './PropertiesView';
import { parsePropertyFilters, queryProperties } from '@/lib/server/properties-query';

export const metadata: Metadata = {
  title: 'Available properties',
  description: 'Explore published rent and resale listings, attached photo links and recorded property details in New Cairo.',
  alternates: {
    canonical: '/properties',
    languages: { en: '/properties', ar: '/ar/properties' },
  },
};

/**
 * /properties — server-rendered from the URL.
 *
 * The filter is the query string: this page reads it, asks the database, and
 * renders the count and the cards from one result. That is what makes a
 * filtered link reproducible — a cold open in a fresh browser gets the same
 * list in the HTML, before any JavaScript runs.
 */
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
      <PropertiesView result={result} />
    </SiteShell>
  );
}
