'use client';

import React from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { SIX_SECTIONS, PLATFORM_LINKS, sectionForPath } from './console-six';
import SierraMark from '@/components/brand/SierraMark';

/**
 * ConsoleShell — the console is ONE page, and this is the page.
 *
 * WHAT HE SAID
 * 2026-12-24 02:00: "what is this mess, I told you the whole admin page should
 * be one." Then, 2026-12-24 16:05, looking at it: "why it's not comming with our
 * identety or even in or inside admin page - admin page now should have CRM -
 * Inventory - Dashboard - What's app station - workflows and agents".
 *
 * Two complaints, one cause. The shell existed but only wrapped four routes
 * (the MIGRATED allow-list is gone), so most of the console drew its own chrome
 * and the product read as several products. And the chrome it did draw was the
 * light clay console with a teal accent, which is not the identity.
 *
 * THE CHROME FAMILY IS THE CONSOLE'S OWN (docs/admin-board-rules.md §11)
 * .iq-root → .iq-shell → .iq-sidebar + .iq-main → .iq-content, from
 * app/(en)/admin/itqane-console.css. This file adds a rail and a breadcrumb bar to
 * that family rather than inventing a second one; console-shell.css changes the
 * colours of those same classes and nothing else.
 *
 * THE RAIL IS SIX ROWS
 * Dashboard, CRM, Inventory, WhatsApp station, Workflows, Agents — his order,
 * from console-six.ts. The open section lists its own pages beneath it; the
 * others stay closed, so the rail is six lines rather than the twenty-eight it
 * was. Nothing was deleted to make the six work: the pages that are not a
 * section (keys, the system map, the Brain, settings, access approvals) sit in
 * the footer cluster, still one click away.
 *
 * BOTH LANGUAGES IN THE FRAME (RULES.md R28)
 * Every label is Arabic with its English beside it, in the frame itself. The
 * language preference still decides what the pages inside render; it does not
 * decide whether a reader can find their way around the rail.
 *
 * WHY Link AND NOT <a>
 * An <a> reloads the document, which is exactly the complaint. Link asks the
 * router for the next segment, the layout stays mounted, and the content column
 * is replaced. Deep links still work: landing on /admin/queue renders this same
 * shell with the queue already open.
 */
export default function ConsoleShell({
  lang,
  children,
}: {
  lang: 'en' | 'ar';
  children: React.ReactNode;
}) {
  const pathname = usePathname() || '/admin/dashboard';
  const { section: activeSection, child: activeChild } = sectionForPath(pathname);

  return (
    <div className="iq-root iq-six">
      <div className="iq-shell">
        <aside className="iq-sidebar iq-six-rail">
          <Link href="/admin/dashboard" className="iq-six-brand" aria-label="سييرا إستيتس · Sierra Estates">
            <SierraMark lang={lang} size={40} />
            <span className="iq-six-brand-text">
              <strong>سييرا إستيتس</strong>
              <span>SIERRA ESTATES</span>
              <em>كونسول الإدارة · Admin console</em>
            </span>
          </Link>

          <nav className="iq-nav iq-six-nav" aria-label="أقسام الأدمن · Admin sections">
            {SIX_SECTIONS.map((section) => {
              const isActive = section.key === activeSection.key;
              return (
                <div key={section.key} className={`iq-six-group${isActive ? ' is-active' : ''}`}>
                  <Link
                    href={section.href}
                    className={`iq-six-item${isActive ? ' is-active' : ''}`}
                    aria-current={isActive ? 'true' : undefined}
                  >
                    <span className="iq-six-glyph" aria-hidden="true">{section.glyph}</span>
                    <span className="iq-six-labels">
                      <span className="iq-six-ar">{section.ar}</span>
                      <span className="iq-six-en">{section.en}</span>
                    </span>
                  </Link>
                  {isActive ? (
                    <div className="iq-six-sub">
                      {section.children.map((child) => {
                        const on = pathname === child.href;
                        return (
                          <Link
                            key={child.href}
                            href={child.href}
                            className={`iq-six-sub-item${on ? ' is-on' : ''}`}
                            aria-current={on ? 'page' : undefined}
                          >
                            <span className="iq-six-ar">{child.ar}</span>
                            <span className="iq-six-en">{child.en}</span>
                          </Link>
                        );
                      })}
                    </div>
                  ) : null}
                </div>
              );
            })}
          </nav>

          <div className="iq-six-foot">
            <div className="iq-six-foot-label">المنصة · Platform</div>
            {PLATFORM_LINKS.map((link) => (
              <Link
                key={link.href}
                href={link.href}
                className={`iq-six-foot-item${pathname === link.href ? ' is-on' : ''}`}
              >
                <span className="iq-six-ar">{link.ar}</span>
                <span className="iq-six-en">{link.en}</span>
              </Link>
            ))}
          </div>
        </aside>

        <main className="iq-main iq-six-main">
          <div className="iq-six-bar">
            <div className="iq-six-crumb">
              <span className="iq-six-crumb-section">{activeSection.ar}</span>
              <span className="iq-six-crumb-en">{activeSection.en}</span>
              {activeChild ? (
                <>
                  <span className="iq-six-crumb-sep" aria-hidden="true">/</span>
                  <span className="iq-six-crumb-page">{activeChild.ar}</span>
                </>
              ) : null}
            </div>
            <div className="iq-six-bar-right" style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <UnitCodeQuickSearch lang={lang} />
              <ShellClock lang={lang} />
            </div>
          </div>
          <div className="iq-content iq-six-content">{children}</div>
        </main>
      </div>
    </div>
  );
}

function UnitCodeQuickSearch({ lang }: { lang: 'en' | 'ar' }) {
  const router = useRouter();
  const [query, setQuery] = React.useState('');

  const handleSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = query.trim();
    if (!trimmed) return;
    router.push(`/admin/properties?q=${encodeURIComponent(trimmed)}`);
  };

  return (
    <form
      onSubmit={handleSubmit}
      role="search"
      aria-label="بحث بكود الوحدة · Search by unit code"
      style={{ display: 'flex', alignItems: 'center', gap: 6 }}
    >
      <input
        type="search"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder={lang === 'ar' ? 'كود الوحدة · Unit code…' : 'Unit code · كود الوحدة…'}
        aria-label="كود الوحدة · Unit code"
        style={{
          height: 30,
          width: 190,
          padding: '0 10px',
          borderRadius: 6,
          border: '1px solid #1E4E79',
          background: '#13243A',
          color: '#FFFFFF',
          fontSize: 12,
        }}
      />
      <button
        type="submit"
        style={{
          height: 30,
          padding: '0 10px',
          borderRadius: 6,
          border: '1px solid #D4AF5A',
          background: 'transparent',
          color: '#D4AF5A',
          fontSize: 11,
          fontWeight: 600,
          cursor: 'pointer',
        }}
      >
        {lang === 'ar' ? 'بحث · Go' : 'Go · بحث'}
      </button>
    </form>
  );
}

/**
 * The generated stamp. It is deliberately the only clock in the chrome: a page
 * that shows its own "generated at" would need its own header, which is the
 * thing this shell exists to stop.
 */
function ShellClock({ lang }: { lang: 'en' | 'ar' }) {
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
    <span className="iq-six-clock">
      {lang === 'ar' ? 'اتولّد' : 'generated'} <b dir="ltr">{stamp}</b>
    </span>
  );
}
