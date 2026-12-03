'use client';

import React, { useMemo, useState } from 'react';
import { HZDATA } from '@/lib/site/data';

export default function AdminInventoryTable() {
  const [q, setQ] = useState('');
  const rows = useMemo(() => {
    const query = q.trim().toLowerCase();
    return HZDATA.listings
      .filter((u) => !query || `${u.code} ${u.cmp} ${u.type}`.toLowerCase().includes(query))
      .slice(0, 25);
  }, [q]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <input
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder="Filter inventory by code or compound..."
        style={{
          padding: '8px 12px',
          borderRadius: 10,
          background: 'rgba(255,255,255,0.05)',
          border: '1px solid rgba(255,255,255,0.12)',
          color: '#f8fafc',
          fontSize: 12.5,
        }}
      />
      <div style={{ overflowX: 'auto' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12.5 }}>
          <thead>
            <tr style={{ textAlign: 'left', color: '#e9c176', borderBottom: '1px solid rgba(255,255,255,0.08)' }}>
              <th style={{ padding: '8px 10px' }}>Code</th>
              <th style={{ padding: '8px 10px' }}>Compound</th>
              <th style={{ padding: '8px 10px' }}>Type</th>
              <th style={{ padding: '8px 10px' }}>Area</th>
              <th style={{ padding: '8px 10px' }}>Price</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.code} style={{ borderBottom: '1px solid rgba(255,255,255,0.05)' }}>
                <td style={{ padding: '8px 10px', fontFamily: 'var(--mono)', color: '#93c5fd' }}>{r.code}</td>
                <td style={{ padding: '8px 10px' }}>{r.cmp}</td>
                <td style={{ padding: '8px 10px' }}>{r.type}</td>
                <td style={{ padding: '8px 10px' }}>{r.area} m²</td>
                <td style={{ padding: '8px 10px', fontFamily: 'var(--mono)', color: '#34d399' }}>
                  {r.price.toLocaleString()} EGP
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
