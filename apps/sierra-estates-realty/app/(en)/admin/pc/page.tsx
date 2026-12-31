import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { SESSION_COOKIE, verifySession } from '@/lib/auth';
import { isPcConsoleRole } from '@/lib/server/pc-jobs';
import PcConsole from './PcConsole';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'جهاز الكمبيوتر · Sierra Estates Admin',
  description: 'كونسول أوامر على جهازك: الأمر بيتحط في الطابور، والجهاز بينفذه ويرجّع النتيجة.',
};

/**
 * /admin/pc — the console he asked for, with nothing listening on his machine.
 *
 * THE SHAPE HE WANTED, KEPT. A box, a Run button, the output underneath. It
 * looks and behaves like a PowerShell console, and it is one from his side.
 *
 * THE SHAPE HE ASKED FOR, CHANGED. The command is not executed by the website.
 * It is written into public.work_queue as an allowlisted key, his PC pulls it on
 * its own schedule, runs it from its own copy of the allowlist, and writes the
 * exit code and the output back. Nothing on the internet can reach that PC:
 * there is no port open, no tunnel and no inbound rule.
 *
 * THE SECOND GATE. app/(en)/admin/layout.tsx admits every portal role (partners,
 * agents, viewers included), so the layout is not enough here. This page
 * re-checks the session and sends anyone who is not owner/admin/superadmin back
 * to /admin; the API does the same check again on every call. A customer
 * account at any role level cannot open this page or reach its data.
 */
export default async function PcConsolePage() {
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE)?.value;
  const session = token ? await verifySession(token) : null;
  if (!session || !isPcConsoleRole(session.role)) redirect('/admin');

  return <PcConsole />;
}
