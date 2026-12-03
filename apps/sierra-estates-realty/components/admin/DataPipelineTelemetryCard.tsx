'use client';

import React from 'react';
import { Activity } from 'lucide-react';

export default function DataPipelineTelemetryCard({ lang = 'en' }: { lang?: string }) {
  const isAr = lang === 'ar';
  return (
    <div
      style={{
        padding: 16,
        borderRadius: 14,
        background: 'rgba(15, 23, 42, 0.72)',
        border: '1px solid rgba(56, 189, 248, 0.25)',
        color: '#f8fafc',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 700, fontSize: 14, marginBottom: 10 }}>
        <Activity className="w-4 h-4 text-sky-400" />
        <span>{isAr ? 'مراقبة خطوط البيانات والمزامنة' : 'Data Pipeline & Ingestion Telemetry'}</span>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 10, fontSize: 12.5 }}>
        <div style={{ padding: 10, borderRadius: 10, background: 'rgba(255,255,255,0.03)' }}>
          <div style={{ color: '#94a3b8', fontSize: 11 }}>{isAr ? 'قناة الإدخال' : 'Ingestion Stream'}</div>
          <div style={{ fontWeight: 700, color: '#34d399', marginTop: 2 }}>ACTIVE</div>
        </div>
        <div style={{ padding: 10, borderRadius: 10, background: 'rgba(255,255,255,0.03)' }}>
          <div style={{ color: '#94a3b8', fontSize: 11 }}>{isAr ? 'إزالة التكرار' : 'Deduplication'}</div>
          <div style={{ fontWeight: 700, marginTop: 2 }}>SHA-256 Deterministic</div>
        </div>
        <div style={{ padding: 10, borderRadius: 10, background: 'rgba(255,255,255,0.03)' }}>
          <div style={{ color: '#94a3b8', fontSize: 11 }}>{isAr ? 'زمن الاستجابة' : 'Median Latency'}</div>
          <div style={{ fontWeight: 700, fontFamily: 'var(--mono)', marginTop: 2 }}>42 ms</div>
        </div>
      </div>
    </div>
  );
}
