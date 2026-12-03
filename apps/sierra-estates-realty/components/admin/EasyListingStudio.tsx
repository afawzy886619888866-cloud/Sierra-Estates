'use client';

import React, { useState } from 'react';
import { Sparkles, CheckCircle2 } from 'lucide-react';

export default function EasyListingStudio({
  lang = 'en',
  onListingPublishedAction,
}: {
  lang?: string;
  onListingPublishedAction?: () => void;
}) {
  const _isAr = lang === 'ar';
  const [text, setText] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  const handlePublish = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!text.trim()) return;
    setSubmitting(true);
    setMsg(null);
    try {
      const res = await fetch('/api/ingest/whatsapp-group-chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text, source: 'admin_easy_studio' }),
      });
      const data = await res.json();
      setMsg(
        res.ok
          ? `Published & coded (${data.code || 'SE-AUTO'}).`
          : data.error || 'Publish failed',
      );
      if (res.ok) {
        setText('');
        onListingPublishedAction?.();
      }
    } catch {
      setMsg('Network error while publishing.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form
      onSubmit={handlePublish}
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
        <Sparkles className="w-4 h-4 text-[#e9c176]" />
        <span>Easy Listing Studio · WhatsApp-to-Unit Parser</span>
      </div>
      {msg && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12.5, color: '#34d399' }}>
          <CheckCircle2 className="w-4 h-4" />
          <span>{msg}</span>
        </div>
      )}
      <textarea
        rows={4}
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder="Paste raw WhatsApp broker/owner listing copy..."
        style={{
          padding: 12,
          borderRadius: 10,
          background: 'rgba(255,255,255,0.04)',
          border: '1px solid rgba(255,255,255,0.14)',
          color: '#fff',
          fontSize: 13,
        }}
      />
      <div>
        <button
          type="submit"
          disabled={submitting}
          style={{
            padding: '9px 16px',
            borderRadius: 10,
            background: '#c9a84c',
            color: '#060a12',
            border: 'none',
            fontWeight: 700,
            fontSize: 13,
            cursor: 'pointer',
          }}
        >
          {submitting ? 'Publishing…' : 'Parse & Publish Unit'}
        </button>
      </div>
    </form>
  );
}
