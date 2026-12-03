'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { Briefcase, ArrowLeft } from 'lucide-react';

export default function ApplicantsConsole() {
  const [applicants, setApplicants] = useState<any[]>([]);

  useEffect(() => {
    fetch('/api/admin/applicants')
      .then((r) => (r.ok ? r.json() : { applicants: [] }))
      .then((d) => setApplicants(Array.isArray(d.applicants) ? d.applicants : []));
  }, []);

  return (
    <div style={{ minHeight: '100vh', background: '#05080f', color: '#f5f3ec', padding: '24px 28px' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 20 }}>
        <Link href="/admin" className="cc-glass" style={{ padding: '8px 12px', display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13 }}>
          <ArrowLeft className="w-4 h-4" /> Admin
        </Link>
        <h1 style={{ margin: 0, fontSize: 22, fontWeight: 800, display: 'flex', alignItems: 'center', gap: 8 }}>
          <Briefcase className="w-5 h-5 text-[#d4af37]" /> Recruitment & Applicants Console
        </h1>
      </div>

      <div className="cc-glass" style={{ padding: 18 }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
          <thead>
            <tr style={{ textAlign: 'left', color: '#f5d77f', borderBottom: '1px solid rgba(255,255,255,0.1)' }}>
              <th style={{ padding: '10px 12px' }}>Candidate</th>
              <th style={{ padding: '10px 12px' }}>Role</th>
              <th style={{ padding: '10px 12px' }}>Phone</th>
              <th style={{ padding: '10px 12px' }}>Experience</th>
              <th style={{ padding: '10px 12px' }}>Stage</th>
            </tr>
          </thead>
          <tbody>
            {applicants.map((a) => (
              <tr key={a.id} style={{ borderBottom: '1px solid rgba(255,255,255,0.05)' }}>
                <td style={{ padding: '10px 12px', fontWeight: 700 }}>{a.fullName || a.name}</td>
                <td style={{ padding: '10px 12px' }}>{a.role}</td>
                <td style={{ padding: '10px 12px', fontFamily: 'var(--font-mono)' }}>{a.phone}</td>
                <td style={{ padding: '10px 12px' }}>{a.yearsExp || '—'} yrs</td>
                <td style={{ padding: '10px 12px', color: '#34d399' }}>{a.stage || 'New'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
