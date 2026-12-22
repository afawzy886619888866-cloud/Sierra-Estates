import React from 'react';
import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { verifySession, SESSION_COOKIE } from '@/lib/auth';
import { isAdminPortalRole } from '@/lib/types';
import AdminThemeSync from '@/components/admin/AdminThemeSync';
// Command-center chrome (`.dg-*` diagnostic layout: dg-root grid, sidebar,
// topbar). Lives at the layout level so EVERY admin route that renders the
// shared CcPageShell / ConsoleSidebar has the instrument styles, not just
// the /admin overview page. admin-premium.css imports AFTER it so the
// premium refinements win the cascade where both style the same selectors.
import './diagnostic-overview.css';
import './admin-premium.css';

/**
 * Admin Layout — Server-Gated (Defense-in-Depth)
 *
 * All admin routes require a verified admin session cookie (`sierra_sess`).
 * Unauthenticated requests are redirected to `/admin/login`.
 *
 * Watermark: admin-console-map.svg is rendered as a low-opacity fixed
 * background so the architectural wiring is visible to staff.
 */
export default async function AdminLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  const headerList = await headers();
  const pathname =
    headerList.get('x-pathname') ||
    headerList.get('x-invoke-path') ||
    headerList.get('next-url') ||
    '';
  const isLoginPage = pathname === '/admin/login' || pathname.startsWith('/admin/login/');

  if (!isLoginPage) {
    const cookieStore = await cookies();
    const token = cookieStore.get(SESSION_COOKIE)?.value;
    const session = token ? await verifySession(token) : null;
    const isAuthorized = session && isAdminPortalRole(session.role);

    if (!isAuthorized) {
      const safePath = pathname && !pathname.startsWith('/admin/login') ? pathname : '';
      const redirectParam = safePath ? `?redirect=${encodeURIComponent(safePath)}` : '';
      redirect(`/admin/login${redirectParam}`);
    }
  }

  // One identity, mounted once: theme, language and the two switches. Pages
  // whose copy is English-only keep an LTR layout whatever the console language.
  const englishOnlyPage = pathname === '/admin/leads' || pathname === '/admin/pipeline';

  return (
    <div style={{ position: 'relative', minHeight: '100vh' }}>
      {!isLoginPage && <AdminThemeSync dir={englishOnlyPage ? 'ltr' : undefined} />}
      {/* Admin Console Map — architectural watermark */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src="/admin/admin-console-map.svg"
        alt=""
        aria-hidden="true"
        style={{
          position: 'fixed',
          inset: 0,
          width: '100%',
          height: '100%',
          objectFit: 'contain',
          opacity: 0.04,
          pointerEvents: 'none',
          zIndex: 0,
          userSelect: 'none',
        }}
      />
      {/* Admin shell rendered above the watermark */}
      <div style={{ position: 'relative', zIndex: 1 }}>{children}</div>
    </div>
  );
}
