'use client';

import React from 'react';
import { Cpu } from 'lucide-react';

export default function SierraMasterOrchestrator({
  lang = 'en',
  onNavigate,
}: {
  lang?: string;
  onNavigate?: (tab: string) => void;
}) {
  const isAr = lang === 'ar';
  const shortcuts = [
    { id: 'listings', en: 'Inventory Control', ar: 'إدارة الوحدات' },
    { id: 'leads', en: 'Lead Triage', ar: 'فرز العملاء' },
    { id: 'whatsapp_station', en: 'WhatsApp Hub', ar: 'منصة واتساب' },
    { id: 'agents', en: 'AI Agent Fleet', ar: 'أسطول الوكلاء' },
  ];

  return (
    <div
      style={{
        marginBottom: 14,
        padding: '10px 14px',
        borderRadius: 12,
        background: 'rgba(15, 23, 42, 0.65)',
        border: '1px solid rgba(201,168,76,0.22)',
        display: 'flex',
        flexWrap: 'wrap',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 10,
        color: '#f8fafc',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5, fontWeight: 700 }}>
        <Cpu className="w-4 h-4 text-[#e9c176]" />
        <span>{isAr ? 'المنسّق المركزي · سييرا 3.0' : 'Sierra 3.0 Master Orchestrator'}</span>
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
        {shortcuts.map((s) => (
          <button
            key={s.id}
            type="button"
            onClick={() => onNavigate?.(s.id)}
            style={{
              padding: '5px 10px',
              borderRadius: 8,
              background: 'rgba(255,255,255,0.06)',
              border: '1px solid rgba(255,255,255,0.1)',
              color: '#e2e8f0',
              fontSize: 11.5,
              cursor: 'pointer',
            }}
          >
            {isAr ? s.ar : s.en}
          </button>
        ))}
      </div>
    </div>
  );
}
