'use client';

import React from 'react';
import Link from 'next/link';
import { Glasses, Compass, ArrowUpRight, MapPin } from 'lucide-react';
import { useSite } from '@/lib/site/SiteContext';

export default function VirtualTourBanner() {
  const { isAr } = useSite();

  return (
    <div
      style={{
        position: 'relative',
        overflow: 'hidden',
        borderRadius: 20,
        padding: '28px 26px',
        background:
          'linear-gradient(135deg, #07101e 0%, #10203a 55%, #172a46 100%)',
        border: '1px solid rgba(201,168,76,0.32)',
        color: '#f8fafc',
        display: 'grid',
        gridTemplateColumns: 'minmax(0, 1.5fr) auto',
        gap: 24,
        alignItems: 'center',
      }}
    >
      <div>
        <div
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 8,
            fontSize: 11,
            fontWeight: 700,
            letterSpacing: '.12em',
            textTransform: 'uppercase',
            color: '#e9c176',
            marginBottom: 10,
          }}
        >
          <Glasses className="w-4 h-4" />
          <span>{isAr ? 'جولة ثلاثية الأبعاد تفاعلية' : 'Interactive 3D & VR Walkthrough'}</span>
        </div>
        <h3 style={{ margin: '0 0 8px', fontSize: 24, fontWeight: 700, color: '#fff' }}>
          {isAr
            ? 'استكشف وحدات القاهرة الجديدة بتقنية ثلاثية الأبعاد قبل المعاينة'
            : 'Walk Inside New Cairo Residences in 3D Before Booking a Viewing'}
        </h3>
        <p style={{ margin: 0, fontSize: 14, color: '#cbd5e1', maxWidth: '62ch', lineHeight: 1.6 }}>
          {isAr
            ? 'مقارنة الإطلالات، أبعاد الغرف، وتدفق الإضاءة الطبيعية في ميفيدا، فيليت، وإيستاون مباشرة من متصفحك.'
            : 'Inspect room proportions, finishes, terrace orientations, and cadastral compound coordinates across Mivida, Villette, and Eastown.'}
        </p>
      </div>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
        <Link
          href="/masterplan"
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 8,
            padding: '12px 18px',
            borderRadius: 12,
            background: 'linear-gradient(135deg, #c9a84c, #e9c176)',
            color: '#060a12',
            fontWeight: 800,
            fontSize: 13.5,
            textDecoration: 'none',
          }}
        >
          <Compass className="w-4 h-4" />
          <span>{isAr ? 'فتح المخطط ثلاثي الأبعاد' : 'Open 3D Masterplan'}</span>
          <ArrowUpRight className="w-4 h-4" />
        </Link>
        <Link
          href="/compounds"
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 8,
            padding: '12px 16px',
            borderRadius: 12,
            background: 'rgba(255,255,255,0.06)',
            border: '1px solid rgba(255,255,255,0.16)',
            color: '#f8fafc',
            fontWeight: 600,
            fontSize: 13.5,
            textDecoration: 'none',
          }}
        >
          <MapPin className="w-4 h-4" />
          <span>{isAr ? 'دليل الكمبوندات' : 'Compound Explorer'}</span>
        </Link>
      </div>
    </div>
  );
}
