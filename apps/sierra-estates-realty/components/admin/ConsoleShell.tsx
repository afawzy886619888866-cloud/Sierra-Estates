'use client';

import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  BadgeCheck,
  Bot,
  Brain,
  Building2,
  ChevronDown,
  GitBranch,
  KeyRound,
  Languages,
  LayoutDashboard,
  Map,
  Menu,
  MessageCircle,
  Moon,
  Search,
  Settings,
  ShieldAlert,
  Sun,
  Users,
  X,
} from 'lucide-react';
import { SIX_SECTIONS, PLATFORM_LINKS, sectionForPath, type SixSectionKey } from './console-six';
import SierraMark from '@/components/brand/SierraMark';

const SECTION_ICONS: Record<SixSectionKey, React.ReactNode> = {
  dashboard: <LayoutDashboard size={16} strokeWidth={1.85} />,
  crm: <Users size={16} strokeWidth={1.85} />,
  inventory: <Building2 size={16} strokeWidth={1.85} />,
  whatsapp: <MessageCircle size={16} strokeWidth={1.85} />,
  workflows: <GitBranch size={16} strokeWidth={1.85} />,
  agents: <Bot size={16} strokeWidth={1.85} />,
};

const PLATFORM_ICONS: Record<string, React.ReactNode> = {
  '/admin/keys': <KeyRound size={14} strokeWidth={1.85} />,
  '/admin/system-map': <Map size={14} strokeWidth={1.85} />,
  '/admin/brain': <Brain size={14} strokeWidth={1.85} />,
  '/admin/errors': <ShieldAlert size={14} strokeWidth={1.85} />,
  '/admin/settings': <Settings size={14} strokeWidth={1.85} />,
  '/admin/access_approvals': <BadgeCheck size={14} strokeWidth={1.85} />,
};

function notifyPrefs(detail: { theme?: 'light' | 'dark'; lang?: 'en' | 'ar' }) {
  try {
    window.dispatchEvent(new CustomEvent('sierra:admin-prefs', { detail }));
  } catch {
    /* ignore */
  }
}

/**
 * ConsoleShell — Unified Sculpted Clay Admin Architecture.
 *
 * - Six core operational sections + Platform utilities (owner's 2026-12-24 order).
 * - Bilingual Arabic + English always visible together (RULES.md R28); the
 *   top-bar language switch controls which language leads and updates `dir`.
 * - Single authoritative Light / Dark Clay theme toggle in the top bar; broadcasts
 *   `sierra:admin-prefs` so inner views stay instantaneously synchronized.
 * - Collapsible section accordions, `/` quick unit-code search shortcut, and
 *   responsive slide-over drawer (< 960px).
 */
