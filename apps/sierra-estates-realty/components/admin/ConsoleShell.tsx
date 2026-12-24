'use client';

import React from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { CONSOLE_NAV } from './console-nav';
import { sectionCopy, sectionFor } from './console-sections';
import SierraMark from '@/components/brand/SierraMark';

/**
 * ConsoleShell — the console is ONE page, and this is the page.
 *
 * WHAT HE SAID (2026-12-24 02:00, angry, replying to the board screenshots):
 * "what is this mess, I told you the whole admin page should be one." He is not
 * talking about a colour or a panel. Before that he had said the same thing in
 * different words: it can open a new tab, fine, but it has to be a new tab and
 * everything one page.
 *
 * So the shell lives in app/admin/layout.tsx and never unmounts. The rail, the
 * header and the brand are mounted once; a section change swaps the content
 * column and nothing else moves. There is no second header, no second rail, and
 * no page that looks like a different product.
 *
 * WHY THIS IS A CLIENT COMPONENT AND THE PAGES ARE NOT
 * The rail needs to know which section is open, and the layout is not
 * re-rendered when a child route changes - that is the whole point of it - so
 * the active state has to come from usePathname on the client. The pages stay
 * server components: the board still renders its panels on the server with no
 * client JavaScript of its own, and only this chrome ships to the browser.
 *
 * WHY Link AND NOT <a>
 * An <a> reloads the document, which is exactly the complaint. Link asks the
 * router for the next segment, the layout stays mounted, and the content column
 * is replaced. Deep links still work: landing on /admin/queue renders this same
 * shell with the queue already open.
 */
/**
 * The sections that have been pulled into the shell so far.
 *
 * WHY THIS LIST EXISTS (2026-12-24). The shell mounts in the layout, so it wraps
 * every admin route at once - including the seventeen sections that still render
 * their own .iq-root/.iq-shell. Wrapping those would put a second rail beside
 * their own, which is a worse version of the mess this is fixing. So the shell
 * draws chrome only for a section whose page has been pulled in, and passes
 * every other route straight through: those pages look exactly as they did
 * before, until their turn comes. Moving a section in is adding its href here
 * and deleting its own wrapper - one list, no flag on each page.
 */
const MIGRATED = [
  '/admin/dashboard',
  '/admin/office',
  '/admin/queue',
  '/admin/reports/commission',
] as const;
/*
 * WHAT CAME OFF THE LIST, AND WHY (2026-12-24, production check). Nine routes -
 * leads, pipeline, properties, keys, client-requests, applicants, bots,
 * client-followup, training - were named here while their pages still rendered
 * their own CcPageShell. Naming a route here mounts the shell, so each of them
 * drew two navs: the shell's and its own. Green CI cannot see that; the page
 * has to be looked at. They go back to exactly what they were until their page
 * is pulled in for real: own wrapper deleted, and the shell's stylesheet
 * (itqane-console.css) imported, the way dashboard, office, queue and the
 * commission report already do it.
 *
 * '/admin' came off the same night, later (owner, 03:30): the overview is the
 * page he opens first, and it still draws its own command-center rail, so the
 * shell put a second one beside it. The front door showing two rails undoes
 * every other section being right. It goes back in when the overview's own rail
 * is deleted, not before.
 */

/**
 * EXACT match, not a prefix. '/admin' as a prefix would match every admin route
 * and the gate would stop meaning anything, and a section whose sub-route has
 * not been pulled in yet must not silently inherit a header it did not earn.
 */
function isMigrated(pathname: string): boolean {
  return (MIGRATED as readonly string[]).includes(pathname);
}

export default function ConsoleShell({
  lang,
  children,
}: {
  lang: 'en' | 'ar';
  children: React.ReactNode;
}) {
  const pathname = usePathname() || '/admin/dashboard';
  if (!isMigrated(pathname)) return <>{children}</>;
  const ar = lang === 'ar';
  const active = sectionFor(pathname);
  // sectionCopy, not CONSOLE_SECTIONS[key]: a section without its own header
  // copy must fall back, not crash. It crashed on the second client navigation
  // until this was a function call with a fallback.
  // A route with no nav entry has no section key of its own, so its copy is
  // looked up by path instead of falling back to the dashboard's words.
  const section = sectionCopy(active.item ? active.key : pathname);

  return (
    <div className="iq-root">
      <div className="iq-shell">
        <aside className="iq-sidebar">
          <div className="iq-brand">
            <SierraMark lang={lang} size={36} withName />
          </div>
          <nav className="iq-nav" aria-label={ar ? 'أقسام الكونسول' : 'Console sections'}>
            {CONSOLE_NAV.map((item) => {
              const isActive = item.href === active.href;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={`iq-nav-item ${isActive ? 'is-active' : ''}`}
                  aria-current={isActive ? 'page' : undefined}
                >
                  <span className="iq-nav-emoji" aria-hidden="true">{item.emoji}</span>
                  <span className="iq-nav-label">
                    <span>{ar ? item.labels.ar : item.labels.en}</span>
                  </span>
                </Link>
              );
            })}
          </nav>
          <div className="iq-side-foot">{ar ? 'قراءة فقط' : 'READ ONLY'}</div>
        </aside>

        <main className="iq-main">
          <header className="iq-header">
            <div className="iq-header-title">
              <h1>
                {ar ? section.titleAr : section.titleEn}
                <span className="iq-sep">·</span>
                {ar ? section.subtitleAr : section.subtitleEn}
              </h1>
              <p>{ar ? section.lineAr : section.lineEn}</p>
            </div>
            <div className="iq-header-meta">
              <ConsoleClock lang={lang} />
            </div>
          </header>

          {children}
        </main>
      </div>
    </div>
  );
}

/**
 * The generated stamp. It is deliberately the only clock in the chrome: a page
 * that shows its own "generated at" would need its own header, which is the
 * thing this shell exists to stop.
 */
function ConsoleClock({ lang }: { lang: 'en' | 'ar' }) {
  const [stamp, setStamp] = React.useState<string>('');
  React.useEffect(() => {
    const tick = () => {
      const now = new Date();
      const pad = (n: number) => String(n).padStart(2, '0');
      setStamp(
        `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}`,
      );
    };
    tick();
    const id = window.setInterval(tick, 30_000);
    return () => window.clearInterval(id);
  }, []);
  return (
    <span>
      {lang === 'ar' ? 'اتولّد' : 'generated'} <b dir="ltr">{stamp}</b>
    </span>
  );
}
