'use client';

import React, { useMemo, useState } from 'react';
import { X, Search, Download, Table } from 'lucide-react';
import { HZDATA } from '@/lib/site/data';

export interface CompoundExcelSheetModalProps {
  isOpen: boolean;
  onClose: () => void;
  compoundName: string | null;
  initialUnits?: any[];
  isAr?: boolean;
}

export default function CompoundExcelSheetModal({
  isOpen,
  onClose,
  compoundName,
  initialUnits,
  isAr = false,
}: CompoundExcelSheetModalProps) {
  const [query, setQuery] = useState('');

  const rows = useMemo(() => {
    const source = Array.isArray(initialUnits) && initialUnits.length > 0 ? initialUnits : HZDATA.listings;
    const filteredByCompound = compoundName
      ? source.filter((u: any) =>
          String(u.cmp || u.compound || '').toLowerCase().includes(compoundName.toLowerCase()),
        )
      : source;
    const pool = filteredByCompound.length > 0 ? filteredByCompound : source;
    if (!query.trim()) return pool.slice(0, 60);
    const q = query.trim().toLowerCase();
    return pool.filter((u: any) =>
      `${u.code || ''} ${u.cmp || u.compound || ''} ${u.type || u.propertyType || ''} ${u.zone || ''}`
        .toLowerCase()
        .includes(q),
    );
  }, [initialUnits, compoundName, query]);

  if (!isOpen) return null;

  const exportCsv = () => {
    const header = ['Code', 'Compound', 'Type', 'Mode', 'Beds', 'Area_Sqm', 'Price_EGP'];
    const lines = [
      header.join(','),
      ...rows.map((u: any) =>
        [
          u.code || '',
          `"${String(u.cmp || u.compound || '').replace(/"/g, '""')}"`,
          `"${String(u.type || u.propertyType || '').replace(/"/g, '""')}"`,
          u.mode || 'sale',
          u.beds ?? '',
          u.area ?? '',
          u.price ?? (u.egpM ? Math.round(Number(u.egpM) * 1_000_000) : ''),
        ].join(','),
      ),
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `sierra-${(compoundName || 'inventory').toLowerCase().replace(/\s+/g, '-')}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 9999,
        background: 'rgba(2, 6, 23, 0.78)',
        backdropFilter: 'blur(8px)',
        display: 'grid',
        placeItems: 'center',
        padding: 16,
      }}
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          width: '100%',
          maxWidth: 960,
          maxHeight: '85vh',
          display: 'flex',
          flexDirection: 'column',
          background: '#0b1424',
          color: '#f8fafc',
          border: '1px solid rgba(201,168,76,0.35)',
          borderRadius: 18,
          overflow: 'hidden',
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '16px 20px',
            borderBottom: '1px solid rgba(255,255,255,0.1)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <Table className="w-5 h-5 text-[#e9c176]" />
            <div>
              <h3 style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>
                {compoundName || (isAr ? 'سجل الوحدات' : 'Compound Inventory Sheet')}
              </h3>
              <span style={{ fontSize: 12, color: '#94a3b8' }}>
                {rows.length} {isAr ? 'وحدة مطابقة' : 'matching units'}
              </span>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <button
              type="button"
              onClick={exportCsv}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                padding: '7px 12px',
                borderRadius: 10,
                background: 'rgba(201,168,76,0.16)',
                border: '1px solid rgba(201,168,76,0.4)',
                color: '#f5d78e',
                fontSize: 12,
                fontWeight: 700,
                cursor: 'pointer',
              }}
            >
              <Download className="w-3.5 h-3.5" />
              <span>CSV</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              style={{
                background: 'rgba(255,255,255,0.08)',
                border: 'none',
                borderRadius: 10,
                color: '#fff',
                width: 34,
                height: 34,
                display: 'grid',
                placeItems: 'center',
                cursor: 'pointer',
              }}
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div style={{ padding: '12px 20px', borderBottom: '1px solid rgba(255,255,255,0.06)' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, background: 'rgba(255,255,255,0.04)', borderRadius: 10, padding: '8px 12px' }}>
            <Search className="w-4 h-4 text-slate-400" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={isAr ? 'ابحث بالكود أو النوع...' : 'Filter by code, type, zone...'}
              style={{
                background: 'transparent',
                border: 'none',
                outline: 'none',
                color: '#fff',
                width: '100%',
                fontSize: 13,
              }}
            />
          </div>
        </div>

        <div style={{ overflow: 'auto', flex: 1 }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
            <thead>
              <tr style={{ background: 'rgba(255,255,255,0.04)', textAlign: isAr ? 'right' : 'left', color: '#e9c176' }}>
                <th style={{ padding: '10px 14px' }}>{isAr ? 'الكود' : 'Code'}</th>
                <th style={{ padding: '10px 14px' }}>{isAr ? 'الكمبوند' : 'Compound'}</th>
                <th style={{ padding: '10px 14px' }}>{isAr ? 'النوع' : 'Type'}</th>
                <th style={{ padding: '10px 14px' }}>{isAr ? 'الغرف' : 'Beds'}</th>
                <th style={{ padding: '10px 14px' }}>{isAr ? 'المساحة' : 'Area'}</th>
                <th style={{ padding: '10px 14px' }}>{isAr ? 'السعر' : 'Price (EGP)'}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((u: any, idx: number) => {
                const price = Number(u.price || (u.egpM ? Number(u.egpM) * 1_000_000 : 0));
                return (
                  <tr key={u.code || idx} style={{ borderTop: '1px solid rgba(255,255,255,0.06)' }}>
                    <td style={{ padding: '10px 14px', fontFamily: 'var(--mono)', fontSize: 12, color: '#93c5fd' }}>
                      {u.code || `SE-${idx + 1}`}
                    </td>
                    <td style={{ padding: '10px 14px' }}>{u.cmp || u.compound || '—'}</td>
                    <td style={{ padding: '10px 14px' }}>{u.type || u.propertyType || '—'}</td>
                    <td style={{ padding: '10px 14px' }}>{u.beds ?? '—'}</td>
                    <td style={{ padding: '10px 14px' }}>{u.area ? `${u.area} m²` : '—'}</td>
                    <td style={{ padding: '10px 14px', fontFamily: 'var(--mono)', fontWeight: 700, color: '#34d399' }}>
                      {price > 0 ? price.toLocaleString() : isAr ? 'عند الطلب' : 'On request'}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
