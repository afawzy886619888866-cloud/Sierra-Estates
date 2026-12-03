'use client';

import React, { useState } from 'react';
import { Sparkles, CheckCircle2, ClipboardPaste } from 'lucide-react';
import { useSite } from '@/lib/site/SiteContext';

export default function EasyListingPaste() {
  const { isAr } = useSite();
  const [rawText, setRawText] = useState('');
  const [contactPhone, setContactPhone] = useState('');
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; msg: string } | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rawText.trim()) return;
    setLoading(true);
    setResult(null);
    try {
      const res = await fetch('/api/ingest/whatsapp-group-chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: rawText,
          phone: contactPhone,
          source: 'public_easy_listing_paste',
        }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setResult({
          ok: true,
          msg: isAr
            ? `تم استلام الوحدة وتحليلها بنجاح (${data.code || 'قيد المراجعة'}).`
            : `Listing parsed and staged for review (${data.code || 'queued'}).`,
        });
        setRawText('');
      } else {
        setResult({ ok: false, msg: data.error || 'Could not parse listing text.' });
      }
    } catch (err) {
      setResult({ ok: false, msg: err instanceof Error ? err.message : 'Network error' });
    } finally {
      setLoading(false);
    }
  };

  return (
    <form
      onSubmit={handleSubmit}
      style={{
        background: '#0d1626',
        border: '1px solid rgba(201,168,76,0.28)',
        borderRadius: 18,
        padding: 24,
        color: '#f8fafc',
        maxWidth: 760,
        margin: '0 auto',
        display: 'flex',
        flexDirection: 'column',
        gap: 14,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
        <ClipboardPaste className="w-5 h-5 text-[#e9c176]" />
        <h2 style={{ margin: 0, fontSize: 18, fontWeight: 700 }}>
          {isAr ? 'الصق تفاصيل الوحدة من واتساب' : 'Paste Unit Details from WhatsApp'}
        </h2>
      </div>

      {result && (
        <div
          style={{
            padding: '10px 14px',
            borderRadius: 10,
            background: result.ok ? 'rgba(16,185,129,0.14)' : 'rgba(239,68,68,0.14)',
            color: result.ok ? '#34d399' : '#fca5a5',
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            fontSize: 13,
          }}
        >
          <CheckCircle2 className="w-4 h-4" />
          <span>{result.msg}</span>
        </div>
      )}

      <textarea
        rows={6}
        value={rawText}
        onChange={(e) => setRawText(e.target.value)}
        placeholder={
          isAr
            ? 'مثال: شقة للبيع في ميفيدا 190 متر 3 غرف سوبر لوكس مطلوب 14 مليون...'
            : 'Example: Apartment for sale in Mivida 190m² 3BR ultra super lux asking 14M EGP...'
        }
        required
        style={{
          padding: 14,
          borderRadius: 12,
          background: 'rgba(255,255,255,0.05)',
          border: '1px solid rgba(255,255,255,0.14)',
          color: '#fff',
          fontSize: 13.5,
        }}
      />

      <input
        value={contactPhone}
        onChange={(e) => setContactPhone(e.target.value)}
        placeholder={isAr ? 'رقم هاتفك / واتساب للتأكيد' : 'Your Phone / WhatsApp'}
        style={{
          padding: '10px 14px',
          borderRadius: 10,
          background: 'rgba(255,255,255,0.05)',
          border: '1px solid rgba(255,255,255,0.14)',
          color: '#fff',
          fontSize: 13.5,
        }}
      />

      <div>
        <button
          type="submit"
          disabled={loading}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 8,
            padding: '11px 20px',
            borderRadius: 12,
            background: 'linear-gradient(135deg, #c9a84c, #e9c176)',
            color: '#060a12',
            border: 'none',
            fontWeight: 800,
            fontSize: 13.5,
            cursor: 'pointer',
          }}
        >
          <Sparkles className="w-4 h-4" />
          <span>{loading ? (isAr ? 'جاري التحليل…' : 'Analyzing…') : (isAr ? 'إرسال وتكويد الوحدة' : 'Parse & Submit Unit')}</span>
        </button>
      </div>
    </form>
  );
}
