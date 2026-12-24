'use client';

import { useCallback, useEffect, useState } from 'react';
import type { CSSProperties } from 'react';

/**
 * WorkflowHealthPanel — what actually failed, and where the demand is stuck.
 *
 * Owner instruction 2026-12-18: «صفحة أتابع وأعدّل بيها الورك فلو، ولو في خطأ
 * يبان من خلالها». Rendered at the top of /admin/workflow_ops so the control
 * page answers three questions in one place: what ran, what broke, and which
 * stage is holding records.
 *
 * Every figure comes from /api/admin/workflow-health, which reads
 * automation_runs, webhook_logs and leads. Nothing here is a placeholder: an
 * empty ledger prints "no failures recorded", not a green 100%, and the fields
 * the schema cannot answer are listed at the bottom instead of being guessed.
 */

interface JobRun {
  job: string;
  runs: number;
  failed: number;
  skipped: number;
  /** R46: greens that named no effect, counted apart from success. */
  noEvidence?: number;
  lastAt: string | null;
  lastStatus: string | null;
  lastError: string | null;
}

/**
 * R46 (2026-12-24): a run that answered green and named nothing it changed.
 *
 * Shown as its own lane, not as a shade of the success rate and not folded into
 * the failures: the job did not break, and it did not work either. Before this
 * lane existed these runs were counted as successes, so the board was green
 * about jobs whose answers prove nothing - the exact complaint the whole audit
 * started from.
 */
interface NoEvidenceRow {
  job: string;
  at: string | null;
  owner: string;
  sentence: string | null;
  trigger: string | null;
}

interface Failure {
  job: string;
  at: string | null;
  error: string | null;
  durationMs: number | null;
  trigger: string | null;
}

interface StageRow {
  stage: string;
  label: string;
  short: string;
  tone: string;
  count: number;
  stale: number;
  oldestDays: number | null;
  stuck: boolean;
}

interface Watcher {
  job: string;
  lastAt: string | null;
  minutesAgo: number | null;
  stale: boolean;
  sentenceEn: string;
  sentenceAr: string;
}

interface Health {
  ok: boolean;
  window: { runsHours: number; webhookHours: number; stuckDays: number };
  runs: { read: number; total: number; failed: number; skipped: number; succeeded: number; noEvidence?: number; jobs: JobRun[] };
  failures: Failure[];
  noEvidence?: { count: number; rows: NoEvidenceRow[]; sentenceEn: string; sentenceAr: string };
  watcher?: Watcher;
  webhooks: { read: number; errors24h: number; last: { source: string | null; at: string | null; error: string | null } | null };
  stages: { read: number; capped: boolean; rows: StageRow[]; unknown: { stage: string; count: number }[]; stuck: number };
  notAvailable: string[];
  generatedAt: string;
}

const TONE: Record<string, string> = {
  neutral: '#94a3b8',
  cool: '#e3c37d',
  warm: '#fb923c',
  gold: '#d4af37',
  green: '#34d399',
};

const card: CSSProperties = {
  background: 'linear-gradient(135deg, rgba(17, 24, 39, 0.95), rgba(9, 13, 22, 0.98))',
  border: '1px solid #1a2234',
  borderRadius: 14,
  padding: '16px 18px',
};

const cell: CSSProperties = {
  padding: '7px 10px',
  borderBottom: '1px solid #141b29',
  fontSize: 11.5,
  color: '#cbd5e1',
  verticalAlign: 'top',
};

