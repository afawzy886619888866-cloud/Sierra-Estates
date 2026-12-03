'use client';

import React, { useState } from 'react';
import { Calculator } from 'lucide-react';

export default function ValuationArbitrageStudio({ lang = 'en' }: { lang?: string }) {
  const isAr = lang === 'ar';
  const [area, setArea] = useState(210);
  const [compoundPpsm, setCompoundPpsm] = useState(86000);
  const fairValue = area * compoundPpsm;

  return (
    <div
      style={{
        padding: 18,
        borderRadius: 14,
        background: 'rgba(15, 23, 42, 0.72)',
        border: '1px solid rgba(201,168,76,0.28)',
        color: '#f8fafc',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 700, fontSize: 15, marginBottom: 14 }}>
        <Calculator className="w-4 h-4 text-[#e9c176]" />
        <span>{isAr ? 'استوديو التقييم والمراجحة السعرية' : 'Valuation Arbitrage & AVM Studio'}</span>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 14 }}>
        <label style={{ fontSize: 12.5, color: '#cbd5e1', display: 'flex', flexDirection: 'column', gap: 4 }}>
          <span>{isAr ? 'المساحة (م²)' : 'Unit Area (m²)'}</span>
          <input
            type="number"
            value={area}
            onChange={(e) => setArea(Number(e.target.value) || 0)}
            style={{ padding: '8px 10px', borderRadius: 8, background: 'rgba(255,255,255,0.05)', border: '1px solid rgba(255,255,255,0.12)', color: '#fff' }}
          />
        </label>
        <label style={{ fontSize: 12.5, color: '#cbd5e1', display: 'flex', flexDirection: 'column', gap: 4 }}>
          <span>{isAr ? 'سعر المتر المرجعي (EGP)' : 'Benchmark EGP / m²'}</span>
          <input
            type="number"
            value={compoundPpsm}
            onChange={(e) => setCompoundPpsm(Number(e.target.value) || 0)}
            style={{ padding: '8px 10px', borderRadius: 8, background: 'rgba(255,255,255,0.05)', border: '1px solid rgba(255,255,255,0.12)', color: '#fff' }}
          />
        </label>
        <div style={{ padding: 12, borderRadius: 10, background: 'rgba(255,255,255,0.04)' }}>
          <div style={{ fontSize: 11, color: '#94a3b8' }}>{isAr ? 'القيمة السوقية العادلة' : 'Estimated Fair Value'}</div>
          <div style={{ fontSize: 18, fontWeight: 700, fontFamily: 'var(--mono)', color: '#34d399', marginTop: 2 }}>
            {fairValue.toLocaleString()} EGP
          </div>
        </div>
      </div>
    </div>
  );
}
