'use client';

import React, { useState } from 'react';
import { Bot, Play, CheckCircle2 } from 'lucide-react';

export default function AgentOrchestratorCard({ lang = 'en' }: { lang?: string }) {
  const isAr = lang === 'ar';
  const [running, setRunning] = useState(false);
  const [status, setStatus] = useState<string | null>(null);

  const triggerSync = async () => {
    setRunning(true);
    setStatus(null);
    try {
      const res = await fetch('/api/orchestrate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'fleet_sync' }),
      });
      const data = await res.json();
      setStatus(
        res.ok
          ? isAr
            ? 'تم تشغيل المزامنة بنجاح.'
            : data.message || 'Fleet orchestration cycle completed.'
          : data.error || 'Cycle warning',
      );
    } catch {
      setStatus(isAr ? 'تعذر التشغيل.' : 'Orchestrator unavailable.');
    } finally {
      setRunning(false);
    }
  };

  return (
    <div
      style={{
        padding: 16,
        borderRadius: 14,
        background: 'rgba(15, 23, 42, 0.72)',
        border: '1px solid rgba(201,168,76,0.28)',
        display: 'flex',
        flexWrap: 'wrap',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 12,
        color: '#f8fafc',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
        <Bot className="w-5 h-5 text-[#e9c176]" />
        <div>
          <div style={{ fontWeight: 700, fontSize: 14 }}>
            {isAr ? 'منسّق منظومة الوكلاء (4-Engine Mesh)' : 'Multi-Agent Fleet Orchestrator'}
          </div>
          <div style={{ fontSize: 12, color: '#94a3b8' }}>
            {status || (isAr ? 'جاهز للمزامنة الفورية عبر الوكلاء' : 'Coordinates ingestion, valuation, and concierge workflows')}
          </div>
        </div>
      </div>

      <button
        type="button"
        onClick={triggerSync}
        disabled={running}
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: 6,
          padding: '8px 14px',
          borderRadius: 10,
          background: '#c9a84c',
          color: '#060a12',
          border: 'none',
          fontWeight: 700,
          fontSize: 12.5,
          cursor: 'pointer',
        }}
      >
        {status ? <CheckCircle2 className="w-4 h-4" /> : <Play className="w-4 h-4" />}
        <span>{running ? (isAr ? 'جارٍ التشغيل…' : 'Running…') : (isAr ? 'تشغيل دورة الوكلاء' : 'Run Fleet Cycle')}</span>
      </button>
    </div>
  );
}
