'use client';

/**
 * SIERRA ESTATES — UNIFIED ADMIN COMMAND CENTER · shared primitives
 *
 * The design-system layer for the /admin command-center routes (overview,
 * pipeline, properties, leads, bots, applicants): Deep Navy and Royal Gold
 * surfaces (see app/(en)/admin/command-center.css), KPI widgets, pills, modals,
 * loading/empty/error states and the API fetch hook every console view shares.
 *
 * These are intentionally framework-light (no external UI kit): the legacy
 * Intelligence OS portal keeps its own stack, and the command center stays
 * deterministic, typed and dependency-free.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { ConsoleStatus } from '@/components/admin/console/ConsoleHeader';
import { AlertTriangle, Inbox, Loader2, RefreshCw, Wifi, WifiOff } from 'lucide-react';

// ─── Formatting ────────────────────────────────────────────────────────────

/** EGP currency with compact magnitude (2.4M / 18.5K). */
export function formatCurrency(value: number, currency = 'EGP'): string {
  if (!Number.isFinite(value)) return '—';
  const abs = Math.abs(value);
  const sign = value < 0 ? '-' : '';
  const symbol = currency === 'EGP' ? 'EGP' : currency;
  if (abs >= 1_000_000_000) return `${sign}${(abs / 1_000_000_000).toFixed(2)}B ${symbol}`;
  if (abs >= 1_000_000) return `${sign}${(abs / 1_000_000).toFixed(2)}M ${symbol}`;
  if (abs >= 10_000) return `${sign}${(abs / 1_000).toFixed(1)}K ${symbol}`;
  return `${sign}${abs.toLocaleString('en-US')} ${symbol}`;
}

export function formatNumber(value: number): string {
  return Number.isFinite(value) ? value.toLocaleString('en-US') : '—';
}

