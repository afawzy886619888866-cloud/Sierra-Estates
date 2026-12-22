'use client';

import { useEffect, useState } from 'react';

/**
 * Small proof page for the Workers AI binding. Not linked in the nav.
 * Open /ai-check on the deployed Worker to see the free path answering.
 */
export default function AiCheckPage() {
  const [status, setStatus] = useState<{ binding: string; model: string; runtime: string } | null>(null);
  const [prompt, setPrompt] = useState('اكتب سطر واحد عن القاهرة الجديدة بالإنجليزي والعربي');
  const [reply, setReply] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    fetch('/api/ai/workers')
      .then((r) => r.json())
      .then(setStatus)
      .catch((e) => setError(String(e)));
  }, []);

  async function send() {
    setBusy(true);
    setError(null);
    setReply(null);
    try {
      const res = await fetch('/api/ai/workers', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ messages: [{ role: 'user', content: prompt }], maxTokens: 256 }),
      });
      const data = await res.json();
      if (!res.ok) setError(`${data.error || 'request failed'}${data.unavailable ? ' (binding unavailable)' : ''}`);
      else setReply(data.reply);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main
      dir="rtl"
      style={{
        minHeight: '100vh',
        background: '#f4f1ea',
        color: '#1b2f4b',
        fontFamily: "'IBM Plex Sans Arabic', Inter, system-ui, sans-serif",
        padding: '48px 20px',
      }}
    >
      <div style={{ maxWidth: 720, margin: '0 auto' }}>
        <p style={{ fontSize: 11, letterSpacing: '0.14em', color: '#b98a5e', margin: 0 }}>SIERRA ESTATES · WORKERS AI</p>
        <h1 style={{ fontFamily: "'Instrument Serif', Georgia, serif", fontSize: 34, margin: '6px 0 4px' }}>
          فحص الـ API المجاني
        </h1>
        <p style={{ color: '#5c6b7f', fontSize: 13, margin: 0 }}>
          {status ? `${status.model} · binding ${status.binding} · ${status.runtime}` : 'جارٍ الفحص…'}
        </p>

        <div style={{ display: 'flex', gap: 8, margin: '22px 0 14px' }}>
          <input
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            style={{
              flex: 1,
              padding: '12px 14px',
              borderRadius: 10,
              border: '1px solid #d8d2c4',
              background: '#fff',
              fontSize: 14,
              color: '#1b2f4b',
            }}
          />
          <button
            onClick={send}
            disabled={busy}
            style={{
              padding: '12px 20px',
              borderRadius: 999,
              border: 0,
              background: busy ? '#8d99a8' : '#1b2f4b',
              color: '#f4f1ea',
              fontSize: 13,
              fontWeight: 600,
              cursor: busy ? 'default' : 'pointer',
            }}
          >
            {busy ? '…' : 'اختبر'}
          </button>
        </div>

        {reply ? (
          <div style={{ background: '#fff', border: '1px solid #d8d2c4', borderRadius: 14, padding: 18, fontSize: 14, lineHeight: 1.8, whiteSpace: 'pre-wrap' }}>
            {reply}
          </div>
        ) : null}
        {error ? (
          <div style={{ background: '#fdf1ec', border: '1px solid #e5b9a6', color: '#8a3d22', borderRadius: 14, padding: 14, fontSize: 13 }}>
            {error}
          </div>
        ) : null}
      </div>
    </main>
  );
}
