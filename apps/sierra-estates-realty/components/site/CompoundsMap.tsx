'use client';

import React from 'react';
import { MapPin, Sparkles } from 'lucide-react';

export interface MapCompound {
  n: string;
  c: [number, number];
  z: string;
  ai: number;
  g: string;
  priceM: number;
  units?: number;
}

export function compoundFlagCode(name: string): string {
  const words = String(name || 'SE')
    .replace(/[^a-zA-Z0-9\s]/g, '')
    .trim()
    .split(/\s+/);
  if (words.length >= 2) {
    return `${words[0][0]}${words[1][0]}`.toUpperCase();
  }
  return words[0]?.slice(0, 2).toUpperCase() || 'SE';
}

export default function CompoundsMap({
  compounds,
  featured = [],
  selectedName,
  onSelectAction,
}: {
  compounds: MapCompound[];
  featured?: string[];
  selectedName: string | null;
  onSelectAction: (name: string) => void;
}) {
  return (
    <div
      style={{
        minHeight: 460,
        borderRadius: 16,
        padding: 16,
        background: 'radial-gradient(circle at 70% 20%, rgba(201,148,54,0.12), transparent 60%), #071523',
        border: '1px solid rgba(223, 173, 58, 0.25)',
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fill, minmax(170px, 1fr))',
        gap: 10,
        alignContent: 'start',
      }}
    >
      {compounds.map((c) => {
        const active = selectedName?.toLowerCase() === c.n.toLowerCase();
        const isFeat = featured.includes(c.n);
        return (
          <button
            key={c.n}
            type="button"
            onClick={() => onSelectAction(c.n)}
            style={{
              padding: '10px 12px',
              borderRadius: 12,
              textAlign: 'start',
              cursor: 'pointer',
              background: active ? 'rgba(223, 173, 58, 0.22)' : 'rgba(255,255,255,0.04)',
              border: active ? '1.5px solid #dfad3a' : '1px solid rgba(255,255,255,0.1)',
              color: '#f8fafc',
              display: 'flex',
              flexDirection: 'column',
              gap: 4,
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span style={{ fontFamily: 'var(--mono)', fontSize: 10.5, fontWeight: 800, color: '#dfad3a' }}>
                {compoundFlagCode(c.n)}
              </span>
              {isFeat && <Sparkles size={11} color="#34d399" />}
            </div>
            <strong style={{ fontSize: 13 }}>{c.n}</strong>
            <span style={{ fontSize: 11, color: '#94a3b8', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
              <MapPin size={10} /> {c.z}
            </span>
          </button>
        );
      })}
    </div>
  );
}
