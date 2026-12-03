'use client';

import React, { useState } from 'react';
import { Send } from 'lucide-react';

export default function WhatsAppScheduledSender({ lang = 'en' }: { lang?: string }) {
  const isAr = lang === 'ar';
  const [phone, setPhone] = useState('');
  const [body, setBody] = useState('');
  const [status, setStatus] = useState<string | null>(null);
  const [sending, setSending] = useState(false);

  const enqueue = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!phone.trim() || !body.trim()) return;
    setSending(true);
    setStatus(null);
    try {
      const res = await fetch('/api/admin/whatsapp/schedule', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone, message: body }),
      });
      const data = await res.json();
      setStatus(
        res.ok
          ? isAr
            ? 'تمت جدولة الرسالة بنجاح.'
            : data.message || 'Message queued to outbox.'
          : data.error || 'Queue error',
      );
      if (res.ok) setBody('');
    } catch {
      setStatus(isAr ? 'تعذر الإرسال.' : 'Network error.');
    } finally {
      setSending(false);
    }
  };

  return (
    <form
      onSubmit={enqueue}
      style={{
        padding: 18,
        borderRadius: 14,
        background: 'rgba(15, 23, 42, 0.72)',
        border: '1px solid rgba(201,168,76,0.28)',
        color: '#f8fafc',
        display: 'flex',
        flexDirection: 'column',
        gap: 12,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 700, fontSize: 15 }}>
        <Send className="w-4 h-4 text-[#e9c176]" />
        <span>{isAr ? 'إرسال وجدولة رسائل واتساب' : 'WhatsApp Scheduled Dispatcher'}</span>
      </div>
      <input
        value={phone}
        onChange={(e) => setPhone(e.target.value)}
        placeholder={isAr ? 'رقم المستلم (+20 10...)' : 'Recipient Phone (+20 10...)'}
        style={{
          padding: '9px 12px',
          borderRadius: 10,
          background: 'rgba(255,255,255,0.05)',
          border: '1px solid rgba(255,255,255,0.14)',
          color: '#fff',
          fontSize: 13,
        }}
      />
      <textarea
        rows={3}
        value={body}
        onChange={(e) => setBody(e.target.value)}
        placeholder={isAr ? 'نص الرسالة...' : 'Message template or personalized outreach text...'}
        style={{
          padding: 12,
          borderRadius: 10,
          background: 'rgba(255,255,255,0.05)',
          border: '1px solid rgba(255,255,255,0.14)',
          color: '#fff',
          fontSize: 13,
        }}
      />
      <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
        <button
          type="submit"
          disabled={sending}
          style={{
            padding: '9px 16px',
            borderRadius: 10,
            background: '#25D366',
            color: '#fff',
            border: 'none',
            fontWeight: 700,
            fontSize: 13,
            cursor: 'pointer',
          }}
        >
          {sending ? (isAr ? 'جارٍ الإرسال…' : 'Queueing…') : (isAr ? 'جدولة الإرسال' : 'Queue Dispatch')}
        </button>
        {status && <span style={{ fontSize: 12.5, color: '#34d399' }}>{status}</span>}
      </div>
    </form>
  );
}
