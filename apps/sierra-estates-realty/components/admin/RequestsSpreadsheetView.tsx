'use client';

import React from 'react';
import { Table } from 'lucide-react';

const SAMPLE_REQUESTS = [
  { id: 'REQ-101', client: 'Kamel El-Masry', phone: '+20 109 204 8333', target: 'Mivida Villa 450m²', budget: '45M EGP', status: 'Matched' },
  { id: 'REQ-102', client: 'Salma Hassan', phone: '+20 100 554 2211', target: 'Eastown Duplex 240m²', budget: '19M EGP', status: 'Viewing' },
  { id: 'REQ-103', client: 'Omar Nabil', phone: '+20 122 889 4410', target: 'Villette Townhouse', budget: '30M EGP', status: 'Qualified' },
];

export default function RequestsSpreadsheetView({ lang = 'en' }: { lang?: string }) {
  const isAr = lang === 'ar';
  return (
    <div
      style={{
        padding: 18,
        borderRadius: 14,
        background: 'rgba(15, 23, 42, 0.72)',
        border: '1px solid rgba(201,168,76,0.28)',
        color: '#f8fafc',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 700, fontSize: 15, marginBottom: 14 }}>
        <Table className="w-4 h-4 text-[#e9c176]" />
        <span>{isAr ? 'جدول طلبات العملاء المباشر' : 'Client Demand Spreadsheet'}</span>
      </div>
      <div style={{ overflowX: 'auto' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
          <thead>
            <tr style={{ textAlign: isAr ? 'right' : 'left', color: '#e9c176', borderBottom: '1px solid rgba(255,255,255,0.08)' }}>
              <th style={{ padding: '8px 10px' }}>ID</th>
              <th style={{ padding: '8px 10px' }}>{isAr ? 'العميل' : 'Client'}</th>
              <th style={{ padding: '8px 10px' }}>{isAr ? 'المطلوب' : 'Requirement'}</th>
              <th style={{ padding: '8px 10px' }}>{isAr ? 'الميزانية' : 'Budget'}</th>
              <th style={{ padding: '8px 10px' }}>{isAr ? 'الحالة' : 'Stage'}</th>
            </tr>
          </thead>
          <tbody>
            {SAMPLE_REQUESTS.map((r) => (
              <tr key={r.id} style={{ borderBottom: '1px solid rgba(255,255,255,0.05)' }}>
                <td style={{ padding: '8px 10px', fontFamily: 'var(--mono)', color: '#93c5fd' }}>{r.id}</td>
                <td style={{ padding: '8px 10px', fontWeight: 600 }}>{r.client}</td>
                <td style={{ padding: '8px 10px' }}>{r.target}</td>
                <td style={{ padding: '8px 10px', fontFamily: 'var(--mono)', color: '#34d399' }}>{r.budget}</td>
                <td style={{ padding: '8px 10px' }}>{r.status}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
