'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  classifyQrResponse,
  pollDelayMs,
  statusLabel,
  type QrPayload,
  type QrStateKind,
} from '@/lib/whatsapp/qr-status';

/**
 * WHATSAPP QR — live pairing panel for the admin console.
 *
 * Replaces the iframe that pointed at `/whatsapp_qr.html`. That page showed a
 * committed static PNG under a "Live • Waiting for scan" badge and called
 * `/api/whatsapp/qr`, which answers `503 not_configured` in production, so the
 * admin tab displayed a QR that could never pair. This panel asks the route
 * that actually reports the truth (`/api/admin/whatsapp/qr?line=`), shows the
 * live code while the station hands one out, and says plainly when the station
 * or its tunnel is unreachable instead of falling back to a picture of a QR.
 *
 * Polling is deliberately client-side: the code rotates every ~20s and the
 * operator is looking at this screen while scanning.
 */

const LINES = [
  'line-1',
  'line-2',
  'line-3',
  'line-4',
  'line-5',
  'line-6',
  'line-7',
  'line-8',
];

export default function WhatsAppQrPanel({ lang = 'ar' }: { lang?: string }) {
  const isArabic = lang === 'ar';
  const [line, setLine] = useState(LINES[0]);
  const [payload, setPayload] = useState<QrPayload | null>(null);
  const [httpStatus, setHttpStatus] = useState(0);
  const [lastChecked, setLastChecked] = useState<Date | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const alive = useRef(true);

  const kind: QrStateKind = classifyQrResponse(payload, httpStatus);

  const load = useCallback(
    async (lineId: string, manual = false) => {
      if (manual) setRefreshing(true);
      let nextKind: QrStateKind = 'error';
      try {
        const res = await fetch(
          `/api/admin/whatsapp/qr?line=${encodeURIComponent(lineId)}&t=${Date.now()}`,
          { cache: 'no-store' },
        );
        const body = (await res.json().catch(() => null)) as QrPayload | null;
        if (!alive.current) return;
        setPayload(body);
        setHttpStatus(res.status);
        nextKind = classifyQrResponse(body, res.status);
      } catch {
        if (!alive.current) return;
        setPayload({ success: false, reachable: false, error: 'network' });
        setHttpStatus(0);
        nextKind = 'station_down';
      } finally {
        if (alive.current) {
          setLastChecked(new Date());
          if (manual) setRefreshing(false);
        }
      }
      // A background tab does not need the freshest possible QR; slow it down
      // so a forgotten tab is not a tight poll loop.
      const base = pollDelayMs(nextKind);
      const hidden = typeof document !== 'undefined' && document.hidden;
      const delay = hidden ? Math.max(base, 20000) : base;
      if (alive.current && delay > 0) {
        if (timer.current) clearTimeout(timer.current);
        timer.current = setTimeout(() => {
          void load(lineId);
        }, delay);
      }
    },
    [],
  );

  useEffect(() => {
    alive.current = true;
    void load(line);
    return () => {
      alive.current = false;
      if (timer.current) clearTimeout(timer.current);
    };
  }, [line, load]);

  const t = {
    line: isArabic ? 'الخط' : 'Line',
    lastCheck: isArabic ? 'آخر تحقق' : 'Last check',
    refresh: isArabic ? 'حدّث الآن' : 'Refresh now',
    openOnDesktop: isArabic
      ? 'افتح الصفحة على كمبيوتر، والموبايل اللي عليه واتساب في إيدك عشان تمسح الكود.'
      : 'Open this on a computer and scan with the phone that has WhatsApp.',
    steps: isArabic
      ? ['افتح واتساب على الموبايل', 'الإعدادات ← الأجهزة المرتبطة', 'اربط جهاز وامسح الكود']
      : ['Open WhatsApp on your phone', 'Settings → Linked devices', 'Link a device, then scan'],
    qrFresh: isArabic
      ? 'الكود بيتجدد كل 20 ثانية تقريبًا، والصفحة بتحدّثه لوحدها.'
      : 'The code rotates about every 20s; this page refreshes it automatically.',
    downTitle: isArabic ? 'محطة الواتساب مش موصولة' : 'The WhatsApp station is unreachable',
    downBody: isArabic
      ? 'مفيش كود دلوقتي، لأن محطة الواتساب مش واصلة للسيرفر (التونيل واقف). مش بنعرض كود قديم مكانه: الكود بيظهر هنا لوحده أول ما المحطة ترجع.'
      : 'There is no QR to show because the station is not reaching the server (its tunnel is down). No old code is shown in its place: the live one appears here by itself as soon as the station is back.',
    startingTitle: isArabic ? 'الخط بيبدأ' : 'The line is starting',
    startingBody: isArabic
      ? 'الاستيشن موصول، والكود هيظهر هنا في ثانية.'
      : 'The station is reachable; the code appears here in a moment.',
    connectedTitle: isArabic ? 'الخط متصل' : 'Line connected',
    connectedBody: isArabic
      ? 'مش محتاج كود. لو عايز تربط خط تاني، اختار الخط من فوق.'
      : 'No QR needed. Pick another line above to pair a different one.',
    keyTitle: isArabic ? 'الاستيشن رافض المفتاح' : 'The station rejected the key',
    keyBody: isArabic
      ? 'المحطة شغالة لكن مفتاح الـ API مش مطابق. لازم يتحدّث OPENWA_ADMIN_API_KEY في إعدادات الموقع.'
      : 'The station is up but the API key does not match. OPENWA_ADMIN_API_KEY needs updating in the site settings.',
    errorTitle: isArabic ? 'مش قادر أقرأ حالة الخط' : 'Could not read the line status',
    errorBody: isArabic
      ? 'الاستيشن رد بشكل غير متوقع. جرّب «حدّث الآن».'
      : 'The station answered unexpectedly. Try Refresh now.',
  };

  const card: React.CSSProperties = {
    background: 'var(--bg-e)',
    border: '1px solid var(--bd)',
    borderRadius: 16,
    padding: 20,
  };

  const chip = (bg: string, fg: string): React.CSSProperties => ({
    display: 'inline-flex',
    alignItems: 'center',
    gap: 6,
    padding: '4px 10px',
    borderRadius: 999,
    fontSize: 12,
    fontWeight: 700,
    background: bg,
    color: fg,
  });

  const chipTone: Record<QrStateKind, [string, string]> = {
    loading: ['rgba(148,163,184,0.16)', '#94a3b8'],
    qr: ['rgba(99,102,241,0.14)', '#4338ca'],
    starting: ['rgba(217,119,6,0.14)', '#b45309'],
    connected: ['rgba(16,185,129,0.14)', '#047857'],
    station_down: ['rgba(239,68,68,0.14)', '#b91c1c'],
    key_rejected: ['rgba(239,68,68,0.14)', '#b91c1c'],
    error: ['rgba(148,163,184,0.16)', '#475569'],
  };
  const [chipBg, chipFg] = chipTone[kind];

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        <label style={{ fontSize: 12, fontWeight: 700, color: 'var(--tx-m)' }} htmlFor="wa-qr-line">
          {t.line}
        </label>
        <select
          id="wa-qr-line"
          value={line}
          onChange={(e) => setLine(e.target.value)}
          style={{
            padding: '7px 10px',
            borderRadius: 10,
            border: '1px solid var(--bd)',
            background: 'var(--bg-e)',
            color: 'var(--tx)',
            fontSize: 13,
            fontWeight: 600,
          }}
        >
          {LINES.map((id) => (
            <option key={id} value={id}>
              {id}
            </option>
          ))}
        </select>
        <span style={chip(chipBg, chipFg)} data-qr-state={kind}>
          {kind === 'qr' ? '● ' : ''}
          {statusLabel(kind, isArabic)}
        </span>
        <span style={{ fontSize: 12, color: 'var(--tx-m)' }}>
          {t.lastCheck}:{' '}
          {lastChecked
            ? lastChecked.toLocaleTimeString('en-GB', {
                hour: '2-digit',
                minute: '2-digit',
                second: '2-digit',
              })
            : '—'}
        </span>
        <button
          type="button"
          onClick={() => void load(line, true)}
          disabled={refreshing}
          style={{
            marginInlineStart: 'auto',
            padding: '7px 14px',
            borderRadius: 10,
            border: '1px solid var(--bd)',
            background: 'transparent',
            color: 'var(--tx)',
            fontSize: 13,
            fontWeight: 700,
            cursor: refreshing ? 'wait' : 'pointer',
          }}
        >
          {refreshing ? '…' : t.refresh}
        </button>
      </div>

      <div style={{ ...card, textAlign: 'center' }}>
        {kind === 'qr' && (
          <>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={String(payload?.qrDataUrl)}
              alt={isArabic ? `كود الدخول لخط ${line}` : `WhatsApp QR for ${line}`}
              width={260}
              height={260}
              style={{
                width: 260,
                height: 260,
                display: 'block',
                margin: '0 auto',
                borderRadius: 12,
                background: '#fff',
                padding: 8,
              }}
            />
            <p style={{ margin: '14px 0 6px', fontSize: 13, color: 'var(--tx-m)' }}>{t.qrFresh}</p>
            <div style={{ margin: '12px auto 0', maxWidth: 380, display: 'grid', gap: 6 }}>
              {t.steps.map((s, i) => (
                <div key={s} style={{ display: 'flex', gap: 8, fontSize: 13, color: 'var(--tx)', lineHeight: 1.6 }}>
                  <span style={{ color: 'var(--tx-m)', fontWeight: 700, minWidth: 14 }}>{i + 1}.</span>
                  <span>{s}</span>
                </div>
              ))}
            </div>
            <p style={{ margin: '12px 0 0', fontSize: 12, color: 'var(--tx-m)' }}>{t.openOnDesktop}</p>
          </>
        )}

        {kind === 'loading' && (
          <div style={{ padding: '48px 0', color: 'var(--tx-m)', fontSize: 14 }}>
            {statusLabel('loading', isArabic)}
          </div>
        )}

        {kind === 'starting' && (
          <div style={{ padding: '36px 0' }}>
            <div style={{ fontSize: 34, marginBottom: 8 }}>⏳</div>
            <h4 style={{ margin: '0 0 6px', fontSize: 15, fontWeight: 800, color: 'var(--tx)' }}>
              {t.startingTitle}
            </h4>
            <p style={{ margin: 0, fontSize: 13, color: 'var(--tx-m)' }}>{t.startingBody}</p>
          </div>
        )}

        {kind === 'connected' && (
          <div style={{ padding: '36px 0' }}>
            <div style={{ fontSize: 34, marginBottom: 8 }}>✅</div>
            <h4 style={{ margin: '0 0 6px', fontSize: 15, fontWeight: 800, color: '#047857' }}>
              {t.connectedTitle}
              {payload?.phone ? (
                <span dir="ltr" style={{ unicodeBidi: 'isolate', marginInlineStart: 8, fontWeight: 700 }}>
                  {payload.phone}
                </span>
              ) : null}
            </h4>
            <p style={{ margin: 0, fontSize: 13, color: 'var(--tx-m)' }}>{t.connectedBody}</p>
          </div>
        )}

        {kind === 'station_down' && (
          <div style={{ padding: '28px 8px' }}>
            <div style={{ fontSize: 34, marginBottom: 8 }}>📴</div>
            <h4 style={{ margin: '0 0 8px', fontSize: 15, fontWeight: 800, color: '#b91c1c' }}>
              {t.downTitle}
            </h4>
            <p
              style={{
                margin: '0 auto',
                maxWidth: 520,
                fontSize: 13,
                color: 'var(--tx-m)',
                lineHeight: 1.7,
              }}
            >
              {t.downBody}
            </p>
          </div>
        )}

        {kind === 'key_rejected' && (
          <div style={{ padding: '28px 8px' }}>
            <div style={{ fontSize: 34, marginBottom: 8 }}>🔑</div>
            <h4 style={{ margin: '0 0 8px', fontSize: 15, fontWeight: 800, color: '#b91c1c' }}>
              {t.keyTitle}
            </h4>
            <p
              style={{
                margin: '0 auto',
                maxWidth: 520,
                fontSize: 13,
                color: 'var(--tx-m)',
                lineHeight: 1.7,
              }}
            >
              {t.keyBody}
            </p>
          </div>
        )}

        {kind === 'error' && (
          <div style={{ padding: '28px 8px' }}>
            <div style={{ fontSize: 34, marginBottom: 8 }}>⚠️</div>
            <h4 style={{ margin: '0 0 8px', fontSize: 15, fontWeight: 800, color: 'var(--tx)' }}>
              {t.errorTitle}
            </h4>
            <p style={{ margin: 0, fontSize: 13, color: 'var(--tx-m)' }}>{t.errorBody}</p>
            {payload?.error && (
              <p style={{ margin: '12px 0 0', fontSize: 11, color: 'var(--tx-m)', opacity: 0.8 }}>
                {String(payload.error)}
              </p>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
