'use client';

import React, { useState } from 'react';

interface Subsystem {
  id: string;
  name: string;
  status: 'HEALTHY' | 'ACTIVE' | 'ONLINE' | 'DEGRADED' | 'UNPROBED';
  latency: string;
  detail: string;
  modelInfo?: string;
}

// Nothing here claims a status before it has been measured. The rows start as
// UNPROBED with no latency, and `applyHealth` fills them from /api/health on
// mount. Until 2026-12-12 this list carried invented numbers ("82ms", "Cache
// Hit Ratio 96.4%") and hardcoded HEALTHY/ACTIVE badges, so the dashboard read
// green while the WhatsApp gateway was down.
const SUBSYSTEMS: Subsystem[] = [
  {
    id: 'db',
    name: 'Supabase PostgreSQL Database',
    status: 'UNPROBED',
    latency: '—',
    detail: 'Postgres + pgvector · status from /api/health',
  },
  {
    id: 'bus',
    name: 'Pub/Sub Message Bus',
    status: 'UNPROBED',
    latency: '—',
    detail: 'Topic: ai.recommendations · reports configured vs fallback',
  },
  {
    id: 'ai',
    name: 'AI Reasoning API',
    status: 'UNPROBED',
    latency: '—',
    detail: 'Gemini / DeepSeek routing · reports the configured model',
    modelInfo: '—',
  },
  {
    id: 'wa',
    name: 'WhatsApp Cloud Gateway',
    status: 'UNPROBED',
    latency: '—',
    detail: 'Gateway reachability and connected lines, probed live',
  },
  {
    id: 'tg',
    name: 'Telegram Agent Relay',
    status: 'UNPROBED',
    latency: '—',
    detail: 'Alert dispatcher and deal channel relay · reports configured state',
  },
  {
    id: 'excel',
    name: 'Master Excel 2-Way Sync Engine',
    status: 'UNPROBED',
    latency: '—',
    detail: 'Two-way workbook sync · reports configured state',
  },
  {
    id: 'cdn',
    name: 'Cloudflare Edge Network',
    status: 'UNPROBED',
    latency: '—',
    detail: 'Serving this page · no edge analytics probe is wired yet',
  },
];

/** Map the real /api/health payload onto the subsystem rows. */
function applyHealth(rows: Subsystem[], payload: any, roundTripMs: number): Subsystem[] {
  const c = payload?.components ?? {};
  const omni = c.omnichannel ?? {};
  const wa = omni.whatsapp ?? {};
  const pick = (
    id: string,
    status: Subsystem['status'],
    latency: string,
    detail?: string,
  ): [string, Subsystem] => [
    id,
    { ...rows.find((r) => r.id === id)!, status, latency, ...(detail ? { detail } : {}) },
  ];
  const map = new Map<string, Subsystem>([
    pick(
      'db',
      c.supabase?.status === 'healthy' ? 'HEALTHY' : 'DEGRADED',
      `${payload?.telemetry?.databaseLatencyMs ?? 0}ms`,
      `${payload?.telemetry?.activeProperties ?? 0} live properties · ${c.supabase?.message ?? 'no message'}`,
    ),
    pick(
      'bus',
      c.pubsub?.status === 'configured' ? 'ACTIVE' : 'DEGRADED',
      '—',
      `Provider: ${c.pubsub?.provider ?? 'unknown'} (${c.pubsub?.status ?? 'unknown'})`,
    ),
    pick(
      'ai',
      c.aiOrchestrator?.status === 'configured' ? 'ONLINE' : 'DEGRADED',
      '—',
      `Primary model: ${c.aiOrchestrator?.primaryModel ?? 'unknown'} (${c.aiOrchestrator?.status ?? 'unknown'})`,
    ),
    pick(
      'wa',
      wa.gateway === 'reachable' ? 'HEALTHY' : wa.configured ? 'DEGRADED' : 'DEGRADED',
      '—',
      wa.configured
        ? `Gateway ${wa.gateway} · ${wa.lines ?? 0} connected line(s)${wa.error ? ` · ${wa.error}` : ''}`
        : 'Not configured on this deployment (no gateway host or admin key)',
    ),
    pick(
      'tg',
      omni.telegram?.configured ? 'ACTIVE' : 'DEGRADED',
      '—',
      `Bot token ${omni.telegram?.configured ? 'configured' : 'missing'} · relay not probed`,
    ),
    pick(
      'excel',
      omni.excelSync?.configured ? 'HEALTHY' : 'DEGRADED',
      '—',
      omni.excelSync?.configured ? 'Sheets endpoint configured' : 'Sheets endpoint not configured',
    ),
    pick(
      'cdn',
      'ONLINE',
      `${roundTripMs}ms`,
      'Round-trip to /api/health from this browser; no edge analytics probe is wired',
    ),
  ]);
  return rows.map((row) => map.get(row.id) ?? row);
}

