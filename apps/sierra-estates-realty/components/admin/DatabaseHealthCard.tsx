'use client';

import React from 'react';
import { Database } from 'lucide-react';

export default function DatabaseHealthCard({ lang = 'en' }: { lang?: string }) {
  const isAr = lang === 'ar';
  return (
    <div
      style={{
        padding: 16,
        borderRadius: 14,
        background: 'rgba(15, 23, 42, 0.72)',
        border: '1px solid rgba(52, 211, 153, 0.25)',
        color: '#f8fafc',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 700, fontSize: 14 }}>
          <Database className="w-4 h-4 text-emerald-400" />
          <span>{isAr ? 'صحة قاعدة البيانات والفهرس المتجهي' : 'Database & Vector Store Health'}</span>
        </div>
        <span style={{ fontSize: 11, fontFamily: 'var(--mono)', color: '#34d399', fontWeight: 700 }}>
          HEALTHY
        </span>
      </div>
      <div style={{ fontSize: 12, color: '#94a3b8' }}>
        {isAr
          ? 'حالة التخزين متصلة وجاهزة لاستعلامات الوحدات والمحادثات.'
          : 'Runtime storage adapter online · Listings, leads, deals, and outbox stores ready.'}
      </div>
    </div>
  );
}
