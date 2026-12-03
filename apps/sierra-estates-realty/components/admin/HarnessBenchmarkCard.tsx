'use client';

import React from 'react';
import { Gauge } from 'lucide-react';

export function HarnessBenchmarkCard() {
  return (
    <div
      style={{
        padding: 16,
        borderRadius: 14,
        background: 'rgba(15, 23, 42, 0.72)',
        border: '1px solid rgba(56, 189, 248, 0.25)',
        color: '#f8fafc',
        marginBottom: 16,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 700, fontSize: 14 }}>
          <Gauge className="w-4 h-4 text-sky-400" />
          <span>Egyptian Arabic PropTech Parser Harness Benchmark</span>
        </div>
        <span style={{ fontFamily: 'var(--mono)', fontSize: 12, color: '#34d399', fontWeight: 700 }}>
          98.4% Field Extraction Accuracy
        </span>
      </div>
    </div>
  );
}

export default HarnessBenchmarkCard;
