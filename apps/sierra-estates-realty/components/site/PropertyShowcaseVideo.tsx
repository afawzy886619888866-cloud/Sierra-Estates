'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { Play, Sparkles, ArrowRight, Film } from 'lucide-react';
import { useSite } from '@/lib/site/SiteContext';

const REELS = [
  {
    id: 'mivida',
    compound: 'Mivida · Fifth Settlement',
    compoundAr: 'ميفيدا · التجمع الخامس',
    title: 'Standalone Villa · 460 m² Garden & Pool',
    titleAr: 'فيلا مستقلة · حديقة وحمام سباحة ٤٦٠ م²',
    price: '48,500,000 EGP',
    duration: '01:24',
  },
  {
    id: 'villette',
    compound: 'Villette Sodic',
    compoundAr: 'فيليت سوديك',
    title: 'Corner Townhouse · Sky Condos Park View',
    titleAr: 'تاون هاوس كورنر · إطلالة على الحدائق',
    price: '32,000,000 EGP',
    duration: '00:58',
  },
  {
    id: 'eastown',
    compound: 'Eastown Sodic · 90th St',
    compoundAr: 'إيستاون سوديك · التسعين',
    title: 'Garden Duplex · Prime AUC Boulevard',
    titleAr: 'دوبلكس بحديقة · قرب الجامعة الأمريكية',
    price: '19,800,000 EGP',
    duration: '01:08',
  },
];

export default function PropertyShowcaseVideo() {
  const { isAr } = useSite();
  const [selected, setSelected] = useState(0);
  const current = REELS[selected];

  return (
    <div
      style={{
        display: 'grid',
        gridTemplateColumns: 'minmax(0, 1.5fr) minmax(0, 1fr)',
        gap: 20,
        background: 'linear-gradient(135deg, #091322 0%, #101e36 100%)',
        border: '1px solid rgba(201,168,76,0.28)',
        borderRadius: 20,
        padding: 20,
        color: '#f8fafc',
      }}
    >
      <div
        style={{
          position: 'relative',
          minHeight: 300,
          borderRadius: 14,
          background:
            'radial-gradient(circle at 25% 25%, rgba(201,168,76,0.22), transparent 55%), linear-gradient(160deg, #0f172a, #1e293b)',
          border: '1px solid rgba(255,255,255,0.1)',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          padding: 22,
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              padding: '5px 12px',
              borderRadius: 999,
              background: 'rgba(201,168,76,0.16)',
              border: '1px solid rgba(201,168,76,0.35)',
              color: '#f5d78e',
              fontSize: 11,
              fontWeight: 700,
            }}
          >
            <Film className="w-3.5 h-3.5" />
            {isAr ? 'جولة سينمائية 4K' : '4K Cinema Walkthrough'}
          </span>
          <span style={{ fontFamily: 'var(--mono)', fontSize: 12, color: '#94a3b8' }}>
            {current.duration}
          </span>
        </div>

        <div style={{ textAlign: 'center', padding: '24px 0' }}>
          <Link
            href="/virtual-tour"
            style={{
              width: 68,
              height: 68,
              borderRadius: '50%',
              background: 'linear-gradient(135deg, #c9a84c, #e9c176)',
              color: '#060a12',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              boxShadow: '0 12px 32px rgba(201,168,76,0.35)',
            }}
            aria-label={isAr ? 'تشغيل الجولة الافتراضية' : 'Launch virtual tour'}
          >
            <Play className="w-7 h-7" fill="currentColor" />
          </Link>
        </div>

        <div>
          <div style={{ fontSize: 12, color: '#e9c176', fontWeight: 600 }}>
            {isAr ? current.compoundAr : current.compound}
          </div>
          <h3 style={{ margin: '4px 0 6px', fontSize: 20, fontWeight: 700, color: '#fff' }}>
            {isAr ? current.titleAr : current.title}
          </h3>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ fontFamily: 'var(--mono)', fontSize: 14, color: '#34d399', fontWeight: 700 }}>
              {current.price}
            </span>
            <Link
              href="/properties"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                fontSize: 12.5,
                color: '#f5d78e',
                fontWeight: 600,
              }}
            >
              <span>{isAr ? 'عرض التفاصيل' : 'Inspect Unit'}</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </div>
        </div>
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 10, justifyContent: 'space-between' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, color: '#94a3b8' }}>
          <Sparkles className="w-4 h-4 text-[#e9c176]" />
          <span>{isAr ? 'مقاطع العرض المختارة' : 'Curated Showcase Reels'}</span>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {REELS.map((reel, idx) => {
            const active = idx === selected;
            return (
              <button
                key={reel.id}
                type="button"
                onClick={() => setSelected(idx)}
                style={{
                  textAlign: isAr ? 'right' : 'left',
                  padding: '12px 14px',
                  borderRadius: 12,
                  border: active ? '1px solid rgba(201,168,76,0.6)' : '1px solid rgba(255,255,255,0.08)',
                  background: active ? 'rgba(201,168,76,0.12)' : 'rgba(255,255,255,0.03)',
                  color: '#fff',
                  cursor: 'pointer',
                }}
              >
                <div style={{ fontSize: 11, color: '#e9c176', fontWeight: 600 }}>
                  {isAr ? reel.compoundAr : reel.compound}
                </div>
                <div style={{ fontSize: 13.5, fontWeight: 700, marginTop: 2 }}>
                  {isAr ? reel.titleAr : reel.title}
                </div>
                <div style={{ fontSize: 11.5, color: '#94a3b8', marginTop: 4, fontFamily: 'var(--mono)' }}>
                  {reel.price} · {reel.duration}
                </div>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
