import type { Metadata } from 'next';
import UnitsGridShell from './UnitsGridShell';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'شبكة العمل · Sierra Estates Admin',
  description: 'الطاولة اللي الشغل بيحصل عليها: وحدات من public.listings بتتعدل من هنا، وكل تعديل بيتسجل ويظهر في السجل.',
};

/**
 * /admin/units_grid — the working grid.
 *
 * Owner instruction 2026-12-18 (Telegram anchor 170206259): the sheet stops
 * being where the work happens; a sheet-like surface inside the admin does, and
 * every change is visible as it happens.
 *
 * Auth is enforced by app/(en)/admin/layout.tsx (the server-gated session cookie),
 * and both data routes re-check the caller (verifyGridAccess).
 */
export default function UnitsGridPage() {
  return <UnitsGridShell />;
}
