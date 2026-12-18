'use client';
/* cspell:disable */

import React from 'react';

interface DatabaseHealthProps {
  lang?: string;
}

export default function DatabaseHealthCard({ lang = 'en' }: DatabaseHealthProps) {
  const isAr = lang === 'ar';
  // No metrics endpoint exists behind these tiles yet. Until one does, each
  // figure prints as words rather than as an invented number — the tile stays,
  // the claim does not.
  const NA = isAr ? 'غير متاح' : 'Not available';

  return (
    <div className="p-5 rounded-2xl bg-slate-900/90 border border-slate-800 shadow-xl space-y-4 text-slate-100">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-800">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-[#071422]/80 border border-gold-700/60 flex items-center justify-center text-gold-400 font-mono text-sm shrink-0">
            🗄️
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h3 className="text-base font-bold text-white">
                {isAr ? 'صحة قاعدة البيانات وفهرسة المتجهات (Postgres + pgvector)' : 'Database & Vector Index Health'}
              </h3>
              <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-[#071422] border border-gold-800 text-gold-300 font-semibold">
                Supabase Auth & RLS
              </span>
            </div>
            <p className="text-xs text-slate-400">
              {isAr
                ? 'مؤشرات أداء استعلامات PostgreSQL وفهارس HNSW للبحث الدلالي عن العقارات'
                : 'PostgreSQL query latencies, connection pool telemetry, and pgvector HNSW semantic indexing.'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-mono bg-emerald-950 text-emerald-300 border border-emerald-800/80">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse"></span>
            {isAr ? 'غير مقاس' : 'Not measured'}
          </span>
        </div>
      </div>

      {/* Metrics Row */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
        {/* pgvector Index Hit Rate */}
        <div className="p-3.5 rounded-xl bg-slate-950/80 border border-slate-800/80 hover:border-slate-700 transition-colors">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>{isAr ? 'دقة بحث المتجهات (Recall)' : 'pgvector HNSW Recall'}</span>
            <span className="text-[10px] font-mono text-gold-400">1536 dim</span>
          </div>
          <div className="text-xl font-bold font-mono text-[#e3c37d] mt-1">{NA}</div>
          <div className="text-[10px] font-mono text-slate-400 mt-1">
            {isAr ? 'عدد الوحدات المفهرسة غير متاح' : 'Indexed unit count unavailable'}
          </div>
        </div>

        {/* P95 Query Latency */}
        <div className="p-3.5 rounded-xl bg-slate-950/80 border border-slate-800/80 hover:border-slate-700 transition-colors">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>{isAr ? 'سرعة الاستجابة (P95 Latency)' : 'P95 Query Latency'}</span>
            <span className="text-[10px] font-mono text-emerald-400">Target &lt; 50ms</span>
          </div>
          <div className="text-xl font-bold font-mono text-emerald-400 mt-1">{NA}</div>
          <div className="text-[10px] font-mono text-emerald-400/90 mt-1">
            {isAr ? 'قياس الاستعلامات غير متاح' : 'Query timing unavailable'}
          </div>
        </div>

        {/* Connection Pool */}
        <div className="p-3.5 rounded-xl bg-slate-950/80 border border-slate-800/80 hover:border-slate-700 transition-colors">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>{isAr ? 'تجمع الاتصالات (Pool)' : 'Connection Pool'}</span>
            <span className="text-[10px] font-mono text-[#E9C176]">Supavisor</span>
          </div>
          <div className="text-xl font-bold font-mono text-[#E9C176] mt-1">{NA}</div>
          <div className="text-[10px] font-mono text-slate-400 mt-1">
            {isAr ? 'قياس تجمع الاتصالات غير متاح' : 'Pool telemetry unavailable'}
          </div>
        </div>

        {/* Schema Integrity & Security */}
        <div className="p-3.5 rounded-xl bg-slate-950/80 border border-slate-800/80 hover:border-slate-700 transition-colors">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>{isAr ? 'أمان الجداول (RLS Policies)' : 'RLS Security Policies'}</span>
            <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-emerald-950 text-emerald-300 border border-emerald-800">
              Enforced
            </span>
          </div>
          <div className="text-xl font-bold font-mono text-white mt-1">{NA}</div>
          <div className="text-[10px] font-mono text-slate-400 mt-1">
            {isAr ? 'عدد الجداول المحمية غير متاح' : 'Protected table count unavailable'}
          </div>
        </div>
      </div>
    </div>
  );
}