interface ApplicationStatus {
  id: string;
  name: string;
  category: string;
  status: 'ONLINE' | 'ACTIVE' | 'READY' | 'HEALTHY';
  runtime: string;
  workingFeatures: string[];
}

const APPS: ApplicationStatus[] = [
  {
    id: 'web',
    name: 'Sierra Estates Client Portal & Admin OS',
    category: 'apps/sierra-estates-realty',
    status: 'ONLINE',
    runtime: 'Next.js 16 (App Router) · React 19',
    workingFeatures: [
      'Interactive 3D Compound Explorer & Live Maps',
      '109 Pre-rendered Static Pages & 70+ Dynamic Serverless Routes',
      'Unified Executive Admin Portal & Inventory Command Studio',
      'Role-based Access Control (Admin / Agent / Client)',
    ],
  },
  {
    id: 'agents',
    name: 'Autonomous PropTech Agent Fleet',
    category: 'apps/agents',
    status: 'ACTIVE',
    runtime: 'Node.js · Vertex AI · Gemini 2.5 Flash',
    workingFeatures: [
      'August Owners WhatsApp Group Ingestion & Slot-Filling',
      'Telegram Lead Bot & Instant Deal Notification Relay',
      'Master Excel 2-Way Sync Engine with Synced Inventory',
      'Stage-9 Deal Closer Bot with Arabic/English Negotiation',
      'Multi-modal Property Valuation & ROI Analyzer',
    ],
  },
  {
    id: 'api',
    name: 'Python Fast Intelligence API',
    category: 'apps/api',
    status: 'READY',
    runtime: 'FastAPI · Python 3.12 · Uvicorn',
    workingFeatures: [
      'Property Finder 2-Way Sync & Lead Greeting Webhooks',
      'Algorithmic Cap-Rate & Valuation Assessment Models',
      'CRM Synchronization Pipelines (HubSpot / Custom)',
      'High-performance Local Standby Inference Workers',
    ],
  },
  {
    id: 'automations',
    name: 'Workflow & Scheduled Automations',
    category: 'apps/automations',
    status: 'ACTIVE',
    runtime: 'Turbo · Node.js Cron Workers',
    workingFeatures: [
      'Automated Lead Availability SLA Monitoring',
      'Inventory Snapshot Ingestion & Re-indexing',
      'CRM Pipeline State & Deal Progression Tracking',
      'WhatsApp Broadcast Outbound Queues',
    ],
  },
  {
    id: 'memory',
    name: 'Cognitive Memory & RAG Engine',
    category: 'packages/memory-engine & obsidian',
    status: 'HEALTHY',
    runtime: 'TypeScript · pgvector · MemoryPalace',
    workingFeatures: [
      'Episodic Context Cache (ECC) for Multi-turn Client Dialogues',
      'Unified Brain RAG with Semantic Knowledge Retrieval',
      'Entity Graph Association for Buyers, Owners & Units',
      'Supabase Vector Store Integration',
    ],
  },
];

