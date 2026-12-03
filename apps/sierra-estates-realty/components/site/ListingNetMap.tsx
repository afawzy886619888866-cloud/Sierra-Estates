'use client';

import React, { useMemo, useState } from 'react';
import { Radar, Check, Send } from 'lucide-react';
import { HZDATA } from '@/lib/site/data';
import { useSite } from '@/lib/site/SiteContext';

export default function ListingNetMap() {
  const { isAr } = useSite();
  const [selectedCodes, setSelectedCodes] = useState<string[]>([]);
  const [zone, setZone] = useState<string>('all');

  const pool = useMemo(() => {
    return HZDATA.listings.filter((u) => zone === 'all' || u.cmp === zone).slice(0, 24);
  }, [zone]);

  const toggle = (code: string) => {
    setSelectedCodes((prev) => {
      if (prev.includes(code)) return prev.filter((c) => c !== code);
      if (prev.length >= 40) return prev;
      return [...prev, code];
    });
  };

  const compounds = useMemo(() => ['all', ...Array.from(new Set(HZDATA.listings.map((u) => u.cmp)))], []);

  const whatsappLink = `https://wa.me/201092048333?text=${encodeURIComponent(
    selectedCodes.length > 0
      ? `Hello Sierra Estates — Availability & verified photos request for selected radar units: ${selectedCodes.join(', ')}`
      : 'Hello Sierra Estates — Availability request from Net Radar',
  )}`;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: 12,
          padding: 16,
          borderRadius: 16,
          background: 'rgba(15, 23, 42, 0.8)',
          border: '1px solid rgba(201,168,76,0.28)',
          color: '#f8fafc',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <Radar className="w-5 h-5 text-[#e9c176]" />
          <div>
            <div style={{ fontWeight: 700, fontSize: 15 }}>
              {isAr ? 'رادار اصطياد الوحدات الحية' : 'Live Unit Availability Radar'}
            </div>
            <div style={{ fontSize: 12, color: '#94a3b8' }}>
              {selectedCodes.length} / 40 {isAr ? 'وحدة محددة' : 'units selected'}
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <select
            value={zone}
            onChange={(e) => setZone(e.target.value)}
            style={{
              padding: '8px 12px',
              borderRadius: 10,
              background: '#09111e',
              border: '1px solid rgba(255,255,255,0.16)',
              color: '#fff',
              fontSize: 13,
            }}
          >
            {compounds.map((c) => (
              <option key={c} value={c}>
                {c === 'all' ? (isAr ? 'كل الكمبوندات' : 'All Compounds') : c}
              </option>
            ))}
          </select>

          <a
            href={whatsappLink}
            target="_blank"
            rel="noopener noreferrer"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              padding: '9px 14px',
              borderRadius: 10,
              background: '#25D366',
              color: '#fff',
              fontSize: 13,
              fontWeight: 700,
              textDecoration: 'none',
            }}
          >
            <Send className="w-4 h-4" />
            <span>{isAr ? 'تأكيد التوافر عبر واتساب' : 'Request Availability via WhatsApp'}</span>
          </a>
        </div>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(250px, 1fr))', gap: 12 }}>
        {pool.map((u) => {
          const picked = selectedCodes.includes(u.code);
          return (
            <button
              key={u.code}
              type="button"
              onClick={() => toggle(u.code)}
              style={{
                textAlign: isAr ? 'right' : 'left',
                padding: 14,
                borderRadius: 14,
                background: picked ? 'rgba(201,168,76,0.15)' : 'rgba(15, 23, 42, 0.72)',
                border: picked ? '1px solid #e9c176' : '1px solid rgba(255,255,255,0.08)',
                color: '#f8fafc',
                cursor: 'pointer',
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                <span style={{ fontFamily: 'var(--mono)', fontSize: 11.5, color: '#e9c176', fontWeight: 700 }}>
                  {u.code}
                </span>
                {picked && <Check className="w-4 h-4 text-[#e9c176]" />}
              </div>
              <div style={{ fontWeight: 700, fontSize: 14 }}>{u.cmp}</div>
              <div style={{ fontSize: 12.5, color: '#94a3b8', marginTop: 2 }}>
                {u.type} · {u.area} m² · {u.beds} {isAr ? 'غرف' : 'BR'}
              </div>
              <div style={{ fontFamily: 'var(--mono)', fontSize: 13.5, fontWeight: 700, color: '#34d399', marginTop: 8 }}>
                {u.price.toLocaleString()} EGP{u.mode === 'rent' ? '/mo' : ''}
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}
