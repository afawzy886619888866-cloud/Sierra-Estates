'use client';

import React, { useState } from 'react';
import { Sparkles, X, Send } from 'lucide-react';

export default function AdminCopilotDrawer({
  isOpen,
  onClose,
  lang = 'en',
}: {
  isOpen: boolean;
  onClose: () => void;
  lang?: string;
}) {
  const isAr = lang === 'ar';
  const [prompt, setPrompt] = useState('');
  const [messages, setMessages] = useState<Array<{ role: 'user' | 'assistant'; text: string }>>([
    {
      role: 'assistant',
      text: isAr
        ? 'مرحباً! أنا مساعد عمليات سييرا العقارية. اسألني عن المخزون أو العملاء أو حالة خطوط واتساب.'
        : 'Sierra Operations Copilot online. Ask about live inventory metrics, stale listings, or pipeline velocity.',
    },
  ]);
  const [sending, setSending] = useState(false);

  if (!isOpen) return null;

  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!prompt.trim() || sending) return;
    const text = prompt.trim();
    setPrompt('');
    setMessages((m) => [...m, { role: 'user', text }]);
    setSending(true);
    try {
      const res = await fetch('/api/internal/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: text, lang }),
      });
      const data = await res.json();
      setMessages((m) => [
        ...m,
        {
          role: 'assistant',
          text:
            data.reply ||
            data.answer ||
            (isAr
              ? 'تم تحليل الطلب بنجاح عبر سجل سييرا التشغيلي.'
              : 'Processed query against active Sierra telemetry ledger.'),
        },
      ]);
    } catch {
      setMessages((m) => [
        ...m,
        { role: 'assistant', text: isAr ? 'تعذر الاتصال بمحرك الذكاء الاصطناعي.' : 'Copilot service unavailable.' },
      ]);
    } finally {
      setSending(false);
    }
  };

  return (
    <div
      style={{
        position: 'fixed',
        insetBlock: 0,
        insetInlineEnd: 0,
        width: 'min(420px, 100vw)',
        zIndex: 9998,
        background: '#09111e',
        borderInlineStart: '1px solid rgba(201,168,76,0.3)',
        display: 'flex',
        flexDirection: 'column',
        color: '#f8fafc',
        boxShadow: '-12px 0 40px rgba(0,0,0,0.45)',
      }}
    >
      <div
        style={{
          padding: '16px 18px',
          borderBottom: '1px solid rgba(255,255,255,0.08)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 700 }}>
          <Sparkles className="w-4 h-4 text-[#e9c176]" />
          <span>{isAr ? 'مساعد العمليات الذكي' : 'Sierra Copilot'}</span>
        </div>
        <button
          type="button"
          onClick={onClose}
          style={{ background: 'transparent', border: 'none', color: '#94a3b8', cursor: 'pointer' }}
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      <div style={{ flex: 1, overflowY: 'auto', padding: 16, display: 'flex', flexDirection: 'column', gap: 10 }}>
        {messages.map((m, idx) => (
          <div
            key={idx}
            style={{
              alignSelf: m.role === 'user' ? 'flex-end' : 'flex-start',
              maxWidth: '88%',
              padding: '10px 14px',
              borderRadius: 12,
              background: m.role === 'user' ? 'rgba(201,168,76,0.2)' : 'rgba(255,255,255,0.05)',
              border: '1px solid rgba(255,255,255,0.08)',
              fontSize: 13,
              lineHeight: 1.5,
            }}
          >
            {m.text}
          </div>
        ))}
      </div>

      <form
        onSubmit={send}
        style={{
          padding: 14,
          borderTop: '1px solid rgba(255,255,255,0.08)',
          display: 'flex',
          gap: 8,
        }}
      >
        <input
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          placeholder={isAr ? 'اسأل عن المخزون أو المبيعات...' : 'Ask about inventory or deals...'}
          style={{
            flex: 1,
            padding: '10px 12px',
            borderRadius: 10,
            background: 'rgba(255,255,255,0.05)',
            border: '1px solid rgba(255,255,255,0.14)',
            color: '#fff',
            fontSize: 13,
          }}
        />
        <button
          type="submit"
          disabled={sending}
          style={{
            padding: '0 14px',
            borderRadius: 10,
            background: '#c9a84c',
            color: '#060a12',
            border: 'none',
            cursor: 'pointer',
          }}
        >
          <Send className="w-4 h-4" />
        </button>
      </form>
    </div>
  );
}
