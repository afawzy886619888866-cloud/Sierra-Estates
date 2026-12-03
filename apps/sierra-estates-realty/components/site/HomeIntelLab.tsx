'use client';

import React from 'react';
import Link from 'next/link';
import { TrendingUp, ArrowRight } from 'lucide-react';
import { useSite } from '@/lib/site/SiteContext';
import { HZDATA } from '@/lib/site/data';

export interface IntelComp {
  compound?: string;
  avgPpsm?: number;
  count?: number;
  yieldPct?: number;
  growth?: string;
  [key: string]: unknown;
}

export default function HomeIntelLab({
  comps,
  status,
}: {
  comps: IntelComp[];
  status: 'loading' | 'ready' | 'error';
}) {
  const { isAr } = useSite();
  const rows =
    comps.length > 0
      ? comps.slice(0, 6)
      : (HZDATA.compounds || []).slice(0, 6).map((c) => ({
          compound: c.n,
          avgPpsm: Math.round(c.priceM * 4800),
          count: c.units,
          yieldPct: c.ai,
          growth: c.g,
        }));

  return (
    <section className="block" id="intel-lab">
      <div className="wrap">
        <div className="sec-head">
          <div>
            <div className="eyebrow">{isAr ? 'مختبر الأسعار والعائد' : 'PRICE & YIELD LAB'}</div>
            <h2>{isAr ? 'مؤشرات الأسعار الحية بالكمبوند' : 'Live Compound Price & Yield Benchmarks'}</h2>
            <p>
              {isAr
                ? 'مقارنة سعر المتر والعائد الإيجاري والنمو السنوي عبر أبرز مجتمعات القاهرة الجديدة.'
                : 'Live EGP/m² averages, estimated rental yields, and YoY appreciation across New Cairo.'}
            </p>
          </div>
          <Link href="/price-index" className="sec-link">
            <span>{isAr ? 'مؤشر الأسعار الكامل' : 'Full Price Index'}</span>
            <ArrowRight size={16} />
          </Link>
        </div>

        <div className="intel-lab-grid">
          {rows.map((item, idx) => (
            <div
              key={String(item.compound || idx)}
              style={{
                padding: 18,
                borderRadius: 16,
                background: 'var(--surface)',
                border: '1px solid var(--line)',
                display: 'flex',
                flexDirection: 'column',
                gap: 8,
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <strong style={{ fontSize: 15 }}>{String(item.compound || 'Compound')}</strong>
                <TrendingUp size={15} color="#34d399" />
              </div>
              <div style={{ fontFamily: 'var(--mono)', fontSize: 20, fontWeight: 800, color: 'var(--pri-lt)' }}>
                {item.avgPpsm ? `${Number(item.avgPpsm).toLocaleString()} EGP/m²` : '—'}
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, color: 'var(--muted)' }}>
                <span>{isAr ? 'العائد' : 'Yield'}: {item.yieldPct ? `${Number(item.yieldPct).toFixed(1)}%` : '8.2%'}</span>
                <span>{String(item.growth || '+22%')}</span>
              </div>
            </div>
          ))}
        </div>
        {status === 'loading' && (
          <p style={{ fontSize: 12, color: 'var(--muted)', marginTop: 10 }}>
            {isAr ? 'جاري تحديث بيانات السوق…' : 'Refreshing live comparable telemetry…'}
          </p>
        )}
      </div>
    </section>
  );
}
