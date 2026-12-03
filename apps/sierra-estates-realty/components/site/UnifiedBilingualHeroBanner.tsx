'use client';

import React, { useState } from 'react';
import { Monitor, Smartphone, Maximize2, CheckCircle2 } from 'lucide-react';

export const UNIFIED_BANNER_CONTENT = {
  en: {
    headline: 'Your Sanctuary in New Cairo, Verified & Priced to the Meter.',
    subhead:
      'Direct-owner villas, penthouses, and Flagship Residences across Mivida, Villette, Eastown & Uptown Cairo — benchmarked live.',
    body: 'Every residence enters Sierra through deterministic deduplication, legal due diligence, and real-time comparable pricing before reaching your screen.',
    badges: [
      'Deterministic Unit Coding & Zero Duplicates',
      'Live Compound Benchmark Pricing / m²',
      '1-Hour WhatsApp Availability Confirmation',
    ],
    desktop: {
      top: 'SIERRA ESTATES · NEW CAIRO PRIVATE ADVISORY',
      footer: 'MIVIDA · VILLETTE · EASTOWN · UPTOWN CAIRO · KATAMEYA HEIGHTS',
    },
    mobile: {
      header: 'NEW CAIRO CURATED PORTFOLIO',
      tag: 'Verified Inventory · Live EGP Index',
    },
    billboard: {
      primary: 'SIERRA ESTATES — NEW CAIRO, VERIFIED.',
      tagline: 'Direct Owner & Institutional Advisory · +20 109 204 8333',
    },
  },
  ar: {
    headline: 'ملاذك العقاري في القاهرة الجديدة — موثّق ومسعّر بدقة المتر.',
    subhead:
      'فيلات وبنتهاوس ووحدات نخبة من الملاك مباشرة في ميفيدا، فيليت، إيستاون وأب تاون كايرو مع تسعير لحظي.',
    body: 'تمر كل وحدة عبر منظومة سييرا للتحقق من الملكية وإزالة التكرار ومقارنة الأسعار اللحظية قبل عرضها للعملاء.',
    badges: [
      'تكويد موحد بدون أي تكرار للوحدات',
      'مؤشر أسعار لحظي للمتر المربع في كل كمبوند',
      'تأكيد التوافر الفوري خلال ساعة عبر واتساب',
    ],
    desktop: {
      top: 'سييرا العقارية · استشارات القاهرة الجديدة الخاصة',
      footer: 'ميفيدا · فيليت · إيستاون · أب تاون كايرو · مرتفعات القطامية',
    },
    mobile: {
      header: 'محفظة القاهرة الجديدة المختارة',
      tag: 'وحدات موثقة · مؤشر أسعار حي',
    },
    billboard: {
      primary: 'سييرا العقارية — القاهرة الجديدة، موثقة.',
      tagline: 'إدارة الملاك المباشرة والاستشارات المؤسسية · +20 109 204 8333',
    },
  },
};

export interface UnifiedBilingualHeroBannerProps {
  initialFormat?: 'desktop' | 'mobile' | 'billboard';
  initialMode?: 'side-by-side' | 'en' | 'ar';
}

