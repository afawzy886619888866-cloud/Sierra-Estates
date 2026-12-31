/* eslint-disable */
// @ts-nocheck
'use client';
/**
 * Owners & Inventory Console — وحدة الملاك والمخزون
 * ──────────────────────────────────────────────────
 * The Admin Dashboard surface for the Owners DM pipeline:
 *   1. Owners list (Supabase `owners`, keyed by primary_mobile).
 *   2. Apply an Owners-DM-scan report (scripts/ops/owners-dm-scan.mjs)
 *      through POST /api/admin/owners-dm — Supabase + Sheets mirror.
 *   3. Airtable Visual Showcase: check config and export owner units
 *      with their photos (POST /api/sync/airtable direction=export).
 */
import React, { useState, useEffect, useCallback } from 'react';

interface OwnerRow {
  id: string;
  name: string;
  phone: string;
  lastSyncAt: string | null;
}

interface ApplyResult {
  ok: boolean;
  applied?: { ownersUpserted: number; sheetRowsUpdated: number; sheetRowsAppended: number };
  errorCount?: number;
  errors?: string[];
  error?: string;
}

const PAGE_WRAP: React.CSSProperties = {
  padding: '24px',
  fontFamily: 'inherit',
  color: '#e5e7eb',
  maxWidth: '1100px',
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
  padding: '10px 16px',
  cursor: 'pointer',
  fontWeight: 600,
  fontSize: '14px',
};
const BTN_GHOST: React.CSSProperties = { ...BTN, background: '#1f2937' };
const INPUT: React.CSSProperties = {
  width: '100%',
  boxSizing: 'border-box',
  background: '#0b1220',
  color: '#e5e7eb',
  border: '1px solid #374151',
  borderRadius: '8px',
  padding: '10px 12px',
  fontFamily: 'monospace',
  fontSize: '12px',
  minHeight: '140px',
  resize: 'vertical',
};
const TH: React.CSSProperties = { textAlign: 'left', padding: '8px 10px', color: '#9ca3af', fontSize: '12px', borderBottom: '1px solid #1f2937' };
const TD: React.CSSProperties = { padding: '8px 10px', fontSize: '13px', borderBottom: '1px solid #111827' };

