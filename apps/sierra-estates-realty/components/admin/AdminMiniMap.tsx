'use client';

import React from 'react';
import { MapPin, ArrowUpRight } from 'lucide-react';
import { COMPOUND_LOCATIONS } from '@/components/Maps/compounds-data';

export default function AdminMiniMap({
  isAr = false,
  onNavigateAction,
}: {
  isAr?: boolean;
  onNavigateAction?: (tab: string) => void;
}) {
  return (
    <div
      style={{
        background: '#0b1424',
        border: '1px solid rgba(201,168,76,0.25)',
        borderRadius: 16,
        padding: 18,
        color: '#f8fafc',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 700, fontSize: 14 }}>
          <MapPin className="w-4 h-4 text-[#e9c176]" />
          <span>{isAr ? 'توزيع المخزون الجغرافي' : 'New Cairo Geo-Cluster Monitor'}</span>
        </div>
        {onNavigateAction && (
          <button
            type="button"
            onClick={() => onNavigateAction('listings')}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 4,
              background: 'transparent',
              border: 'none',
              color: '#e9c176',
              fontSize: 12,
              cursor: 'pointer',
            }}
          >
            <span>{isAr ? 'عرض الكل' : 'Inventory'}</span>
            <ArrowUpRight className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 8 }}>
        {COMPOUND_LOCATIONS.slice(0, 6).map((c) => (
          <div
            key={c.id}
            style={{
              padding: '9px 11px',
              borderRadius: 10,
              background: 'rgba(255,255,255,0.03)',
              border: '1px solid rgba(255,255,255,0.07)',
            }}
          >
            <div style={{ fontSize: 12.5, fontWeight: 700 }}>{isAr ? c.nameAr : c.nameEn}</div>
            <div style={{ fontSize: 11, color: '#94a3b8', marginTop: 2 }}>
              {c.zone} · {c.avgPriceM ? `${c.avgPriceM}M avg` : c.growth}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
