'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { Users, ArrowLeft } from 'lucide-react';

export default function LeadsConsole() {
  const [leads, setLeads] = useState<any[]>([]);

  useEffect(() => {
    fetch('/api/admin/leads')
      .then((r) => (r.ok ? r.json() : { leads: [] }))
      .then((d) => setLeads(Array.isArray(d.leads) ? d.leads : []));
  }, []);

  return (
    <div style={{ minHeight: '100vh', background: '#05080f', color: '#f5f3ec', padding: '24px 28px' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 20 }}>
        <Link href="/admin" className="cc-glass" style={{ padding: '8px 12px', display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13 }}>
          <ArrowLeft className="w-4 h-4" /> Admin
        </Link>
        <h1 style={{ margin: 0, fontSize: 22, fontWeight: 800, display: 'flex', alignItems: 'center', gap: 8 }}>
          <Users className="w-5 h-5 text-[#d4af37]" /> Leads & AI Matchmaker
        </h1>
      </div>

      <div className="cc-glass" style={{ padding: 18 }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
          <thead>
            <tr style={{ textAlign: 'left', color: '#f5d77f', borderBottom: '1px solid rgba(255,255,255,0.1)' }}>
              <th style={{ padding: '10px 12px' }}>Client</th>
              <th style={{ padding: '10px 12px' }}>Phone</th>
              <th style={{ padding: '10px 12px' }}>Interest</th>
              <th style={{ padding: '10px 12px' }}>Stage</th>
              <th style={{ padding: '10px 12px' }}>Score</th>
            </tr>
          </thead>
          <tbody>
            {leads.map((l) => (
              <tr key={l.id} style={{ borderBottom: '1px solid rgba(255,255,255,0.05)' }}>
                <td style={{ padding: '10px 12px', fontWeight: 700 }}>{l.name}</td>
                <td style={{ padding: '10px 12px', fontFamily: 'var(--font-mono)' }}>{l.phone}</td>
                <td style={{ padding: '10px 12px' }}>{l.interest || l.compound || 'New Cairo'}</td>
                <td style={{ padding: '10px 12px' }}>{l.stage || 'New'}</td>
                <td style={{ padding: '10px 12px', color: '#34d399', fontWeight: 700 }}>{l.score ?? 85}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
