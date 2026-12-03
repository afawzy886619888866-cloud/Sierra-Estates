'use client';

import React from 'react';
import { MapPin } from 'lucide-react';
import { useSite } from '@/lib/site/SiteContext';

export default function HomeAreaMap({
  areas,
  selected,
  onSelect,
  height = 520,
}: {
  areas: Array<{ n: string; c: [number, number]; z: string }>;
  selected: string | null;
  onSelect: (name: string) => void;
  height?: number;
}) {
  const { isAr, theme } = useSite();
  const isDark = theme !== 'light';

  return (
    <div
      style={{
        height,
        position: 'relative',
        padding: 20,
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'space-between',
        background: isDark
          ? 'radial-gradient(circle at 25% 20%, rgba(201,148,54,0.14), transparent 55%), #061122'
          : 'radial-gradient(circle at 25% 20%, rgba(201,148,54,0.12), transparent 55%), #f8fafc',
      }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', zIndex: 2 }}>
        <span style={{ fontFamily: 'var(--mono)', fontSize: 11.5, fontWeight: 800, color: '#c99436' }}>
          {isAr ? 'مخطط القاهرة الجديدة التفاعلي' : 'NEW CAIRO CADASTRE · INTERACTIVE MASTERPLAN'}
        </span>
        <span style={{ fontSize: 12, color: 'var(--muted)' }}>
          {areas.length} {isAr ? 'منطقة / كمبوند' : 'compounds mapped'}
        </span>
      </div>

      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fill, minmax(175px, 1fr))',
          gap: 10,
          overflowY: 'auto',
          marginBlock: 16,
          padding: 4,
          zIndex: 2,
        }}
      >
        {areas.map((area) => {
          const active = selected?.toLowerCase() === area.n.toLowerCase();
          return (
            <button
              key={area.n}
              type="button"
              onClick={() => onSelect(area.n)}
              style={{
                padding: '10px 12px',
                borderRadius: 12,
                textAlign: 'start',
                cursor: 'pointer',
                border: active
                  ? '1.5px solid #c99436'
                  : isDark
                    ? '1px solid rgba(255,255,255,0.1)'
                    : '1px solid rgba(15,23,42,0.1)',
                background: active
                  ? 'rgba(201, 148, 54, 0.2)'
                  : isDark
                    ? 'rgba(15, 23, 42, 0.72)'
                    : '#ffffff',
                color: isDark ? '#f8fafc' : '#0f172a',
                display: 'flex',
                alignItems: 'center',
                gap: 8,
              }}
            >
              <MapPin size={14} color={active ? '#e9c176' : '#c99436'} style={{ flexShrink: 0 }} />
              <div style={{ minWidth: 0 }}>
                <div style={{ fontWeight: 700, fontSize: 13, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {area.n}
                </div>
                <div style={{ fontSize: 11, opacity: 0.7 }}>{area.z}</div>
              </div>
            </button>
          );
        })}
      </div>

      <div style={{ fontSize: 11.5, color: 'var(--muted)', zIndex: 2 }}>
        {selected
          ? isAr
            ? `المحدد حالياً: ${selected}`
            : `Selected compound: ${selected}`
          : isAr
            ? 'اختر كمبوند لعرض الوحدات المتاحة'
            : 'Select a compound pin to load matching inventory'}
      </div>
    </div>
  );
}
