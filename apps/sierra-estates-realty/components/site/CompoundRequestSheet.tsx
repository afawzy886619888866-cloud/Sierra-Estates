'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';

/**
 * THE SHEET SURFACE (owner decision 2026-12-18 4:33pm)
 *
 * The photo interface shows only units that have photos. Everything else is
 * presented as a sheet read from the database, and it is not a dead end: every
 * row carries three ways to ask for what is missing.
 *
 *   request the photos          -> /api/inventory/request-photos (WhatsApp job
 *                                  to the owner/broker, 24h cooldown, no PII back)
 *   request an appointment      -> /api/viewing-requests (writes a lead, a
 *                                  viewing and a followup)
 *   request contact with the    -> /api/inquiries (writes an inquiry and a lead
 *   person responsible             with the unit reference attached)
 *
 * Nothing here invents a destination: those three routes already existed and
 * already land in the CRM he watches. This component is the set of buttons.
 */

type Action = 'photos' | 'appointment' | 'contact';

interface SheetUnit {
  code: string;
  title: string;
  compound: string;
  zone: string;
  type: string;
  dealType: string;
  price: number | null;
  currency: string | null;
  area: number | null;
  beds: number | null;
  baths: number | null;
  finishing: string;
  photos: number;
  status: string;
  updatedAt: string;
  missing: string[];
  /** The 100-point evaluation, read-only. null means it cannot be evaluated and
   *  the cell says so in words rather than showing a zero. */
  score: number | null;
  scoreFlags: string[];
  /** Fewer than five priced rows behind the compound median: shown in the cell. */
  thinSample: boolean;
  actions: Record<Action, string>;
}

interface SheetPayload {
  compound: string;
  rows: number;
  complete: boolean;
  withPhotos: number;
  units: SheetUnit[];
}

const T = {
  ar: {
    loading: 'جاري تحميل الوحدات…',
    failed: 'مش قادر أقرا وحدات الكومباوند دلوقتي.',
    empty: 'مفيش وحدات منشورة للكومباوند ده دلوقتي.',
    rows: 'وحدة',
    withPhotos: 'بصور',
    missing: 'الناقص',
    code: 'الكود',
    type: 'النوع',
    deal: 'نوع العرض',
    price: 'السعر',
    area: 'المساحة',
    beds: 'غرف',
    photos: 'صور',
    score: 'التقييم',
    noScore: 'بدون تقييم',
    thinSample: 'عيّنة صغيرة',
    actions: 'اطلب',
    photosAction: 'اطلب الصور',
    appointmentAction: 'اطلب معاينة',
    contactAction: 'اطلب التواصل',
    name: 'الاسم',
    phone: 'الموبايل',
    date: 'تاريخ المعاينة',
    notes: 'ملاحظات (اختياري)',
    send: 'ابعت',
    cancel: 'إلغاء',
    sending: 'جاري الإرسال…',
    done: 'تم. طلبك وصل وهيتابع معاك حد من الفريق.',
    notConfigured: 'الطلب مش متاح دلوقتي. كلمنا على الرقم اللي تحت.',
    required: 'الاسم والموبايل مطلوبين.',
    note: 'دي وحدات الكومباوند من الداتابيز. اللي معندوش صور مش بيظهر في الواجهة، وبيتعرض هنا، وتقدر تطلب صوره أو معاينة أو تواصل مع المسؤول.',
  },
  en: {
    loading: 'Loading the compound…',
    failed: 'Could not read this compound right now.',
    empty: 'No published units for this compound right now.',
    rows: 'units',
    withPhotos: 'with photos',
    missing: 'Missing',
    code: 'Code',
    type: 'Type',
    deal: 'Deal',
    price: 'Price',
    area: 'Area',
    beds: 'Beds',
    photos: 'Photos',
    score: 'Score',
    noScore: 'no score',
    thinSample: 'thin sample',
    actions: 'Ask',
    photosAction: 'Request photos',
    appointmentAction: 'Request viewing',
    contactAction: 'Request contact',
    name: 'Name',
    phone: 'Phone',
    date: 'Viewing date',
    notes: 'Notes (optional)',
    send: 'Send',
    cancel: 'Cancel',
    sending: 'Sending…',
    done: 'Sent. Someone from the team will follow up.',
    notConfigured: 'This request cannot be sent right now. Call the number below.',
    required: 'Name and phone are required.',
    note: 'These are the compound units from the database. Units without photos are not shown in the interface; they appear here, and you can ask for their photos, a viewing, or contact with the person responsible.',
  },
} as const;