export function timeAgo(input: unknown): string {
  if (!input) return '—';
  const t = typeof input === 'string' ? Date.parse(input) : Number(input);
  if (!Number.isFinite(t)) return '—';
  const diff = Date.now() - t;
  const mins = Math.floor(diff / 60_000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days}d ago`;
  return new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

// ─── API fetch hook ────────────────────────────────────────────────────────

export interface ApiState<T> {
  data: T | null;
  loading: boolean;
  error: string | null;
  /** 401 from the admin guard — the console renders the sign-in prompt. */
  unauthorized: boolean;
  reload: () => void;
  setData: React.Dispatch<React.SetStateAction<T | null>>;
}

export function useAdminApi<T>(url: string, deps: unknown[] = []): ApiState<T> {
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [unauthorized, setUnauthorized] = useState(false);
  const [tick, setTick] = useState(0);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    fetch(url, { cache: 'no-store' })
      .then(async (res) => {
        if (res.status === 401) {
          setUnauthorized(true);
          throw new Error('unauthorized');
        }
        setUnauthorized(false);
        const body = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(body?.error ?? `Request failed (${res.status})`);
        }
        return body as T;
      })
      .then((body) => {
        if (!cancelled && mounted.current) setData(body);
      })
      .catch((err: unknown) => {
        if (cancelled || !mounted.current) return;
        if (err instanceof Error && err.message === 'unauthorized') {
          setError(null);
          setData(null);
        } else {
          setError(err instanceof Error ? err.message : 'Unexpected error');
        }
      })
      .finally(() => {
        if (!cancelled && mounted.current) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url, tick, ...deps]);

  const reload = useCallback(() => setTick((n) => n + 1), []);

  return { data, loading, error, unauthorized, reload, setData };
}

/** POST/PATCH helper with JSON body; resolves to {ok, status, body}. */
export async function mutateApi(
  url: string,
  method: 'POST' | 'PATCH' | 'DELETE',
  body?: unknown,
): Promise<{ ok: boolean; status: number; body: Record<string, unknown> }> {
  const res = await fetch(url, {
    method,
    headers: body !== undefined ? { 'content-type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const parsed = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  return { ok: res.ok, status: res.status, body: parsed };
}

// ─── Layout primitives ─────────────────────────────────────────────────────

export function CcPageShell({
  eyebrow,
  title,
  subtitle,
  actions,
  status,
  children,
}: {
  eyebrow: string;
  title: string;
  subtitle?: string;
  actions?: React.ReactNode;
  /** What the instrument reports, for the header band's centre pill. */
  status?: ConsoleStatus;
  children: React.ReactNode;
}) {
  /**
   * ONE CHROME, NOT TWO (owner, 2026-12-24 02:00: "the whole admin page should
   * be one"). This used to render a second full page chrome: its own 100dvh
   * wrapper, its own ConsoleHeader band and its own <h1> with the section title
   * — on top of the console shell that already draws a rail and a header. That
   * is why an old section looked like a different product from the board.
   *
   * It is a content wrapper now. The title, the subtitle and the status line
   * live in components/admin/console-sections.ts, so the shell's header says
   * them once; what stays here is the section's own controls, in a subordinate
   * toolbar row, because a section's buttons belong to that section and a shared
   * header must not change as you move.
   *
   * `eyebrow`, `title`, `subtitle` and `status` stay in the signature so no
   * caller has to change: they are simply not rendered any more.
   */
  void eyebrow;
  void title;
  void subtitle;
  void status;

  return (
    <div className="cc-page-shell is-in-shell">
      {actions ? <div className="cc-toolbar">{actions}</div> : null}
      {children}
    </div>
  );
}

export function CcRealtimeBadge({ connected }: { connected: boolean }) {
  return (
    <span
      className="cc-status-badge"
      title={
        connected
          ? 'Supabase Realtime CDC connected — updates stream live'
          : 'Realtime disconnected — showing last known snapshot'
      }
    >
      {connected ? (
        <Wifi className="h-3.5 w-3.5" style={{ color: 'var(--clay-green)' }} />
      ) : (
        <WifiOff className="h-3.5 w-3.5 opacity-50" />
      )}
      {connected ? (
        <>
          <span className="cc-live-dot" aria-hidden />
          Live · CDC
        </>
      ) : (
        'Offline'
      )}
    </span>
  );
}

/**
 * Honest refresh badge for screens that POLL rather than subscribe.
 */
export function CcAutoRefreshBadge({ seconds, lastSync }: { seconds: number; lastSync?: string | null }) {
  return (
    <span
      className="cc-status-badge"
      title={
        lastSync
          ? `Auto-refresh every ${seconds}s — last snapshot ${lastSync}`
          : `Auto-refresh every ${seconds}s`
      }
    >
      <RefreshCw className="h-3.5 w-3.5" style={{ color: 'var(--clay-green)' }} aria-hidden />
      Auto · {seconds}s
      {lastSync ? <span style={{ color: 'var(--clay-text-faint)' }}>· {lastSync}</span> : null}
    </span>
  );
}

export function CcButton({
  variant = 'ghost',
  loading = false,
  children,
  ...rest
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'gold' | 'ghost' | 'danger';
  loading?: boolean;
}) {
  const variantClass =
    variant === 'gold' ? 'cc-btn cc-btn-gold' : variant === 'danger' ? 'cc-btn cc-btn-danger' : 'cc-btn cc-btn-ghost';
  return (
    <button {...rest} disabled={rest.disabled || loading} className={`${variantClass} ${rest.className ?? ''}`}>
      {loading ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}
      {children}
    </button>
  );
}

export function CcCard({
  raised = false,
  hover = false,
  className = '',
  children,
}: {
  raised?: boolean;
  hover?: boolean;
  className?: string;
  children: React.ReactNode;
}) {
  const base = raised ? 'cc-glass-raised' : 'cc-glass';
  const motion = hover ? 'cc-glass-hover' : '';
  return <div className={`${base} ${motion} ${className}`}>{children}</div>;
}

// ─── KPI widget ────────────────────────────────────────────────────────────

export function CcKpi({
  label,
  value,
  sub,
  icon,
  tone = 'gold',
  progress,
  href,
}: {
  label: string;
  value: string;
  sub?: string;
  icon?: React.ReactNode;
  tone?: 'gold' | 'green' | 'azure' | 'neutral';
  /** 0..100 — renders the progress rail when provided. */
  progress?: number;
  href?: string;
}) {
  const toneStyle: React.CSSProperties =
    tone === 'green'
      ? { color: 'var(--clay-green)' }
      : tone === 'azure'
        ? { color: 'var(--clay-accent)' }
        : tone === 'neutral'
          ? { color: 'var(--clay-text)' }
          : { color: 'var(--clay-gold)' };
  const progressPct = typeof progress === 'number' ? Math.min(100, Math.max(0, progress)) : null;

  const inner = (
    <div className="cc-glass cc-glass-hover relative overflow-hidden p-5 sm:p-6 h-full">
      <div className="flex items-start justify-between gap-3">
        <p className="text-xs font-semibold" style={{ color: 'var(--clay-text-muted)' }}>
          {label}
        </p>
        {icon && <span className="shrink-0" style={toneStyle}>{icon}</span>}
      </div>
      <p className="cc-num mt-3 text-2xl sm:text-3xl font-bold" style={toneStyle}>{value}</p>
      {sub && <p className="mt-1.5 text-xs" style={{ color: 'var(--clay-text-faint)' }}>{sub}</p>}
      {progressPct !== null && (
        <div className="mt-4">
          <div
            className="h-2 w-full overflow-hidden rounded-full"
            style={{ background: 'var(--clay-inset)', boxShadow: 'var(--clay-shadow-pressed)' }}
          >
            <div
              className="h-full rounded-full transition-all duration-700"
              style={{
                width: `${progressPct}%`,
                background:
                  progressPct >= 90
                    ? 'var(--clay-green)'
                    : progressPct >= 60
                      ? 'var(--clay-amber)'
                      : 'var(--clay-red)',
              }}
            />
          </div>
          <p className="mt-1.5 text-[11px]" style={{ color: 'var(--clay-text-faint)' }}>
            {progressPct >= 90 ? 'Target met (≥ 90%)' : `${progressPct}% · target 90%`}
          </p>
        </div>
      )}
    </div>
  );

  return href ? (
    <a href={href} className="block h-full focus:outline-none focus-visible:ring-2 focus-visible:ring-gold-500/60 rounded-[20px]">
      {inner}
    </a>
  ) : (
    inner
  );
}

// ─── Pills & badges ────────────────────────────────────────────────────────

export type PillTone = 'gold' | 'green' | 'red' | 'azure' | 'neutral' | 'amber';

export function CcPill({ tone = 'neutral', children }: { tone?: PillTone; children: React.ReactNode }) {
  return <span className={`cc-pill cc-pill-${tone}`}>{children}</span>;
}

/** Lead score pill — semantic tone by decile. */
export function CcScorePill({ score }: { score: number }) {
  const tone: PillTone = score >= 80 ? 'gold' : score >= 60 ? 'amber' : score >= 40 ? 'azure' : 'neutral';
  return <CcPill tone={tone}>Score {Math.round(score)}</CcPill>;
}

// ─── States ────────────────────────────────────────────────────────────────

export function CcSpinner({ label = 'Loading' }: { label?: string }) {
  return (
    <div
      className="flex items-center justify-center gap-3 py-14 text-sm"
      style={{ color: 'var(--clay-text-muted)' }}
      role="status"
      aria-live="polite"
    >
      <Loader2 className="h-5 w-5 animate-spin" style={{ color: 'var(--clay-accent)' }} aria-hidden />
      {label}…
    </div>
  );
}

export function CcSkeletonGrid({ count = 5 }: { count?: number }) {
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-5">
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="cc-glass p-6">
          <div className="cc-skeleton h-3 w-24" />
          <div className="cc-skeleton mt-4 h-8 w-32" />
          <div className="cc-skeleton mt-3 h-3 w-20" />
        </div>
      ))}
    </div>
  );
}

export function CcEmpty({ title, hint }: { title: string; hint?: string }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 py-14 text-center">
      <Inbox className="h-8 w-8" style={{ color: 'var(--clay-text-faint)' }} aria-hidden />
      <p className="text-sm font-semibold" style={{ color: 'var(--clay-text)' }}>{title}</p>
      {hint && <p className="max-w-sm text-xs leading-relaxed" style={{ color: 'var(--clay-text-muted)' }}>{hint}</p>}
    </div>
  );
}

export function CcError({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="cc-glass flex flex-col items-center gap-3 py-12 text-center" role="alert">
      <AlertTriangle className="h-8 w-8" style={{ color: 'var(--clay-red)' }} aria-hidden />
      <p className="max-w-md text-sm" style={{ color: 'var(--clay-text-muted)' }}>{message}</p>
      {onRetry && (
        <CcButton variant="gold" onClick={onRetry}>
          <RefreshCw className="h-4 w-4" aria-hidden /> Retry
        </CcButton>
      )}
    </div>
  );
}

export function CcUnauthorized() {
  return (
    <CcCard className="p-10 text-center max-w-lg mx-auto" raised>
      <p className="text-xs font-semibold" style={{ color: 'var(--clay-gold)' }}>
        Sierra Estates · Admin Console
      </p>
      <h2 className="mt-2 text-xl font-bold" style={{ color: 'var(--clay-text)' }}>
        Staff sign-in required
      </h2>
      <p className="mx-auto mt-2 max-w-md text-sm leading-relaxed" style={{ color: 'var(--clay-text-muted)' }}>
        This console reads live operational data from Supabase under row-level security. Sign in
        with an authorized executive account to continue.
      </p>

      <div className="mt-6">
        <a href="/admin/login" className="cc-btn cc-btn-gold w-full">
          Sign in to Admin Portal
        </a>
      </div>
    </CcCard>
  );
}

// ─── Modal ─────────────────────────────────────────────────────────────────

export function CcModal({
  open,
  onClose,
  title,
  subtitle,
  children,
  wide = false,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  children: React.ReactNode;
  wide?: boolean;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[80] flex items-start justify-center overflow-y-auto p-4 backdrop-blur-sm sm:p-8"
      style={{ background: 'rgba(9, 17, 32, 0.45)' }}
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className={`cc-glass-raised my-auto w-full ${wide ? 'max-w-4xl' : 'max-w-xl'} p-6 sm:p-8`}
        style={{ animation: 'ccModalIn 260ms cubic-bezier(0.16,1,0.3,1)' }}
      >
        <div className="mb-5 flex items-start justify-between gap-4">
          <div>
            <h2 className="text-lg font-bold" style={{ color: 'var(--clay-text)' }}>{title}</h2>
            {subtitle && (
              <p className="mt-1 text-xs" style={{ color: 'var(--clay-text-muted)' }}>
                {subtitle}
              </p>
            )}
          </div>
          <button
            onClick={onClose}
            className="cc-btn cc-btn-ghost"
            style={{ minHeight: 32, padding: '0 10px', fontSize: 11 }}
            aria-label="Close dialog"
          >
            ESC
          </button>
        </div>
        {children}
      </div>
      <style>{`@keyframes ccModalIn { from { opacity: 0; transform: translateY(14px) scale(0.985); } to { opacity: 1; transform: none; } }`}</style>
    </div>
  );
}

/** Definition list row used inside detail modals. */
export function CcField({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div
      className="flex items-baseline justify-between gap-4 py-2.5 last:border-0"
      style={{ borderBottom: '1px solid var(--clay-hair)' }}
    >
      <dt className="text-xs font-semibold" style={{ color: 'var(--clay-text-muted)' }}>
        {label}
      </dt>
      <dd className="text-right text-sm" style={{ color: 'var(--clay-text)' }}>
        {children}
      </dd>
    </div>
  );
}
