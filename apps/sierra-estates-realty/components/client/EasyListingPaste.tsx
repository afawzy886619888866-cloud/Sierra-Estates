'use client';

/**
 * EasyListingPaste — the simple intake: pick who you are, paste the unit post
 * (e.g. from WhatsApp), send. One screen, no steps. Posts to /api/easy-listing,
 * which parses it and stages it (never publishes). Language follows the site
 * switch (Arabic-first in Egypt, English-first elsewhere, manual switch wins).
 */
import React, { useState } from 'react';
import { useSite } from '@/lib/site/SiteContext';
import {
  buildEasyListingRequest,
  DESTINATION_LABEL,
  type PasteRole,
} from '@/lib/site/easy-listing-client';
import styles from './EasyListingPaste.module.css';

interface ApiOk {
  ok: true;
  internal_code: string;
  routing_destination: string;
  summary_ar?: string;
  parse_warnings?: string[];
  missing_specs?: string[];
  missing_message_ar?: string;
  persisted?: unknown;
}
interface ApiErr {
  ok: false;
  error?: string;
}

const ROLES: Array<{ id: PasteRole; ar: string; en: string }> = [
  { id: 'OWNER', ar: 'مالك', en: 'Owner' },
  { id: 'BROKER', ar: 'وسيط', en: 'Broker' },
  { id: 'AGENT', ar: 'موظف', en: 'Team member' },
];

export default function EasyListingPaste() {
  const { isAr } = useSite();
  const tx = (ar: string, en: string) => (isAr ? ar : en);

  const [role, setRole] = useState<PasteRole | ''>('');
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [details, setDetails] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ApiOk | null>(null);

  const FIELD_ERR = {
    role: tx('اختر صفتك أولاً', 'Choose who you are first'),
    name: tx('اكتب الاسم', 'Enter your name'),
    details: tx('الصق بيانات الوحدة (5 حروف على الأقل)', 'Paste the unit details (at least 5 characters)'),
  } as const;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setError(null);
    const built = buildEasyListingRequest({ role, name, phone, details });
    if ('error' in built) {
      setError(FIELD_ERR[built.error]);
      return;
    }
    setBusy(true);
    try {
      const res = await fetch('/api/easy-listing', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(built.body),
      });
      const data = (await res.json().catch(() => null)) as ApiOk | ApiErr | null;
      if (!res.ok || !data || data.ok !== true) {
        const msg = data && 'error' in data && data.error ? data.error : '';
        setError(msg || tx('تعذر الحفظ. جرّب مرة أخرى.', 'Could not save. Please try again.'));
        return;
      }
      setResult(data);
      setDetails('');
    } catch {
      setError(tx('مشكلة في الاتصال. جرّب مرة أخرى.', 'Connection problem. Please try again.'));
    } finally {
      setBusy(false);
    }
  }

  const dest = result ? DESTINATION_LABEL[result.routing_destination] : undefined;

  return (
    <main className={styles.page} dir={isAr ? 'rtl' : 'ltr'}>
      <div className={styles.card}>
        <h1 className={styles.title}>{tx('إضافة وحدة', 'Add a listing')}</h1>
        <p className={styles.sub}>
          {tx('الصق إعلان الوحدة كما هو من واتساب، وإحنا نرتبه.', 'Paste the unit post as-is from WhatsApp. We structure it.')}
        </p>

        {result ? (
          <div className={styles.success} role="status">
            <strong>{tx('تم الاستلام', 'Received')}</strong>
            <div className={styles.code}>{result.internal_code}</div>
            {dest && <div>{isAr ? dest.ar : dest.en}</div>}
            {result.summary_ar && isAr && <p className={styles.summary}>{result.summary_ar}</p>}
            {/* THE INTAKE RULE (2026-12-28): the unit is in, and it says what it
                still needs before it can publish. Shown in Arabic whatever the
                site language is set to — the people entering units read it. */}
            {result.missing_message_ar && (
              <p className={styles.warn} dir="rtl" role="status" style={{ fontWeight: 600 }}>
                {result.missing_message_ar}
              </p>
            )}
            {!!result.parse_warnings?.length && (
              <ul className={styles.warn}>
                {result.parse_warnings.map((w) => (
                  <li key={w}>{w}</li>
                ))}
              </ul>
            )}
            <button type="button" className={styles.primary} onClick={() => setResult(null)}>
              {tx('إضافة وحدة أخرى', 'Add another')}
            </button>
          </div>
        ) : (
          <form onSubmit={submit} noValidate>
            <div className={styles.roles} role="radiogroup" aria-label={tx('صفتك', 'You are')}>
              {ROLES.map((r) => (
                <button
                  key={r.id}
                  type="button"
                  role="radio"
                  aria-checked={role === r.id}
                  className={role === r.id ? styles.roleOn : styles.role}
                  onClick={() => setRole(r.id)}
                >
                  {isAr ? r.ar : r.en}
                </button>
              ))}
            </div>

            <div className={styles.row}>
              <label className={styles.field}>
                <span>{tx('الاسم', 'Name')}</span>
                <input value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" maxLength={120} />
              </label>
              <label className={styles.field}>
                <span>{tx('التليفون (اختياري)', 'Phone (optional)')}</span>
                <input
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  inputMode="tel"
                  autoComplete="tel"
                  dir="ltr"
                />
              </label>
            </div>

            <label className={styles.field}>
              <span>{tx('بيانات الوحدة', 'Unit details')}</span>
              <textarea
                value={details}
                onChange={(e) => setDetails(e.target.value)}
                rows={4}
                maxLength={4000}
                placeholder={tx(
                  'الكمبوند، النوع، الدور، المساحة، السعر…',
                  'Compound, type, floor, area, price…',
                )}
              />
            </label>
            <p className={styles.hint}>
              {tx('المساحة مطلوبة. وحدة واحدة في كل مرة.', 'Area is required. One unit at a time.')}
            </p>

            {error && (
              <p className={styles.error} role="alert">
                {error}
              </p>
            )}
            <button type="submit" className={styles.primary} disabled={busy}>
              {busy ? tx('جاري الإرسال…', 'Sending…') : tx('إرسال', 'Send')}
            </button>
          </form>
        )}
      </div>
    </main>
  );
}
