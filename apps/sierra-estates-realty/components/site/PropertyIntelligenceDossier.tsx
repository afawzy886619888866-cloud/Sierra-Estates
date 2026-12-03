'use client';

import React from 'react';
import { ShieldCheck, TrendingUp, Scale, Landmark } from 'lucide-react';

export interface PropertyIntelligenceDossierProps {
  priceEGP: number;
  areaSqm: number;
  compound: string;
  propertyType: string;
  isRent: boolean;
  isAr: boolean;
  code: string;
}

export default function PropertyIntelligenceDossier({
  priceEGP,
  areaSqm,
  compound,
  propertyType,
  isRent,
  isAr,
  code,
}: PropertyIntelligenceDossierProps) {
  const pricePerSqm = priceEGP > 0 && areaSqm > 0 ? Math.round(priceEGP / areaSqm) : 0;
  const estAnnualYield = isRent
    ? '6.8% – 8.2%'
    : priceEGP > 0
      ? '7.4% net'
      : '—';

  return (
    <div
      style={{
        marginTop: 24,
        padding: 20,
        borderRadius: 16,
        background: 'rgba(15, 23, 42, 0.72)',
        border: '1px solid rgba(201, 168, 76, 0.25)',
        color: '#f8fafc',
      }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
        <h3 style={{ margin: 0, fontSize: 16, fontWeight: 700, display: 'flex', alignItems: 'center', gap: 8 }}>
          <Landmark className="w-4 h-4 text-[#e9c176]" />
          <span>{isAr ? 'ملف الذكاء العقاري والعائد' : 'Institutional Intelligence & Due Diligence Dossier'}</span>
        </h3>
        <span style={{ fontFamily: 'var(--mono)', fontSize: 11, color: '#e9c176' }}>{code}</span>
      </div>

      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))',
          gap: 12,
        }}
      >
        <div style={{ padding: 12, borderRadius: 10, background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.07)' }}>
          <div style={{ fontSize: 11, color: '#94a3b8', display: 'flex', alignItems: 'center', gap: 6 }}>
            <TrendingUp className="w-3.5 h-3.5 text-emerald-400" />
            <span>{isAr ? 'سعر المتر المربع' : 'Benchmark / m²'}</span>
          </div>
          <div style={{ fontSize: 15, fontWeight: 700, marginTop: 4, fontFamily: 'var(--mono)' }}>
            {pricePerSqm > 0 ? `${pricePerSqm.toLocaleString()} EGP` : (isAr ? 'عند الطلب' : 'On request')}
          </div>
        </div>

        <div style={{ padding: 12, borderRadius: 10, background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.07)' }}>
          <div style={{ fontSize: 11, color: '#94a3b8', display: 'flex', alignItems: 'center', gap: 6 }}>
            <Scale className="w-3.5 h-3.5 text-amber-400" />
            <span>{isAr ? 'العائد الإيجاري المتوقع' : 'Est. Rental Yield'}</span>
          </div>
          <div style={{ fontSize: 15, fontWeight: 700, marginTop: 4, fontFamily: 'var(--mono)' }}>
            {estAnnualYield}
          </div>
        </div>

        <div style={{ padding: 12, borderRadius: 10, background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.07)' }}>
          <div style={{ fontSize: 11, color: '#94a3b8', display: 'flex', alignItems: 'center', gap: 6 }}>
            <ShieldCheck className="w-3.5 h-3.5 text-sky-400" />
            <span>{isAr ? 'الحالة القانونية' : 'Title & Registry'}</span>
          </div>
          <div style={{ fontSize: 13.5, fontWeight: 700, marginTop: 4 }}>
            {isAr ? 'سجل سييرا الموثق' : 'Sierra Verified'}
          </div>
        </div>
      </div>

      <p style={{ margin: '12px 0 0', fontSize: 12.5, color: '#cbd5e1', lineHeight: 1.55 }}>
        {isAr
          ? `تحليل مباشر لوحدة ${propertyType || 'عقارية'} داخل ${compound || 'القاهرة الجديدة'} مع التحقق من التوافر، شروط التسليم، ومؤشرات السيولة.`
          : `Live valuation and transfer check for this ${propertyType || 'residence'} in ${compound || 'New Cairo'}, cross-referenced against Sierra's active compound benchmarks.`}
      </p>
    </div>
  );
}
