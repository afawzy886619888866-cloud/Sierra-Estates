'use client';

import React from 'react';
import { Sun, Moon, FileSpreadsheet, Building2 } from 'lucide-react';
import { SAMPLE_REGISTRY_UNITS, type UnitListing } from '@/components/MasterRegistryMap/registryData';
import { HZDATA } from '@/lib/site/data';

export default function CartographicMap({
  lang = 'en',
  isDarkMode = true,
  onToggleTheme,
  onSelectCompoundToExcel,
  onSelectUnit,
}: {
  lang?: 'en' | 'ar';
  isDarkMode?: boolean;
  onToggleTheme?: () => void;
  onSelectCompoundToExcel?: (compound: { nameEn: string }) => void;
  onSelectUnit?: (unit: UnitListing) => void;
}) {
  const isAr = lang === 'ar';

  return (
    <div
      style={{
        minHeight: 460,
        borderRadius: 16,
        padding: 16,
        background: isDarkMode ? '#061122' : '#f8fafc',
        color: isDarkMode ? '#f8fafc' : '#0f172a',
        border: '1px solid rgba(201, 148, 54, 0.3)',
        display: 'flex',
        flexDirection: 'column',
        gap: 14,
      }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
        <span style={{ fontFamily: 'var(--mono)', fontSize: 11, fontWeight: 800, color: '#c99436' }}>
          {isAr ? 'المخطط الكادستري التفاعلي 4K' : '4K CADASTRAL MASTERPLAN EXPLORER'}
        </span>
        {onToggleTheme && (
          <button
            type="button"
            onClick={onToggleTheme}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              padding: '5px 10px',
              borderRadius: 8,
              border: '1px solid rgba(148,163,184,0.3)',
              background: 'transparent',
              color: 'inherit',
              fontSize: 11.5,
              cursor: 'pointer',
            }}
          >
            {isDarkMode ? <Sun size={13} /> : <Moon size={13} />}
            <span>{isDarkMode ? (isAr ? 'فاتح' : 'Light') : isAr ? 'داكن' : 'Dark'}</span>
          </button>
        )}
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(180px, 1fr))', gap: 10 }}>
        {HZDATA.compounds.slice(0, 8).map((c) => (
          <div
            key={c.n}
            style={{
              padding: 12,
              borderRadius: 12,
              background: isDarkMode ? 'rgba(255,255,255,0.04)' : '#ffffff',
              border: '1px solid rgba(201, 148, 54, 0.25)',
              display: 'flex',
              flexDirection: 'column',
              gap: 6,
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <strong style={{ fontSize: 13 }}>{c.n}</strong>
              <Building2 size={13} color="#c99436" />
            </div>
            <span style={{ fontSize: 11, opacity: 0.7 }}>{c.z} · {c.g}</span>
            {onSelectCompoundToExcel && (
              <button
                type="button"
                onClick={() => onSelectCompoundToExcel({ nameEn: c.n })}
                style={{
                  marginTop: 4,
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 5,
                  padding: '4px 8px',
                  borderRadius: 7,
                  border: 0,
                  background: 'rgba(201, 148, 54, 0.18)',
                  color: '#e9c176',
                  fontSize: 11,
                  fontWeight: 700,
                  cursor: 'pointer',
                }}
              >
                <FileSpreadsheet size={12} />
                <span>{isAr ? 'فتح جدول الوحدات' : 'Open Sheet'}</span>
              </button>
            )}
          </div>
        ))}
      </div>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 'auto' }}>
        {SAMPLE_REGISTRY_UNITS.map((u) => (
          <button
            key={u.id}
            type="button"
            onClick={() => onSelectUnit?.(u)}
            style={{
              padding: '6px 12px',
              borderRadius: 10,
              border: '1px solid rgba(16, 185, 129, 0.4)',
              background: 'rgba(16, 185, 129, 0.12)',
              color: isDarkMode ? '#34d399' : '#059669',
              fontSize: 11.5,
              fontWeight: 700,
              cursor: 'pointer',
            }}
          >
            {u.unitCode} · {u.compoundNameEn}
          </button>
        ))}
      </div>
    </div>
  );
}
