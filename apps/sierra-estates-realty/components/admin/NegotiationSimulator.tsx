'use client';

import React, { useState } from 'react';
import { Scale } from 'lucide-react';

export function NegotiationSimulator() {
  const [askingM, setAskingM] = useState(24);
  const [discountPct, setDiscountPct] = useState(6);
  const netEgp = askingM * (1 - discountPct / 100);

  return (
    <div
      style={{
        padding: 16,
        borderRadius: 14,
        background: 'rgba(15, 23, 42, 0.72)',
        border: '1px solid rgba(201,168,76,0.28)',
        color: '#f8fafc',
        marginBottom: 16,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 700, fontSize: 14, marginBottom: 12 }}>
        <Scale className="w-4 h-4 text-[#e9c176]" />
        <span>Deal Counter-Offer & Closing Simulator</span>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 12 }}>
        <label style={{ fontSize: 12, color: '#cbd5e1' }}>
          Asking (M EGP): <strong style={{ color: '#fff' }}>{askingM}M</strong>
          <input
            type="range"
            min={5}
            max={90}
            value={askingM}
            onChange={(e) => setAskingM(Number(e.target.value))}
            style={{ width: '100%', marginTop: 4 }}
          />
        </label>
        <label style={{ fontSize: 12, color: '#cbd5e1' }}>
          Cash Discount: <strong style={{ color: '#34d399' }}>{discountPct}%</strong>
          <input
            type="range"
            min={0}
            max={20}
            value={discountPct}
            onChange={(e) => setDiscountPct(Number(e.target.value))}
            style={{ width: '100%', marginTop: 4 }}
          />
        </label>
        <div style={{ padding: 10, borderRadius: 10, background: 'rgba(255,255,255,0.04)' }}>
          <div style={{ fontSize: 11, color: '#94a3b8' }}>Projected Closing Price</div>
          <div style={{ fontSize: 16, fontWeight: 700, fontFamily: 'var(--mono)', color: '#e9c176' }}>
            {netEgp.toFixed(2)}M EGP
          </div>
        </div>
      </div>
    </div>
  );
}

export default NegotiationSimulator;
