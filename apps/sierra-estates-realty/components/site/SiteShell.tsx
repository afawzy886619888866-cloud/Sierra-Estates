'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { Moon, Sun, Globe, Shield, Menu, X, Phone } from 'lucide-react';
import { useSite } from '@/lib/site/SiteContext';

const NAV_LINKS = [
  { id: 'home', href: '/', en: 'Home', ar: 'الرئيسية' },
  { id: 'best', href: '/properties', en: 'Properties', ar: 'العقارات' },
  { id: 'cpds', href: '/compounds', en: 'Compounds', ar: 'الكمبوندات' },
  { id: 'net', href: '/net', en: 'Listing Net', ar: 'رادار الوحدات' },
  { id: 'price-index', href: '/price-index', en: 'Price Index', ar: 'مؤشر الأسعار' },
  { id: 'tools', href: '/ai-engine', en: 'AI Engine', ar: 'أدوات الذكاء' },
  { id: 'career', href: '/career', en: 'Careers', ar: 'الوظائف' },
  { id: 'contact', href: '/request', en: 'Request', ar: 'اطلب وحدة' },
];

export default function SiteShell({
  active,
  children,
}: {
  active?: string | null;
  children: React.ReactNode;
}) {
  const { isAr, toggleLang, theme, toggleTheme } = useSite();
  const [mobileOpen, setMobileOpen] = useState(false);

  return (
    <div dir={isAr ? 'rtl' : 'ltr'} style={{ minHeight: '100vh', display: 'flex', flexDirection: 'column' }}>
      <nav
        style={{
          position: 'fixed',
          top: 0,
          insetInline: 0,
          zIndex: 50,
          height: 68,
          backdropFilter: 'blur(18px)',
          WebkitBackdropFilter: 'blur(18px)',
          background: theme === 'light' ? 'rgba(255,255,255,0.88)' : 'rgba(5, 10, 20, 0.84)',
          borderBottom: '1px solid var(--line)',
        }}
      >
        <div
          className="wrap"
          style={{
            height: '100%',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 16,
          }}
        >
          <Link
            href="/"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 10,
              textDecoration: 'none',
              fontWeight: 900,
              letterSpacing: '0.06em',
              fontSize: 15,
              color: 'var(--ink)',
            }}
          >
            <span
              style={{
                width: 32,
                height: 32,
                borderRadius: 9,
                background: 'linear-gradient(135deg, #c99436, #e9c176)',
                color: '#07111e',
                display: 'grid',
                placeItems: 'center',
                fontWeight: 900,
                fontSize: 14,
              }}
            >
              S
            </span>
            <span>SIERRA ESTATES</span>
          </Link>

          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 6,
              flexWrap: 'wrap',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexWrap: 'wrap' }}>
              {NAV_LINKS.map((item) => {
                const isActive = active === item.id;
                return (
                  <Link
                    key={item.id}
                    href={item.href}
                    style={{
                      padding: '6px 10px',
                      borderRadius: 9,
                      fontSize: 13,
                      fontWeight: isActive ? 800 : 600,
                      textDecoration: 'none',
                      color: isActive ? '#e9c176' : 'var(--muted)',
                      background: isActive ? 'rgba(201, 148, 54, 0.14)' : 'transparent',
                    }}
                  >
                    {isAr ? item.ar : item.en}
                  </Link>
                );
              })}
            </div>

            <button
              type="button"
              onClick={toggleLang}
              aria-label="Toggle language"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 5,
                padding: '6px 10px',
                borderRadius: 9,
                border: '1px solid var(--line)',
                background: 'var(--surface)',
                color: 'var(--ink)',
                fontSize: 12,
                fontWeight: 700,
                cursor: 'pointer',
              }}
            >
              <Globe size={13} />
              <span>{isAr ? 'EN' : 'عربي'}</span>
            </button>

            <button
              type="button"
              onClick={toggleTheme}
              aria-label="Toggle theme"
              style={{
                width: 32,
                height: 32,
                borderRadius: 9,
                border: '1px solid var(--line)',
                background: 'var(--surface)',
                color: 'var(--ink)',
                display: 'grid',
                placeItems: 'center',
                cursor: 'pointer',
              }}
            >
              {theme === 'light' ? <Moon size={14} /> : <Sun size={14} />}
            </button>

            <Link
              href="/admin"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 5,
                padding: '6px 12px',
                borderRadius: 9,
                background: 'linear-gradient(135deg, #c99436, #e9c176)',
                color: '#07111e',
                fontSize: 12,
                fontWeight: 800,
                textDecoration: 'none',
              }}
            >
              <Shield size={13} />
              <span>{isAr ? 'لوحة التحكم' : 'Admin OS'}</span>
            </Link>

            <button
              type="button"
              onClick={() => setMobileOpen((v) => !v)}
              aria-label="Toggle menu"
              style={{
                display: 'none',
                width: 32,
                height: 32,
                borderRadius: 9,
                border: '1px solid var(--line)',
                background: 'var(--surface)',
                color: 'var(--ink)',
                placeItems: 'center',
                cursor: 'pointer',
              }}
            >
              {mobileOpen ? <X size={16} /> : <Menu size={16} />}
            </button>
          </div>
        </div>
      </nav>

      <div style={{ flex: 1 }}>{children}</div>

      <footer
        style={{
          borderTop: '1px solid var(--line)',
          background: 'var(--surface)',
          padding: '40px 0 28px',
          marginTop: 'auto',
        }}
      >
        <div
          className="wrap"
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 20,
          }}
        >
          <div>
            <strong style={{ fontSize: 15, letterSpacing: '0.06em' }}>SIERRA ESTATES REALTY</strong>
            <p style={{ margin: '4px 0 0', fontSize: 12.5, color: 'var(--muted)' }}>
              {isAr
                ? 'التجمع الخامس · القاهرة الجديدة — استشارات عقارية مدعومة بالذكاء الاصطناعي'
                : 'Fifth Settlement · New Cairo — AI-Driven Real Estate Advisory'}
            </p>
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, fontSize: 13, color: 'var(--muted)' }}>
            <Link href="/properties">{isAr ? 'العقارات' : 'Properties'}</Link>
            <Link href="/compounds">{isAr ? 'الكمبوندات' : 'Compounds'}</Link>
            <Link href="/masterplan">{isAr ? 'المخطط 3D' : '3D Masterplan'}</Link>
            <Link href="/price-index">{isAr ? 'مؤشر الأسعار' : 'Price Index'}</Link>
            <Link href="/easy-listing">{isAr ? 'أضف وحدة' : 'Add Listing'}</Link>
            <a href="tel:+201092048333" style={{ display: 'inline-flex', alignItems: 'center', gap: 5, color: 'var(--pri-lt)' }}>
              <Phone size={13} /> +20 109 204 8333
            </a>
          </div>
        </div>
      </footer>
    </div>
  );
}