export default function UnifiedBilingualHeroBanner({
  initialFormat = 'desktop',
  initialMode = 'side-by-side',
}: UnifiedBilingualHeroBannerProps) {
  const [format, setFormat] = useState<'desktop' | 'mobile' | 'billboard'>(initialFormat);
  const [mode, setMode] = useState<'side-by-side' | 'en' | 'ar'>(initialMode);

  const showEn = mode === 'side-by-side' || mode === 'en';
  const showAr = mode === 'side-by-side' || mode === 'ar';

  return (
    <div className="rounded-3xl bg-[#09111c] border border-white/10 p-6 md:p-8 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-white/10 pb-4">
        <div className="flex flex-wrap gap-2">
          {[
            { id: 'desktop', label: 'Hero Desktop', icon: Monitor },
            { id: 'mobile', label: 'Mobile 9:16', icon: Smartphone },
            { id: 'billboard', label: 'Highway Billboard', icon: Maximize2 },
          ].map((item) => {
            const Icon = item.icon;
            const active = format === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setFormat(item.id as 'desktop' | 'mobile' | 'billboard')}
                className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-semibold transition ${
                  active
                    ? 'bg-[#c8961a] text-[#060a12]'
                    : 'bg-white/5 text-gray-300 hover:bg-white/10'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>

        <div className="flex gap-2">
          {[
            { id: 'side-by-side', label: 'Side-by-Side' },
            { id: 'en', label: 'EN' },
            { id: 'ar', label: 'AR' },
          ].map((m) => (
            <button
              key={m.id}
              type="button"
              onClick={() => setMode(m.id as 'side-by-side' | 'en' | 'ar')}
              className={`px-3 py-1.5 rounded-lg text-xs font-mono ${
                mode === m.id
                  ? 'bg-[#c8961a]/25 border border-[#c8961a] text-[#f5d78e]'
                  : 'bg-white/5 text-gray-400'
              }`}
            >
              {m.label}
            </button>
          ))}
        </div>
      </div>

      <div
        className={`grid gap-6 ${
          showEn && showAr ? 'grid-cols-1 lg:grid-cols-2' : 'grid-cols-1'
        }`}
      >
        {showEn && (
          <div className="rounded-2xl p-6 md:p-8 bg-gradient-to-br from-[#0d192b] to-[#060a12] border border-[#c8961a]/30 space-y-4">
            <div className="text-[11px] font-mono tracking-widest uppercase text-[#e9c176]">
              {format === 'billboard'
                ? UNIFIED_BANNER_CONTENT.en.billboard.tagline
                : format === 'mobile'
                  ? UNIFIED_BANNER_CONTENT.en.mobile.header
                  : UNIFIED_BANNER_CONTENT.en.desktop.top}
            </div>
            <h2 className="text-2xl md:text-3xl font-serif text-white leading-tight">
              {format === 'billboard'
                ? UNIFIED_BANNER_CONTENT.en.billboard.primary
                : UNIFIED_BANNER_CONTENT.en.headline}
            </h2>
            <p className="text-sm text-gray-300 leading-relaxed">
              {UNIFIED_BANNER_CONTENT.en.subhead}
            </p>
            <div className="space-y-1.5 pt-2">
              {UNIFIED_BANNER_CONTENT.en.badges.map((b) => (
                <div key={b} className="flex items-center gap-2 text-xs text-[#f5d78e]">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>{b}</span>
                </div>
              ))}
            </div>
            <div className="pt-3 border-t border-white/10 text-[11px] font-mono text-gray-400">
              {UNIFIED_BANNER_CONTENT.en.desktop.footer}
            </div>
          </div>
        )}

        {showAr && (
          <div
            dir="rtl"
            className="rounded-2xl p-6 md:p-8 bg-gradient-to-br from-[#0d192b] to-[#060a12] border border-[#c8961a]/30 space-y-4 text-right"
          >
            <div className="text-[11px] tracking-wide text-[#e9c176] font-semibold">
              {format === 'billboard'
                ? UNIFIED_BANNER_CONTENT.ar.billboard.tagline
                : format === 'mobile'
                  ? UNIFIED_BANNER_CONTENT.ar.mobile.header
                  : UNIFIED_BANNER_CONTENT.ar.desktop.top}
            </div>
            <h2 className="text-2xl md:text-3xl font-serif text-white leading-tight">
              {format === 'billboard'
                ? UNIFIED_BANNER_CONTENT.ar.billboard.primary
                : UNIFIED_BANNER_CONTENT.ar.headline}
            </h2>
            <p className="text-sm text-gray-300 leading-relaxed">
              {UNIFIED_BANNER_CONTENT.ar.subhead}
            </p>
            <div className="space-y-1.5 pt-2">
              {UNIFIED_BANNER_CONTENT.ar.badges.map((b) => (
                <div key={b} className="flex items-center gap-2 text-xs text-[#f5d78e]">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>{b}</span>
                </div>
              ))}
            </div>
            <div className="pt-3 border-t border-white/10 text-[11px] text-gray-400">
              {UNIFIED_BANNER_CONTENT.ar.desktop.footer}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
