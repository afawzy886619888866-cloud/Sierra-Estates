'use client';

import React from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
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
 * (the MIGRATED list below used to gate it), so most of the console drew its own
 * chrome and the product read as several products. And the chrome it did draw
 * was the light clay console with a teal accent, which is not the identity.
 *
 * WHAT CHANGED, AND WHY IT IS SAFE TO WRAP EVERYTHING NOW
 * The shell wraps every admin route. Pages that still draw their own rail are
 * not edited one by one: console-shell.css hides a second rail inside the shell
 * (.iq-sidebar, .dg-side) and lets the page keep its own content, its own
 * buttons and its own refresh controls. That is the "consistent frame around
 * uneven content" trade: the frame is the identity, the page inside is the page.
 *
 * THE RAIL IS SIX ROWS
 * Dashboard, CRM, Inventory, WhatsApp station, Workflows, Agents - his order,
 * from console-six.ts. The open section lists its own pages beneath it; the
 * others stay closed, so the rail is six lines rather than the twenty-eight it
 * was. Nothing was deleted to make the six work: the pages that are not a
 * section (keys, the system map, the Brain, settings, access approvals) sit in
 * the footer cluster, still one click away.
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
  const ar = lang === 'ar';
  const { section: activeSection, child: activeChild } = sectionForPath(pathname);

  return (
    <div className="ss-shell">
      <aside className="ss-rail">
        <Link href="/admin/dashboard" className="ss-brand" aria-label={ar ? 'سييرا إستيتس' : 'Sierra Estates'}>
          <SierraMark lang={lang} size={40} />
          <span className="ss-brand-text">
            <strong>{ar ? 'سييرا إستيتس' : 'SIERRA ESTATES'}</strong>
            <span>{ar ? 'كونسول الإدارة' : 'ADMIN CONSOLE'}</span>
          </span>
        </Link>

        <nav className="ss-nav" aria-label={ar ? 'أقسام الأدمن' : 'Admin sections'}>
          {SIX_SECTIONS.map((section) => {
            const isActive = section.key === activeSection.key;
            const open = isActive;
            return (
              <div key={section.key} className={`ss-group${isActive ? ' is-active' : ''}`}>
                <Link
                  href={section.href}
                  className={`ss-item${isActive ? ' is-active' : ''}`}
                  aria-current={isActive ? 'true' : undefined}
                >
                  <span className="ss-glyph" aria-hidden="true">{section.glyph}</span>
                  <span className="ss-item-label">{ar ? section.ar : section.en}</span>
                </Link>
                {open ? (
                  <div className="ss-sub">
                    {section.children.map((child) => {
                      const on = pathname === child.href;
                      return (
                        <Link
                          key={child.href}
                          href={child.href}
                          className={`ss-sub-item${on ? ' is-on' : ''}`}
                          aria-current={on ? 'page' : undefined}
                        >
                          {ar ? child.ar : child.en}
                        </Link>
                      );
                    })}
                  </div>
                ) : null}
              </div>
            );
          })}
        </nav>

        <div className="ss-foot">
          <div className="ss-foot-label">{ar ? 'المنصة' : 'PLATFORM'}</div>
          {PLATFORM_LINKS.map((link) => (
            <Link
              key={link.href}
              href={link.href}
              className={`ss-foot-item${pathname === link.href ? ' is-on' : ''}`}
            >
              {ar ? link.ar : link.en}
            </Link>
          ))}
        </div>
      </aside>

      <div className="ss-main">
        <div className="ss-bar">
          <div className="ss-crumb">
            <span className="ss-crumb-section">{ar ? activeSection.ar : activeSection.en}</span>
            {activeChild ? (
              <>
                <span className="ss-crumb-sep" aria-hidden="true">/</span>
                <span className="ss-crumb-page">{ar ? activeChild.ar : activeChild.en}</span>
              </>
            ) : null}
          </div>
          <div className="ss-bar-right">
            <ShellClock lang={lang} />
            <span className="ss-langs">
              <LangButton code="en" current={lang} label="EN" />
              <LangButton code="ar" current={lang} label="ع" />
            </span>
          </div>
        </div>
        <div className="ss-content">{children}</div>
      </div>
    </div>
  );
}

/**
 * The language switch lives in the shell, once, instead of in each page's header.
 * It writes the same admin_lang cookie the layout reads on the server, then
 * reloads so the direction, the copy and the server-rendered pages all change
 * together. A client-only toggle would leave the Arabic pages LTR until the next
 * navigation.
 */
function LangButton({ code, current, label }: { code: 'en' | 'ar'; current: 'en' | 'ar'; label: string }) {
  if (code === current) {
    return <span className="ss-lang is-on">{label}</span>;
  }
  return (
    <button
      type="button"
      className="ss-lang"
      onClick={() => {
        try {
          // Both stores, because two readers exist: the layout reads the cookie on
          // the server, AdminThemeSync reads localStorage on the client to set
          // dir. Writing only one of them renders English inside an RTL page.
          window.localStorage.setItem('admin_lang', code);
        } catch {
          /* storage blocked: the cookie still flips the server copy */
        }
        document.cookie = `admin_lang=${code}; path=/; max-age=31536000; samesite=lax`;
        window.location.reload();
      }}
    >
      {label}
    </button>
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
    <span className="ss-clock">
      {lang === 'ar' ? 'اتولّد' : 'generated'} <b dir="ltr">{stamp}</b>
    </span>
  );
}
