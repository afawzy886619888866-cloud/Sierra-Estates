'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Building2, ArrowLeft } from 'lucide-react';
import QuickAddListingDrawer from './QuickAddListingDrawer';

export default function PropertiesConsole() {
  const [units, setUnits] = useState<any[]>([]);
  const [query, setQuery] = useState('');

  const load = useCallback(() => {
    fetch('/api/admin/listings')
      .then((r) => (r.ok ? r.json() : { listings: [] }))
      .then((d) => setUnits(Array.isArray(d.listings) ? d.listings : []));
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const filtered = units.filter((u) => {
    if (!query.trim()) return true;
    return `${u.code || ''} ${u.compound || u.cmp || ''} ${u.type || ''}`
      .toLowerCase()
      .includes(query.toLowerCase());
  });

  return (
    <div style={{ minHeight: '100vh', background: '#05080f', color: '#f5f3ec', padding: '24px 28px' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20, flexWrap: 'wrap', gap: 12 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <Link href="/admin" className="cc-glass" style={{ padding: '8px 12px', display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13 }}>
            <ArrowLeft className="w-4 h-4" /> Admin
          </Link>
          <h1 style={{ margin: 0, fontSize: 22, fontWeight: 800, display: 'flex', alignItems: 'center', gap: 8 }}>
            <Building2 className="w-5 h-5 text-[#d4af37]" /> Properties Inventory Console
          </h1>
        </div>
        <QuickAddListingDrawer onCreated={load} />
      </div>

      <div className="cc-glass" style={{ padding: 18 }}>
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search code, compound, or type..."
          style={{
            width: '100%',
            maxWidth: 360,
            padding: '9px 12px',
            borderRadius: 10,
            background: 'rgba(255,255,255,0.05)',
            border: '1px solid rgba(255,255,255,0.14)',
            color: '#fff',
            marginBottom: 14,
          }}
        />
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
            <thead>
              <tr style={{ textAlign: 'left', color: '#f5d77f', borderBottom: '1px solid rgba(255,255,255,0.1)' }}>
                <th style={{ padding: '10px 12px' }}>Code</th>
                <th style={{ padding: '10px 12px' }}>Compound</th>
                <th style={{ padding: '10px 12px' }}>Type</th>
                <th style={{ padding: '10px 12px' }}>Mode</th>
                <th style={{ padding: '10px 12px' }}>Area</th>
                <th style={{ padding: '10px 12px' }}>Price</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((u, idx) => (
                <tr key={u.code || idx} style={{ borderBottom: '1px solid rgba(255,255,255,0.05)' }}>
                  <td style={{ padding: '10px 12px', fontFamily: 'var(--font-mono)', color: '#93c5fd' }}>{u.code}</td>
                  <td style={{ padding: '10px 12px' }}>{u.compound || u.cmp}</td>
                  <td style={{ padding: '10px 12px' }}>{u.type || u.propertyType}</td>
                  <td style={{ padding: '10px 12px' }}>{u.mode || 'sale'}</td>
                  <td style={{ padding: '10px 12px' }}>{u.area} m²</td>
                  <td style={{ padding: '10px 12px', fontFamily: 'var(--font-mono)', color: '#34d399' }}>
                    {Number(u.price || 0).toLocaleString()} EGP
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
