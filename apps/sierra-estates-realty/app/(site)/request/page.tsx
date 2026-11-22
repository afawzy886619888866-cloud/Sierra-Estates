'use client';

import '../../site-styles/index.css';
import '../../site-styles/site-refinements.css';
import React from 'react';
import Link from 'next/link';
import SiteShell from '@/components/site/SiteShell';
import InquiryForm from '@/components/client/InquiryForm';
import { useSite } from '@/lib/site/SiteContext';
import { Sparkles, PlusCircle, ShieldCheck, Clock, Compass } from 'lucide-react';

export default function RequestPage() {
  const { lang } = useSite();
  const isAr = lang === 'ar';

  const highlights = [
    {
      icon: Compass,
      title: isAr ? 'مخزون التجمع المحدّث + ١٠٠ شريك' : 'Fresh New Cairo Supply + 100+ Partners',
      desc: isAr
        ? 'نمسح قاعدة بيانات سييرا والوحدات المضافة حديثاً لأكثر من ١٠٠ شركة شريكة لتفادي المعاينات المكررة.'
        : 'AI scans freshly harvested verified units and over 100 partner agencies so you skip wasted viewings.',
    },
    {
      icon: Clock,
      title: isAr ? 'ترشيح فوري + مراجعة خلال ٦٠ دقيقة' : 'Instant AI Match + 60-Min Advisor Review',
      desc: isAr
        ? 'استلم أقوى الترشيحات فوراً على الشاشة، وملف مقارنة متكامل من مستشارك خلال ٢٤ ساعة بحد أقصى.'
        : 'Get top matching units right away on submit, plus a curated advisor comparison within 24 hours.',
    },
    {
      icon: ShieldCheck,
      title: isAr ? 'خصم ٢٥٪ مضمون على العمولة' : '25% OFF Commission Locked In',
      desc: isAr
        ? 'سجّل طلبك أو جدّده الآن للحصول على بطاقة خصم ٢٥٪ على عمولة سييرا إستيتس ورسوم الخدمة.'
        : 'Register or update your search criteria now to lock in 25% off Sierra Estates commission and advisory fees.',
    },
  ];

  return (
    <SiteShell active="contact">
      <div className="page-hero">
        <div className="wrap">
          <div className="crumbs">
            <Link href="/">{isAr ? 'الرئيسية' : 'Home'}</Link>
            <span className="sep">/</span>
            <span>
              {isAr
                ? 'اطلب عقارك · خصم ٢٥٪ على العمولة'
                : 'Property Request · 25% OFF Commission'}
            </span>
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

          <h1>
            {isAr
              ? 'الذكاء الاصطناعي يكتشف، إحنا ننصح، وحضرتك بتقرر.'
              : 'AI Discovers. We Advise. You Decide.'}
          </h1>
          <p className="sub">
            {isAr
              ? 'سجّل مواصفات وحدتك في التجمع الخامس واحصل فوراً على أقوى الترشيحات من مخزوننا المحدّث ومطابقة الذكاء الاصطناعي مع تثبيت خصم 25% على العمولة.'
              : 'Share your Fifth Settlement criteria below to receive instant AI-matched listings from our freshly harvested verified inventory and lock in your 25% commission discount.'}
          </p>

          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
              gap: 12,
              marginTop: 22,
              maxWidth: 880,
            }}
          >
            {highlights.map((item) => {
              const Icon = item.icon;
              return (
                <div
                  key={item.title}
                  style={{
                    background: 'rgba(13, 33, 54, 0.72)',
                    border: '1px solid rgba(201, 168, 76, 0.28)',
                    borderRadius: 14,
                    padding: '14px 16px',
                    backdropFilter: 'blur(12px)',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
                    <Icon style={{ width: 16, height: 16, color: '#e9c176', flexShrink: 0 }} />
                    <strong style={{ fontSize: 13.5, color: '#ffffff' }}>{item.title}</strong>
                  </div>
                  <p style={{ margin: 0, fontSize: 12, lineHeight: 1.5, color: 'rgba(226, 232, 240, 0.84)' }}>
                    {item.desc}
                  </p>
                </div>
              );
            })}
          </div>

          <div style={{ marginTop: 18 }}>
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

      <section className="block">
        <div className="wrap" style={{ maxWidth: 880 }}>
          <InquiryForm />
        </div>
      </section>
    </SiteShell>
  );
}
