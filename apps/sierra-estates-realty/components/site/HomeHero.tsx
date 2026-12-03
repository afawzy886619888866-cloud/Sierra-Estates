'use client';

import React from 'react';
import Link from 'next/link';
import { Sparkles, ArrowRight, Compass } from 'lucide-react';
import { useSite } from '@/lib/site/SiteContext';

export default function HomeHero() {
  const { isAr } = useSite();

  return (
    <header
      style={{
        padding: '124px 0 84px',
        background:
          'radial-gradient(960px 460px at 80% 0%, rgba(201, 148, 54, 0.22), transparent 65%), radial-gradient(760px 420px at 15% 40%, rgba(16, 185, 129, 0.08), transparent 60%), var(--bg)',
        borderBottom: '1px solid var(--line)',
      }}
    >
      <div className="wrap" style={{ textAlign: 'center', maxWidth: 960 }}>
        <div
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 8,
            padding: '6px 14px',
            borderRadius: 999,
            background: 'rgba(201, 148, 54, 0.14)',
            border: '1px solid rgba(201, 148, 54, 0.36)',
            color: '#e9c176',
            fontSize: 12,
            fontWeight: 800,
            marginBottom: 18,
          }}
        >
          <Sparkles size={14} />
          <span>
            {isAr
              ? 'سييرا إستيتس · التجمع الخامس والقاهرة الجديدة'
              : 'SIERRA ESTATES · NEW CAIRO INTELLIGENCE PLATFORM'}
          </span>
        </div>

        <h1
          style={{
            fontFamily: 'var(--display)',
            fontSize: 'clamp(36px, 5vw, 64px)',
            lineHeight: 1.06,
            margin: '0 0 18px',
            fontWeight: 700,
            color: 'var(--ink)',
          }}
        >
          {isAr
            ? 'عقارات القاهرة الجديدة بدقة الذكاء العقاري'
            : 'The Best Decisions in New Cairo, AI-Driven'}
        </h1>

        <p
          style={{
            fontSize: 'clamp(15px, 1.8vw, 19px)',
            color: 'var(--muted)',
            maxWidth: '64ch',
            margin: '0 auto 28px',
          }}
        >
          {isAr
            ? 'استكشف وحدات البيع والإيجار وعروض المالك المباشر عبر أكثر من ٥٠ كمبوند في القاهرة الجديدة بمؤشرات أسعار حية.'
            : 'Explore verified rent, resale, and direct-owner listings across 50+ New Cairo compounds backed by live price benchmarks.'}
        </p>

        <div style={{ display: 'flex', justifyContent: 'center', flexWrap: 'wrap', gap: 12 }}>
          <Link href="/properties" className="btn btn-pri">
            <span>{isAr ? 'استعرض الوحدات المتاحة' : 'Explore Available Units'}</span>
            <ArrowRight size={16} />
          </Link>
          <Link href="/compounds" className="btn btn-navy">
            <Compass size={16} />
            <span>{isAr ? 'خريطة الكمبوندات 4K' : '4K Compound Masterplan'}</span>
          </Link>
        </div>
      </div>
    </header>
  );
}
