import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { verifySession, SESSION_COOKIE } from '@/lib/auth';
import { can } from '@/lib/server/role-levels';
import { loadBoardStats } from '@/lib/server/dashboard-board';
import { loadDashboardTrends } from '@/lib/server/dashboard-trends';
import Board, { type Lang } from './Board';
import '../itqane-console.css';
import '../design/tokens.css';
import '../design/clay.css';
import './dashboard.css';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Dashboard · Sierra Estates Admin',
  description: 'The board: figures from the database, and what is missing says so.',
};

/**
 * /admin/dashboard — the board.
 *
 * Rebuilt 2026-12-23 (22:09) to the owner's third direction: the light board he
 * called perfect stays as it is, the dark palette is the financial-report
 * reference he sent, and charts and percentages carry the insight instead of
 * bare numbers. The seven questions it answers are listed in
 * lib/server/dashboard-board.ts.
 *
 * THE RULES THIS PAGE IS BUILT ON
 *   · Chrome is the iq-shell family, whole (docs/admin-board-rules.md §11):
 *     .iq-root → .iq-shell → .iq-sidebar + .iq-main → .iq-header + .iq-content.
 *     The rail is CONSOLE_NAV, the one section list every console page reads.
 *   · Colour only from the tokens (var(--clay-*), var(--iq-*)). Nothing here
 *     sets a literal colour, so the theme switch and this page cannot drift.
 *   · ONE language per page, chosen by the console's own switch and read on the
 *     server from the admin_lang cookie that AdminThemeSync writes. English is
 *     the default. Direction comes from <html dir>, set by the same switch —
 *     this page has no dir of its own, so it cannot mirror a plot by accident.
 *   · Read-only, so no client JavaScript at all. Every chart is SVG or CSS
 *     rendered on the server: nothing to download, nothing to hydrate, nothing
 *     that can be slow on a phone on a bad connection.
 *   · Every figure comes from the database or from the published catalogue, and
 *     a figure that does not exist says so instead of showing a zero.
 *
 * Access: dashboard:read (owner, managers, auditor, viewer). A staff-level
 * account without it goes to the task board, which is theirs.
 */
export default async function DashboardPage({
  searchParams,
}: {
  searchParams: Promise<{ region?: string }>;
}) {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const session = token ? await verifySession(token) : null;
  if (!session || !can(session.role, 'dashboard:read')) {
    redirect('/admin/tasks');
  }

  const cookieStore = await cookies();
  const lang: Lang = cookieStore.get('admin_lang')?.value === 'ar' ? 'ar' : 'en';
  const ar = lang === 'ar';

  const { region } = await searchParams;
  const stats = await loadBoardStats();
  // The four charts read their own dated rows; the funnel's two counts come from
  // the same book and deal figures the cards above use, so the two cannot drift.
  const trends = await loadDashboardTrends(new Date(), stats.leads.total, stats.money.openCount);

  return (
    <>
          <Board stats={stats} trends={trends} lang={lang} />
    </>
  );
}
