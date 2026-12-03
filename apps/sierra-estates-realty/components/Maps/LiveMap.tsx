'use client';

import React, { useMemo, useState } from 'react';
import { MapPin, Check, Building2 } from 'lucide-react';
import { COMPOUND_LOCATIONS, type CompoundLocation } from './compounds-data';

export interface MapUnitPin {
  id: string;
  code: string;
  compound: string;
  lat: number;
  lng: number;
  priceLabel: string;
  type: string;
  mode: 'sale' | 'rent' | string;
  beds: number;
  area: number;
  img?: string;
  distanceKm?: number;
}

export default function LiveMap({
  units,
  activeUnitId,
  selectedUnitIds = [],
  onSelectUnit,
  onToggleUnit,
  onSelectCompound,
  mode = 'dark',
  lang = 'en',
  height = 540,
  maxPins = 16,
}: {
  units: MapUnitPin[];
  sourceInventory?: unknown[];
  activeUnitId?: string | null;
  selectedUnitIds?: string[] | Set<string>;
  flyToCoords?: [number, number] | null;
  flyToZoom?: number;
  radiusKm?: number | null;
  onRadiusChange?: (km: number | null) => void;
  centerCoords?: [number, number] | null;
  onCenterChange?: (coords: [number, number] | null) => void;
  maxPins?: number;
  onSelectUnit?: (unit: MapUnitPin) => void;
  onToggleUnit?: (id: string) => void;
  onSelectCompound?: (compound: CompoundLocation) => void;
  mode?: 'dark' | 'light';
  lang?: 'en' | 'ar';
  height?: number | string;
}) {
  const isAr = lang === 'ar';
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const selectedSet = useMemo(
    () =>
      selectedUnitIds instanceof Set
        ? selectedUnitIds
        : new Set(Array.isArray(selectedUnitIds) ? selectedUnitIds : []),
    [selectedUnitIds],
  );

  const clusteredCompounds = useMemo(() => {
    const counts = new globalThis.Map<string, number>();
    for (const u of units) {
      const k = (u.compound || 'New Cairo').toLowerCase();
      counts.set(k, (counts.get(k) || 0) + 1);
    }
    return COMPOUND_LOCATIONS.map((c, idx) => ({
      ...c,
      count: counts.get(c.nameEn.toLowerCase()) || 0,
      x: 12 + ((idx * 17) % 76),
      y: 16 + ((Math.floor(idx / 3) * 19) % 68),
    }));
  }, [units]);

  const isDark = mode === 'dark';

  return (
    <div
      style={{
        position: 'relative',
        height,
        minHeight: 420,
        borderRadius: 16,
        overflow: 'hidden',
        background: isDark
          ? 'radial-gradient(circle at 30% 25%, #112645 0%, #06101f 65%, #040912 100%)'
          : 'radial-gradient(circle at 30% 25%, #e2e8f0 0%, #f8fafc 75%)',
        border: '1px solid rgba(201, 148, 54, 0.28)',
        display: 'flex',
        flexDirection: 'column',
      }}
    >
      <div
        style={{
          padding: '10px 14px',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          borderBottom: '1px solid rgba(148,163,184,0.18)',
          fontSize: 12,
          color: isDark ? '#e2e8f0' : '#0f172a',
        }}
      >
        <span style={{ fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <Building2 size={14} color="#c99436" />
          {isAr ? 'خريطة القاهرة الجديدة التفاعلية' : 'New Cairo Interactive Unit Map'}
        </span>
        <span style={{ fontFamily: 'var(--mono)', fontSize: 11, color: '#c99436' }}>
          {units.length} {isAr ? 'نقطة' : 'pins'}
        </span>
      </div>

      <div style={{ position: 'relative', flex: 1, overflow: 'hidden' }}>
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', opacity: 0.22 }}>
          <path d="M 5 55 Q 45 45 95 30" stroke="#c99436" strokeWidth="0.6" fill="none" />
          <path d="M 8 72 Q 50 66 92 52" stroke="#38bdf8" strokeWidth="0.45" fill="none" />
          <path d="M 28 10 L 38 92" stroke="#94a3b8" strokeWidth="0.35" strokeDasharray="1.5 1.5" fill="none" />
          <path d="M 65 8 L 72 90" stroke="#94a3b8" strokeWidth="0.35" strokeDasharray="1.5 1.5" fill="none" />
        </svg>

        {clusteredCompounds.map((c) => (
          <button
            key={c.id}
            type="button"
            onClick={() => onSelectCompound?.(c)}
            style={{
              position: 'absolute',
              left: `${c.x}%`,
              top: `${c.y}%`,
              transform: 'translate(-50%, -50%)',
              padding: '3px 8px',
              borderRadius: 999,
              border: '1px solid rgba(201,148,54,0.45)',
              background: isDark ? 'rgba(7,17,30,0.88)' : 'rgba(255,255,255,0.92)',
              color: isDark ? '#f8fafc' : '#0f172a',
              fontSize: 10.5,
              fontWeight: 700,
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              gap: 4,
              zIndex: 2,
            }}
          >
            <MapPin size={10} color="#c99436" />
            <span>{c.nameEn}</span>
            {c.count > 0 && <span style={{ color: '#34d399' }}>({c.count})</span>}
          </button>
        ))}

        <div
          style={{
            position: 'absolute',
            bottom: 10,
            insetInline: 10,
            display: 'flex',
            gap: 8,
            overflowX: 'auto',
            paddingBottom: 4,
            zIndex: 3,
          }}
        >
          {units.slice(0, maxPins).map((u) => {
            const isActive = activeUnitId === u.id || hoveredId === u.id;
            const isChecked = selectedSet.has(u.id);
            return (
              <div
                key={u.id}
                onMouseEnter={() => setHoveredId(u.id)}
                onMouseLeave={() => setHoveredId(null)}
                onClick={() => onSelectUnit?.(u)}
                style={{
                  minWidth: 175,
                  padding: '8px 10px',
                  borderRadius: 10,
                  cursor: 'pointer',
                  background: isDark ? 'rgba(8, 15, 29, 0.92)' : 'rgba(255,255,255,0.95)',
                  border: isActive || isChecked ? '1.5px solid #c99436' : '1px solid rgba(148,163,184,0.25)',
                  color: isDark ? '#f8fafc' : '#0f172a',
                  fontSize: 11.5,
                  flexShrink: 0,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                  <strong style={{ color: '#e9c176' }}>{u.code}</strong>
                  {onToggleUnit && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onToggleUnit(u.id);
                      }}
                      style={{
                        width: 18,
                        height: 18,
                        borderRadius: 5,
                        border: '1px solid #c99436',
                        background: isChecked ? '#c99436' : 'transparent',
                        color: '#07111e',
                        display: 'grid',
                        placeItems: 'center',
                        cursor: 'pointer',
                      }}
                      aria-label={`Toggle ${u.code}`}
                    >
                      {isChecked && <Check size={11} />}
                    </button>
                  )}
                </div>
                <div style={{ fontWeight: 600, marginTop: 2 }}>{u.compound}</div>
                <div style={{ opacity: 0.78 }}>{u.priceLabel}</div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
