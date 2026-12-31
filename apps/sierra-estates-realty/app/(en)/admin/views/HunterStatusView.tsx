'use client';
/**
 * Owner Hunter Status — حالة صائد الملاك
 * ───────────────────────────────────────
 * The "Owner Hunter status" panel of the admin command center (owner
 * directive 2026-12-04 Phase 1): the 24/7 owner-hunter engine's run
 * history (automation_runs job LIKE 'hunter%'), the found → moderation →
 * live funnel, the owner-direct inventory share, and how hunter-found
 * units flow into the daily client-matches verification queue.
 *
 * Data: GET /api/admin/hunter-status (admin/SBR gated, read-only).
 */
import React, { useState, useEffect, useCallback } from 'react';

interface HunterRun {
  job: string;
  status: string;
  trigger_source: string;
  started_at: string;
  finished_at: string | null;
  summary: Record<string, unknown> | null;
  error: string | null;
}

interface HunterStatusState {
  ok?: boolean;
  runs?: HunterRun[];
  funnel?: { hunterTotal: number | null; pendingModeration: number | null; live: number | null };
  ownerShare?: { ownerListings: number | null; totalListings: number | null; pct: number | null };
  verification?: {
    pending: number | null;
    inquirySent: number | null;
    available: number | null;
    unavailable: number | null;
  };
  notes?: string[];
  error?: string;
  reason?: string;
}

const PAGE_WRAP: React.CSSProperties = {
  padding: '24px',
  fontFamily: 'inherit',
  color: '#e5e7eb',
  maxWidth: '1200px',
  margin: '0 auto',
};
const CARD: React.CSSProperties = {
  background: '#111827',
  border: '1px solid #1f2937',
  borderRadius: '14px',
  padding: '18px 20px',
  marginBottom: '18px',
};
const BTN: React.CSSProperties = {
  background: '#4f46e5',
  color: 'white',
  border: 'none',
  borderRadius: '8px',
  padding: '10px 18px',
  cursor: 'pointer',
  fontWeight: 600,
  fontSize: '14px',
};
const BTN_GHOST: React.CSSProperties = { ...BTN, background: '#1f2937' };
const TH: React.CSSProperties = { textAlign: 'left', padding: '8px 10px', color: '#9ca3af', fontSize: '12px', borderBottom: '1px solid #1f2937' };
const TD: React.CSSProperties = { padding: '8px 10px', fontSize: '13px', borderBottom: '1px solid #111827' };
const CHIP: React.CSSProperties = {
  display: 'inline-block',
  borderRadius: '999px',
  padding: '2px 10px',
  fontSize: '11px',
  fontWeight: 600,
  background: '#1f2937',
  color: '#9ca3af',
  margin: '0 4px 4px 0',
};
const STAT: React.CSSProperties = {
  background: '#0b1220',
  border: '1px solid #1f2937',
  borderRadius: '10px',
  padding: '12px 16px',
  minWidth: '150px',
  flex: 1,
};
const STAT_VALUE: React.CSSProperties = { fontSize: '22px', fontWeight: 700, marginBottom: '2px' };
const STAT_LABEL: React.CSSProperties = { fontSize: '11px', color: '#9ca3af' };

function num(value: number | null | undefined): string {
  return value === null || value === undefined ? '—' : String(value);
}

function runSummaryChips(summary: Record<string, unknown> | null): string {
  if (!summary) return '—';
  const parts: string[] = [];
  const candidates = summary.candidates;
  const owners = summary.owners;
  const brokers = summary.brokers_rejected;
  const wa = summary.whatsapp_owner_candidates;
  if (typeof candidates === 'number') parts.push(`cand ${candidates}`);
  if (typeof owners === 'number') parts.push(`owners ${owners}`);
  if (typeof brokers === 'number') parts.push(`brokers ${brokers}`);
  if (typeof wa === 'number') parts.push(`wa ${wa}`);
  return parts.length > 0 ? parts.join(' · ') : '—';
}

