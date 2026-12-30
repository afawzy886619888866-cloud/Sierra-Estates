import type { Metadata } from 'next';
import Link from 'next/link';
import { getSupabaseAdmin } from '@/lib/supabase';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'الأخطاء والحارس · Errors & Guardian · Sierra Estates Admin',
  description:
    'لوحة حالة النظام والحارس وآخر الأخطاء المسجّلة في automation_runs و webhook_logs و system_state.',
};

interface SystemStateRow {
  key: string;
  status: string | null;
  source: string | null;
  summary: string | null;
  updated_at: string | null;
}

interface AutomationRunErrorRow {
  id: string;
  job_name?: string | null;
  workflow?: string | null;
  status: string | null;
  error_message?: string | null;
  started_at?: string | null;
  finished_at?: string | null;
}

interface WebhookLogErrorRow {
  id: string;
  source: string | null;
  status: string | null;
  error_message?: string | null;
  created_at?: string | null;
}

interface QueryResult<T> {
  rows: T[];
  error: string | null;
}

async function loadSystemState(): Promise<QueryResult<SystemStateRow>> {
  try {
    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase
      .from('system_state')
      .select('key, status, source, summary, updated_at')
      .order('updated_at', { ascending: false })
      .limit(30);
    if (error) return { rows: [], error: error.message };
    return { rows: (data ?? []) as SystemStateRow[], error: null };
  } catch (err) {
    return { rows: [], error: err instanceof Error ? err.message : 'system_state unavailable' };
  }
}

async function loadFailedRuns(): Promise<QueryResult<AutomationRunErrorRow>> {
  try {
    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase
      .from('automation_runs')
      .select('id, job_name, status, error_message, started_at, finished_at')
      .in('status', ['error', 'failed', 'rejected'])
      .order('started_at', { ascending: false })
      .limit(25);
    if (error) return { rows: [], error: error.message };
    return { rows: (data ?? []) as AutomationRunErrorRow[], error: null };
  } catch (err) {
    return { rows: [], error: err instanceof Error ? err.message : 'automation_runs unavailable' };
  }
}

async function loadFailedWebhooks(): Promise<QueryResult<WebhookLogErrorRow>> {
  try {
    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase
      .from('webhook_logs')
      .select('id, source, status, error_message, created_at')
      .in('status', ['error', 'failed', 'rejected'])
      .order('created_at', { ascending: false })
      .limit(25);
    if (error) return { rows: [], error: error.message };
    return { rows: (data ?? []) as WebhookLogErrorRow[], error: null };
  } catch (err) {
    return { rows: [], error: err instanceof Error ? err.message : 'webhook_logs unavailable' };
  }
}

function fmtTime(value: string | null | undefined): string {
  if (!value) return 'غير متاح · N/A';
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? String(value) : d.toISOString().replace('T', ' ').slice(0, 19) + ' UTC';
}

function statusBadgeStyle(status: string | null): { bg: string; color: string; border: string } {
  const s = String(status || '').toLowerCase();
  if (s === 'ok' || s === 'healthy' || s === 'passed' || s === 'green') {
    return { bg: 'rgba(16,185,129,0.14)', color: '#34D399', border: 'rgba(16,185,129,0.4)' };
  }
  if (s === 'warn' || s === 'warning' || s === 'degraded' || s === 'pending') {
    return { bg: 'rgba(212,175,90,0.14)', color: '#D4AF5A', border: 'rgba(212,175,90,0.4)' };
  }
  return { bg: 'rgba(239,68,68,0.14)', color: '#F87171', border: 'rgba(239,68,68,0.4)' };
}

