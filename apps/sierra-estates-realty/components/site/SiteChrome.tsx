'use client';

/**
 * High-End Luxury Nav + Mobile Bottom Bar
 * Designed with glassmorphism, gold accents in dark mode, and precision typography.
 */
import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  Sun,
  Moon,
  Languages,
  Building2,
  Map,
  Phone,
  Menu,
  X,
  PlusCircle,
  ArrowUpRight,
  Radar,
  Briefcase,
  LogIn,
} from 'lucide-react';
import { useSite } from '@/lib/site/SiteContext';
import { SiteConfig } from '@/lib/config';
import { localizedHref, crossLanguageNote } from '@/lib/site/arabic-routes';
import { SHIELD_TIGHT } from '@/lib/brand';

export type ActiveNav = 'home' | 'cpds' | 'best' | 'net' | 'properties' | 'contact' | 'projects' | 'career' | 'vision' | null;

export default function SiteChrome({ active = null }: { active?: ActiveNav }) {
  const { t, theme, toggleTheme, toggleLang, lang } = useSite();
  const [scrolled, setScrolled] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  // Close drawer on ESC key
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMobileMenuOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const act = (k: ActiveNav) => (active === k ? 'active' : undefined);
  const isAr = lang === 'ar';
  // Info Bank deep link — same convention as SiteFooter (bilingual route).
  const infoBankHref = isAr ? '/ar/notebookllm' : '/notebookllm';

  return (
    <>
      <nav className={`nav${scrolled ? ' scrolled' : ''}`} id="main-nav">
        <div className="wrap">
          <Link href={localizedHref('/', isAr)} className="brand" aria-label="Sierra Estates Homepage">
            <span className="mark logo">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={SHIELD_TIGHT} width={40} height={43} alt="Sierra Estates" />
            </span>
            <span>
              <b style={{ letterSpacing: '0.04em' }}>{isAr ? 'سييرا إيستيتس' : 'Sierra Estates'}</b>
              <small>{t('brandSub')}</small>
            </span>
          </Link>

          <div className="menu">
            <Link title={isAr ? 'هذه الصفحة بالإنجليزية فقط' : undefined} href={localizedHref('/master-map', isAr)} className={act('net')} style={active === 'net' ? { color: '#e9c176', fontWeight: 700 } : undefined}>
              {isAr ? 'الخريطة والرادار' : 'Map & Radar'}
            </Link>
            <Link title={isAr ? 'هذه الصفحة بالإنجليزية فقط' : undefined} href={localizedHref('/atlas', isAr)}>{isAr ? 'أطلس القاهرة الجديدة' : 'Atlas'}</Link>
            <Link title={isAr ? 'هذه الصفحة بالإنجليزية فقط' : undefined} href={localizedHref('/vision', isAr)} className={act('vision')}>{isAr ? 'الرؤية' : 'Vision'}</Link>
            <Link title={crossLanguageNote('/compounds', isAr, 'هذه الصفحة بالإنجليزية فقط')} href={localizedHref('/compounds', isAr)} className={act('cpds')}>{t('navCpds')}</Link>
            <Link href={localizedHref('/properties', isAr)} className={act('properties')}>{isAr ? 'العقارات' : 'Residences'}</Link>
            <Link title={isAr ? 'هذه الصفحة بالإنجليزية فقط' : undefined} href={localizedHref('/roi', isAr)}>{isAr ? 'استثمر' : 'Invest'}</Link>
            <Link href={isAr ? '/ar/careers' : '/careers'} className={act('career')}>
              {isAr ? 'الوظائف' : 'Careers'}
            </Link>
          </div>

          <div className="nav-right">
            <Link
              href={localizedHref('/easy-listing', isAr)}
              className="add-listing-btn"
              title={isAr ? 'أضف عقارك · ملاك ووسطاء ووكلاء وموظفين' : 'Add Listing · Owners, Brokers, Agents & Employees'}
              style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
            >
              <PlusCircle style={{ width: 15, height: 15, color: '#10b981', flexShrink: 0 }} />
              <span className="al-text">{t('addListing')}</span>
              <span className="al-note">{t('addListingNote')}</span>
            </Link>
            <Link
              href={localizedHref('/request', isAr)}
              className="req-now-btn"
              title={isAr ? 'أضف طلبك · استمارة الطلب' : 'Add Request · Property Request Form'}
            >
              <span className="req-text">{t('reqNow')}</span>
              <ArrowUpRight style={{ width: 13, height: 13, flexShrink: 0 }} aria-hidden="true" />

            </Link>
            
            {/* High-End Theme Switcher */}
            <button
              className="nav-control-pill nav-theme-pill"
              id="theme-toggle"
              type="button"
              onClick={toggleTheme}
              aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
              title={theme === 'dark' ? (isAr ? 'التبديل إلى الوضع الفاتح' : 'Switch to Light Mode') : (isAr ? 'التبديل إلى الوضع الداكن' : 'Switch to Dark Mode')}
            >
              {theme === 'dark' ? <Sun className="i sun-i" /> : <Moon className="i moon-i" />}
              <span className="pill-text">{theme === 'dark' ? (isAr ? 'فاتح' : 'Light') : (isAr ? 'داكن' : 'Dark')}</span>
            </button>

            {/* High-End Language Switcher */}
            <button
              className="nav-control-pill nav-lang-pill"
              id="lang-toggle"
              type="button"
              onClick={toggleLang}
              aria-label={isAr ? 'Switch to English' : 'التبديل إلى العربية'}
              title={isAr ? 'Switch to English' : 'التبديل إلى العربية'}
            >
              <Languages className="i lang-i" />
              <span className="pill-text">{isAr ? 'English' : 'عربي'}</span>
              <span className="pill-badge">{isAr ? 'EN' : 'AR'}</span>
            </button>


            {/* Official WhatsApp Business Platform Quick Pill */}
            <a
              href={`https://wa.me/${SiteConfig.contact.whatsapp}?text=Hello%20Sierra%20Estates`}
              target="_blank"
              rel="noopener noreferrer"
              className="nav-control-pill nav-wa-pill"
              title={isAr ? `منصة واتساب للأعمال الرسمية (${SiteConfig.contact.whatsappDisplay})` : `Official WhatsApp Business Platform (${SiteConfig.contact.whatsappDisplay})`}
              aria-label="WhatsApp Business Platform"
              style={{
                borderColor: 'rgba(16, 185, 129, 0.45)',
                color: '#10b981',
                textDecoration: 'none'
              }}
            >
              <Phone className="i" style={{ width: 14, height: 14, color: '#10b981' }} />
              <span className="pill-text">{isAr ? 'واتساب' : 'WhatsApp'}</span>
            </a>

            {/* Mobile Hamburger Menu Toggle */}
            <button
              className="mobile-nav-toggle"
              id="mobile-menu-toggle"
              type="button"
              onClick={() => setMobileMenuOpen((prev) => !prev)}
              aria-label={mobileMenuOpen ? 'Close menu' : 'Open navigation menu'}
              {...(mobileMenuOpen ? { 'aria-expanded': true } : { 'aria-expanded': false })}
              title={mobileMenuOpen ? 'Close Menu' : 'Navigation Menu'}
            >
              {mobileMenuOpen ? <X className="i" style={{ width: 22, height: 22 }} /> : <Menu className="i" style={{ width: 22, height: 22 }} />}
            </button>
          </div>
        </div>
      </nav>

      {/* Mobile Slide-Out Luxury Drawer Overlay */}
      {mobileMenuOpen && (
        <div
          className="mobile-drawer-overlay"
          onClick={() => setMobileMenuOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label={isAr ? 'قائمة التنقل' : 'Navigation Menu'}
        >
          <div className="mobile-drawer" onClick={(e) => e.stopPropagation()}>
            <div className="mobile-drawer-header">
              <div className="drawer-brand" style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={SHIELD_TIGHT} width={40} height={43} alt="Sierra Estates" style={{ width: 34, height: 34, objectFit: 'contain' }} />
                <div>
                  <b style={{ color: '#ffffff', fontSize: 16, display: 'block', letterSpacing: '0.04em' }}>
                    {isAr ? 'سييرا إيستيتس' : 'Sierra Estates'}
                  </b>
                  <small style={{ color: '#EAB308', fontSize: 11, fontWeight: 700, letterSpacing: '0.08em' }}>
                    {t('brandSub')}
                  </small>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                className="drawer-close-btn"
                aria-label="Close menu"
                style={{
                  background: 'rgba(255, 255, 255, 0.08)',
                  border: '1px solid rgba(255, 255, 255, 0.15)',
                  borderRadius: 10,
                  width: 38,
                  height: 38,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  color: '#e2e8f0',
                  cursor: 'pointer',
                }}
              >
                <X style={{ width: 20, height: 20 }} />
              </button>
            </div>

            <div className="mobile-drawer-links">
              <Link title={isAr ? 'هذه الصفحة بالإنجليزية فقط' : undefined} href={localizedHref('/master-map', isAr)} className={`mobile-drawer-link${active === 'net' ? ' active' : ''}`} onClick={() => setMobileMenuOpen(false)}>
                <Radar className="i" style={{ width: 18, height: 18, color: '#e9c176' }} />
                <span>{isAr ? 'الخريطة والرادار' : 'Map & Radar'}</span>
              </Link>
              <Link href={localizedHref('/properties', isAr)} className={`mobile-drawer-link${active === 'properties' ? ' active' : ''}`} onClick={() => setMobileMenuOpen(false)}>
                <Building2 className="i" style={{ width: 18, height: 18, color: '#e9c176' }} />
                <span>{isAr ? 'الوحدات' : 'Properties'}</span>
              </Link>
              <Link title={isAr ? 'هذه الصفحة بالإنجليزية فقط' : undefined} href={localizedHref('/atlas', isAr)} className="mobile-drawer-link" onClick={() => setMobileMenuOpen(false)}>
                <Map className="i" style={{ width: 18, height: 18, color: '#e9c176' }} />
                <span>{isAr ? 'أطلس القاهرة الجديدة' : 'Atlas'}</span>
              </Link>
              <Link title={isAr ? 'هذه الصفحة بالإنجليزية فقط' : undefined} href={localizedHref('/compounds', isAr)} className={`mobile-drawer-link${active === 'cpds' ? ' active' : ''}`} onClick={() => setMobileMenuOpen(false)}>
                <Map className="i" style={{ width: 18, height: 18, color: '#e9c176' }} />
                <span>{t('navCpds')}</span>
              </Link>
              <Link title={isAr ? 'هذه الصفحة بالإنجليزية فقط' : undefined} href={localizedHref('/easy-listing', isAr)} className="mobile-drawer-link" onClick={() => setMobileMenuOpen(false)}>
                <PlusCircle className="i" style={{ width: 18, height: 18, color: '#10b981' }} />
                <span>{t('addListing')}</span>
              </Link>
              <Link href={infoBankHref} className="mobile-drawer-link" onClick={() => setMobileMenuOpen(false)}>
                <Building2 className="i" style={{ width: 18, height: 18, color: '#e9c176' }} />
                <span>{isAr ? 'بنك المعلومات' : 'Info Bank'}</span>
              </Link>
              <Link href={localizedHref('/careers', isAr)} className={`mobile-drawer-link${active === 'career' ? ' active' : ''}`} onClick={() => setMobileMenuOpen(false)}>
                <Briefcase className="i" style={{ width: 18, height: 18, color: '#6366f1' }} />
                <span>{isAr ? 'الوظائف والانضمام لفريقنا' : 'Careers & Join Team'}</span>
              </Link>
              <Link title={isAr ? 'هذه الصفحة بالإنجليزية فقط' : undefined} href={localizedHref('/admin/login', isAr)} className="mobile-drawer-link" onClick={() => setMobileMenuOpen(false)}>
                <LogIn className="i" style={{ width: 18, height: 18, color: '#e9c176' }} />
                <span>{isAr ? 'دخول الموظفين' : 'Staff sign in'}</span>
              </Link>

              {/* Language lives here below ~1100px, where the header pill is
                  collapsed to keep the nav on one line. */}
              <button
                type="button"
                className="mobile-drawer-link drawer-lang"
                onClick={() => { toggleLang(); setMobileMenuOpen(false); }}
                aria-label={isAr ? 'Switch to English' : 'التبديل إلى العربية'}
              >
                <Languages className="i" style={{ width: 18, height: 18, color: '#e9c176' }} />
                <span>{isAr ? 'English' : 'عربي'}</span>
                <span
                  style={{
                    marginLeft: isAr ? 0 : 'auto',
                    marginRight: isAr ? 'auto' : 0,
                    fontSize: 10,
                    fontWeight: 800,
                    letterSpacing: '0.1em',
                    padding: '2px 8px',
                    borderRadius: 999,
                    border: '1px solid rgba(233,193,118,.45)',
                    color: '#e9c176',
                  }}
                >
                  {isAr ? 'EN' : 'AR'}
                </span>
              </button>

              <a 
                href={`https://wa.me/${SiteConfig.contact.whatsapp}?text=Hello%20Sierra%20Estates`} 
                target="_blank" 
                rel="noopener noreferrer" 
                className="mobile-drawer-link" 
                style={{ color: '#10b981' }}
                onClick={() => setMobileMenuOpen(false)}
              >
                <Phone className="i" style={{ width: 18, height: 18, color: '#10b981' }} />
                <span>{isAr ? `واتساب بزنس (${SiteConfig.contact.whatsappDisplay})` : `WhatsApp Business (${SiteConfig.contact.whatsappDisplay})`}</span>
              </a>
              {/* Tap to dial (2026-12-31): the header shows the number in this
                  drawer, so the dial link sits next to it. Secondary to the
                  WhatsApp entry above and styled with the drawer's own link and
                  icon colours, not a new one. */}
              <a
                href={`tel:${SiteConfig.contact.whatsappE164}`}
                className="mobile-drawer-link"
                onClick={() => setMobileMenuOpen(false)}
              >
                <Phone className="i" style={{ width: 18, height: 18, color: '#e9c176' }} />
                <span>{isAr ? `اتصل بنا (${SiteConfig.contact.whatsappDisplay})` : `Call us (${SiteConfig.contact.whatsappDisplay})`}</span>
              </a>
              <Link href={localizedHref('/request', isAr)} className={`mobile-drawer-link${active === 'contact' ? ' active' : ''}`} onClick={() => setMobileMenuOpen(false)}>
                <Phone className="i" style={{ width: 18, height: 18, color: '#e9c176' }} />
                <span>{t('reqNow')}</span>
              </Link>

              <div style={{ margin: '14px 0 6px', borderTop: '1px solid rgba(255,255,255,0.08)', paddingTop: 10 }}>
                <a
                  href="#site-footer"
                  className="mobile-drawer-link"
                  onClick={() => setMobileMenuOpen(false)}
                  style={{ fontSize: 12, opacity: 0.7 }}
                >
                  <Building2 className="i" style={{ width: 16, height: 16 }} />
                  <span>{isAr ? 'المزيد في أسفل الصفحة (المشاريع، الوظائف، بنك المعلومات)...' : 'More in Footer (Projects, Career, Info Bank)...'}</span>
                </a>
              </div>
            </div>

            <div className="mobile-drawer-footer">
              <Link
                href={localizedHref('/request', isAr)}
                className="btn btn-pri"
                onClick={() => setMobileMenuOpen(false)}
                style={{
                  width: '100%',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 8,
                  padding: '12px',
                  borderRadius: 12,
                  fontWeight: 700,
                  fontSize: 14,
                  minHeight: 46,
                  textDecoration: 'none',
                }}
              >
                <span>{t('reqNow')}</span>
                <span
                  style={{
                    padding: '2px 7px',
                    borderRadius: 999,
                    background: '#061122',
                    color: '#fde047',
                    fontSize: 10,
                    fontWeight: 900,
                  }}
                >
                  25%
                </span>
              </Link>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginTop: 8 }}>
                <button
                  type="button"
                  onClick={toggleTheme}
                  className="btn"
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 6,
                    minHeight: 44,
                    borderRadius: 10,
                    background: 'rgba(255, 255, 255, 0.06)',
                    border: '1px solid rgba(255, 255, 255, 0.12)',
                    color: '#e2e8f0',
                    fontSize: 13,
                    fontWeight: 600,
                    cursor: 'pointer',
                  }}
                >
                  {theme === 'dark' ? <Sun style={{ width: 16, height: 16, color: '#e9c176' }} /> : <Moon style={{ width: 16, height: 16, color: '#e9c176' }} />}
                  <span>{theme === 'dark' ? (isAr ? 'الوضع الفاتح' : 'Light Mode') : (isAr ? 'الوضع الداكن' : 'Dark Mode')}</span>
                </button>

                <button
                  type="button"
                  onClick={toggleLang}
                  className="btn"
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 6,
                    minHeight: 44,
                    borderRadius: 10,
                    background: 'rgba(255, 255, 255, 0.06)',
                    border: '1px solid rgba(255, 255, 255, 0.12)',
                    color: '#e2e8f0',
                    fontSize: 13,
                    fontWeight: 600,
                    cursor: 'pointer',
                  }}
                >
                  <Languages style={{ width: 16, height: 16, color: '#e9c176' }} />
                  <span>{isAr ? 'English' : 'عربي'}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Mobile Bottom Navigation Bar: Exactly Map, Compounds, Add Listing, and Request */}
      <nav className="bottom-nav">
        <Link href={localizedHref('/master-map', isAr)} className={`bn-item${active === 'net' ? ' active' : ''}`} title={isAr ? 'الخريطة والرادار' : 'Map & Radar'}>
          <Radar className="i" style={active === 'net' ? { color: '#e9c176' } : undefined} />
          <span>{isAr ? 'الخريطة' : 'Map'}</span>
        </Link>
        <Link href={localizedHref('/compounds', isAr)} className={`bn-item${active === 'cpds' ? ' active' : ''}`} title={t('navCpds')}>
          <Building2 className="i" style={active === 'cpds' ? { color: '#e9c176' } : undefined} />
          <span>{t('navCpds')}</span>
        </Link>
        <Link href={localizedHref('/easy-listing', isAr)} className="bn-item" title={t('addListing')}>
          <PlusCircle className="i" style={{ color: '#10b981' }} />
          <span>{t('addListing')}</span>
        </Link>
        <Link href={localizedHref('/request', isAr)} className={`bn-item${active === 'contact' ? ' active' : ''}`} title={t('reqNow')} style={{ position: 'relative' }}>
          <span
            style={{
              position: 'absolute',
              top: 4,
              right: '18%',
              background: '#C9A84C',
              color: '#061122',
              fontSize: 8.5,
              fontWeight: 900,
              padding: '1px 4px',
              borderRadius: 6,
              boxShadow: '0 0 8px rgba(201, 168, 76, 0.7)',
            }}
          >
            25%
          </span>
          <Phone className="i" style={{ color: '#e9c176' }} />
          <span>{t('reqNow')}</span>
        </Link>
      </nav>
    </>
  );
}

