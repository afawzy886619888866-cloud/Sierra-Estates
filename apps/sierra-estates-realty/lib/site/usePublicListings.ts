'use client';

import { useEffect, useState } from 'react';
import { fetchInventoryResponse } from '@/lib/client/inventory-pages';

export function usePublicListings(limit = 100) {
  const [units, setUnits] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);

  useEffect(() => {
    let active = true;
    fetchInventoryResponse(`/api/inventory?limit=${limit}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!active) return;
        if (!data || !Array.isArray(data.units)) {
          setError(true);
        } else {
          setUnits(
            data.units.map((u: any, i: number) => ({
              id: u.id || `UNIT-${i}`,
              code: u.code || u.id || '',
              cmp: u.compound || u.location || '',
              zone: u.zone || '',
              type: u.propertyType || u.type || '',
              beds: Number(u.beds ?? 0),
              bath: Number(u.bath ?? 0),
              area: Number(u.area ?? 0),
              price: Number(u.price ?? 0),
              egpM: u.egpM ?? (u.price ? Number((u.price / 1_000_000).toFixed(1)) : 0),
              usd: u.usd ?? (u.price ? Math.round(u.price / 48.5) : 0),
              ai: Number(u.aiScore ?? 9.0),
              tag: u.tag || (u.mode === 'rent' ? 'Rent' : 'Sale'),
              mode: u.mode === 'rent' ? 'rent' : 'sale',
              agent: 'Sierra Advisor Desk',
              img: u.img || '',
            })),
          );
        }
      })
      .catch(() => {
        if (active) setError(true);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [limit]);

  return { units, loading, error };
}
