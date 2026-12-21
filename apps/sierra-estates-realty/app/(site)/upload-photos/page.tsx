'use client';

import React, { useMemo, useState } from 'react';

/**
 * /upload-photos?code=XXX — the page our photo request links to.
 *
 * The owner is not a portal user and never will be: one code, one file picker,
 * one button. It posts to /api/public/photo-upload, which attaches the files to
 * that unit. Before this page existed the link in the WhatsApp request 404'd.
 */
export default function UploadPhotosPage() {
  const code = useMemo(() => {
    if (typeof window === 'undefined') return '';
    return new URLSearchParams(window.location.search).get('code')?.trim() ?? '';
  }, []);
  const [files, setFiles] = useState<FileList | null>(null);
  const [state, setState] = useState<'idle' | 'sending' | 'done' | 'error'>('idle');
  const [message, setMessage] = useState('');

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!code || !files || files.length === 0) {
      setState('error');
      setMessage('اختار الصور الأول / Choose the photos first');
      return;
    }
    setState('sending');
    setMessage('');
    const body = new FormData();
    body.set('code', code);
    Array.from(files).forEach((file) => body.append('file', file));
    try {
      const res = await fetch('/api/public/photo-upload', { method: 'POST', body });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setState('error');
        setMessage(json?.error || 'حصلت مشكلة، جرّب تاني أو ابعتهم على الواتساب.');
        return;
      }
      setState('done');
      setMessage(`تم رفع ${json.added} صورة. الوحدة بقى فيها ${json.photos} صورة. شكراً!`);
    } catch {
      setState('error');
      setMessage('الشبكة قطعت، جرّب تاني.');
    }
  };

  return (
    <main style={{ maxWidth: 560, margin: '0 auto', padding: '48px 20px', fontFamily: 'system-ui, sans-serif' }}>
      <h1 style={{ fontSize: 26, marginBottom: 8 }}>ارفع صور وحدتك</h1>
      <p style={{ color: '#555', marginTop: 0 }}>
        Unit <strong>{code || '—'}</strong>. الصور بتتضاف للوحدة على طول، وبتظهر على الموقع بعد المراجعة.
      </p>
      <form onSubmit={submit} style={{ display: 'grid', gap: 16, marginTop: 24 }}>
        <input
          type="file"
          accept="image/*"
          multiple
          onChange={(e) => setFiles(e.target.files)}
          style={{ padding: 12, border: '1px solid #ccc', borderRadius: 8 }}
        />
        <button
          type="submit"
          disabled={state === 'sending'}
          style={{ padding: '12px 18px', borderRadius: 8, border: 0, background: '#0b1f33', color: '#fff', fontWeight: 700 }}
        >
          {state === 'sending' ? 'جاري الرفع…' : 'ارفع الصور'}
        </button>
      </form>
      {message && (
        <p style={{ marginTop: 16, color: state === 'error' ? '#b00020' : '#0a7d33', fontWeight: 600 }}>{message}</p>
      )}
      {!code && (
        <p style={{ marginTop: 16, color: '#b00020' }}>
          اللينك ناقص كود الوحدة. افتح اللينك اللي وصلك على الواتساب زي ما هو.
        </p>
      )}
    </main>
  );
}
