import React from 'react';
import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { verifySession, SESSION_COOKIE } from '@/lib/auth';
import { isAdminPortalRole } from '@/lib/types';
import AdminThemeSync from '@/components/admin/AdminThemeSync';
import ConsoleShell from '@/components/admin/ConsoleShell';
// Command-center chrome (`.dg-*` diagnostic layout: dg-root grid, sidebar,
// topbar). Lives at the layout level so EVERY admin route that renders the
// shared CcPageShell / ConsoleSidebar has the instrument styles, not just
// the /admin overview page. admin-premium.css imports AFTER it so the
// premium refinements win the cascade where both style the same selectors.
import './diagnostic-overview.css';
import './admin-premium.css';
// The console shell's own stylesheet. The shell mounts HERE, once, so its styles
// are imported HERE too (2026-12-24, owner: "import the shell stylesheet where
// the shell is mounted, not per page"). Every rule in it is scoped to .iq-*, so
// a route the shell does not wrap is unaffected. This is the fix for the queue
// and the overview rendering the rail as a bare list of links: both mounted the
// shell and neither imported its stylesheet, because the import lived on each
// page and had to be remembered.
import './itqane-console.css';
// Tailwind's utility layer only (no preflight) so the routes that never
// imported a Tailwind entry stop silently dropping utility classes.
import './admin-utilities.css';
// UNIFIED CLAY DESIGN SYSTEM — mounted once at the admin layout root so every
// admin route inherits the exact same light/dark clay tokens, elevation, and
// IBM Plex Sans Arabic typography without per-page CSS drift.
import './design/tokens.css';
import './design/clay.css';
import './command-center-clay.css';
// THE CLAY SHELL — unified rail, top utility bar, mobile drawer, and content
// canvas, plus suppression rules so legacy pages never render a second rail.
import './console-shell.css';

/**
 * Admin routes whose copy exists only in English. They keep LTR whatever the
 * console language is set to; every other admin page follows admin_lang.
 * Add a route here only when its copy really is English-only.
 *
 * 2026-12-24 16:10 — the English-in-an-Arabic-frame pass, page by page rather
 * than as a blanket rule. Counted the Arabic characters in each page's own
 * component: bots 9, properties 0, leads 0, pipeline 7 against training 507,
 * apps 730, whatsapp 2,422. A page with no Arabic in it was rendering English
 * right-aligned inside an RTL frame, so bots and properties join leads and
 * pipeline here. Training, applications and the WhatsApp station carry real
 * Arabic and follow admin_lang like every other console page; translating them
 * is not the fix, they are already translated.
 */
const ENGLISH_ONLY_ADMIN_PAGES = [
  '/admin/leads',
  '/admin/pipeline',
  '/admin/applicants',
  '/admin/bots',
  '/admin/properties',
];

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

  // Direction follows the page, not a global constant. The console's own
  // language (admin_lang) drives RTL for pages whose copy is Arabic-capable,
  // and a page whose copy exists only in English keeps LTR whatever the
  // console language is. The list is explicit because "English-only" is a
  // property of the copy, not of the route shape — and it is the whole list:
  // /admin/applicants was rendering right-aligned English inside an RTL shell
  // because it was missing from it (2026-12-22). /admin/training was on this
  // list too; it came off the same day once its copy became bilingual — its
  // module titles, labels and status words carry Arabic, so it follows
  // admin_lang like every other console page instead of forcing LTR.
  const englishOnlyPage = ENGLISH_ONLY_ADMIN_PAGES.some(
    (route) => pathname === route || pathname.startsWith(`${route}/`),
  );

  // THE ONE SHELL (owner, 2026-12-24 02:00: "the whole admin page should be one").
  // The rail, the header and the brand are mounted HERE, once, and never
  // unmount: a section change swaps the content column and nothing else moves.
  // The pages under it return content only - no .iq-root, no .iq-shell, no
  // second header - so there is exactly one of each in the document.
  const consoleLang: 'en' | 'ar' =
    !englishOnlyPage && (await cookies()).get('admin_lang')?.value === 'ar' ? 'ar' : 'en';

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
      <div style={{ position: 'relative', zIndex: 1 }}>
        {isLoginPage ? children : <ConsoleShell lang={consoleLang}>{children}</ConsoleShell>}
      </div>
    </div>
  );
}