function ago(iso: string | null, isAr: boolean): string {
  if (!iso) return isAr ? 'لسه' : 'never';
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return isAr ? 'لسه' : 'never';
  const mins = Math.round((Date.now() - t) / 60000);
  if (mins < 1) return isAr ? 'حالاً' : 'just now';
  if (mins < 60) return isAr ? `قبل ${mins} د` : `${mins}m ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return isAr ? `قبل ${hours} س` : `${hours}h ago`;
  const days = Math.round(hours / 24);
  return isAr ? `قبل ${days} يوم` : `${days}d ago`;
}

export default function WorkflowHealthPanel({ isAr = true }: { isAr?: boolean }) {
  const [data, setData] = useState<Health | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/admin/workflow-health', { cache: 'no-store' });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.ok) {
        setError(json?.error || (isAr ? 'مش قادر أقرا حالة التشغيل' : 'Could not read workflow health'));
        setData(null);
      } else {
        setData(json as Health);
        setError(null);
      }
    } catch {
      setError(isAr ? 'الشبكة قطعت والقراءة فشلت' : 'Network failed');
      setData(null);
    } finally {
      setLoading(false);
    }
  }, [isAr]);

  useEffect(() => {
    void load();
  }, [load]);

  const L = {
    title: isAr ? 'حالة التشغيل — إيه اللي اشتغل وإيه اللي وقع' : 'Run health — what ran, what broke',
    sub: isAr
      ? 'كل رقم هنا من سجل التشغيل الحقيقي. لو مفيش تشغيل، مفيش نسبة نجاح.'
      : 'Every figure here is from the real run ledger. No runs means no success rate.',
    runs: isAr ? 'تشغيلات' : 'Runs',
    failed: isAr ? 'فشلت' : 'Failed',
    skipped: isAr ? 'اتخطّت' : 'Skipped',
    noEvidence: isAr ? 'بلا دليل' : 'No evidence',
    noEvidenceTitle: isAr
      ? 'ردّ نجاح وما قالش عمل إيه'
      : 'Answered green, named nothing',
    noEvidenceNone: isAr
      ? 'كل وظيفة ردّت وقالت اللي عملته.'
      : 'Every job that answered said what it changed.',
    owner: isAr ? 'المسؤول' : 'Owner',
    webhookErrors: isAr ? 'أخطاء واتساب/تيليجرام ٢٤ س' : 'Webhook errors 24h',
    stuck: isAr ? 'واقف أكتر من ' : 'Stuck over ',
    days: isAr ? 'يوم' : 'd',
    failures: isAr ? 'آخر الأخطاء' : 'Latest failures',
    noFailures: isAr ? 'مفيش فشل مسجّل في الفترة دي.' : 'No failures recorded in this window.',
    noRuns: isAr ? 'مفيش أي تشغيل مسجّل — النسبة مش معروفة، مش ١٠٠٪.' : 'No runs recorded — the rate is unknown, not 100%.',
    stages: isAr ? 'المراحل — فين الشغل واقف' : 'Stages — where work is stuck',
    job: isAr ? 'الجوب' : 'Job',
    when: isAr ? 'امتى' : 'When',
    why: isAr ? 'السبب' : 'Reason',
    refresh: isAr ? 'تحديث' : 'Refresh',
    notAvailable: isAr ? 'مش متاح من الداتا' : 'Not available from the data',
    read: isAr ? 'قُرِئ' : 'read',
  };

  return (
    <div style={{ ...card, display: 'flex', flexDirection: 'column', gap: 14 }} dir={isAr ? 'rtl' : 'ltr'}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, flexWrap: 'wrap' }}>
        <div>
          <div style={{ fontSize: 14, fontWeight: 800, color: '#f8fafc' }}>🩺 {L.title}</div>
          <div style={{ fontSize: 11.5, color: '#94a3b8', marginTop: 4 }}>{L.sub}</div>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          disabled={loading}
          style={{
            padding: '6px 12px',
            fontSize: 11,
            fontWeight: 700,
            borderRadius: 8,
            cursor: loading ? 'default' : 'pointer',
            border: '1px solid rgba(212, 175, 55, 0.35)',
            background: 'rgba(212, 175, 55, 0.12)',
            color: '#f3e5ab',
          }}
        >
          {loading ? '…' : `⟳ ${L.refresh}`}
        </button>
      </div>

      {error && (
        <div style={{ fontSize: 12, color: '#fca5a5', background: 'rgba(239, 68, 68, 0.08)', border: '1px solid rgba(239, 68, 68, 0.3)', borderRadius: 8, padding: '8px 10px' }}>
          {error}
        </div>
      )}

      {data && (
        <>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))', gap: 10 }}>
            {[
              { label: L.runs, value: String(data.runs.total), tone: '#f8fafc' },
              { label: L.failed, value: String(data.runs.failed), tone: data.runs.failed > 0 ? '#f87171' : '#34d399' },
              { label: L.skipped, value: String(data.runs.skipped), tone: '#fbbf24' },
              // Red like failed, because a green that names nothing is not a
              // softer state: it is the one that hid the truth.
              { label: L.noEvidence, value: String(data.runs.noEvidence ?? 0), tone: (data.runs.noEvidence ?? 0) > 0 ? '#f87171' : '#34d399' },
              { label: L.webhookErrors, value: String(data.webhooks.errors24h), tone: data.webhooks.errors24h > 0 ? '#f87171' : '#34d399' },
              { label: `${L.stuck}${data.window.stuckDays} ${L.days}`, value: String(data.stages.stuck), tone: data.stages.stuck > 0 ? '#fb923c' : '#34d399' },
            ].map((kpi) => (
              <div key={kpi.label} style={{ background: '#090d16', border: '1px solid #1a2234', borderRadius: 10, padding: '10px 12px' }}>
                <div style={{ fontSize: 10.5, color: '#94a3b8' }}>{kpi.label}</div>
                <div style={{ fontSize: 20, fontWeight: 800, color: kpi.tone, marginTop: 2 }}>{kpi.value}</div>
              </div>
            ))}
          </div>

          {/* The watcher, in a sentence (2026-12-22) */}
          {data.watcher && (
            <div
              style={{
                fontSize: 12,
                lineHeight: 1.6,
                color: data.watcher.stale ? '#fca5a5' : '#94a3b8',
                background: data.watcher.stale ? 'rgba(239, 68, 68, 0.08)' : '#090d16',
                border: `1px solid ${data.watcher.stale ? 'rgba(239, 68, 68, 0.3)' : '#1a2234'}`,
                borderRadius: 8,
                padding: '9px 12px',
              }}
            >
              {isAr ? data.watcher.sentenceAr : data.watcher.sentenceEn}
            </div>
          )}

          {/* Failures */}
          <div>
            <div style={{ fontSize: 12, fontWeight: 700, color: '#e2e8f0', marginBottom: 6 }}>⚠️ {L.failures}</div>
            {data.failures.length === 0 ? (
              <div style={{ fontSize: 11.5, color: '#94a3b8', background: '#090d16', border: '1px solid #1a2234', borderRadius: 8, padding: '10px 12px' }}>
                {data.runs.total === 0 ? L.noRuns : L.noFailures}
              </div>
            ) : (
              <div style={{ overflowX: 'auto', background: '#090d16', border: '1px solid #1a2234', borderRadius: 8 }}>
                <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                  <thead>
                    <tr>
                      {[L.job, L.when, L.why].map((h) => (
                        <th key={h} style={{ ...cell, textAlign: isAr ? 'right' : 'left', color: '#94a3b8', fontWeight: 700, fontSize: 10.5 }}>
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {data.failures.map((f, i) => (
                      <tr key={`${f.job}-${f.at ?? i}`}>
                        <td style={{ ...cell, color: '#f8fafc', fontWeight: 700, whiteSpace: 'nowrap' }}>{f.job}</td>
                        <td style={{ ...cell, whiteSpace: 'nowrap', color: '#d4af37' }}>{ago(f.at, isAr)}</td>
                        <td style={{ ...cell, color: '#fca5a5' }}>{f.error || '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* No evidence (R46) — the lane that used to be part of the success count */}
          <div>
            <div style={{ fontSize: 12, fontWeight: 700, color: '#e2e8f0', marginBottom: 6 }}>
              🚩 {L.noEvidenceTitle}{' '}
              <span style={{ fontWeight: 400, color: '#64748b', fontSize: 10.5 }}>
                ({data.noEvidence?.count ?? 0})
              </span>
            </div>
            {(data.noEvidence?.rows.length ?? 0) === 0 ? (
              <div style={{ fontSize: 11.5, color: '#94a3b8', background: '#090d16', border: '1px solid #1a2234', borderRadius: 8, padding: '10px 12px' }}>
                {data.runs.total === 0 ? L.noRuns : L.noEvidenceNone}
              </div>
            ) : (
              <>
                <div
                  style={{
                    fontSize: 11.5,
                    lineHeight: 1.6,
                    color: '#fca5a5',
                    background: 'rgba(239, 68, 68, 0.08)',
                    border: '1px solid rgba(239, 68, 68, 0.3)',
                    borderRadius: 8,
                    padding: '9px 12px',
                    marginBottom: 6,
                  }}
                >
                  {isAr ? data.noEvidence?.sentenceAr : data.noEvidence?.sentenceEn}
                </div>
                <div style={{ overflowX: 'auto', background: '#090d16', border: '1px solid rgba(239, 68, 68, 0.3)', borderRadius: 8 }}>
                  <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                    <thead>
                      <tr>
                        {[L.job, L.when, L.why, L.owner].map((h) => (
                          <th key={h} style={{ ...cell, textAlign: isAr ? 'right' : 'left', color: '#94a3b8', fontWeight: 700, fontSize: 10.5 }}>
                            {h}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {(data.noEvidence?.rows ?? []).map((row, i) => (
                        <tr key={`${row.job}-${row.at ?? i}`}>
                          <td style={{ ...cell, color: '#f8fafc', fontWeight: 700, whiteSpace: 'nowrap' }}>{row.job}</td>
                          <td style={{ ...cell, whiteSpace: 'nowrap', color: '#d4af37' }}>{ago(row.at, isAr)}</td>
                          <td style={{ ...cell, color: '#fca5a5' }}>{row.sentence || '—'}</td>
                          <td style={{ ...cell, color: '#94a3b8', fontSize: 10.5 }}>{row.owner}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </div>

          {/* Stages */}
          <div>
            <div style={{ fontSize: 12, fontWeight: 700, color: '#e2e8f0', marginBottom: 6 }}>
              🗂️ {L.stages}{' '}
              <span style={{ fontWeight: 400, color: '#64748b', fontSize: 10.5 }}>
                ({data.stages.read} {L.read}{data.stages.capped ? ' · capped' : ''})
              </span>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(96px, 1fr))', gap: 8 }}>
              {data.stages.rows.map((stage) => (
                <div
                  key={stage.stage}
                  style={{
                    background: '#090d16',
                    border: `1px solid ${stage.stuck ? 'rgba(251, 146, 60, 0.45)' : '#1a2234'}`,
                    borderRadius: 10,
                    padding: '8px 10px',
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                    <span style={{ fontSize: 10, color: '#64748b' }}>{stage.short}</span>
                    <span style={{ width: 6, height: 6, borderRadius: 3, background: TONE[stage.tone] ?? '#94a3b8' }} />
                  </div>
                  <div style={{ fontSize: 11, color: '#cbd5e1', marginTop: 2, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    {stage.label}
                  </div>
                  <div style={{ fontSize: 17, fontWeight: 800, color: '#f8fafc' }}>{stage.count}</div>
                  <div style={{ fontSize: 10, color: stage.stuck ? '#fb923c' : '#64748b' }}>
                    {stage.stale > 0 ? `⏳ ${stage.stale}` : '—'}
                    {stage.oldestDays !== null ? ` · ${stage.oldestDays}${isAr ? 'ي' : 'd'}` : ''}
                  </div>
                </div>
              ))}
            </div>
            {data.stages.unknown.length > 0 && (
              <div style={{ fontSize: 10.5, color: '#fbbf24', marginTop: 6 }}>
                {isAr ? 'مراحل مش في القايمة الرسمية: ' : 'Stages outside the canonical list: '}
                {data.stages.unknown.map((u) => `${u.stage} (${u.count})`).join(' · ')}
              </div>
            )}
          </div>

          {/* What we cannot answer */}
          <details style={{ fontSize: 10.5, color: '#64748b' }}>
            <summary style={{ cursor: 'pointer', color: '#94a3b8' }}>ℹ️ {L.notAvailable}</summary>
            <ul style={{ margin: '6px 0 0', paddingInlineStart: 18, lineHeight: 1.7 }}>
              {data.notAvailable.map((note) => (
                <li key={note}>{note}</li>
              ))}
            </ul>
          </details>

          <div style={{ fontSize: 10, color: '#475569' }}>
            {new Date(data.generatedAt).toLocaleString(isAr ? 'ar-EG-u-nu-latn' : 'en-GB', { timeZone: 'Africa/Cairo' })}
          </div>
        </>
      )}
    </div>
  );
}
