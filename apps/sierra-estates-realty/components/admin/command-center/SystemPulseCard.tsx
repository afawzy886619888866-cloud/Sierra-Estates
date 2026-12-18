'use client';

import { pollWhileVisible, POLL_FLOOR_MS } from './useVisiblePoll';

/**
 * System Pulse - the local bridge card.
 *
 * Everything the owner runs on his PC (workflow runner, OpenWA WhatsApp lines,
 * RAG harvester, n8n, the tunnel, sheet sync) reports through ONE heartbeat
 * into Supabase. This card reads only /api/admin/system-state, which reads only
 * that row. When the PC stops reporting the card goes stale, then offline, and
 * says the age out loud - it never renders a stale number as if it were current.
 *
 * States: live (<3m) · stale (3-15m) · offline (>15m) · never (no heartbeat yet).
 */
import React, { useEffect, useMemo, useState } from 'react';
import { Activity, Bot, Clock, MessageCircle, RefreshCw, Radio, Workflow, Wifi } from 'lucide-react';

type LocalState = 'live' | 'stale' | 'offline' | 'never';

interface Heartbeat {
  id?: string;
  host?: string | null;
  runner_up?: boolean | null;
  runner_detail?: string | null;
  wa_lines_active?: number | null;
  wa_lines_total?: number | null;
  wa_total_sent?: number | null;
  harvester_units?: number | null;
  harvester_broken?: number | null;
  harvester_last_at?: string | null;
  n8n_reachable?: boolean | null;
  n8n_last_run_at?: string | null;
  tunnel_url?: string | null;
  last_sheet_sync_at?: string | null;
  updated_at?: string | null;
}

interface SystemState {
  ok: boolean;
  state: LocalState;
  heartbeatAgeMs: number | null;
  checkedAt: string;
  readError?: string | null;
  thresholds?: { freshMs: number; staleMs: number };
  heartbeat: Heartbeat | null;
}

const STR = {
  en: {
    title: 'System Pulse',
    sub: 'Your PC, live through one heartbeat',
    live: 'LIVE',
    stale: 'STALE',
    offline: 'PC OFF',
    never: 'NO SIGNAL',
    neverHint: 'No heartbeat has arrived yet. Run scripts/local/heartbeat.mjs on the PC.',
    offlineHint: 'The PC stopped reporting. Numbers below are the last known values, not current.',
    staleHint: 'The heartbeat is late. Values are probably a minute or two behind.',
    runner: 'Workflow runner',
    lines: 'WhatsApp lines',
    harvester: 'RAG harvester',
    n8n: 'n8n',
    tunnel: 'Tunnel',
    sheet: 'Sheet sync',
    up: 'UP',
    down: 'DOWN',
    reachable: 'reachable',
    unreachable: 'unreachable',
    units: 'units',
    broken: 'unpinned',
    sent: 'sent',
    age: 'age',
    ago: 'ago',
    neverAt: 'never',
    refresh: 'Refresh',
  },
  ar: {
    title: 'نبض النظام',
    sub: 'جهازك، حي من خلال نبضة واحدة',
    live: 'شغال',
    stale: 'متأخر',
    offline: 'الجهاز مقفول',
    never: 'لا إشارة',
    neverHint: 'لم تصل أي نبضة بعد. شغّل scripts/local/heartbeat.mjs على الجهاز.',
    offlineHint: 'الجهاز توقف عن الإرسال. الأرقام أدناه آخر ما وصل، وليست حالية.',
    staleHint: 'النبضة متأخرة. الأرقام غالبًا متأخرة دقيقة أو دقيقتين.',
    runner: 'مشغّل الوركفلو',
    lines: 'خطوط واتساب',
    harvester: 'حاصد الوحدات',
    n8n: 'n8n',
    tunnel: 'النفق',
    sheet: 'مزامنة الشيت',
    up: 'شغال',
    down: 'واقف',
    reachable: 'متاح',
    unreachable: 'غير متاح',
    units: 'وحدة',
    broken: 'بلا إحداثيات',
    sent: 'مُرسل',
    age: 'العمر',
    ago: 'مضت',
    neverAt: 'أبدًا',
    refresh: 'تحديث',
  },
} as const;

type Lang = keyof typeof STR;

