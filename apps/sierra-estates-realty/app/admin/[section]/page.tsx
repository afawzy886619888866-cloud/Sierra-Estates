import { notFound } from 'next/navigation';
import { NAV_ITEMS } from '../views/data-constants';
import AdminPageShell from '../AdminPageShell';

export const dynamic = 'force-dynamic';

/**
 * Real route for every console section that does not have its own folder.
 *
 * The console used to be one page with an internal tab state, so a section had
 * no address you could link to or open in a second tab. Each section now has a
 * URL here, and the sidebar links to it (NavItem.href). Static folders under
 * /admin (leads, pipeline, intelligence, whatsapp, ...) keep precedence, because
 * Next resolves a static segment before a dynamic one.
 *
 * The section id is validated against NAV_ITEMS, so an unknown path 404s instead
 * of rendering an empty console.
 */
export default async function AdminSectionPage({ params }: { params: Promise<{ section: string }> }) {
  const { section } = await params;
  const items = NAV_ITEMS((key: string) => key);
  const match = items.find((item) => item.href === `/admin/${section}`);

  if (!match) notFound();

  return <AdminPageShell initialTab={match.id} />;
}
