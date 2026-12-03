'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { Kanban, ArrowLeft } from 'lucide-react';

interface DealItem {
  id: string;
  title: string;
  stage: string;
  valueEgp: number;
  clientName?: string;
}

const STAGES = [
  'New Inquiry',
  'Qualified',
  'Shortlisted',
  'Viewing Scheduled',
  'Negotiation',
  'Closed Won',
];

export default function PipelineBoard() {
  const [deals, setDeals] = useState<DealItem[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetch('/api/admin/deals')
      .then((r) => (r.ok ? r.json() : { deals: [] }))
      .then((d) => setDeals(Array.isArray(d.deals) ? d.deals : []))
      .finally(() => setLoading(false));
  }, []);

  return (
    <div style={{ minHeight: '100vh', background: '#05080f', color: '#f5f3ec', padding: '24px 28px' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 22, flexWrap: 'wrap', gap: 12 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <Link href="/admin" className="cc-glass" style={{ padding: '8px 12px', display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13 }}>
            <ArrowLeft className="w-4 h-4" /> Admin
          </Link>
          <h1 style={{ margin: 0, fontSize: 22, fontWeight: 800, display: 'flex', alignItems: 'center', gap: 8 }}>
            <Kanban className="w-5 h-5 text-[#d4af37]" /> CRM Deal Pipeline
          </h1>
        </div>
        <span style={{ fontSize: 12.5, color: '#94a3b8' }}>
          {loading ? 'Loading stages…' : `${deals.length} active deals`}
        </span>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 14 }}>
        {STAGES.map((stage) => {
          const cards = deals.filter((d) => d.stage.toLowerCase().includes(stage.split(' ')[0].toLowerCase()));
          return (
            <div key={stage} className="cc-glass" style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontWeight: 700, fontSize: 13.5, color: '#f5d77f' }}>
                <span>{stage}</span>
                <span>{cards.length}</span>
              </div>
              {cards.map((c) => (
                <div key={c.id} style={{ padding: 12, borderRadius: 12, background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.08)' }}>
                  <div style={{ fontWeight: 700, fontSize: 13 }}>{c.title}</div>
                  {c.clientName && <div style={{ fontSize: 11.5, color: '#94a3b8', marginTop: 2 }}>{c.clientName}</div>}
                  <div style={{ fontFamily: 'var(--font-mono)', fontSize: 12, color: '#34d399', marginTop: 6 }}>
                    {Number(c.valueEgp || 0).toLocaleString()} EGP
                  </div>
                </div>
              ))}
              {cards.length === 0 && (
                <div style={{ fontSize: 12, color: '#64748b', padding: '10px 4px' }}>No deals in stage</div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
