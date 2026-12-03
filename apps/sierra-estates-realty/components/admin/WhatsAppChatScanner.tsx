'use client';

import React, { useState } from 'react';
import { MessageSquare, Sparkles } from 'lucide-react';

export default function WhatsAppChatScanner({
  lang = 'en',
  onUnitsIngested,
}: {
  lang?: string;
  onUnitsIngested?: (units: any[]) => void;
}) {
  const isAr = lang === 'ar';
  const [chatText, setChatText] = useState('');
  const [scanning, setScanning] = useState(false);
  const [summary, setSummary] = useState<string | null>(null);

  const runScan = async () => {
    if (!chatText.trim()) return;
    setScanning(true);
    setSummary(null);
    try {
      const res = await fetch('/api/admin/whatsapp/scan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: chatText }),
      });
      const data = await res.json();
      const units = Array.isArray(data.units) ? data.units : [];
      setSummary(
        isAr
          ? `تم استخراج ${units.length} وحدة عقارية.`
          : `Parsed ${units.length} structured unit(s) from WhatsApp export.`,
      );
      if (units.length > 0) onUnitsIngested?.(units);
    } catch {
      setSummary(isAr ? 'فشل فحص المحادثة.' : 'Scan error.');
    } finally {
      setScanning(false);
    }
  };

  return (
    <div
      style={{
        padding: 18,
        borderRadius: 14,
        background: 'rgba(15, 23, 42, 0.72)',
        border: '1px solid rgba(52, 211, 153, 0.28)',
        color: '#f8fafc',
        display: 'flex',
        flexDirection: 'column',
        gap: 12,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 700, fontSize: 15 }}>
        <MessageSquare className="w-4 h-4 text-emerald-400" />
        <span>{isAr ? 'ماسح جروبات واتساب العقارية' : 'WhatsApp Group Chat Unit Scanner'}</span>
      </div>
      <textarea
        rows={5}
        value={chatText}
        onChange={(e) => setChatText(e.target.value)}
        placeholder={isAr ? 'الصق سجل رسائل جروب واتساب هنا...' : 'Paste WhatsApp group export lines here...'}
        style={{
          padding: 12,
          borderRadius: 10,
          background: 'rgba(255,255,255,0.04)',
          border: '1px solid rgba(255,255,255,0.14)',
          color: '#fff',
          fontSize: 13,
        }}
      />
      <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
        <button
          type="button"
          onClick={runScan}
          disabled={scanning}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 6,
            padding: '9px 16px',
            borderRadius: 10,
            background: '#10b981',
            color: '#060a12',
            border: 'none',
            fontWeight: 700,
            fontSize: 13,
            cursor: 'pointer',
          }}
        >
          <Sparkles className="w-4 h-4" />
          <span>{scanning ? (isAr ? 'جارٍ المسح…' : 'Scanning…') : (isAr ? 'استخراج الوحدات' : 'Scan & Extract Units')}</span>
        </button>
        {summary && <span style={{ fontSize: 12.5, color: '#34d399' }}>{summary}</span>}
      </div>
    </div>
  );
}