function fmtAge(ms: number | null, lang: Lang): string {
  const t = STR[lang];
  if (ms == null) return t.neverAt;
  const s = Math.round(ms / 1000);
  if (s < 90) return lang === 'ar' ? `${s} ثانية` : `${s}s`;
  const m = Math.round(s / 60);
  if (m < 90) return lang === 'ar' ? `${m} دقيقة` : `${m}m`;
  const h = Math.round(m / 60);
  if (h < 48) return lang === 'ar' ? `${h} ساعة` : `${h}h`;
  const d = Math.round(h / 24);
  return lang === 'ar' ? `${d} يوم` : `${d}d`;
}

function tone(state: LocalState): { color: string; bg: string } {
  switch (state) {
    case 'live':
      return { color: '#2ecc71', bg: 'rgba(46,204,113,0.14)' };
    case 'stale':
      return { color: '#f5b041', bg: 'rgba(245,176,65,0.16)' };
    case 'offline':
      return { color: '#e74c3c', bg: 'rgba(231,76,60,0.16)' };
    default:
      return { color: '#8a94a6', bg: 'rgba(138,148,166,0.16)' };
  }
}

export default function SystemPulseCard({ lang = 'en' }: { lang?: Lang }) {
  const t = STR[lang] ?? STR.en;
  const [data, setData] = useState<SystemState | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [fetchedAt, setFetchedAt] = useState<number>(() => Date.now());
  const [now, setNow] = useState<number>(() => Date.now());
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    fetch('/api/admin/system-state', { cache: 'no-store' })
      .then((res) => {
        if (!res.ok) throw new Error(res.status === 401 ? 'unauthorized' : `HTTP ${res.status}`);
        return res.json();
      })
      .then((json: SystemState) => {
        if (cancelled) return;
        setData(json);
        setError(json.readError ?? null);
        setFetchedAt(Date.now());
        setLoading(false);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : 'failed');
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [tick]);

  // Re-render every 5s so the ages keep counting up between fetches, and refetch
  // every 30s so a heartbeat that starts or stops is noticed.
  useEffect(() => {
    // The age counters tick locally; nothing is fetched. The fetch is the poll
    // below, which stops while the tab is hidden and never runs faster than the
    // console floor.
    const clock = setInterval(() => setNow(Date.now()), 5000);
    const stopPoll = pollWhileVisible(() => setTick((n) => n + 1), POLL_FLOOR_MS);
    return () => {
      clearInterval(clock);
      stopPoll();
    };
  }, []);

  const ageMs = useMemo(() => {
    if (!data) return null;
    if (data.heartbeatAgeMs == null) return null;
    // Grow the server-reported age by the time elapsed since it was fetched.
    return data.heartbeatAgeMs + Math.max(0, now - fetchedAt);
  }, [data, now, fetchedAt]);

  const state: LocalState = useMemo(() => {
    if (!data) return 'never';
    if (ageMs == null) return 'never';
    const fresh = data.thresholds?.freshMs ?? 180000;
    const stale = data.thresholds?.staleMs ?? 900000;
    return ageMs <= fresh ? 'live' : ageMs <= stale ? 'stale' : 'offline';
  }, [data, ageMs]);

  const hb = data?.heartbeat ?? null;
  const c = tone(state);
  const stateLabel = t[state];
  const hint =
    state === 'live'
      ? null
      : state === 'stale'
        ? t.staleHint
        : state === 'offline'
          ? t.offlineHint
          : t.neverHint;

  const tile: React.CSSProperties = {
    border: '1px solid rgba(255,255,255,0.08)',
    borderRadius: 12,
    padding: '10px 12px',
    background: 'rgba(255,255,255,0.02)',
    minWidth: 0,
  };
  const k: React.CSSProperties = {
    fontSize: 10,
    letterSpacing: '0.08em',
    textTransform: 'uppercase',
    opacity: 0.6,
    marginBottom: 4,
    display: 'flex',
    alignItems: 'center',
    gap: 6,
  };
  const v: React.CSSProperties = { fontSize: 20, fontWeight: 700, lineHeight: 1.15 };
  const sub: React.CSSProperties = { fontSize: 11, opacity: 0.65, marginTop: 2 };

  const dim = state === 'offline' || state === 'never' ? 0.55 : 1;

  return (
    <section className="dg-row-pulse" aria-label={t.title}>
      <div className="dg-card">
        <div className="dg-card-h" style={{ justifyContent: 'space-between' }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
            <Activity />
            <span className="dg-card-title">{t.title}</span>
          </span>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 10 }}>
            <span
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                padding: '4px 10px',
                borderRadius: 999,
                background: c.bg,
                color: c.color,
                fontSize: 11,
                fontWeight: 700,
                letterSpacing: '0.06em',
              }}
            >
              <Radio size={12} />
              {stateLabel}
              {ageMs != null ? ` · ${fmtAge(ageMs, lang)}` : ''}
            </span>
            <button
              type="button"
              onClick={() => setTick((n) => n + 1)}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                background: 'transparent',
                border: '1px solid rgba(255,255,255,0.14)',
                color: 'inherit',
                borderRadius: 8,
                padding: '4px 10px',
                fontSize: 11,
                cursor: 'pointer',
              }}
              aria-label={t.refresh}
            >
              <RefreshCw size={12} className={loading ? 'spin' : undefined} />
              {t.refresh}
            </button>
          </span>
        </div>

        <div style={{ fontSize: 11, opacity: 0.6, marginTop: 2 }}>
          {t.sub}
          {hb?.host ? ` · ${hb.host}` : ''}
          {hb?.updated_at ? ` · ${new Date(hb.updated_at).toLocaleTimeString()}` : ''}
        </div>

        {hint ? (
          <div
            style={{
              marginTop: 10,
              fontSize: 12,
              padding: '8px 10px',
              borderRadius: 10,
              background: c.bg,
              color: c.color,
            }}
          >
            {hint}
          </div>
        ) : null}
        {error && state === 'live' ? (
          <div style={{ marginTop: 8, fontSize: 11, color: '#f5b041' }}>{error}</div>
        ) : null}

        <div
          style={{
            marginTop: 12,
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))',
            gap: 10,
            opacity: dim,
          }}
        >
          <div style={tile}>
            <div style={k}>
              <Workflow size={12} />
              {t.runner}
            </div>
            <div style={{ ...v, color: hb?.runner_up ? '#2ecc71' : '#e74c3c' }}>
              {hb?.runner_up ? t.up : t.down}
            </div>
            <div style={sub}>{hb?.runner_detail || '—'}</div>
          </div>

          <div style={tile}>
            <div style={k}>
              <MessageCircle size={12} />
              {t.lines}
            </div>
            <div style={{ ...v, color: (hb?.wa_lines_active ?? 0) > 0 ? '#2ecc71' : '#f5b041' }}>
              {hb?.wa_lines_active ?? 0}/{hb?.wa_lines_total ?? 0}
            </div>
            <div style={sub}>
              {hb?.wa_total_sent ?? 0} {t.sent}
            </div>
          </div>

          <div style={tile}>
            <div style={k}>
              <Bot size={12} />
              {t.harvester}
            </div>
            <div style={v}>
              {hb?.harvester_units ?? 0} <span style={{ fontSize: 12, opacity: 0.6 }}>{t.units}</span>
            </div>
            <div style={sub}>
              {hb?.harvester_broken ?? 0} {t.broken}
              {hb?.harvester_last_at ? ` · ${fmtAge(Date.parse(hb.harvester_last_at) ? now - Date.parse(hb.harvester_last_at) : null, lang)}` : ''}
            </div>
          </div>

          <div style={tile}>
            <div style={k}>
              <Wifi size={12} />
              {t.n8n}
            </div>
            <div style={{ ...v, color: hb?.n8n_reachable ? '#2ecc71' : '#e74c3c' }}>
              {hb?.n8n_reachable ? t.reachable : t.unreachable}
            </div>
            <div style={sub}>
              {t.age}:{' '}
              {hb?.n8n_last_run_at
                ? fmtAge(now - Date.parse(hb.n8n_last_run_at), lang)
                : t.neverAt}
            </div>
          </div>

          <div style={tile}>
            <div style={k}>
              <Radio size={12} />
              {t.tunnel}
            </div>
            <div style={{ ...v, fontSize: 12, wordBreak: 'break-all' }}>
              {hb?.tunnel_url ? hb.tunnel_url.replace(/^https?:\/\//, '') : '—'}
            </div>
            <div style={sub}>{hb?.tunnel_url ? 'https' : ''}</div>
          </div>

          <div style={tile}>
            <div style={k}>
              <Clock size={12} />
              {t.sheet}
            </div>
            <div style={{ ...v, fontSize: 16 }}>
              {hb?.last_sheet_sync_at ? fmtAge(now - Date.parse(hb.last_sheet_sync_at), lang) : t.neverAt}
            </div>
            <div style={sub}>{t.ago}</div>
          </div>
        </div>
      </div>
    </section>
  );
}
