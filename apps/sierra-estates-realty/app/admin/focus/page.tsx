import type { Metadata, Viewport } from 'next';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { verifySession, SESSION_COOKIE } from '@/lib/auth';
import { can } from '@/lib/server/role-levels';
import { loadFocusItems } from '@/lib/server/focus-screen';
import FocusScreen from './FocusScreen';
import './focus.css';

export const dynamic = 'force-dynamic';

/**
 * /admin/focus — the screen he keeps open.
 *
 * He asked (2026-12-27, in his words): «ما فيش حاجة بتفكرني، ما فيش حاجة بتقول
 * لي» — the tasks page never told him anything. So this page is the smallest
 * thing that answers it: six rows, the alarm, and a box to write the next task.
 * Everything else in the console is one link away and not on this screen.
 *
 * It is also the app: /admin/manifest.webmanifest points its start_url here, so
 * installing it from admin.sierra-estates.net opens this page in its own window
 * with no browser chrome and no session to lose.
 */
export const metadata: Metadata = {
  title: 'مستني منك · Sierra Estates',
  description: 'اللي مستني منك دلوقتي، وتنبيه بيفضل يفتكرك لو نسيت.',
  manifest: '/admin/manifest.webmanifest',
  applicationName: 'مستني منك',
  appleWebApp: { capable: true, statusBarStyle: 'black-translucent', title: 'مستني منك' },
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  themeColor: '#0a0f1d',
  width: 'device-width',
  initialScale: 1,
};

export default async function FocusPage() {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const session = token ? await verifySession(token) : null;
  if (!session || !can(session.role, 'dashboard:read')) {
    redirect('/admin/login');
  }

  const initial = await loadFocusItems({ viewerId: session.uid ?? null, viewerName: session.name });

  return <FocusScreen initial={initial} />;
}
