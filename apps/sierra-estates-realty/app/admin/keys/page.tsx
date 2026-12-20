import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import { verifySession, SESSION_COOKIE } from '@/lib/auth';
import { canOpenKeys } from '@/lib/server/keys-vault';
import KeysShell from './KeysShell';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'المفاتيح · Sierra Estates Admin',
  description:
    'كل مفتاح وAPI key في مكان واحد، متخزن مشفر، ومحمي بباسورد بيتطلب تاني قبل أي قيمة.',
};

/**
 * /admin/keys - the owner's key drawer.
 *
 * Two gates are visible from here: the layout already requires an admin
 * session, and this page requires the superadmin role before the shell (and
 * therefore before any request to /api/admin/keys) renders at all. The third
 * and fourth gates - password re-authentication and RLS - live in the API and
 * the database, so they hold even if this file is bypassed.
 */
export default async function KeysPage() {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const session = token ? await verifySession(token) : null;

  if (!session || !canOpenKeys(session.role, session.email)) {
    return (
      <div className="mx-auto max-w-xl px-6 py-16">
        <div className="rounded-2xl border border-white/10 bg-[#0a1a33] p-8 text-[#f5f3ec]">
          <h1 className="text-xl font-semibold">المفاتيح</h1>
          <p className="mt-3 text-sm leading-relaxed text-[#f5f3ec]/60">
            الصفحة دي للمالك بس. حسابك مش superadmin، ومفيش أي مفتاح بيتبعت للمتصفح بتاعك.
          </p>
        </div>
      </div>
    );
  }

  return <KeysShell />;
}