export default function ConsoleShell({
  lang: initialLang,
  children,
}: {
  lang: 'en' | 'ar';
  children: React.ReactNode;
}) {
  const pathname = usePathname() || '/admin/dashboard';
  const router = useRouter();
  const { section: activeSection, child: activeChild, platform } = sectionForPath(pathname);

  const [lang, setLang] = useState<'en' | 'ar'>(initialLang);
  const [theme, setTheme] = useState<'light' | 'dark'>('light');
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>(() => ({
    [activeSection.key]: true,
  }));

  useEffect(() => {
    if (!platform) {
      setOpenGroups((prev) => ({ ...prev, [activeSection.key]: true }));
    }
    setDrawerOpen(false);
  }, [activeSection.key, pathname, platform]);

  useEffect(() => {
    const sync = () => {
      const storedTheme = window.localStorage.getItem('admin_theme') === 'dark' ? 'dark' : 'light';
      const storedLang = window.localStorage.getItem('admin_lang') === 'ar' ? 'ar' : initialLang;
      setTheme(storedTheme);
      setLang(storedLang);
    };
    sync();
    const onStorage = (event: StorageEvent) => {
      if (event.key === 'admin_theme' || event.key === 'admin_lang') sync();
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [initialLang]);

  const toggleGroup = (key: SixSectionKey) => {
    setOpenGroups((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const toggleTheme = () => {
    const next: 'light' | 'dark' = theme === 'dark' ? 'light' : 'dark';
    setTheme(next);
    try {
      window.localStorage.setItem('admin_theme', next);
      document.cookie = `admin_theme=${next}; path=/; max-age=31536000; samesite=lax`;
    } catch {
      /* storage unavailable */
    }
    document.documentElement.setAttribute('data-theme', next);
    document.documentElement.setAttribute('data-clay', 'on');
    notifyPrefs({ theme: next });
  };

  const toggleLang = () => {
    const next: 'en' | 'ar' = lang === 'ar' ? 'en' : 'ar';
    setLang(next);
    try {
      window.localStorage.setItem('admin_lang', next);
      document.cookie = `admin_lang=${next}; path=/; max-age=31536000; samesite=lax`;
    } catch {
      /* storage unavailable */
    }
    document.documentElement.setAttribute('dir', next === 'ar' ? 'rtl' : 'ltr');
    notifyPrefs({ lang: next });
    router.refresh();
  };

  const arLeads = lang === 'ar';

  return (
    <div className="iq-root iq-six">
      <div className="iq-shell">
        {drawerOpen ? (
          <div
            className="iq-six-backdrop"
            onClick={() => setDrawerOpen(false)}
            aria-hidden="true"
          />
        ) : null}

        <aside className={`iq-sidebar iq-six-rail${drawerOpen ? ' is-drawer-open' : ''}`}>
          <Link
            href="/admin/dashboard"
            className="iq-six-brand"
            aria-label="سييرا إستيتس · Sierra Estates"
          >
            <span className="iq-six-mark">
              <SierraMark lang={lang} size={34} />
            </span>
            <span className="iq-six-brand-text">
              <strong>{arLeads ? 'سييرا إستيتس' : 'Sierra Estates'}</strong>
              <span>{arLeads ? 'SIERRA ESTATES' : 'سييرا إستيتس'}</span>
              <em>{arLeads ? 'وحدة الإدارة · Admin Console' : 'Admin Console · وحدة الإدارة'}</em>
            </span>
          </Link>

          <nav className="iq-nav iq-six-nav" aria-label="أقسام الإدارة · Admin sections">
            {SIX_SECTIONS.map((section) => {
              const isActive = !platform && section.key === activeSection.key;
              const isOpen = Boolean(openGroups[section.key]);
              return (
                <div
                  key={section.key}
                  className={`iq-six-group${isActive ? ' is-active' : ''}${isOpen ? ' is-open' : ''}`}
                >
                  <div className="iq-six-item-row">
                    <Link
                      href={section.href}
                      className={`iq-six-item${isActive ? ' is-active' : ''}`}
                      aria-current={isActive ? 'true' : undefined}
                    >
                      <span className="iq-six-icon" aria-hidden="true">
                        {SECTION_ICONS[section.key]}
                      </span>
                      <span className="iq-six-labels">
                        <span className="iq-six-primary">{arLeads ? section.ar : section.en}</span>
                        <span className="iq-six-secondary">{arLeads ? section.en : section.ar}</span>
                      </span>
                    </Link>
                    <button
                      type="button"
                      className={`iq-six-toggle${isOpen ? ' is-open' : ''}`}
                      onClick={() => toggleGroup(section.key)}
                      aria-expanded={isOpen}
                      aria-label={
                        isOpen
                          ? `Collapse ${section.en} · طي ${section.ar}`
                          : `Expand ${section.en} · فتح ${section.ar}`
                      }
                    >
                      <ChevronDown size={14} strokeWidth={2} />
                    </button>
                  </div>

                  {isOpen ? (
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
                            <span className="iq-six-primary">{arLeads ? child.ar : child.en}</span>
                            <span className="iq-six-secondary">{arLeads ? child.en : child.ar}</span>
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
            <div className="iq-six-foot-label">
              {arLeads ? 'أدوات المنصة · Platform' : 'Platform · أدوات المنصة'}
            </div>
            {PLATFORM_LINKS.map((link) => (
              <Link
                key={link.href}
                href={link.href}
                className={`iq-six-foot-item${pathname === link.href ? ' is-on' : ''}`}
              >
                <span className="iq-six-foot-left">
                  <span aria-hidden="true">{PLATFORM_ICONS[link.href] ?? <Settings size={14} />}</span>
                  <span className="iq-six-primary">{arLeads ? link.ar : link.en}</span>
                </span>
                <span className="iq-six-secondary">{arLeads ? link.en : link.ar}</span>
              </Link>
            ))}
          </div>
        </aside>

        <main className="iq-main iq-six-main">
          <header className="iq-six-bar">
            <div className="iq-six-bar-left">
              <button
                type="button"
                className="iq-six-menu-btn"
                onClick={() => setDrawerOpen((prev) => !prev)}
                aria-label={drawerOpen ? 'Close navigation · إغلاق القائمة' : 'Open navigation · فتح القائمة'}
                aria-expanded={drawerOpen}
              >
                {drawerOpen ? <X size={18} /> : <Menu size={18} />}
              </button>

              <div className="iq-six-crumb">
                <span className="iq-six-crumb-section">
                  {arLeads ? activeSection.ar : activeSection.en}
                </span>
                <span className="iq-six-crumb-en">
                  {arLeads ? activeSection.en : activeSection.ar}
                </span>
                {activeChild ? (
                  <>
                    <span className="iq-six-crumb-sep" aria-hidden="true">/</span>
                    <span className="iq-six-crumb-page">
                      {arLeads ? activeChild.ar : activeChild.en}
                    </span>
                    <span className="iq-six-crumb-page-sub">
                      {arLeads ? activeChild.en : activeChild.ar}
                    </span>
                  </>
                ) : null}
              </div>
            </div>

            <div className="iq-six-bar-right">
              <UnitCodeQuickSearch lang={lang} />
              <button
                type="button"
                className="iq-six-control"
                onClick={toggleLang}
                title={arLeads ? 'Switch leading language to English' : 'تبديل اللغة الرئيسية إلى العربية'}
                aria-label={arLeads ? 'Switch leading language to English' : 'تبديل اللغة الرئيسية إلى العربية'}
              >
                <Languages size={14} strokeWidth={1.85} aria-hidden="true" />
                <span>{arLeads ? 'EN / عربي' : 'عربي / EN'}</span>
              </button>
              <button
                type="button"
                className="iq-six-control"
                onClick={toggleTheme}
                title={theme === 'dark' ? 'Switch to Light Clay · الوضع الفاتح' : 'Switch to Dark Clay · الوضع الداكن'}
                aria-label={theme === 'dark' ? 'Switch to Light Clay · الوضع الفاتح' : 'Switch to Dark Clay · الوضع الداكن'}
              >
                {theme === 'dark' ? (
                  <Sun size={14} strokeWidth={1.85} aria-hidden="true" />
                ) : (
                  <Moon size={14} strokeWidth={1.85} aria-hidden="true" />
                )}
                <span>{theme === 'dark' ? (arLeads ? 'فاتح' : 'Light') : (arLeads ? 'داكن' : 'Dark')}</span>
              </button>
              <ShellClock lang={lang} />
            </div>
          </header>

          <div className="iq-content iq-six-content">{children}</div>
        </main>
      </div>
    </div>
  );
}

function UnitCodeQuickSearch({ lang }: { lang: 'en' | 'ar' }) {
  const router = useRouter();
  const [query, setQuery] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== '/' || event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable) return;
      event.preventDefault();
      inputRef.current?.focus();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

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
      className="iq-six-search"
      aria-label="بحث بكود الوحدة · Search by unit code"
    >
      <Search size={14} strokeWidth={1.85} className="iq-six-search-icon" aria-hidden="true" />
      <input
        ref={inputRef}
        type="search"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder={lang === 'ar' ? 'ابحث بكود الوحدة · Unit code' : 'Unit code · كود الوحدة'}
        aria-label="كود الوحدة · Unit code"
        className="iq-six-search-input"
      />
      {!query ? (
        <kbd className="iq-six-kbd" aria-hidden="true">/</kbd>
      ) : (
        <button type="submit" className="iq-six-search-btn">
          {lang === 'ar' ? 'بحث' : 'Go'}
        </button>
      )}
    </form>
  );
}

function ShellClock({ lang }: { lang: 'en' | 'ar' }) {
  const [stamp, setStamp] = useState<string>('');
  useEffect(() => {
    const tick = () => {
      try {
        setStamp(
          new Intl.DateTimeFormat('en-GB', {
            timeZone: 'Africa/Cairo',
            day: '2-digit',
            month: 'short',
            hour: '2-digit',
            minute: '2-digit',
          }).format(new Date()),
        );
      } catch {
        const now = new Date();
        const pad = (n: number) => String(n).padStart(2, '0');
        setStamp(`${pad(now.getHours())}:${pad(now.getMinutes())}`);
      }
    };
    tick();
    const id = window.setInterval(tick, 30_000);
    return () => window.clearInterval(id);
  }, []);
  return (
    <span className="iq-six-clock" title="Cairo time · توقيت القاهرة">
      {lang === 'ar' ? 'القاهرة' : 'Cairo'} <b dir="ltr">{stamp || '—'}</b>
    </span>
  );
}
