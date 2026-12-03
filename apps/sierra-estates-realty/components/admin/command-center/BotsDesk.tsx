'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { Bot, ArrowLeft } from 'lucide-react';

export default function BotsDesk() {
  const [bots, setBots] = useState<any[]>([]);

  useEffect(() => {
    fetch('/api/admin/bots')
      .then((r) => (r.ok ? r.json() : { bots: [] }))
      .then((d) => setBots(Array.isArray(d.bots) ? d.bots : []));
  }, []);

  return (
    <div style={{ minHeight: '100vh', background: '#05080f', color: '#f5f3ec', padding: '24px 28px' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 20 }}>
        <Link href="/admin" className="cc-glass" style={{ padding: '8px 12px', display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13 }}>
          <ArrowLeft className="w-4 h-4" /> Admin
        </Link>
        <h1 style={{ margin: 0, fontSize: 22, fontWeight: 800, display: 'flex', alignItems: 'center', gap: 8 }}>
          <Bot className="w-5 h-5 text-[#d4af37]" /> AI COO · 10-Bot Fleet Operations
        </h1>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 14 }}>
        {bots.map((b) => (
          <div key={b.id} className="cc-glass" style={{ padding: 16 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div style={{ fontWeight: 700, fontSize: 15 }}>{b.name}</div>
              <span style={{ fontSize: 11, fontFamily: 'var(--font-mono)', color: '#34d399', fontWeight: 700 }}>
                {b.status || 'ONLINE'}
              </span>
            </div>
            <p style={{ margin: '6px 0 0', fontSize: 12.5, color: '#a0b0c0' }}>{b.role}</p>
          </div>
        ))}
      </div>
    </div>
  );
}
