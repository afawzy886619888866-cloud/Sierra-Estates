'use client';

import React from 'react';
import { X, MapPin, BedDouble, Bath, Scaling, Phone, ShieldCheck } from 'lucide-react';
import type { UnitListing } from './registryData';

export function UnitDetailModal({
  unit,
  onClose,
  lang = 'en',
  isDarkMode = true,
  onBookViewing,
}: {
  unit: UnitListing | null;
  onClose: () => void;
  lang?: 'en' | 'ar';
  isDarkMode?: boolean;
  onBookViewing?: (unit: UnitListing) => void;
}) {
  if (!unit) return null;
  const isAr = lang === 'ar';

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 9990,
        background: 'rgba(2, 6, 23, 0.8)',
        backdropFilter: 'blur(10px)',
        display: 'grid',
        placeItems: 'center',
        padding: 16,
      }}
      onClick={onClose}
    >
      <div
        dir={isAr ? 'rtl' : 'ltr'}
        onClick={(e) => e.stopPropagation()}
        style={{
          width: '100%',
          maxWidth: 520,
          borderRadius: 20,
          padding: 24,
          background: isDarkMode ? '#0a1426' : '#ffffff',
          color: isDarkMode ? '#f8fafc' : '#0f172a',
          border: '1px solid rgba(201, 148, 54, 0.45)',
          boxShadow: '0 24px 64px rgba(0, 0, 0, 0.5)',
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12 }}>
          <div>
            <span style={{ fontFamily: 'var(--mono)', fontSize: 11.5, color: '#c99436', fontWeight: 700 }}>
              #{unit.unitCode}
            </span>
            <h3 style={{ margin: '4px 0', fontSize: 20 }}>
              {unit.propertyType} · {isAr && unit.compoundNameAr ? unit.compoundNameAr : unit.compoundNameEn}
            </h3>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12.5, opacity: 0.75 }}>
              <MapPin size={13} />
              <span>{unit.zone || 'New Cairo'}</span>
              {unit.isDirectOwner && (
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, color: '#10b981', fontWeight: 700 }}>
                  <ShieldCheck size={13} /> {isAr ? 'مالك مباشر' : 'Direct Owner'}
                </span>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            style={{
              width: 32,
              height: 32,
              borderRadius: '50%',
              border: '1px solid rgba(148,163,184,0.3)',
              background: 'transparent',
              color: 'inherit',
              display: 'grid',
              placeItems: 'center',
              cursor: 'pointer',
            }}
          >
            <X size={15} />
          </button>
        </div>

        <div
          style={{
            margin: '18px 0',
            padding: 16,
            borderRadius: 14,
            background: isDarkMode ? 'rgba(255,255,255,0.04)' : '#f8fafc',
            display: 'grid',
            gridTemplateColumns: 'repeat(3, 1fr)',
            gap: 10,
            textAlign: 'center',
          }}
        >
          <div>
            <div style={{ fontSize: 11, opacity: 0.7 }}>{isAr ? 'الغرف' : 'Beds'}</div>
            <strong style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}><BedDouble size={14} /> {unit.bedrooms}</strong>
          </div>
          <div>
            <div style={{ fontSize: 11, opacity: 0.7 }}>{isAr ? 'الحمامات' : 'Baths'}</div>
            <strong style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}><Bath size={14} /> {unit.bathrooms}</strong>
          </div>
          <div>
            <div style={{ fontSize: 11, opacity: 0.7 }}>{isAr ? 'المساحة' : 'Area'}</div>
            <strong style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}><Scaling size={14} /> {unit.areaSqm} m²</strong>
          </div>
        </div>

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          <div>
            <div style={{ fontSize: 11, opacity: 0.7 }}>{unit.mode === 'rent' ? (isAr ? 'الإيجار الشهري' : 'Monthly Rent') : (isAr ? 'سعر البيع' : 'Asking Price')}</div>
            <strong style={{ fontFamily: 'var(--mono)', fontSize: 20, color: '#e9c176' }}>
              {unit.priceEgp > 0 ? `${unit.priceEgp.toLocaleString()} EGP` : isAr ? 'عند الطلب' : 'Price on request'}
            </strong>
          </div>
          <button
            type="button"
            onClick={() => onBookViewing?.(unit)}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 8,
              padding: '10px 18px',
              borderRadius: 12,
              border: 0,
              background: '#10b981',
              color: '#fff',
              fontWeight: 700,
              cursor: 'pointer',
            }}
          >
            <Phone size={15} />
            <span>{isAr ? 'حجز معاينة' : 'Book Viewing'}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
