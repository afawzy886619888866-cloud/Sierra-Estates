'use client';

import React, { useState } from 'react';

const RATES = [
  { code: 'EGP', label: 'EGP', factor: 1 },
  { code: 'USD', label: 'USD $', factor: 1 / 48.65 },
  { code: 'SAR', label: 'SAR', factor: 3.75 / 48.65 },
  { code: 'AED', label: 'AED', factor: 3.67 / 48.65 },
  { code: 'GOLD_G', label: 'Gold (g)', factor: 1 / 3850 },
] as const;

export function CurrencyGoldSelector({ basePriceEGP }: { basePriceEGP: number }) {
  const [selected, setSelected] = useState<(typeof RATES)[number]['code']>('EGP');
  const active = RATES.find((r) => r.code === selected) ?? RATES[0];
  const converted = basePriceEGP * active.factor;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
        {RATES.map((r) => (
          <button
            key={r.code}
            type="button"
            onClick={() => setSelected(r.code)}
            style={{
              padding: '4px 9px',
              borderRadius: 8,
              fontSize: 11,
              fontWeight: 700,
              cursor: 'pointer',
              border: selected === r.code ? '1px solid #c99436' : '1px solid var(--line)',
              background: selected === r.code ? 'rgba(201, 148, 54, 0.2)' : 'var(--surface-2)',
              color: selected === r.code ? '#e9c176' : 'var(--muted)',
            }}
          >
            {r.label}
          </button>
        ))}
      </div>
      {selected !== 'EGP' && (
        <div style={{ fontFamily: 'var(--mono)', fontSize: 13.5, color: '#e9c176', fontWeight: 700 }}>
          ≈ {converted >= 100 ? Math.round(converted).toLocaleString() : converted.toFixed(1)} {active.label}
        </div>
      )}
    </div>
  );
}