export default function HunterStatusView({ lang = 'en' }: { lang?: string }) {
  const isAr = lang === 'ar';
  const t = (en: string, ar: string) => (isAr ? ar : en);
  const [status, setStatus] = useState<HunterStatusState | null>(null);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/admin/hunter-status', { credentials: 'same-origin' });
      setStatus(await res.json().catch(() => ({})));
    } catch {
      setStatus({ error: 'network_error' });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div style={PAGE_WRAP} dir={isAr ? 'rtl' : 'ltr'}>
      <h2 style={{ fontSize: '20px', fontWeight: 700, marginBottom: '4px' }}>
        {t('Owner Hunter Status', 'حالة صائد الملاك')}
      </h2>
      <p style={{ color: '#9ca3af', fontSize: '13px', marginBottom: '16px' }}>
        {t(
          'The 24/7 direct-owner hunter (Dubizzle · Bayut · Aqarmap · Facebook groups · WhatsApp DMs) — run history, moderation funnel and inventory impact.',
          'صائد الملاك المباشر على مدار الساعة (دوبيزل · بيوت · عقار ماب · جروبات فيسبوك · رسائل واتساب) — سجل التشغيل ومسار المراجعة وتأثير المخزون.',
        )}
      </p>

      <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: '12px' }}>
        <button type="button" style={BTN_GHOST} onClick={() => void load()} disabled={loading}>
          {loading ? t('Loading…', 'تحميل…') : t('Refresh', 'تحديث')}
        </button>
      </div>

      {status?.error ? (
        <div style={CARD}>
          <div style={{ color: '#f87171', fontSize: '13px' }}>
            {status.error}
            {status.reason ? ` — ${status.reason}` : ''}
          </div>
        </div>
      ) : (
        <>
          {/* ── Funnel + share ─────────────────────────────────────────── */}
          <div style={{ ...CARD, display: 'flex', gap: '12px', flexWrap: 'wrap' }}>
            <div style={STAT}>
              <div style={{ ...STAT_VALUE, color: '#a5b4fc' }}>{num(status?.funnel?.hunterTotal)}</div>
              <div style={STAT_LABEL}>{t('Hunter-found listings', 'وحدات وجدها الصائد')}</div>
            </div>
            <div style={STAT}>
              <div style={{ ...STAT_VALUE, color: '#fbbf24' }}>{num(status?.funnel?.pendingModeration)}</div>
              <div style={STAT_LABEL}>{t('Pending moderation', 'بانتظار المراجعة')}</div>
            </div>
            <div style={STAT}>
              <div style={{ ...STAT_VALUE, color: '#34d399' }}>{num(status?.funnel?.live)}</div>
              <div style={STAT_LABEL}>{t('Live (available/active)', 'منشورة (متاحة/نشطة)')}</div>
            </div>
            <div style={STAT}>
              <div style={{ ...STAT_VALUE, color: '#6ee7b7' }}>
                {num(status?.ownerShare?.ownerListings)}
                {status?.ownerShare?.pct !== null && status?.ownerShare?.pct !== undefined ? (
                  <span style={{ fontSize: '13px', color: '#9ca3af' }}> ({status.ownerShare.pct}%)</span>
                ) : null}
              </div>
              <div style={STAT_LABEL}>{t('Owner-direct share of inventory', 'نسبة الملاك المباشرين من المخزون')}</div>
            </div>
          </div>

          {/* ── Verification queue flow ────────────────────────────────── */}
          <div style={{ ...CARD, display: 'flex', gap: '12px', flexWrap: 'wrap' }}>
            <div style={STAT}>
              <div style={{ ...STAT_VALUE, color: '#a5b4fc' }}>{num(status?.verification?.pending)}</div>
              <div style={STAT_LABEL}>{t('Matches awaiting owner ping', 'مطابقات بانتظار تواصل المالك')}</div>
            </div>
            <div style={STAT}>
              <div style={{ ...STAT_VALUE, color: '#fbbf24' }}>{num(status?.verification?.inquirySent)}</div>
              <div style={STAT_LABEL}>{t('Owner pinged (SLA 1h)', 'تم التواصل مع المالك (خلال ساعة)')}</div>
            </div>
            <div style={STAT}>
              <div style={{ ...STAT_VALUE, color: '#34d399' }}>{num(status?.verification?.available)}</div>
              <div style={STAT_LABEL}>{t('Owner confirmed available', 'أكد المالك التوفر')}</div>
            </div>
            <div style={STAT}>
              <div style={{ ...STAT_VALUE, color: '#f87171' }}>{num(status?.verification?.unavailable)}</div>
              <div style={STAT_LABEL}>{t('Unavailable / no reply', 'غير متاحة / بلا رد')}</div>
            </div>
          </div>

          {/* ── Run history ────────────────────────────────────────────── */}
          <div style={CARD}>
            <strong style={{ display: 'block', marginBottom: '10px' }}>
              {t('Hunter run history (automation_runs)', 'سجل تشغيل الصائد (automation_runs)')}
            </strong>
            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead>
                <tr>
                  <th style={TH}>{t('Started', 'البداية')}</th>
                  <th style={TH}>{t('Mode', 'الوضع')}</th>
                  <th style={TH}>{t('Status', 'الحالة')}</th>
                  <th style={TH}>{t('Summary', 'الملخص')}</th>
                </tr>
              </thead>
              <tbody>
                {(status?.runs ?? []).map((run, i) => (
                  <tr key={(run.started_at ?? '') + String(i)}>
                    <td style={TD}>{run.started_at?.slice(0, 16).replace('T', ' ') ?? '—'}</td>
                    <td style={TD}>
                      {String(run.summary?.mode ?? 'dry-run')}
                      {run.summary?.live ? ' · live' : ''}
                    </td>
                    <td style={{ ...TD, color: run.status === 'success' ? '#34d399' : '#f87171' }}>
                      {run.status}
                    </td>
                    <td style={TD}>{runSummaryChips(run.summary)}</td>
                  </tr>
                ))}
                {(status?.runs ?? []).length === 0 && (
                  <tr>
                    <td style={TD} colSpan={4}>
                      {t(
                        'No hunter runs recorded yet — runs appear once engines/hunter executes with --apply (the engine heartbeat writes here; dry-run reports stay local).',
                        'لا توجد تشغيلات مسجلة بعد — تظهر التشغيلات عند تنفيذ الصائد بوضع --apply (التقريرات التجريبية تبقى محلية).',
                      )}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
            <div style={{ marginTop: '12px', fontSize: '12px', color: '#6b7280' }}>
              {t(
                'Run on the app PC: python -m engines.hunter.run --live (dry-run by default; --apply pushes owner listings as status=pending).',
                'التشغيل على جهاز المكتب: python -m engines.hunter.run --live (تجريبي افتراضياً؛ --apply يضيف وحدات الملاك بحالة بانتظار المراجعة).',
              )}
            </div>
          </div>

          {(status?.notes ?? []).length > 0 && (
            <div style={{ fontSize: '11px', color: '#6b7280' }}>
              {(status?.notes ?? []).map((note) => (
                <div key={note}>· {note}</div>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}
