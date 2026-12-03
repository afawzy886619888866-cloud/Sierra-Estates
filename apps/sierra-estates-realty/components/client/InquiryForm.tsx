'use client';

import React, { useState } from 'react';
import { Send, CheckCircle2 } from 'lucide-react';
import { useSite } from '@/lib/site/SiteContext';

export default function InquiryForm() {
  const { isAr } = useSite();
  const [form, setForm] = useState({
    name: '',
    phone: '',
    purpose: 'buy',
    compound: 'Mivida',
    propertyType: 'Villa / Townhouse',
    budget: '',
    notes: '',
  });
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; msg: string } | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setResult(null);
    try {
      const res = await fetch('/api/leads', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(form),
      });
      const data = await res.json();
      if (res.ok && (data.success || data.lead)) {
        setResult({
          ok: true,
          msg: isAr
            ? 'تم تسجيل طلبك العقاري بنجاح. سيقوم مستشار سييرا بالتواصل معك بأفضل البدائل المطابقة.'
            : 'Request registered! A Sierra specialist will match you with verified inventory shortly.',
        });
      } else {
        setResult({ ok: false, msg: data.error || 'Could not submit inquiry.' });
      }
    } catch (err) {
      setResult({ ok: false, msg: err instanceof Error ? err.message : 'Network error' });
    } finally {
      setSubmitting(false);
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
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
        gap: 14,
      }}
    >
      {result && (
        <div
          style={{
            gridColumn: '1 / -1',
            padding: '12px 14px',
            borderRadius: 12,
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

      <input
        value={form.name}
        onChange={(e) => setForm({ ...form, name: e.target.value })}
        placeholder={isAr ? 'الاسم الكامل *' : 'Full Name *'}
        required
        style={{ padding: '10px 12px', borderRadius: 10, background: 'rgba(255,255,255,0.05)', border: '1px solid rgba(255,255,255,0.14)', color: '#fff' }}
      />
      <input
        value={form.phone}
        onChange={(e) => setForm({ ...form, phone: e.target.value })}
        placeholder={isAr ? 'رقم واتساب / الهاتف *' : 'Phone / WhatsApp *'}
        required
        style={{ padding: '10px 12px', borderRadius: 10, background: 'rgba(255,255,255,0.05)', border: '1px solid rgba(255,255,255,0.14)', color: '#fff' }}
      />
      <select
        value={form.purpose}
        onChange={(e) => setForm({ ...form, purpose: e.target.value })}
        style={{ padding: '10px 12px', borderRadius: 10, background: '#09111e', border: '1px solid rgba(255,255,255,0.14)', color: '#fff' }}
      >
        <option value="buy">{isAr ? 'شراء' : 'Buy'}</option>
        <option value="rent">{isAr ? 'إيجار' : 'Rent'}</option>
        <option value="sell">{isAr ? 'بيع وحدة' : 'Sell Unit'}</option>
      </select>
      <input
        value={form.compound}
        onChange={(e) => setForm({ ...form, compound: e.target.value })}
        placeholder={isAr ? 'الكمبوند المفضل' : 'Preferred Compound'}
        style={{ padding: '10px 12px', borderRadius: 10, background: 'rgba(255,255,255,0.05)', border: '1px solid rgba(255,255,255,0.14)', color: '#fff' }}
      />
      <input
        value={form.propertyType}
        onChange={(e) => setForm({ ...form, propertyType: e.target.value })}
        placeholder={isAr ? 'نوع الوحدة' : 'Property Type'}
        style={{ padding: '10px 12px', borderRadius: 10, background: 'rgba(255,255,255,0.05)', border: '1px solid rgba(255,255,255,0.14)', color: '#fff' }}
      />
      <input
        value={form.budget}
        onChange={(e) => setForm({ ...form, budget: e.target.value })}
        placeholder={isAr ? 'الميزانية التقريبية (EGP)' : 'Target Budget (EGP)'}
        style={{ padding: '10px 12px', borderRadius: 10, background: 'rgba(255,255,255,0.05)', border: '1px solid rgba(255,255,255,0.14)', color: '#fff' }}
      />
      <textarea
        rows={3}
        value={form.notes}
        onChange={(e) => setForm({ ...form, notes: e.target.value })}
        placeholder={isAr ? 'متطلبات إضافية (المساحة، التشطيب، الاستلام)...' : 'Additional requirements (area, finishing, handover)...'}
        style={{ gridColumn: '1 / -1', padding: '10px 12px', borderRadius: 10, background: 'rgba(255,255,255,0.05)', border: '1px solid rgba(255,255,255,0.14)', color: '#fff' }}
      />

      <div style={{ gridColumn: '1 / -1' }}>
        <button
          type="submit"
          disabled={submitting}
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
          <Send className="w-4 h-4" />
          <span>{submitting ? (isAr ? 'جاري الإرسال…' : 'Sending…') : (isAr ? 'إرسال الطلب' : 'Submit Inquiry')}</span>
        </button>
      </div>
    </form>
  );
}
