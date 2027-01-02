'use client';

/**
 * /upload-photos?code=XXX — the page our photo request links to.
 *
 * The owner is not a portal user and never will be. He got a WhatsApp message
 * saying "unit X still has no photos, send them here", and this is where that
 * link lands. So: his identity strip, Arabic first, one drop area, one button,
 * and an honest state for every step — nothing chosen, uploading with real
 * progress, done with the count the server actually stored, or failed with the
 * reason and a retry. The old version was a bare file input and an English
 * "Choose Files" button on an Arabic page; it read as a debug form.
 *
 * It posts to /api/public/photo-upload, which attaches the files to that one
 * unit row and never publishes it.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';

type Phase = 'choosing' | 'uploading' | 'done' | 'error';

const MAX_FILES = 12;
const MAX_BYTES = 10 * 1024 * 1024;
const ALLOWED = ['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif'];

/**
 * Photo shrink before upload (2026-12-28).
 *
 * Every photo the owner sends is stored and then served to visitors from the
 * Supabase Storage bucket, and on the Free plan there is no CDN in front of that
 * bucket — every byte served is egress against a 5 GB monthly allowance. A phone
 * photo arrives at 3-8 MB and 4000px wide; a listing card draws it at about
 * 400px. Shrinking here, in the browser, is the only place the original bytes
 * can be dropped for free: by the time the file reaches the server the upload
 * has already cost him mobile data, and by the time it reaches a visitor it
 * costs egress.
 *
 * 1600px on the long edge at WebP q0.8 measured 42% of the original bytes on
 * the live listing photos (529 KB -> 221 KB for the five the properties page
 * draws). Images already inside the limit and under 400 KB are passed through
 * untouched, and any failure falls back to the original file: a photo that will
 * not shrink is still a photo the owner needs to send.
 */
const MAX_EDGE = 1600;
const PASSTHROUGH_BYTES = 400 * 1024;

async function shrinkForWeb(file: File): Promise<File> {
  if (typeof document === 'undefined' || !file.type.startsWith('image/')) return file;
  if (file.type === 'image/heic' || file.type === 'image/heif') return file; // canvas cannot decode HEIC
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, MAX_EDGE / Math.max(bitmap.width, bitmap.height));
    if (scale === 1 && file.size <= PASSTHROUGH_BYTES) return file;
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return file;
    ctx.drawImage(bitmap, 0, 0, width, height);
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, 'image/webp', 0.8),
    );
    if (!blob || blob.size >= file.size) return file;
    return new File([blob], `${file.name.replace(/\.[^.]+$/, '') || 'photo'}.webp`, {
      type: 'image/webp',
    });
  } catch {
    return file;
  }
}

/** Server messages are English; the owner reads Arabic. Map the ones he can act on. */
function arabicReason(status: number, serverError: string): string {
  if (status === 404) return 'كود الوحدة مش موجود. افتح اللينك اللي وصلك على الواتساب زي ما هو.';
  if (status === 413) return 'في صورة أكبر من 10 ميجا. صغّرها أو ابعتها على الواتساب.';
  if (status === 415) return 'في ملف مش صورة. المسموح JPG أو PNG أو WebP.';
  if (status === 429) return 'محاولات كتير في وقت قصير. استنى دقيقة وجرّب تاني.';
  if (status === 400) return serverError || 'الطلب ناقص. جرّب تختار الصور تاني.';
  return 'الرفع مكملش. جرّب تاني، ولو فضل مش شغال ابعتها على الواتساب.';
}