export default async function AdminErrorsPage() {
  const [systemState, failedRuns, failedWebhooks] = await Promise.all([
    loadSystemState(),
    loadFailedRuns(),
    loadFailedWebhooks(),
  ]);

  const cardStyle: React.CSSProperties = {
    background: '#13243A',
    border: '1px solid #1E4E79',
    borderRadius: 12,
    padding: 18,
    marginBottom: 18,
    color: '#F8FAFC',
  };

  return (
    <div style={{ padding: '20px 24px', color: '#F8FAFC' }}>
      <header style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 12, marginBottom: 20 }}>
        <div>
          <p style={{ margin: 0, fontSize: 11, letterSpacing: '0.12em', color: '#D4AF5A', textTransform: 'uppercase' }}>
            Sierra Admin OS · الحارس والأخطاء
          </p>
          <h1 style={{ margin: '6px 0 4px', fontSize: 24, fontWeight: 700, color: '#FFFFFF' }}>
            الأخطاء وحالة الحارس · Errors &amp; Guardian
          </h1>
          <p style={{ margin: 0, fontSize: 13, color: '#CBD5E1' }}>
            قراءة مباشرة من Supabase (system_state · automation_runs · webhook_logs) بدون أي بيانات مُختلقة.
            Live read from Supabase with honest empty and error states.
          </p>
        </div>
        <nav aria-label="روابط سريعة · Quick links" style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <Link href="/admin/dashboard" style={{ padding: '8px 12px', borderRadius: 8, border: '1px solid #1E4E79', color: '#38BDF8', fontSize: 12, textDecoration: 'none' }}>
            لوحة المتابعة · Dashboard
          </Link>
          <Link href="/admin/queue" style={{ padding: '8px 12px', borderRadius: 8, border: '1px solid #1E4E79', color: '#38BDF8', fontSize: 12, textDecoration: 'none' }}>
            طابور الشغل · Queue
          </Link>
          <Link href="/admin/brain" style={{ padding: '8px 12px', borderRadius: 8, border: '1px solid #D4AF5A', color: '#D4AF5A', fontSize: 12, textDecoration: 'none' }}>
            البرين · The Brain
          </Link>
        </nav>
      </header>

      <section style={cardStyle}>
        <h2 style={{ margin: '0 0 12px', fontSize: 16, color: '#FFFFFF' }}>
          1. حالة النظام والحارس · System &amp; Guardian State (<code>system_state</code>)
        </h2>
        {systemState.error ? (
          <div style={{ padding: 12, borderRadius: 8, border: '1px solid rgba(212,175,90,0.5)', background: 'rgba(212,175,90,0.1)', color: '#FDE68A', fontSize: 13 }}>
            غير متاح حالياً · Unavailable: <code>{systemState.error}</code>
            <div style={{ marginTop: 4, fontSize: 12, color: '#CBD5E1' }}>
              تأكد من تطبيق الهجرة <code>20261230_161_system_state_and_client_memory.sql</code> عبر سير عمل Deploy Supabase.
            </div>
          </div>
        ) : systemState.rows.length === 0 ? (
          <p style={{ margin: 0, fontSize: 13, color: '#94A3B8' }}>
            لا توجد صفوف مسجّلة في system_state بعد · No rows recorded in system_state yet.
          </p>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
              <thead>
                <tr style={{ textAlign: 'start', borderBottom: '1px solid #1E4E79', color: '#94A3B8' }}>
                  <th style={{ padding: '8px 10px' }}>المفتاح · Key</th>
                  <th style={{ padding: '8px 10px' }}>الحالة · Status</th>
                  <th style={{ padding: '8px 10px' }}>المصدر · Source</th>
                  <th style={{ padding: '8px 10px' }}>الملخص · Summary</th>
                  <th style={{ padding: '8px 10px' }}>آخر تحديث · Updated</th>
                </tr>
              </thead>
              <tbody>
                {systemState.rows.map((row) => {
                  const badge = statusBadgeStyle(row.status);
                  return (
                    <tr key={row.key} style={{ borderBottom: '1px solid rgba(30,78,121,0.45)' }}>
                      <td style={{ padding: '8px 10px', fontFamily: 'monospace', color: '#38BDF8' }}>{row.key}</td>
                      <td style={{ padding: '8px 10px' }}>
                        <span style={{ padding: '2px 8px', borderRadius: 999, background: badge.bg, color: badge.color, border: `1px solid ${badge.border}`, fontSize: 11 }}>
                          {row.status || 'unknown'}
                        </span>
                      </td>
                      <td style={{ padding: '8px 10px', color: '#CBD5E1' }}>{row.source || '—'}</td>
                      <td style={{ padding: '8px 10px', color: '#E2E8F0' }}>{row.summary || '—'}</td>
                      <td style={{ padding: '8px 10px', color: '#94A3B8', whiteSpace: 'nowrap' }}>{fmtTime(row.updated_at)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section style={cardStyle}>
        <h2 style={{ margin: '0 0 12px', fontSize: 16, color: '#FFFFFF' }}>
          2. تشغيلات الأتمتة الفاشلة · Failed Automation Runs (<code>automation_runs</code>)
        </h2>
        {failedRuns.error ? (
          <div style={{ padding: 12, borderRadius: 8, border: '1px solid rgba(239,68,68,0.45)', background: 'rgba(239,68,68,0.1)', color: '#FCA5A5', fontSize: 13 }}>
            غير متاح حالياً · Unavailable: <code>{failedRuns.error}</code>
          </div>
        ) : failedRuns.rows.length === 0 ? (
          <p style={{ margin: 0, fontSize: 13, color: '#34D399' }}>
            لا توجد تشغيلات فاشلة أو مرفوضة حالياً · No failed or rejected runs found.
          </p>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
              <thead>
                <tr style={{ textAlign: 'start', borderBottom: '1px solid #1E4E79', color: '#94A3B8' }}>
                  <th style={{ padding: '8px 10px' }}>المهمة · Job</th>
                  <th style={{ padding: '8px 10px' }}>الحالة · Status</th>
                  <th style={{ padding: '8px 10px' }}>الخطأ · Error</th>
                  <th style={{ padding: '8px 10px' }}>الوقت · Started</th>
                </tr>
              </thead>
              <tbody>
                {failedRuns.rows.map((run) => {
                  const badge = statusBadgeStyle(run.status);
                  return (
                    <tr key={run.id} style={{ borderBottom: '1px solid rgba(30,78,121,0.45)' }}>
                      <td style={{ padding: '8px 10px', fontFamily: 'monospace', color: '#FFFFFF' }}>
                        {run.job_name || run.workflow || run.id}
                      </td>
                      <td style={{ padding: '8px 10px' }}>
                        <span style={{ padding: '2px 8px', borderRadius: 999, background: badge.bg, color: badge.color, border: `1px solid ${badge.border}`, fontSize: 11 }}>
                          {run.status || 'error'}
                        </span>
                      </td>
                      <td style={{ padding: '8px 10px', color: '#FCA5A5' }}>{run.error_message || '—'}</td>
                      <td style={{ padding: '8px 10px', color: '#94A3B8', whiteSpace: 'nowrap' }}>{fmtTime(run.started_at || run.finished_at)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section style={cardStyle}>
        <h2 style={{ margin: '0 0 12px', fontSize: 16, color: '#FFFFFF' }}>
          3. أخطاء الويب هوك · Webhook Failures (<code>webhook_logs</code>)
        </h2>
        {failedWebhooks.error ? (
          <div style={{ padding: 12, borderRadius: 8, border: '1px solid rgba(239,68,68,0.45)', background: 'rgba(239,68,68,0.1)', color: '#FCA5A5', fontSize: 13 }}>
            غير متاح حالياً · Unavailable: <code>{failedWebhooks.error}</code>
          </div>
        ) : failedWebhooks.rows.length === 0 ? (
          <p style={{ margin: 0, fontSize: 13, color: '#34D399' }}>
            لا توجد أخطاء ويب هوك حالياً · No failed or rejected webhooks found.
          </p>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
              <thead>
                <tr style={{ textAlign: 'start', borderBottom: '1px solid #1E4E79', color: '#94A3B8' }}>
                  <th style={{ padding: '8px 10px' }}>المصدر · Source</th>
                  <th style={{ padding: '8px 10px' }}>الحالة · Status</th>
                  <th style={{ padding: '8px 10px' }}>الخطأ · Error</th>
                  <th style={{ padding: '8px 10px' }}>الوقت · Created</th>
                </tr>
              </thead>
              <tbody>
                {failedWebhooks.rows.map((log) => {
                  const badge = statusBadgeStyle(log.status);
                  return (
                    <tr key={log.id} style={{ borderBottom: '1px solid rgba(30,78,121,0.45)' }}>
                      <td style={{ padding: '8px 10px', fontFamily: 'monospace', color: '#38BDF8' }}>{log.source || log.id}</td>
                      <td style={{ padding: '8px 10px' }}>
                        <span style={{ padding: '2px 8px', borderRadius: 999, background: badge.bg, color: badge.color, border: `1px solid ${badge.border}`, fontSize: 11 }}>
                          {log.status || 'error'}
                        </span>
                      </td>
                      <td style={{ padding: '8px 10px', color: '#FCA5A5' }}>{log.error_message || '—'}</td>
                      <td style={{ padding: '8px 10px', color: '#94A3B8', whiteSpace: 'nowrap' }}>{fmtTime(log.created_at)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