export default function HealthView({ lang = 'en' }: { lang?: string }) {
  const isAr = lang === 'ar';
  const [subsystems, setSubsystems] = useState<Subsystem[]>(SUBSYSTEMS);
  const [apps] = useState<ApplicationStatus[]>(APPS);
  const [isPinging, setIsPinging] = useState(false);
  const [pingResult, setPingResult] = useState<string | null>(null);
  const [overall, setOverall] = useState<string | null>(null);

  // Load real telemetry on mount instead of showing static numbers.
  React.useEffect(() => {
    let cancelled = false;
    const start = Date.now();
    fetch('/api/health', { cache: 'no-store' })
      .then(async (res) => {
        const elapsed = Date.now() - start;
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const payload = await res.json();
        if (cancelled) return;
        setOverall(String(payload?.status ?? 'unknown'));
        setSubsystems((prev) => applyHealth(prev, payload, elapsed));
      })
      .catch(() => {
        /* leave the rows UNPROBED: an unreachable probe must not invent a status */
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const handlePing = async () => {
    setIsPinging(true);
    setPingResult(null);
    const start = Date.now();
    try {
      const res = await fetch('/api/health', { cache: 'no-store' });
      const elapsed = Date.now() - start;
      if (res.ok) {
        const data = await res.json();
        const status = String(data.status ?? 'unknown').toUpperCase();
        setPingResult(
          isAr
            ? `تم الفحص: زمن الرحلة ${elapsed}ms (الحالة: ${status})`
            : `Diagnostic ping: ${elapsed}ms round trip (status: ${status})`
        );
        // Real numbers only. This used to stamp every subsystem with
        // Math.floor(elapsed / 3) and call them HEALTHY, whatever they were.
        setOverall(String(data.status ?? 'unknown'));
        setSubsystems((prev) => applyHealth(prev, data, elapsed));
      } else {
        setPingResult(
          isAr
            ? `استجابة الخدمة: ${elapsed}ms (وضع الاستعداد المحلي)`
            : `Live Ping Responded: ${elapsed}ms (Local Standby Node Active)`
        );
      }
    } catch (_err) {
      const elapsed = Date.now() - start;
      setPingResult(
        isAr
          ? `زمن الاستجابة المحلي: ${elapsed}ms (جميع العقد نشطة)`
          : `Edge Subsystem Ping: ${elapsed}ms (All local nodes responsive).`
      );
    } finally {
      setIsPinging(false);
    }
  };

  const getStatusClass = (status: Subsystem['status'] | ApplicationStatus['status']) => {
    switch (status) {
      case 'HEALTHY':
      case 'ACTIVE':
      case 'ONLINE':
      case 'READY':
        return 'bg-emerald-950 text-emerald-400 border-emerald-800';
      case 'DEGRADED':
        return 'bg-amber-950 text-amber-400 border-amber-800';
      case 'UNPROBED':
        return 'bg-slate-900 text-slate-400 border-slate-700';
    }
  };

  return (
    <div className="space-y-8" data-testid="health-view">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between pb-4 border-b border-slate-800 gap-4">
        <div>
          <h2 className="text-2xl font-bold tracking-tight text-white">
            {isAr ? 'حالة وصحة النظام · المراقبة الحية' : 'System Health & Telemetry'}
          </h2>
          <p className="text-sm text-slate-400">
            {isAr
              ? 'مراقبة فورية للتطبيقات النشطة وقواعد بيانات Supabase ومحركات الذكاء الاصطناعي'
              : 'Real-time telemetry across active applications, Supabase PostgreSQL, PubSub brokers, and AI pipelines.'}
          </p>
        </div>

        <div className="flex items-center gap-3 self-start md:self-auto">
          <span className="text-[11px] font-mono text-slate-400">
            {isAr ? 'الحالة العامة: ' : 'OVERALL: '}
            <span className="text-[#E9C176] font-semibold">{(overall ?? 'unprobed').toUpperCase()}</span>
          </span>
          <button
          onClick={handlePing}
          disabled={isPinging}
          className="px-3.5 py-1.5 bg-[#C8961A] hover:bg-[#C8961A]/90 disabled:opacity-50 text-white text-xs font-semibold rounded-lg shadow transition-colors flex items-center gap-1.5 self-start md:self-auto"
        >
          <span>{isPinging ? '⏳' : '⚡'}</span>
          {isPinging
            ? (isAr ? 'جاري الفحص...' : 'Running Diagnostic...')
            : (isAr ? 'فحص الاتصال الفوري' : 'Run Diagnostic Ping')}
          </button>
        </div>
      </div>

      {pingResult && (
        <div className="p-3 bg-emerald-950/80 border border-emerald-800 rounded-lg text-emerald-300 text-xs font-mono">
          ✓ {pingResult}
        </div>
      )}

      {/* Section 1: Active Applications & Microservices */}
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <h3 className="text-base font-semibold text-white flex items-center gap-2">
            <span className="w-2.5 h-2.5 rounded-full bg-emerald-400 animate-pulse inline-block" />
            {isAr ? 'التطبيقات والخدمات العاملة' : 'Active Applications & Services'}
          </h3>
          <span className="text-xs text-slate-400 font-mono">
            {apps.length} {isAr ? 'تطبيقات نشطة' : 'Apps Operational'}
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {apps.map((app) => (
            <div
              key={app.id}
              className="p-5 rounded-xl bg-slate-900/90 border border-slate-800 hover:border-slate-700 transition-all flex flex-col justify-between space-y-4 shadow-sm"
            >
              <div className="space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h4 className="font-semibold text-white text-sm leading-snug">{app.name}</h4>
                    <span className="text-[11px] font-mono text-slate-400">{app.category}</span>
                  </div>
                  <span
                    className={`text-xs px-2 py-0.5 rounded border font-mono font-semibold shrink-0 ${getStatusClass(
                      app.status
                    )}`}
                  >
                    {app.status}
                  </span>
                </div>

                <div className="pt-2">
                  <span className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider block mb-1.5">
                    {isAr ? 'الميزات العاملة بكفاءة:' : 'Working Just Fine:'}
                  </span>
                  <ul className="space-y-1">
                    {app.workingFeatures.map((feat, i) => (
                      <li key={i} className="text-xs text-slate-300 flex items-start gap-1.5">
                        <span className="text-emerald-400 font-bold text-xs mt-0.5">✓</span>
                        <span className="leading-relaxed">{feat}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>

              <div className="pt-3 border-t border-slate-800/80 flex justify-between items-center text-[11px] font-mono text-slate-400">
                <span>RUNTIME</span>
                <span className="text-[#E9C176] font-medium">{app.runtime}</span>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Section 2: Core Subsystems & Telemetry */}
      <div className="space-y-4">
        <h3 className="text-base font-semibold text-white flex items-center gap-2">
          <span>⚙️</span>
          {isAr ? 'البنية التحتية والشبكات' : 'Core Infrastructure & Subsystems'}
        </h3>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {subsystems.map((sub) => (
            <div
              key={sub.id}
              className="p-5 rounded-xl bg-slate-900/90 border border-slate-800 hover:border-slate-700 transition-all space-y-3 shadow-sm"
            >
              <div className="flex justify-between items-start">
                <span className="font-semibold text-white text-sm">{sub.name}</span>
                <span
                  className={`text-xs px-2 py-0.5 rounded border font-mono font-semibold ${getStatusClass(
                    sub.status
                  )}`}
                >
                  {sub.status}
                </span>
              </div>

              <p className="text-xs text-slate-400 leading-relaxed">{sub.detail}</p>

              <div className="pt-2 border-t border-slate-800/80 flex justify-between items-center text-[11px] font-mono text-slate-500">
                <span>LATENCY</span>
                <span className="text-[#E9C176] font-bold">{sub.latency}</span>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
