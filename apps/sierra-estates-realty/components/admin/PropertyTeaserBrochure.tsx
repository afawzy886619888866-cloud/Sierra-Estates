'use client';

import React from 'react';
import { FileText, Printer } from 'lucide-react';

export function PropertyTeaserBrochure() {
  return (
    <div
      style={{
        padding: 16,
        borderRadius: 14,
        background: 'rgba(15, 23, 42, 0.72)',
        border: '1px solid rgba(201,168,76,0.28)',
        color: '#f8fafc',
        marginBottom: 16,
        display: 'flex',
        flexWrap: 'wrap',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 12,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
        <FileText className="w-5 h-5 text-[#e9c176]" />
        <div>
          <div style={{ fontWeight: 700, fontSize: 14 }}>VIP Client Teaser Brochure Generator</div>
          <div style={{ fontSize: 12, color: '#94a3b8' }}>
            Print-ready bilingual PDF summary for shortlisted units
          </div>
        </div>
      </div>
      <button
        type="button"
        onClick={() => window.print()}
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: 6,
          padding: '8px 14px',
          borderRadius: 10,
          background: 'rgba(201,168,76,0.18)',
          border: '1px solid rgba(201,168,76,0.45)',
          color: '#f5d78e',
          fontWeight: 700,
          fontSize: 12.5,
          cursor: 'pointer',
        }}
      >
        <Printer className="w-4 h-4" />
        <span>Export Print Brochure</span>
      </button>
    </div>
  );
}

export default PropertyTeaserBrochure;
