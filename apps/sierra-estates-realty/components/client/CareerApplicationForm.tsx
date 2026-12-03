'use client';

import React, { useState } from 'react';
import { Send, CheckCircle2 } from 'lucide-react';

export interface CareerApplicationFormProps {
  isAr?: boolean;
  defaultRole?: string;
}

export default function CareerApplicationForm({
  isAr = false,
  defaultRole = 'Senior Property Advisor',
}: CareerApplicationFormProps) {
  const [form, setForm] = useState({
    fullName: '',
    phone: '',
    email: '',
    role: defaultRole,
    yearsExp: '2',
    linkedinUrl: '',
    pitch: '',
  });
  const [submitting, setSubmitting] = useState(false);
  const [status, setStatus] = useState<{ ok: boolean; msg: string } | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.fullName.trim() || !form.phone.trim()) {
      setStatus({
        ok: false,
        msg: isAr ? 'يرجى إدخال الاسم ورقم الهاتف.' : 'Please enter your full name and phone number.',
      });
      return;
    }
    setSubmitting(true);
    setStatus(null);
    try {
      const res = await fetch('/api/careers/apply', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(form),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setStatus({
          ok: true,
          msg: isAr
            ? 'تم استلام طلبك بنجاح! سيتواصل معك فريق الموارد البشرية قريباً.'
            : 'Application received! Our talent desk will follow up shortly.',
        });
      } else {
        setStatus({ ok: false, msg: data.error || 'Submission failed' });
      }
    } catch (err) {
      setStatus({ ok: false, msg: err instanceof Error ? err.message : 'Network error' });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      {status && (
        <div
          style={{
            padding: '12px 14px',
            borderRadius: 12,
            background: status.ok ? 'rgba(16,185,129,0.14)' : 'rgba(239,68,68,0.14)',
            border: `1px solid ${status.ok ? 'rgba(16,185,129,0.4)' : 'rgba(239,68,68,0.4)'}`,
            color: status.ok ? '#10b981' : '#ef4444',
            fontSize: 13,
            display: 'flex',
            alignItems: 'center',
            gap: 8,
          }}
        >
          <CheckCircle2 className="w-4 h-4" />
          <span>{status.msg}</span>
        </div>
      )}

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12 }}>
        <input
          value={form.fullName}
          onChange={(e) => setForm({ ...form, fullName: e.target.value })}
          placeholder={isAr ? 'الاسم الكامل *' : 'Full Name *'}
          required
        />
        <input
          value={form.phone}
          onChange={(e) => setForm({ ...form, phone: e.target.value })}
          placeholder={isAr ? 'رقم الهاتف / واتساب *' : 'Phone / WhatsApp *'}
          required
        />
        <input
          type="email"
          value={form.email}
          onChange={(e) => setForm({ ...form, email: e.target.value })}
          placeholder={isAr ? 'البريد الإلكتروني' : 'Email Address'}
        />
        <input
          value={form.role}
          onChange={(e) => setForm({ ...form, role: e.target.value })}
          placeholder={isAr ? 'الوظيفة المطلوبة' : 'Target Role'}
        />
        <input
          type="number"
          value={form.yearsExp}
          onChange={(e) => setForm({ ...form, yearsExp: e.target.value })}
          placeholder={isAr ? 'سنوات الخبرة' : 'Years of Experience'}
        />
        <input
          value={form.linkedinUrl}
          onChange={(e) => setForm({ ...form, linkedinUrl: e.target.value })}
          placeholder={isAr ? 'رابط LinkedIn / السيرة الذاتية' : 'LinkedIn / Portfolio URL'}
        />
      </div>

      <textarea
        rows={3}
        value={form.pitch}
        onChange={(e) => setForm({ ...form, pitch: e.target.value })}
        placeholder={isAr ? 'نبذة مختصرة عن خبرتك في سوق القاهرة الجديدة...' : 'Brief summary of your New Cairo brokerage or operations background...'}
      />

      <div>
        <button type="submit" disabled={submitting} className="btn btn-navy">
          <Send className="i" />
          <span>{submitting ? (isAr ? 'جاري الإرسال…' : 'Submitting…') : (isAr ? 'إرسال الطلب' : 'Submit Application')}</span>
        </button>
      </div>
    </form>
  );
}
