'use client';

/**
 * Sierra Estates — End-to-End WhatsApp Ops Deck
 * Compact, expandable per-line "employee" monitors + role tabs
 * (All / Clients & VIP / Owners / Scraper) + real-estate pipeline health map
 * (pointing directly to any broken/stuck stage) + live scripts & feedback desk.
 *
 * All data comes from existing real endpoints — zero fabricated metrics:
 *   - gateway props from /api/admin/whatsapp/outbox
 *   - GET /api/admin/workflow-health
 *   - GET /api/admin/whatsapp-station
 *   - GET/POST /api/admin/owner-feedback
 *   - GET/PUT /api/admin/bot-scripts
 *   - GET /api/admin/whatsapp/screen?line=<id>
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { getLineRole, type WhatsAppLineRole } from '../../../../lib/openwa-config';
import MultiLineSenderCenter from './MultiLineSenderCenter';
import WhatsAppChatFeed from './WhatsAppChatFeed';

export interface OpsLine {
  id: string;
  name: string;
  status: string;
  phone?: string | null;
  pushName?: string | null;
  lastActive?: string | null;
  engineLoaded?: boolean;
  totalSent?: number;
  sentCountToday?: number;
  hasQr?: boolean;
  error?: string | null;
  role?: WhatsAppLineRole;
}

interface HarvesterStats {
  messagesProcessed?: number;
  unitsHarvested?: number;
  activeBrokersCount?: number;
  compoundsTrackedCount?: number;
  lastHarvestTime?: string | null;
}

interface WorkflowHealthData {
  ok?: boolean;
  runs?: { total?: number; failed?: number; skipped?: number; succeeded?: number };
  failures?: Array<{ job: string; at: string | null; error: string | null }>;
  webhooks?: { errors24h?: number; last?: { source: string | null; at: string | null; error: string | null } | null };
  stages?: { read?: number; stuck?: number };
}

interface StationData {
  runner?: { reachable?: boolean };
  counts?: { PENDING?: number; APPROVED?: number; REJECTED?: number; IMPORTED?: number; total?: number };
  groups?: Array<Record<string, unknown>>;
  rag?: { configured?: boolean };
  usb?: { dirConfigured?: boolean };
}

interface FeedbackStats {
  totalContacted?: number;
  totalReplied?: number;
  responseRate?: string;
  breakdown?: Record<string, number>;
}

interface FeedbackEntry {
  phone: string;
  displayPhone?: string;
  ownerName?: string;
  unitCode?: string;
  compound?: string;
  price?: string;
  category: string;
  label?: string;
  replyText?: string;
  lastStatusDate?: string;
}

interface ScriptRecord {
  key: string;
  category: string;
  title_ar: string;
  trigger_hint: string;
  body_ar: string;
  is_active: boolean;
  updated_at: string | null;
  seeded?: boolean;
}

interface ScriptGroup {
  category: string;
  scripts: ScriptRecord[];
}

type DeskTab = 'all' | 'clients' | 'owners' | 'scraper';

interface Props {
  lines: OpsLine[];
  reachable: boolean;
  harvester?: HarvesterStats | null;
  isAr: boolean;
  onPair: (lineId: string) => void;
  onRestart: (lineId: string) => void;
  onLogout: (lineId: string) => void;
  onNotify: (msg: string, kind?: 'ok' | 'bad' | 'info') => void;
  onDispatched?: () => void;
}

const fmtPhone = (p?: string | null) => {
  if (!p) return '—';
  const d = String(p).replace(/\D/g, '');
  return d ? `+${d}` : String(p);
};

const normStatus = (st?: string) => {
  const s = String(st || '').toLowerCase();
  if (s === 'ready' || s === 'connected') return 'ready';
  if (s === 'scan_qr' || s === 'awaiting_qr') return 'await';
  if (s === 'error' || s === 'signed_out' || s === 'disconnected') return 'error';
  return 'starting';
};

export default function WhatsAppOpsDeck({
  lines,
  reachable,
  harvester,
  isAr,
  onPair,
  onRestart,
  onLogout,
  onNotify,
  onDispatched,
}: Props) {
  const [tab, setTab] = useState<DeskTab>('all');
  const [expandedLine, setExpandedLine] = useState<string | null>(null);
  const [isMaximized, setIsMaximized] = useState<boolean>(false);
  const [thumbTs, setThumbTs] = useState<number>(() => Date.now());
  const [modalTs, setModalTs] = useState<number>(() => Date.now());
  const [loadingOps, setLoadingOps] = useState(false);

  const [wfHealth, setWfHealth] = useState<WorkflowHealthData | null>(null);
  const [station, setStation] = useState<StationData | null>(null);
  const [fbStats, setFbStats] = useState<FeedbackStats | null>(null);
  const [fbEntries, setFbEntries] = useState<FeedbackEntry[]>([]);
  const [syncingSheet, setSyncingSheet] = useState(false);

  const [scriptGroups, setScriptGroups] = useState<ScriptGroup[]>([]);
  const [selectedScriptKey, setSelectedScriptKey] = useState<string>('');
  const [draftBody, setDraftBody] = useState<string>('');
  const [draftActive, setDraftActive] = useState<boolean>(true);
  const [savingScript, setSavingScript] = useState(false);

  const loadOpsData = useCallback(async () => {
    setLoadingOps(true);
    try {
      const [hRes, stRes, fbRes, scRes] = await Promise.all([
        fetch('/api/admin/workflow-health', { cache: 'no-store' }).catch(() => null),
        fetch('/api/admin/whatsapp-station', { cache: 'no-store' }).catch(() => null),
        fetch('/api/admin/owner-feedback', { cache: 'no-store' }).catch(() => null),
        fetch('/api/admin/bot-scripts', { cache: 'no-store' }).catch(() => null),
      ]);
      if (hRes?.ok) {
        const j = await hRes.json().catch(() => null);
        if (j?.ok) setWfHealth(j);
      }
      if (stRes?.ok) {
        const j = await stRes.json().catch(() => null);
        if (j?.success) setStation(j);
      }
      if (fbRes?.ok) {
        const j = await fbRes.json().catch(() => null);
        if (j?.stats) setFbStats(j.stats);
        if (Array.isArray(j?.entries)) setFbEntries(j.entries.slice(0, 12));
      }
      if (scRes?.ok) {
        const j = await scRes.json().catch(() => null);
        if (j?.success && Array.isArray(j.grouped)) {
          setScriptGroups(j.grouped);
          const all: ScriptRecord[] = j.grouped.flatMap((g: ScriptGroup) => g.scripts || []);
          if (!selectedScriptKey && all.length > 0) {
            setSelectedScriptKey(all[0].key);
            setDraftBody(all[0].body_ar || '');
            setDraftActive(Boolean(all[0].is_active));
          }
        }
      }
    } finally {
      setLoadingOps(false);
    }
  }, [selectedScriptKey]);

  useEffect(() => {
    void loadOpsData();
  }, [loadOpsData]);

  // Only auto-refresh the expanded modal stream to avoid hammering Puppeteer on 5 tabs at once.
  useEffect(() => {
    if (!expandedLine) return;
    setModalTs(Date.now());
    const id = setInterval(() => setModalTs(Date.now()), 3000);
    return () => clearInterval(id);
  }, [expandedLine]);

  const allScripts = useMemo(
    () => scriptGroups.flatMap((g) => g.scripts || []),
    [scriptGroups],
  );

  const selectScript = (key: string) => {
    setSelectedScriptKey(key);
    const found = allScripts.find((s) => s.key === key);
    if (found) {
      setDraftBody(found.body_ar || '');
      setDraftActive(Boolean(found.is_active));
    }
  };

  const saveScript = async () => {
    if (!selectedScriptKey) return;
    setSavingScript(true);
    try {
      const res = await fetch('/api/admin/bot-scripts', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key: selectedScriptKey, body_ar: draftBody, is_active: draftActive }),
      });
      const json = await res.json().catch(() => null);
      if (res.ok && json?.success) {
        onNotify(isAr ? 'تم حفظ السكريبت' : `Saved script: ${selectedScriptKey}`, 'ok');
        void loadOpsData();
      } else {
        onNotify(String(json?.error || (isAr ? 'فشل الحفظ' : 'Save failed')), 'bad');
      }
    } catch {
      onNotify(isAr ? 'فشل الاتصال' : 'Network error', 'bad');
    } finally {
      setSavingScript(false);
    }
  };

  const syncSheet = async () => {
    setSyncingSheet(true);
    try {
      const res = await fetch('/api/admin/owner-feedback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'sync_sheet' }),
      });
      const json = await res.json().catch(() => null);
      if (res.ok && json?.ok) {
        onNotify(isAr ? 'تمت مزامنة الشيت بنجاح' : 'Google Sheet tabs synced', 'ok');
      } else {
        onNotify(String(json?.syncResult?.error || json?.error || (isAr ? 'تعذرت مزامنة الشيت' : 'Sheet sync failed')), 'bad');
      }
    } catch {
      onNotify(isAr ? 'فشل الاتصال' : 'Sheet sync request failed', 'bad');
    } finally {
      setSyncingSheet(false);
    }
  };

  const linesWithRole = useMemo(
    () =>
      lines.map((l) => ({
        ...l,
        resolvedRole: l.role || getLineRole(l.id, l.phone),
      })),
    [lines],
  );

  const filteredLines = useMemo(() => {
    if (tab === 'all') return linesWithRole;
    if (tab === 'clients') {
      return linesWithRole.filter((l) => l.resolvedRole === 'vip' || l.resolvedRole === 'clients');
    }
    return linesWithRole.filter((l) => l.resolvedRole === 'owners');
  }, [linesWithRole, tab]);

  const readyCount = linesWithRole.filter((l) => normStatus(l.status) === 'ready').length;
  const awaitingCount = linesWithRole.filter((l) => normStatus(l.status) === 'await').length;
  const clientLinesReady = linesWithRole.filter(
    (l) => (l.resolvedRole === 'vip' || l.resolvedRole === 'clients') && normStatus(l.status) === 'ready',
  ).length;
  const ownerLinesReady = linesWithRole.filter(
    (l) => l.resolvedRole === 'owners' && normStatus(l.status) === 'ready',
  ).length;

  // Honest 6-stage real-estate pipeline health strip pointing directly to bottlenecks
  const pipelineStages = useMemo(() => {
    const failedRuns = wfHealth?.runs?.failed ?? 0;
    const webhookErrs = wfHealth?.webhooks?.errors24h ?? 0;
    const stuckLeads = wfHealth?.stages?.stuck ?? 0;
    const pendingUnits = station?.counts?.PENDING ?? 0;
    const harvested = harvester?.unitsHarvested ?? 0;

    return [
      {
        id: 'lines',
        title: isAr ? 'خطوط الواتساب' : 'WhatsApp Lines',
        metric: `${readyCount}/${linesWithRole.length} ready`,
        state: !reachable || readyCount === 0 ? 'bad' : awaitingCount > 0 ? 'warn' : 'ok',
        detail: !reachable
          ? 'Gateway offline on :2785'
          : awaitingCount > 0
            ? `${awaitingCount} line(s) awaiting QR`
            : `Clients:${clientLinesReady} · Owners:${ownerLinesReady}`,
        href: '#iq-sec-pairing',
      },
      {
        id: 'scraper',
        title: isAr ? 'السكرابر والجروبات' : 'Group Scraper',
        metric: `${harvested} units`,
        state: !reachable ? 'bad' : ownerLinesReady === 0 ? 'warn' : 'ok',
        detail: `${harvester?.activeBrokersCount ?? 0} brokers · ${station?.groups?.length ?? 0} groups`,
        href: '/admin/whatsapp/broker-batch',
      },
      {
        id: 'inventory',
        title: isAr ? 'المخزون والشيت' : 'Inventory & Sheet',
        metric: `${station?.counts?.total ?? 0} staged`,
        state: pendingUnits > 25 ? 'warn' : station ? 'ok' : 'idle',
        detail: `${pendingUnits} pending · ${station?.counts?.IMPORTED ?? 0} imported`,
        href: '/admin/units_studio',
      },
      {
        id: 'webmap',
        title: isAr ? 'الموقع والخريطة' : 'Website & Map',
        metric: isAr ? 'روابط مباشرة' : 'Live Surface',
        state: 'ok',
        detail: 'Properties · GIS Map · Admin',
        href: '/master-map',
      },
      {
        id: 'outreach',
        title: isAr ? 'تواصل الملاك' : 'Owner Outreach',
        metric: `${fbStats?.responseRate ?? '—'} reply`,
        state: ownerLinesReady === 0 ? 'warn' : (fbStats?.totalReplied ?? 0) > 0 ? 'ok' : 'idle',
        detail: `${fbStats?.totalContacted ?? 0} contacted · ${fbStats?.totalReplied ?? 0} replied`,
        href: '#iq-sec-dailyreport',
      },
      {
        id: 'feedback',
        title: isAr ? 'الـ CRM والأعطال' : 'CRM & Health',
        metric: `${failedRuns + webhookErrs} errs`,
        state: failedRuns > 0 || webhookErrs > 0 ? 'bad' : stuckLeads > 0 ? 'warn' : wfHealth ? 'ok' : 'idle',
        detail: `${failedRuns} job fail · ${webhookErrs} wh err · ${stuckLeads} stuck`,
        href: '/admin/leads',
      },
    ];
  }, [
    isAr,
    readyCount,
    linesWithRole.length,
    reachable,
    awaitingCount,
    clientLinesReady,
    ownerLinesReady,
    harvester,
    station,
    fbStats,
    wfHealth,
  ]);

  const bottlenecks = pipelineStages.filter((st) => st.state === 'bad' || st.state === 'warn');
  const expanded = expandedLine ? linesWithRole.find((l) => l.id === expandedLine) || null : null;

  return (
    <section id="iq-sec-opsdeck" style={{ marginTop: 18, display: 'flex', flexDirection: 'column', gap: 16 }}>
      {/* ── 1. End-to-End Real-Estate Pipeline Health Strip ── */}
      <div className="iq-panel">
        <div className="iq-panel-inner">
          <div className="iq-panel-hd">
            <span className="iq-panel-ic">🧭</span>
            <span className="iq-panel-title">
              {isAr ? 'خريطة مسار العمل الشاملة (End-to-End)' : 'End-to-End Workflow & Bottleneck Radar'}
            </span>
            <span className="iq-panel-meta">
              {bottlenecks.length > 0 ? (
                <span className={`iq-chip ${bottlenecks.some((b) => b.state === 'bad') ? 'bad' : 'warn'}`}>
                  ⚠ {bottlenecks.length} {isAr ? 'تنبيه' : 'attention'}
                </span>
              ) : (
                <span className="iq-chip ok">✓ {isAr ? 'كل المراحل مستقرة' : 'All stages healthy'}</span>
              )}
              <button className="iq-btn iq-btn-ghost iq-btn-sm" onClick={() => { void loadOpsData(); setThumbTs(Date.now()); }} disabled={loadingOps}>
                {loadingOps ? '…' : '↻ Refresh'}
              </button>
              <button className="iq-btn iq-btn-gold iq-btn-sm" onClick={syncSheet} disabled={syncingSheet}>
                {syncingSheet ? '…' : '📊 Sync Sheet'}
              </button>
              <a className="iq-btn iq-btn-ghost iq-btn-sm" href="/admin/properties">Inventory</a>
              <a className="iq-btn iq-btn-ghost iq-btn-sm" href="/master-map" target="_blank" rel="noreferrer">Map</a>
              <a className="iq-btn iq-btn-ghost iq-btn-sm" href="/" target="_blank" rel="noreferrer">Website</a>
            </span>
          </div>
          <div className="iq-panel-bd">
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(175px, 1fr))', gap: 10 }}>
              {pipelineStages.map((st, idx) => {
                const borderColor =
                  st.state === 'bad'
                    ? 'rgba(248, 81, 73, 0.55)'
                    : st.state === 'warn'
                      ? 'rgba(240, 192, 64, 0.45)'
                      : st.state === 'ok'
                        ? 'rgba(46, 160, 67, 0.4)'
                        : 'var(--iq-edge)';
                const dotCls = st.state === 'bad' ? 'bad' : st.state === 'warn' ? 'warn' : st.state === 'ok' ? 'ok' : 'idle';
                const isExternal = st.href.startsWith('/') && !st.href.startsWith('/admin');
                return (
                  <a
                    key={st.id}
                    href={st.href}
                    target={isExternal ? '_blank' : undefined}
                    rel={isExternal ? 'noreferrer' : undefined}
                    style={{
                      textDecoration: 'none',
                      color: 'inherit',
                      background: 'rgba(7, 11, 29, 0.55)',
                      border: `1px solid ${borderColor}`,
                      borderRadius: 10,
                      padding: '10px 12px',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 4,
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 10, color: 'var(--iq-dim)' }}>
                      <span>{idx + 1}. {st.title}</span>
                      <span className={`iq-dot ${dotCls}`} />
                    </div>
                    <div style={{ fontSize: 14, fontWeight: 700, color: 'var(--iq-text)' }}>{st.metric}</div>
                    <div style={{ fontSize: 9.5, color: 'var(--iq-faint)', fontFamily: 'var(--iq-font-mono)' }}>{st.detail}</div>
                  </a>
                );
              })}
            </div>

            {wfHealth?.failures && wfHealth.failures.length > 0 && (
              <div style={{ marginTop: 10, padding: '8px 12px', borderRadius: 8, background: 'rgba(248,81,73,0.08)', border: '1px solid rgba(248,81,73,0.3)', fontSize: 11 }}>
                <strong style={{ color: '#f85149' }}>Latest workflow failure:</strong>{' '}
                <span className="iq-mono">{wfHealth.failures[0].job}</span> — {wfHealth.failures[0].error || 'no error detail'}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* ── 2. Compact Employee Mini-Monitors (expandable inside Admin) ── */}
      <div className="iq-panel">
        <div className="iq-panel-inner">
          <div className="iq-panel-hd">
            <span className="iq-panel-ic">👥</span>
            <span className="iq-panel-title">
              {isAr ? 'مراقبة الخطوط (كأنهم موظفين)' : 'Employee Line Desk — Compact Live Screens'}
            </span>
            <span className="iq-panel-meta">
              <div className="iq-seg">
                <button className={tab === 'all' ? 'is-active' : ''} onClick={() => setTab('all')}>All ({linesWithRole.length})</button>
                <button className={tab === 'clients' ? 'is-active' : ''} onClick={() => setTab('clients')}>Clients & VIP</button>
                <button className={tab === 'owners' ? 'is-active' : ''} onClick={() => setTab('owners')}>Owners (010)</button>
                <button className={tab === 'scraper' ? 'is-active' : ''} onClick={() => setTab('scraper')}>Scraper</button>
              </div>
              <button className="iq-btn iq-btn-ghost iq-btn-sm" onClick={() => setThumbTs(Date.now())}>
                📸 Snap All
              </button>
            </span>
          </div>
          <div className="iq-panel-bd">
            {tab === 'scraper' && (
              <div style={{ marginBottom: 10, padding: '8px 12px', borderRadius: 8, background: 'rgba(56,189,248,0.08)', border: '1px solid rgba(56,189,248,0.28)', fontSize: 11, display: 'flex', gap: 14, flexWrap: 'wrap' }}>
                <span><strong>Messages:</strong> {harvester?.messagesProcessed ?? 0}</span>
                <span><strong>Units Harvested:</strong> {harvester?.unitsHarvested ?? 0}</span>
                <span><strong>Brokers:</strong> {harvester?.activeBrokersCount ?? 0}</span>
                <span><strong>Compounds:</strong> {harvester?.compoundsTrackedCount ?? 0}</span>
                <span><strong>Last Harvest:</strong> {harvester?.lastHarvestTime ? new Date(harvester.lastHarvestTime).toLocaleString() : '—'}</span>
              </div>
            )}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: 12 }}>
              {filteredLines.map((l) => {
                const sk = normStatus(l.status);
                const roleLabel = l.resolvedRole === 'vip' ? 'VIP' : l.resolvedRole === 'clients' ? 'CLIENTS 011' : 'OWNERS / SCRAPE';
                const roleCls = l.resolvedRole === 'vip' ? 'gold' : l.resolvedRole === 'clients' ? 'ok' : 'cyan';
                const stCls = sk === 'ready' ? 'ok' : sk === 'await' ? 'warn' : sk === 'error' ? 'bad' : '';
                return (
                  <div
                    key={l.id}
                    style={{
                      background: 'rgba(7, 11, 29, 0.72)',
                      border: `1px solid ${sk === 'ready' ? 'rgba(46,160,67,0.35)' : sk === 'await' ? 'rgba(240,192,64,0.4)' : 'var(--iq-edge)'}`,
                      borderRadius: 10,
                      padding: 10,
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 7,
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                      <strong style={{ fontSize: 11.5 }}>{l.pushName && l.pushName !== l.id ? l.pushName : l.id}</strong>
                      <span className={`iq-chip ${roleCls}`} style={{ fontSize: 9 }}>{roleLabel}</span>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 10, fontFamily: 'var(--iq-font-mono)', color: 'var(--iq-dim)' }}>
                      <span>{l.id} · {fmtPhone(l.phone)}</span>
                      <span className={`iq-chip ${stCls}`} style={{ fontSize: 8.5 }}>{sk.toUpperCase()}</span>
                    </div>
                    {/* Compact live thumbnail — click to expand */}
                    <button
                      type="button"
                      onClick={() => setExpandedLine(l.id)}
                      title="Expand live screen"
                      style={{
                        padding: 0,
                        border: '1px solid rgba(148,163,184,0.18)',
                        borderRadius: 8,
                        overflow: 'hidden',
                        background: '#050814',
                        cursor: 'pointer',
                        position: 'relative',
                        height: 112,
                      }}
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={`/api/admin/whatsapp/screen?line=${encodeURIComponent(l.id)}&ts=${thumbTs}`}
                        alt={`${l.id} live preview`}
                        loading="lazy"
                        style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
                      />
                      <span
                        style={{
                          position: 'absolute',
                          right: 6,
                          bottom: 6,
                          fontSize: 9.5,
                          padding: '2px 6px',
                          borderRadius: 4,
                          background: 'rgba(7,11,29,0.82)',
                          color: 'var(--iq-gold)',
                          border: '1px solid rgba(240,192,64,0.35)',
                        }}
                      >
                        ⤢ Expand
                      </span>
                    </button>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 9.5, color: 'var(--iq-faint)', fontFamily: 'var(--iq-font-mono)' }}>
                      <span>Today: {l.sentCountToday ?? 0}</span>
                      <span>Total: {l.totalSent ?? 0}</span>
                      <span>{l.lastActive ? new Date(l.lastActive).toLocaleTimeString() : 'idle'}</span>
                    </div>
                    <div style={{ display: 'flex', gap: 5 }}>
                      <button className="iq-btn iq-btn-ghost iq-btn-sm" style={{ flex: 1 }} onClick={() => onPair(l.id)}>QR</button>
                      <button className="iq-btn iq-btn-ghost iq-btn-sm" onClick={() => onRestart(l.id)}>↻</button>
                      <button className="iq-btn iq-btn-ghost iq-btn-sm" onClick={() => onLogout(l.id)}>⏻</button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      {/* ── 2a. Unified Live WhatsApp Messages Chat (compact / expandable + inline reply) ── */}
      <WhatsAppChatFeed
        lines={lines}
        isAr={isAr}
        onNotify={onNotify}
        onExpandLineScreen={(lineId) => {
          setExpandedLine(lineId);
          setIsMaximized(false);
        }}
      />

      {/* ── 2b. Multi-Line Sender Center (CSV / Excel Paste + Command Bar + QR) ── */}
      <MultiLineSenderCenter
        lines={lines}
        scripts={allScripts}
        isAr={isAr}
        onPair={onPair}
        onNotify={onNotify}
        onDispatched={() => {
          void loadOpsData();
          onDispatched?.();
        }}
      />

      {/* ── 3. Scripts Control & Reply Feedback Performance ── */}
      <div className="iq-row r-2b">
        <div className="iq-panel">
          <div className="iq-panel-inner">
            <div className="iq-panel-hd">
              <span className="iq-panel-ic">📝</span>
              <span className="iq-panel-title">{isAr ? 'التحكم في السكريبتات والردود' : 'Scripts & Reply Templates'}</span>
              <span className="iq-panel-meta">
                <select
                  className="iq-select"
                  style={{ width: 'auto', fontSize: 10.5, padding: '4px 22px 4px 8px' }}
                  value={selectedScriptKey}
                  onChange={(e) => selectScript(e.target.value)}
                >
                  {allScripts.map((s) => (
                    <option key={s.key} value={s.key}>
                      {s.title_ar || s.key} ({s.category})
                    </option>
                  ))}
                </select>
              </span>
            </div>
            <div className="iq-panel-bd" style={{ gap: 8 }}>
              <textarea
                className="iq-textarea"
                style={{ minHeight: 130, fontSize: 12, direction: 'rtl' }}
                value={draftBody}
                onChange={(e) => setDraftBody(e.target.value)}
                placeholder="Select a script to inspect or edit..."
              />
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <label style={{ fontSize: 11, display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
                  <input type="checkbox" checked={draftActive} onChange={(e) => setDraftActive(e.target.checked)} />
                  Active
                </label>
                <button className="iq-btn iq-btn-gold iq-btn-sm" onClick={saveScript} disabled={savingScript || !selectedScriptKey}>
                  {savingScript ? 'Saving…' : '💾 Save Script'}
                </button>
              </div>
            </div>
          </div>
        </div>

        <div className="iq-panel">
          <div className="iq-panel-inner">
            <div className="iq-panel-hd">
              <span className="iq-panel-ic">📊</span>
              <span className="iq-panel-title">{isAr ? 'تقرير ردود الملاك الإيجابية' : 'Reply Outcomes & Feedback'}</span>
              <span className="iq-panel-meta">
                <span className="iq-chip ok">{fbStats?.responseRate ?? '—'} rate</span>
              </span>
            </div>
            <div className="iq-panel-bd" style={{ gap: 8 }}>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                <span className="iq-chip ok">Available: {fbStats?.breakdown?.available ?? 0}</span>
                <span className="iq-chip cyan">Negotiating: {fbStats?.breakdown?.negotiating ?? 0}</span>
                <span className="iq-chip gold">Broker: {fbStats?.breakdown?.broker ?? 0}</span>
                <span className="iq-chip bad">Unavailable: {fbStats?.breakdown?.unavailable ?? 0}</span>
                <span className="iq-chip warn">Opt-out: {fbStats?.breakdown?.opt_out ?? 0}</span>
              </div>
              {fbEntries.length === 0 ? (
                <div style={{ fontSize: 11, color: 'var(--iq-dim)', padding: '18px 0', textAlign: 'center' }}>
                  No feedback rows returned yet.
                </div>
              ) : (
                <div className="iq-table-wrap" style={{ maxHeight: 170, overflowY: 'auto' }}>
                  <table className="iq-table">
                    <thead>
                      <tr>
                        <th>Phone</th>
                        <th>Unit</th>
                        <th>Outcome</th>
                        <th>Reply</th>
                      </tr>
                    </thead>
                    <tbody>
                      {fbEntries.map((r, i) => (
                        <tr key={`${r.phone}-${i}`}>
                          <td className="iq-mono">{r.displayPhone || r.phone}</td>
                          <td className="iq-mono">{r.unitCode || r.compound || '—'}</td>
                          <td><span className={`iq-chip ${r.category === 'available' ? 'ok' : r.category === 'negotiating' ? 'cyan' : r.category === 'broker' ? 'gold' : 'warn'}`}>{r.category}</span></td>
                          <td style={{ maxWidth: 180, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.replyText || '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* ── 4. Compact Dockable / Expandable Live Screen Window ── */}
      {expanded && (
        <div
          role="dialog"
          aria-modal={isMaximized ? 'true' : 'false'}
          onClick={isMaximized ? () => setExpandedLine(null) : undefined}
          style={
            isMaximized
              ? {
                  position: 'fixed',
                  inset: 0,
                  background: 'rgba(3, 6, 18, 0.86)',
                  zIndex: 1000,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  padding: 20,
                }
              : {
                  position: 'fixed',
                  right: 18,
                  bottom: 18,
                  zIndex: 990,
                  width: 'min(390px, 92vw)',
                }
          }
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              width: isMaximized ? 'min(1120px, 96vw)' : '100%',
              maxHeight: isMaximized ? '92vh' : '62vh',
              background: '#0b1120',
              border: '1px solid rgba(240,192,64,0.45)',
              boxShadow: '0 16px 48px rgba(0,0,0,0.65)',
              borderRadius: 12,
              padding: isMaximized ? 14 : 10,
              display: 'flex',
              flexDirection: 'column',
              gap: 8,
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <strong style={{ fontSize: isMaximized ? 13 : 11.5 }}>{expanded.id}</strong>
                <span className="iq-mono" style={{ fontSize: 10, color: 'var(--iq-dim)' }}>{fmtPhone(expanded.phone)}</span>
                <span className="iq-chip gold" style={{ fontSize: 9 }}>{expanded.resolvedRole.toUpperCase()}</span>
                <span className={`iq-chip ${normStatus(expanded.status) === 'ready' ? 'ok' : 'warn'}`} style={{ fontSize: 9 }}>{expanded.status}</span>
              </div>
              <div style={{ display: 'flex', gap: 5 }}>
                <button className="iq-btn iq-btn-ghost iq-btn-sm" onClick={() => setModalTs(Date.now())} title="Refresh">📸</button>
                <button className="iq-btn iq-btn-ghost iq-btn-sm" onClick={() => onPair(expanded.id)}>QR</button>
                <button className="iq-btn iq-btn-ghost iq-btn-sm" onClick={() => onRestart(expanded.id)} title="Restart">↻</button>
                <button className="iq-btn iq-btn-ghost iq-btn-sm" onClick={() => setIsMaximized((v) => !v)}>
                  {isMaximized ? '⤡ Mini' : '⤢ Max'}
                </button>
                <button className="iq-btn iq-btn-gold iq-btn-sm" onClick={() => { setIsMaximized(false); setExpandedLine(null); }}>✕</button>
              </div>
            </div>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              key={`${expanded.id}-${modalTs}`}
              src={`/api/admin/whatsapp/screen?line=${encodeURIComponent(expanded.id)}&ts=${modalTs}`}
              alt={`${expanded.id} live screen`}
              style={{
                width: '100%',
                height: isMaximized ? undefined : 220,
                maxHeight: isMaximized ? '76vh' : 240,
                objectFit: 'contain',
                borderRadius: 8,
                background: '#050814',
              }}
            />
            {!isMaximized && (
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 9.5, color: 'var(--iq-faint)', fontFamily: 'var(--iq-font-mono)' }}>
                <span>Today: {expanded.sentCountToday ?? 0} · Total: {expanded.totalSent ?? 0}</span>
                <button className="iq-btn iq-btn-ghost iq-btn-sm" style={{ padding: '1px 6px', fontSize: 9 }} onClick={() => onLogout(expanded.id)}>⏻ Logout</button>
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
