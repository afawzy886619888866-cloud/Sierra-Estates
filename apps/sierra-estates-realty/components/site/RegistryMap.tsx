'use client';

import React, { useMemo } from 'react';
import { MapPin } from 'lucide-react';
import type { InventoryUnit } from '@/lib/inventory/types';

export default function RegistryMap({
  units,
  isAr,
  onCompound,
}: {
  units: InventoryUnit[];
  isAr: boolean;
  onCompound?: (name: string) => void;
}) {
  const compoundBuckets = useMemo(() => {
    const map = new Map<string, number>();
    for (const u of units) {
      const name = u.compound || u.location || 'New Cairo';
      map.set(name, (map.get(name) || 0) + 1);
    }
    return Array.from(map.entries()).slice(0, 12);
  }, [units]);

  return (
    <div
      style={{
        marginBottom: 20,
        padding: 18,
        borderRadius: 16,
        background: 'var(--surface)',
        border: '1px solid var(--line-gold)',
      }}
    >
      <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--pri-lt)', marginBottom: 10 }}>
        {isAr ? 'خريطة توزيع الكمبوندات' : 'Compound Registry Distribution'}
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
        {compoundBuckets.map(([name, count]) => (
          <button
            key={name}
            type="button"
            onClick={() => onCompound?.(name)}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              padding: '6px 12px',
              borderRadius: 999,
              border: '1px solid var(--line)',
              background: 'var(--surface-2)',
              color: 'var(--ink)',
              fontSize: 12,
              cursor: 'pointer',
            }}
          >
            <MapPin size={12} color="#c99436" />
            <span>{name}</span>
            <strong style={{ color: '#e9c176' }}>({count})</strong>
          </button>
        ))}
      </div>
    </div>
  );
}