const money = (v: number | null, currency: string | null, isAr: boolean): string => {
  if (v === null || !Number.isFinite(v) || v <= 0) return isAr ? 'سعر عند الطلب' : 'Price on request';
  const n = new Intl.NumberFormat(isAr ? 'ar-EG' : 'en-GB', { maximumFractionDigits: 0 }).format(v);
  return currency ? `${currency} ${n}` : n;
};

export default function CompoundRequestSheet({
  compoundName,
  isAr = false,
}: {
  compoundName: string;
  isAr?: boolean;
}) {
  const t = isAr ? T.ar : T.en;
  const [data, setData] = useState<SheetPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<{ unit: SheetUnit; action: Action } | null>(null);
  const [form, setForm] = useState({ name: '', phone: '', date: '', notes: '' });
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/inventory/sheets/compound?name=${encodeURIComponent(compoundName)}&format=json`,
        { cache: 'no-store' },
      );
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.units) {
        setError(json?.detail || t.failed);
        setData(null);
      } else {
        setData(json as SheetPayload);
      }
    } catch {
      setError(t.failed);
      setData(null);
    } finally {
      setLoading(false);
    }
  }, [compoundName, t.failed]);

  useEffect(() => {
    void load();
  }, [load]);

  const start = (unit: SheetUnit, action: Action) => {
    setOpen({ unit, action });
    setSent(null);
    setForm({ name: '', phone: '', date: '', notes: '' });
  };

  const submit = async () => {
    if (!open) return;
    if (form.name.trim().length < 2 || form.phone.trim().length < 7) {
      setError(t.required);
      return;
    }
    setSending(true);
    setError(null);
    const { unit, action } = open;
    try {
      let res: Response;
      if (action === 'photos') {
        res = await fetch('/api/inventory/request-photos', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ unitCode: unit.code, requesterName: form.name.trim() }),
        });
      } else if (action === 'appointment') {
        res = await fetch('/api/viewing-requests', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            propertyCode: unit.code,
            visitorName: form.name.trim(),
            visitorPhone: form.phone.trim(),
            preferredDate: form.date || new Date(Date.now() + 86_400_000).toISOString().slice(0, 10),
            message: form.notes.trim() || undefined,
          }),
        });
      } else {
        res = await fetch('/api/inquiries', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            mode: unit.dealType === 'rent' ? 'rent' : 'sale',
            name: form.name.trim(),
            phone: form.phone.trim(),
            notes: `${form.notes.trim()}${form.notes.trim() ? ' · ' : ''}unit ${unit.code} (${unit.compound})`.trim(),
            compounds: unit.compound || undefined,
          }),
        });
      }
      if (!res.ok) {
        // Honest failure: the route says why, or we say we do not know.
        const body = await res.json().catch(() => null);
        setError(body?.error || body?.detail || t.notConfigured);
        return;
      }
      setSent(t.done);
      setOpen(null);
    } catch {
      setError(t.notConfigured);
    } finally {
      setSending(false);
    }
  };

  const rows = useMemo(() => data?.units ?? [], [data]);

  if (loading) return <div style={{ padding: 18, color: '#e9c176', fontSize: 14 }}>{t.loading}</div>;
  if (error && !data) return <div style={{ padding: 18, color: '#f5a3a3', fontSize: 14 }}>{error}</div>;
  if (!data || rows.length === 0) return <div style={{ padding: 18, color: '#cbd5e1', fontSize: 14 }}>{t.empty}</div>;

  const cell: React.CSSProperties = { padding: '7px 9px', fontSize: 12, borderBottom: '1px solid rgba(255,255,255,0.07)', whiteSpace: 'nowrap' };
  const btn = (bg: string): React.CSSProperties => ({
    padding: '4px 9px',
    fontSize: 11,
    fontWeight: 700,
    borderRadius: 7,
    border: `1px solid ${bg}`,
    background: 'transparent',
    color: bg,
    cursor: 'pointer',
  });

  return (
    <div>
      <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', alignItems: 'baseline', padding: '4px 2px 10px' }}>
        <strong style={{ color: '#e9c176', fontSize: 13 }}>{data.compound}</strong>
        <span style={{ color: '#cbd5e1', fontSize: 12 }}>
          {data.rows} {t.rows} · {data.withPhotos} {t.withPhotos}
        </span>
        <span style={{ color: '#94a3b8', fontSize: 11, maxWidth: 620 }}>{t.note}</span>
      </div>

      {sent && <div style={{ margin: '0 0 10px', padding: '8px 10px', borderRadius: 8, background: 'rgba(16,185,129,0.15)', color: '#6ee7b7', fontSize: 12 }}>{sent}</div>}
      {error && <div style={{ margin: '0 0 10px', padding: '8px 10px', borderRadius: 8, background: 'rgba(244,63,94,0.15)', color: '#fda4af', fontSize: 12 }}>{error}</div>}

      <div style={{ maxHeight: '56vh', overflow: 'auto', border: '1px solid rgba(255,255,255,0.08)', borderRadius: 10 }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', color: '#e2e8f0' }}>
          <thead>
            <tr style={{ background: 'rgba(255,255,255,0.04)', textAlign: isAr ? 'right' : 'left' }}>
              {[t.code, t.type, t.deal, t.price, t.area, t.beds, t.photos, t.score, t.missing, t.actions].map((h) => (
                <th key={h} style={{ ...cell, color: '#94a3b8', fontWeight: 700, position: 'sticky', top: 0, background: '#0b1626' }}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((u) => (
              <tr key={u.code}>
                <td style={{ ...cell, color: '#e9c176', fontWeight: 700 }}>{u.code}</td>
                <td style={cell}>{u.type || '—'}</td>
                <td style={cell}>{u.dealType || '—'}</td>
                <td style={cell}>{money(u.price, u.currency, isAr)}</td>
                <td style={cell}>{u.area ? `${u.area} m²` : '—'}</td>
                <td style={cell}>{u.beds ?? '—'}</td>
                <td style={cell}>{u.photos}</td>
                <td style={cell}>
                  {u.score === null || u.score === undefined ? (
                    <span style={{ color: '#94a3b8' }}>{t.noScore}</span>
                  ) : (
                    <span>
                      {u.score}
                      {u.thinSample && (
                        <span title={t.thinSample} style={{ marginInlineStart: 5, color: '#fbbf24', fontWeight: 700 }}>
                          ≈
                        </span>
                      )}
                    </span>
                  )}
                </td>
                <td style={{ ...cell, color: u.missing.length ? '#fca5a5' : '#6ee7b7' }}>
                  {u.missing.length ? u.missing.join(', ') : '✓'}
                </td>
                <td style={{ ...cell, whiteSpace: 'normal' }}>
                  <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
                    <button type="button" style={btn('#e9c176')} onClick={() => start(u, 'photos')}>{t.photosAction}</button>
                    <button type="button" style={btn('#7dd3fc')} onClick={() => start(u, 'appointment')}>{t.appointmentAction}</button>
                    <button type="button" style={btn('#a7f3d0')} onClick={() => start(u, 'contact')}>{t.contactAction}</button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {open && (
        <div style={{ marginTop: 12, padding: 12, borderRadius: 10, border: '1px solid rgba(233,193,118,0.35)', background: 'rgba(6,17,34,0.95)' }}>
          <div style={{ fontSize: 12, color: '#e9c176', fontWeight: 700, marginBottom: 8 }}>
            {open.action === 'photos' ? t.photosAction : open.action === 'appointment' ? t.appointmentAction : t.contactAction} · {open.unit.code}
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <input placeholder={t.name} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })}
              style={{ padding: '7px 9px', borderRadius: 8, border: '1px solid rgba(255,255,255,0.15)', background: '#0b1626', color: '#e2e8f0', fontSize: 12 }} />
            <input placeholder={t.phone} value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })}
              style={{ padding: '7px 9px', borderRadius: 8, border: '1px solid rgba(255,255,255,0.15)', background: '#0b1626', color: '#e2e8f0', fontSize: 12 }} />
            {open.action === 'appointment' && (
              <input type="date" value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })}
                style={{ padding: '7px 9px', borderRadius: 8, border: '1px solid rgba(255,255,255,0.15)', background: '#0b1626', color: '#e2e8f0', fontSize: 12 }} />
            )}
            <input placeholder={t.notes} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })}
              style={{ padding: '7px 9px', borderRadius: 8, border: '1px solid rgba(255,255,255,0.15)', background: '#0b1626', color: '#e2e8f0', fontSize: 12, flex: 1, minWidth: 180 }} />
            <button type="button" onClick={() => void submit()} disabled={sending}
              style={{ padding: '7px 14px', borderRadius: 8, border: '1px solid #e9c176', background: '#e9c176', color: '#0b1626', fontWeight: 800, fontSize: 12, cursor: sending ? 'default' : 'pointer' }}>
              {sending ? t.sending : t.send}
            </button>
            <button type="button" onClick={() => setOpen(null)}
              style={{ padding: '7px 12px', borderRadius: 8, border: '1px solid rgba(255,255,255,0.2)', background: 'transparent', color: '#cbd5e1', fontSize: 12, cursor: 'pointer' }}>
              {t.cancel}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