export default function UploadForm() {
  const params = useSearchParams();
  const code = (params.get('code') ?? '').trim();

  const [phase, setPhase] = useState<Phase>('choosing');
  const [files, setFiles] = useState<File[]>([]);
  const [progress, setProgress] = useState(0);
  const [message, setMessage] = useState('');
  const [stored, setStored] = useState(0);
  const [added, setAdded] = useState(0);
  const [specNote, setSpecNote] = useState('');
  const [dragging, setDragging] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const previews = useMemo(
    () => files.map((file) => ({ name: file.name, url: URL.createObjectURL(file) })),
    [files],
  );
  useEffect(() => () => previews.forEach((p) => URL.revokeObjectURL(p.url)), [previews]);

  const totalBytes = files.reduce((n, f) => n + f.size, 0);

  const accept = useCallback((incoming: FileList | null) => {
    if (!incoming || incoming.length === 0) return;
    const picked = Array.from(incoming);
    const rejected = picked.filter((f) => !ALLOWED.includes(f.type) || f.size > MAX_BYTES);
    const good = picked.filter((f) => ALLOWED.includes(f.type) && f.size <= MAX_BYTES);
    if (good.length === 0) {
      setPhase('error');
      setMessage('الملفات دي مش صور مقبولة. المسموح JPG أو PNG أو WebP، وأقل من 10 ميجا للصورة.');
      return;
    }
    const merged = [...files, ...good].slice(0, MAX_FILES);
    setFiles(merged);
    setPhase('choosing');
    setMessage(
      rejected.length > 0
        ? `اتخطّينا ${rejected.length} ملف (مش صورة أو أكبر من 10 ميجا). الباقي ${merged.length} صورة جاهزة للرفع.`
        : '',
    );
  }, [files]);

  const upload = useCallback(async () => {
    if (!code || files.length === 0) return;
    setPhase('uploading');
    setProgress(0);
    setMessage('');

    // Shrink first, then send: the bytes that never leave the phone are the
    // cheapest bytes we will ever not pay for.
    const prepared = await Promise.all(files.map(shrinkForWeb));

    const body = new FormData();
    body.set('code', code);
    prepared.forEach((file) => body.append('file', file));

    // XHR, not fetch: the owner is on a phone on mobile data and needs to see
    // the upload moving, not a spinner that could be a dead page.
    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/public/photo-upload');
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) setProgress(Math.round((event.loaded / event.total) * 100));
    };
    xhr.onload = () => {
      let json: { ok?: boolean; added?: number; photos?: number; error?: string; missing_message_ar?: string } = {};
      try {
        json = JSON.parse(xhr.responseText || '{}');
      } catch {
        json = {};
      }
      if (xhr.status >= 200 && xhr.status < 300 && json.ok !== false) {
        setAdded(Number(json.added ?? 0));
        setStored(Number(json.photos ?? 0));
        // What the unit still needs before it can publish, in Arabic, from the
        // server (2026-12-28 intake rule). Never invented here.
        setSpecNote(String(json.missing_message_ar ?? ''));
        setPhase('done');
        return;
      }
      setPhase('error');
      setMessage(arabicReason(xhr.status, String(json.error ?? '')));
    };
    xhr.onerror = () => {
      setPhase('error');
      setMessage('الشبكة قطعت والصور مكملتش. جرّب تاني والصور لسه مختارة.');
    };
    xhr.send(body);
  }, [code, files]);

  const reset = useCallback(() => {
    setFiles([]);
    setProgress(0);
    setMessage('');
    setPhase('choosing');
    if (inputRef.current) inputRef.current.value = '';
  }, []);

  return (
    <div dir="rtl" lang="ar" className="up-page">
      {/* Brand strip — this page is opened straight from a WhatsApp link, so it
          carries the mark and the wordmark instead of the full site chrome. */}
      <header className="up-brandbar">
        <div className="wrap up-brandbar-in">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/assets/logo-mark.png" alt="سيرّا إستيتس" />
          <div>
            <strong>سيرّا إستيتس</strong>
            <span>القاهرة الجديدة</span>
          </div>
        </div>
      </header>

      <section className="up-hero">
        <div className="wrap">
          <h1>ارفع صور وحدتك</h1>
          <p className="sub">
            صور نظيفة للوحدة على الطول والعرض وفي النور بتفرق في سرعة البيع أو الإيجار.
            ارفعهم هنا في دقيقة، من غير حساب ومن غير تسجيل.
          </p>
        </div>
      </section>

      <div className="wrap">
        {!code ? (
          <div className="up-card up-invalid" role="alert">
            <div className="up-state-icon" aria-hidden>!</div>
            <h2>اللينك ناقص كود الوحدة</h2>
            <p>افتح اللينك اللي وصلك على الواتساب زي ما هو، من غير ما تختصر منه حاجة.</p>
          </div>
        ) : phase === 'done' ? (
          <div className="up-card up-done" role="status">
            <div className="up-state-icon" aria-hidden>✓</div>
            <h2>{added > 0 ? `وصلت ${added} صورة` : 'الصور دي كانت مرفوعة بالفعل'}</h2>
            <p>
              الوحدة <b className="up-code">{code}</b> بقى فيها <b>{stored}</b> صورة.
              هنراجعها وتظهر على الموقع خلال يوم عمل.
            </p>
            {specNote && (
              <p className="up-note" role="status" style={{ marginTop: 12 }}>
                {specNote}
              </p>
            )}
            <button type="button" className="up-btn up-btn-ghost" onClick={reset}>
              ارفع صور تانية
            </button>
          </div>
        ) : (
          <div className="up-card">
            <div className="up-meta">
              كود الوحدة <b className="up-code">{code}</b>
            </div>

            {phase === 'error' && message ? (
              <div className="up-alert" role="alert">{message}</div>
            ) : message ? (
              <div className="up-note" role="status">{message}</div>
            ) : null}

            {files.length === 0 ? (
              <button
                type="button"
                className={`up-drop${dragging ? ' is-drag' : ''}`}
                onClick={() => inputRef.current?.click()}
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragging(true);
                }}
                onDragLeave={() => setDragging(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragging(false);
                  accept(e.dataTransfer.files);
                }}
                disabled={phase === 'uploading'}
              >
                <span className="up-drop-icon" aria-hidden>↑</span>
                <span className="up-drop-title">اسحب الصور هنا أو اضغط للاختيار</span>
                <span className="up-drop-hint">
                  JPG أو PNG أو WebP · حتى {MAX_FILES} صور · 10 ميجا للصورة
                </span>
              </button>
            ) : (
              <>
                <ul className="up-thumbs" aria-label="الصور المختارة">
                  {previews.map((preview) => (
                    <li key={preview.url}>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={preview.url} alt={preview.name} />
                    </li>
                  ))}
                  {phase !== 'uploading' && files.length < MAX_FILES ? (
                    <li className="up-thumb-add">
                      <button type="button" onClick={() => inputRef.current?.click()}>
                        + صورة
                      </button>
                    </li>
                  ) : null}
                </ul>

                <div className="up-count">
                  {files.length} صورة · {(totalBytes / (1024 * 1024)).toFixed(1)} ميجا
                </div>

                {phase === 'uploading' ? (
                  <div className="up-progress" role="status" aria-live="polite">
                    <div className="up-progress-bar">
                      <span style={{ width: `${progress}%` }} />
                    </div>
                    <div className="up-progress-label">
                      جاري الرفع… {progress}%
                    </div>
                  </div>
                ) : (
                  <div className="up-actions">
                    <button type="button" className="up-btn" onClick={upload}>
                      ارفع {files.length} صورة
                    </button>
                    <button type="button" className="up-btn up-btn-ghost" onClick={reset}>
                      اختار من الأول
                    </button>
                  </div>
                )}
              </>
            )}

            <input
              ref={inputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp,image/heic,image/heif"
              multiple
              hidden
              onChange={(e) => accept(e.target.files)}
            />
          </div>
        )}

        <p className="up-help">
          عندك مشكلة في الرفع؟ ابعت الصور على نفس رقم الواتساب اللي وصلك منه الطلب.
        </p>
      </div>

      <footer className="up-footer">
        <div className="wrap">
          <span>سيرّا إستيتس</span>
          <span>الصور بتتضاف للوحدة، والنشر بيتم بعد مراجعة الفريق.</span>
        </div>
      </footer>
    </div>
  );
}