export default function OwnersConsoleView({ lang = 'en' }: { lang?: string }) {
  const isAr = lang === 'ar';
  const t = (en: string, ar: string) => (isAr ? ar : en);

  const [owners, setOwners] = useState<OwnerRow[]>([]);
  const [loadingOwners, setLoadingOwners] = useState(true);
  const [reportJson, setReportJson] = useState('');
  const [applying, setApplying] = useState(false);
  const [applyResult, setApplyResult] = useState<ApplyResult | null>(null);
  const [airtableStatus, setAirtableStatus] = useState<unknown>(null);
  const [airtableBusy, setAirtableBusy] = useState(false);

  const loadOwners = useCallback(async () => {
    setLoadingOwners(true);
    try {
      const res = await fetch('/api/admin/owners-dm', { credentials: 'same-origin' });
      const data = await res.json().catch(() => ({}));
      setOwners(Array.isArray(data?.owners) ? data.owners : []);
    } catch {
      setOwners([]);
    } finally {
      setLoadingOwners(false);
    }
  }, []);

  useEffect(() => {
    loadOwners();
    fetch('/api/sync/airtable', { credentials: 'same-origin' })
      .then((r) => r.json().catch(() => null))
      .then(setAirtableStatus)
      .catch(() => setAirtableStatus(null));
  }, [loadOwners]);

  const applyReport = useCallback(async () => {
    let parsed: unknown;
    try {
      parsed = JSON.parse(reportJson);
    } catch {
      setApplyResult({ ok: false, error: 'Invalid JSON — paste the full owners-dm-scan report' });
      return;
    }
    setApplying(true);
    setApplyResult(null);
    try {
      const res = await fetch('/api/admin/owners-dm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify(parsed?.plan ? { plan: parsed.plan } : parsed),
      });
      setApplyResult(await res.json().catch(() => ({ ok: false, error: `HTTP ${res.status}` })));
      loadOwners();
    } catch (e) {
      setApplyResult({ ok: false, error: String(e) });
    } finally {
      setApplying(false);
    }
  }, [reportJson, loadOwners]);

  const exportAirtable = useCallback(async () => {
    setAirtableBusy(true);
    try {
      const res = await fetch('/api/sync/airtable', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ direction: 'export' }),
      });
      setAirtableStatus(await res.json().catch(() => null));
    } catch {
      /* surfaced via airtableStatus */
    } finally {
      setAirtableBusy(false);
    }
  }, []);

  const atConfigured = airtableStatus && airtableStatus.configured === true;

  return (
    <div style={PAGE_WRAP} dir={isAr ? 'rtl' : 'ltr'}>
      <h2 style={{ fontSize: '22px', fontWeight: 700, marginBottom: '4px' }}>
        👥 {t('Owners & Inventory Console', 'وحدة الملاك والمخزون')}
      </h2>
      <p style={{ color: '#9ca3af', fontSize: '13px', marginBottom: '20px' }}>
        {t(
          'Owners DM pipeline mirror — Supabase + Google Sheets + Airtable showcase.',
          'مرآة مسار رسائل الملاك — Supabase وجوجل شيتس ومعرض Airtable.',
        )}
      </p>

      {/* ── 1. Owners list (Supabase) ─────────────────────────────── */}
      <div style={CARD}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
          <strong>{t('Owners (Supabase mirror)', 'الملاك (مرآة Supabase)')}</strong>
          <button style={BTN_GHOST} onClick={loadOwners}>
            ⟳ {t('Refresh', 'تحديث')}
          </button>
        </div>
        {loadingOwners ? (
          <p style={{ color: '#9ca3af' }}>…</p>
        ) : owners.length === 0 ? (
          <p style={{ color: '#9ca3af' }}>
            {t('No owners yet — apply a DM scan report below.', 'لا يوجد ملاك بعد — طبّق تقرير المسح بالأسفل.')}
          </p>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: '520px' }}>
              <thead>
                <tr>
                  <th style={TH}>{t('Owner', 'المالك')}</th>
                  <th style={TH}>{t('Phone (E.164)', 'الهاتف')}</th>
                  <th style={TH}>{t('Last sync', 'آخر مزامنة')}</th>
                </tr>
              </thead>
              <tbody>
                {owners.slice(0, 100).map((o) => (
                  <tr key={o.id}>
                    <td style={TD}>{o.name}</td>
                    <td style={{ ...TD, fontFamily: 'monospace' }}>{o.phone}</td>
                    <td style={TD}>{o.lastSyncAt ? o.lastSyncAt.slice(0, 16).replace('T', ' ') : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* ── 2. Apply DM scan report ───────────────────────────────── */}
      <div style={CARD}>
        <strong>{t('Apply Owners-DM scan report', 'تطبيق تقرير مسح رسائل الملاك')}</strong>
        <p style={{ color: '#9ca3af', fontSize: '12px', margin: '6px 0 10px' }}>
          {t(
            'Generated read-only by scripts/ops/owners-dm-scan.mjs. Applying mirrors new owners (مالك جديد) into Supabase + "Owners Master" and updates matched unit statuses in Master_Inventory.',
            'ينشئه سكريبت المسح للقراءة فقط. التطبيق يضيف الملاك الجدد إلى Supabase وشيت Owners Master ويحدّث حالات الوحدات المطابقة في Master_Inventory.',
          )}
        </p>
        <textarea
          style={INPUT}
          placeholder='{"generatedAt":"…","plan":{"updates":[…],"newOwners":[…]}}'
          value={reportJson}
          onChange={(e) => setReportJson(e.target.value)}
        />
        <div style={{ marginTop: '10px' }}>
          <button style={BTN} disabled={applying || !reportJson.trim()} onClick={applyReport}>
            {applying ? t('Applying…', 'جارٍ التطبيق…') : t('Apply to Supabase + Sheets', 'تطبيق على Supabase والشيتس')}
          </button>
        </div>
        {applyResult && (
          <div
            style={{
              marginTop: '12px',
              padding: '10px 12px',
              borderRadius: '8px',
              background: applyResult.ok ? '#06281b' : '#2a1215',
              color: applyResult.ok ? '#34d399' : '#f87171',
              fontSize: '13px',
            }}
          >
            {applyResult.ok ? '✓ ' : '✗ '}
            {applyResult.ok
              ? t(
                  `Applied: ${applyResult.applied?.ownersUpserted ?? 0} owners, ${applyResult.applied?.sheetRowsUpdated ?? 0} sheet rows updated, ${applyResult.applied?.sheetRowsAppended ?? 0} appended.`,
                  `تم التطبيق: ${applyResult.applied?.ownersUpserted ?? 0} مالك، ${applyResult.applied?.sheetRowsUpdated ?? 0} صف شيت مُحدّث، ${applyResult.applied?.sheetRowsAppended ?? 0} صف مُضاف.`,
                )
              : (applyResult.error ?? t('Apply failed', 'فشل التطبيق'))}
            {applyResult.errors?.length ? (
              <ul style={{ margin: '6px 0 0 16px', fontSize: '12px', opacity: 0.85 }}>
                {applyResult.errors.slice(0, 10).map((e, i) => (
                  <li key={i}>{e}</li>
                ))}
              </ul>
            ) : null}
          </div>
        )}
      </div>

      {/* ── 3. Airtable Visual Showcase ───────────────────────────── */}
      <div style={CARD}>
        <strong>{t('Airtable Visual Showcase (owner units + photos)', 'معرض Airtable (وحدات الملاك + الصور)')}</strong>
        <p style={{ color: '#9ca3af', fontSize: '12px', margin: '6px 0 10px' }}>
          {t(
            'Exports owner-sourced inventory with photos, upserted on unit Code (the link back to Sheets and Supabase).',
            'يصدّر وحدات الملاك مع الصور بمفتاح الكود (الربط بالشيتس وSupabase).',
          )}
        </p>
        <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
          <button style={BTN} disabled={airtableBusy || !atConfigured} onClick={exportAirtable}>
            {airtableBusy ? t('Exporting…', 'جارٍ التصدير…') : t('Export owner units to Airtable', 'تصدير وحدات الملاك إلى Airtable')}
          </button>
        </div>
        <p style={{ marginTop: '10px', fontSize: '12px', color: atConfigured ? '#34d399' : '#f59e0b' }}>
          {atConfigured
            ? t('Airtable configured ✓', 'Airtable مهيأ ✓')
            : t(
                'Airtable not configured — set AIRTABLE_API_KEY, AIRTABLE_BASE_ID, AIRTABLE_TABLE_NAME.',
                'Airtable غير مهيأ — اضبط AIRTABLE_API_KEY وAIRTABLE_BASE_ID وAIRTABLE_TABLE_NAME.',
              )}
        </p>
        {airtableStatus && typeof airtableStatus === 'object' && 'syncedCount' in airtableStatus ? (
          <p style={{ fontSize: '12px', color: '#9ca3af' }}>
            {t('Last export:', 'آخر تصدير:')} {String(airtableStatus.syncedCount ?? '?')} {t('records', 'سجل')} ·{' '}
            {String(airtableStatus.timestamp ?? '')}
          </p>
        ) : null}
      </div>
    </div>
  );
}
