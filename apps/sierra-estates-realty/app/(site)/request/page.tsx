'use client';

import '../../site-styles/index.css';
import '../../site-styles/site-refinements.css';
import '../../site-styles/request-flow.css';
import React from 'react';
import Link from 'next/link';
import SiteShell from '@/components/site/SiteShell';
import RequestFilterFlow from '@/components/site/RequestFilterFlow';
import { useSite } from '@/lib/site/SiteContext';
import { Sparkles, PlusCircle } from 'lucide-react';

export default function RequestPage() {
  const { lang } = useSite();
  const isAr = lang === 'ar';

  return (
    <SiteShell active="contact">
      <style>{`@media (max-width:640px){.req-hero-extra{display:none}.page-hero{padding-bottom:14px}}`}</style>
      <div className="page-hero" style={{ paddingBottom: 26 }}>
        <div className="wrap">
          <div className="crumbs">
            <Link href="/">{isAr ? 'الرئيسية' : 'Home'}</Link>
            <span className="sep">/</span>
            <span>{isAr ? 'اطلب عقارك' : 'Property Request'}</span>
          </div>

          <div
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 8,
              padding: '6px 14px',
              borderRadius: 999,
              background: 'linear-gradient(135deg, #c9a84c 0%, #dfad3a 100%)',
              color: '#061122',
              fontSize: 12,
              fontWeight: 900,
              letterSpacing: '0.05em',
              marginBottom: 14,
              boxShadow: '0 0 18px rgba(201, 168, 76, 0.5)',
            }}
          >
            <Sparkles style={{ width: 14, height: 14 }} />
            <span>
              {isAr
                ? 'سييرا إستيتس التجمع الخامس · خصم 25% على العمولة ورسوم الخدمة'
                : 'SIERRA ESTATES NEW CAIRO · 25% OFF COMMISSION & SERVICE FEE'}
            </span>
          </div>

          <h1>{isAr ? 'فلتر طلبك في خمس خطوات.' : 'Filter your search in five taps.'}</h1>
          <p className="sub">
            {isAr
              ? 'الكمبوند، بيع أو إيجار، عدد الغرف، الميزانية، ورقمك. من غير حساب، وفي شاشة واحدة.'
              : 'Compound, buy or rent, bedrooms, budget, your number. No account, one screen.'}
          </p>

          <div className="req-hero-extra" style={{ marginTop: 18 }}>
            <Link
              href="/easy-listing"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 8,
                padding: '8px 16px',
                borderRadius: 999,
                background: 'rgba(255,255,255,0.08)',
                border: '1px solid rgba(233,193,118,0.35)',
                color: '#e9c176',
                fontSize: 12.5,
                fontWeight: 700,
                textDecoration: 'none',
              }}
            >
              <PlusCircle style={{ width: 14, height: 14, color: '#10b981' }} />
              <span>
                {isAr
                  ? 'هل لديك وحدة للبيع أو الإيجار؟ اضغط هنا لإضافتها ومزامنتها فوراً ←'
                  : 'Have a unit to sell or rent? Click here to Add Listing & Multi-Sync →'}
              </span>
            </Link>
          </div>
        </div>
      </div>

      <section className="block" style={{ paddingTop: 18 }}>
        <div className="wrap" style={{ maxWidth: 720 }}>
          <RequestFilterFlow />
        </div>
      </section>
    </SiteShell>
  );
}
