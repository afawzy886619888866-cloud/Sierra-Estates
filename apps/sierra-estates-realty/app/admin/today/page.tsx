import '../command-center.css';
import '../design/tokens.css';
import '../design/clay.css';
import '../command-center-clay.css';
import '../diagnostic-overview.css';
import './morning.css';
import MorningScreen from '@/components/admin/command-center/MorningScreen';
import AdminThemeSync from '@/components/admin/AdminThemeSync';

export const metadata = {
  title: 'شاشة الصباح · Sierra Estates Command Center',
  description:
    'Every employee first screen: the clients assigned to them, the units the matcher produced for each client, and a WhatsApp action per client.',
};

export const dynamic = 'force-dynamic';

/**
 * THE MORNING SCREEN — the per-employee home of the admin.
 *
 * Route: /admin/today (the morning screen; a plain sign-in now lands on /admin).
 * Data: /api/admin/today — public.client_requests (ownership), public.listings
 * (the matched units), public.profiles (who the employees are).
 *
 * It renders the console's own cockpit shell (dg-* classes from
 * diagnostic-overview.css, cc-* primitives from command-center.css) so the
 * colours, the sidebar and the top bar are the ones the admin already uses.
 */
export default function AdminTodayPage() {
  return (
    <>
      <AdminThemeSync />
      <MorningScreen />
    </>
  );
}
