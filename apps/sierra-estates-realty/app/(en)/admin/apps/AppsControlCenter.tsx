'use client';

/**
 * SIERRA ESTATES — APPLICATIONS HUB (/admin/apps)
 *
 * Unified Clay control surface mounted inside ConsoleShell:
 * - Live workstation runtime probes (WhatsApp 8-line gateway + local workflow runner)
 * - Searchable, category-filtered Cloud Applications directory
 * - Bilingual Arabic + English labels always visible (RULES.md R28)
 * - Honest live status reporting (RULES.md R29)
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  ArrowUpRight,
  Bot,
  Boxes,
  Clock,
  Cloud,
  Cpu,
  ExternalLink,
  Layers,
  MessageCircle,
  Phone,
  RefreshCw,
  Search,
  Server,
  Sparkles,
  Workflow,
} from 'lucide-react';
import { APPS_CATALOG, type AppService } from '../views/AppsDirectoryView';
import { SiteConfig } from '@/lib/config';
import './apps-clay.css';

type CategoryFilter = 'all' | AppService['category'];

interface GatewaySession {
  id: string;
  name: string;
  status: string;
  phone?: string | null;
}

interface GatewayInfo {
  reachable: boolean;
  endpoint?: string;
  tunnelUrl?: string | null;
  sessions?: GatewaySession[];
  activeSessions?: number;
  totalSessions?: number;
}

const CATEGORIES: { key: CategoryFilter; en: string; ar: string }[] = [
  { key: 'all', en: 'All Apps', ar: 'الكل' },
  { key: 'core', en: 'Core', ar: 'الأساسية' },
  { key: 'ai', en: 'AI & Agents', ar: 'الذكاء والوكلاء' },
  { key: 'studio', en: 'Studios', ar: 'الاستوديوهات' },
  { key: 'infra', en: 'Infrastructure', ar: 'البنية التحتية' },
];

const CATEGORY_ICONS: Record<AppService['category'], React.ReactNode> = {
  core: <Layers size={15} strokeWidth={1.8} />,
  ai: <Bot size={15} strokeWidth={1.8} />,
  studio: <Sparkles size={15} strokeWidth={1.8} />,
  infra: <Server size={15} strokeWidth={1.8} />,
};

function fmtPhone(raw?: string | null): string {
  const d = String(raw || '').replace(/\D/g, '');
  if (!d) return '';
  if (d.startsWith('20') && d.length === 12) {
    return `+${d.slice(0, 2)} ${d.slice(2, 5)} ${d.slice(5, 8)} ${d.slice(8)}`;
  }
  if (d.length >= 10) return `+${d}`;
  return d;
}

function resolveAppHref(app: AppService): { href: string; external: boolean } {
  if (app.actionType === 'external') {
    const isInternalAdmin = app.actionTarget.startsWith('/admin');
    return { href: app.actionTarget, external: !isInternalAdmin };
  }
  if (app.route && app.route.startsWith('/admin/') && !app.route.includes('?')) {
    return { href: app.route, external: false };
  }
  return { href: `/admin/console?tab=${encodeURIComponent(app.actionTarget)}`, external: false };
}

export default function AppsControlCenter() {
  const [category, setCategory] = useState<CategoryFilter>('all');
  const [query, setQuery] = useState('');
  const [gateway, setGateway] = useState<GatewayInfo | null>(null);
  const [queued, setQueued] = useState(0);
  const [runnerOnline, setRunnerOnline] = useState(false);
  const [runnerWorkflowsCount, setRunnerWorkflowsCount] = useState(0);
  const [lastCheck, setLastCheck] = useState('');
  const [checking, setChecking] = useState(false);
  const [pairUrl, setPairUrl] = useState<string | null>(null);

  const poll = useCallback(async (silent = false) => {
    if (!silent) setChecking(true);
    try {
      const [outboxRes, runnerRes] = await Promise.all([
        fetch('/api/admin/whatsapp/outbox?limit=1', { cache: 'no-store' }).catch(() => null),
        fetch('/api/admin/workflow-ops', { cache: 'no-store' }).catch(() => null),
      ]);
      const json = outboxRes ? await outboxRes.json().catch(() => null) : null;
      if (json && json.success) {
        setGateway(json.gateway || null);
        setQueued(Number(json.stats?.queued || 0));
      } else {
        setGateway(null);
      }
      const runnerJson = runnerRes ? await runnerRes.json().catch(() => null) : null;
      if (runnerJson && runnerJson.ok) {
        setRunnerOnline(true);
        setRunnerWorkflowsCount(Array.isArray(runnerJson.workflows) ? runnerJson.workflows.length : 0);
      } else {
        setRunnerOnline(false);
      }
      setLastCheck(
        new Intl.DateTimeFormat('en-GB', {
          timeZone: 'Africa/Cairo',
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
        }).format(new Date()),
      );
    } catch {
      /* next poll retries */
    } finally {
      if (!silent) setChecking(false);
    }
  }, []);

  useEffect(() => {
    poll();
    const id = window.setInterval(() => {
      if (document.visibilityState === 'visible') poll(true);
    }, 20_000);
    return () => window.clearInterval(id);
  }, [poll]);

  useEffect(() => {
    let cancelled = false;
    fetch('/api/admin/whatsapp/qr?target=pair-info', { cache: 'no-store' })
      .then((res) => res.json().catch(() => null))
      .then((json) => {
        if (!cancelled && json && json.success && json.pairUrl) {
          setPairUrl(String(json.pairUrl));
        }
      })
      .catch(() => {
        /* ignore */
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const reachable = Boolean(gateway?.reachable);
  const readyCount = reachable
    ? (gateway?.activeSessions ?? gateway?.sessions?.filter((s) => s.status === 'ready').length ?? 0)
    : 0;
  const primary = useMemo(() => {
    const sessions = gateway?.sessions || [];
    return sessions.find((s) => s.status === 'ready') || null;
  }, [gateway]);

  // A catalog entry is 'unknown' until something measures it (RULES.md R29). Until
  // 2027-01-02 every entry said 'online' as text, so this read 28 of 28.
  const cloudMeasured = APPS_CATALOG.filter((a) => a.status !== 'unknown');
  const cloudOnline = cloudMeasured.filter((a) => a.status === 'online' || a.status === 'running').length;

  const filteredApps = useMemo(() => {
    const q = query.trim().toLowerCase();
    return APPS_CATALOG.filter((app) => {
      if (category !== 'all' && app.category !== category) return false;
      if (!q) return true;
      return (
        app.name.en.toLowerCase().includes(q) ||
        app.name.ar.toLowerCase().includes(q) ||
        app.description.en.toLowerCase().includes(q) ||
        app.description.ar.toLowerCase().includes(q) ||
        app.tech.some((t) => t.toLowerCase().includes(q))
      );
    });
  }, [category, query]);

  return (
    <div className="ac-wrap">
      {/* ── Header Banner ───────────────────────────────────────────────── */}
      <section className="ac-hero">
        <div className="ac-hero-text">
          <h1 className="ac-hero-title">
            Applications Hub
            <span>مركز التطبيقات</span>
          </h1>
          <p className="ac-hero-sub">
            Monitor local workstation runtimes and launch every Sierra Estates cloud application from one place · راقب خدمات الجهاز المحلي وافتح جميع تطبيقات سييرا إستيتس من مكان واحد.
          </p>
        </div>

        <div className="ac-hero-actions">
          <span className="ac-stamp">
            {lastCheck ? `Last check · آخر فحص ${lastCheck} (Cairo)` : 'Checking status…'}
          </span>
          <button
            type="button"
            className="ac-btn ac-btn-primary"
            onClick={() => poll(false)}
            disabled={checking}
          >
            <RefreshCw size={14} className={checking ? 'animate-spin' : ''} aria-hidden="true" />
            <span>{checking ? 'Checking…' : 'Check Status · فحص الحالة'}</span>
          </button>
        </div>
      </section>

      {/* ── 4 Clay KPI Tiles ────────────────────────────────────────────── */}
      <section className="ac-kpis" aria-label="Runtime overview · ملخص الحالة">
        <div className="ac-kpi">
          <div className="ac-kpi-top">
            <div className="ac-kpi-label">
              <strong>WhatsApp Gateway</strong>
              <span>بوابة واتساب</span>
            </div>
            <span className="ac-kpi-icon" aria-hidden="true">
              <MessageCircle size={17} strokeWidth={1.8} />
            </span>
          </div>
          <div className="ac-kpi-val">
            {readyCount}
            <small> / 8</small>
          </div>
          <span className={`ac-chip ${reachable ? 'is-ok' : 'is-bad'}`}>
            <span className="ac-dot" aria-hidden="true" />
            {reachable ? 'Online · متصل' : 'Offline · غير متصل'}
          </span>
          <div className="ac-bar">
            <div
              className={`ac-bar-fill ${readyCount > 0 ? 'is-ok' : 'is-bad'}`}
              style={{ width: `${Math.round((readyCount / 8) * 100)}%` }}
            />
          </div>
        </div>

        <div className="ac-kpi">
          <div className="ac-kpi-top">
            <div className="ac-kpi-label">
              <strong>Local Runtime</strong>
              <span>التشغيل المحلي</span>
            </div>
            <span className="ac-kpi-icon" aria-hidden="true">
              <Cpu size={17} strokeWidth={1.8} />
            </span>
          </div>
          <div className="ac-kpi-val">
            {(reachable ? 1 : 0) + (runnerOnline ? 1 : 0)}
            <small> / 2</small>
          </div>
          <span className={`ac-chip ${reachable && runnerOnline ? 'is-ok' : 'is-warn'}`}>
            <span className="ac-dot" aria-hidden="true" />
            {reachable && runnerOnline ? 'Healthy · سليم' : 'Partial · جزئي'}
          </span>
          <div className="ac-bar">
            <div
              className={`ac-bar-fill ${reachable && runnerOnline ? 'is-ok' : 'is-warn'}`}
              style={{ width: `${(((reachable ? 1 : 0) + (runnerOnline ? 1 : 0)) / 2) * 100}%` }}
            />
          </div>
        </div>

        <div className="ac-kpi">
          <div className="ac-kpi-top">
            <div className="ac-kpi-label">
              <strong>Cloud Applications</strong>
              <span>تطبيقات السحابة</span>
            </div>
            <span className="ac-kpi-icon" aria-hidden="true">
              <Cloud size={17} strokeWidth={1.8} />
            </span>
          </div>
          <div className="ac-kpi-val">
            {cloudOnline}
            <small> / {cloudMeasured.length} measured · مقاس</small>
          </div>
          <span className={`ac-chip ${cloudMeasured.length > 0 && cloudOnline === cloudMeasured.length ? 'is-ok' : 'is-warn'}`}>
            <span className="ac-dot" aria-hidden="true" />
            {cloudMeasured.length === 0
              ? 'Not measured here · لا يُقاس من هنا'
              : cloudOnline === cloudMeasured.length
                ? 'Active · متاح'
                : `${cloudOnline} of measured are up · متاح مما قيس`}
          </span>
          <div className="ac-bar">
            <div
              className="ac-bar-fill is-accent"
              style={{ width: `${cloudMeasured.length ? Math.round((cloudOnline / cloudMeasured.length) * 100) : 0}%` }}
            />
          </div>
        </div>

        <div className="ac-kpi">
          <div className="ac-kpi-top">
            <div className="ac-kpi-label">
              <strong>Outbox Queue</strong>
              <span>الرسائل المعلّقة</span>
            </div>
            <span className="ac-kpi-icon" aria-hidden="true">
              <Clock size={17} strokeWidth={1.8} />
            </span>
          </div>
          <div className="ac-kpi-val">{queued}</div>
          <span className={`ac-chip ${queued === 0 ? 'is-ok' : 'is-warn'}`}>
            <span className="ac-dot" aria-hidden="true" />
            {queued === 0 ? 'Clear · فارغ' : `${queued} pending · قيد الانتظار`}
          </span>
          <div className="ac-bar">
            <div
              className={`ac-bar-fill ${queued === 0 ? 'is-ok' : 'is-warn'}`}
              style={{ width: `${Math.min(100, queued === 0 ? 100 : queued * 10)}%` }}
            />
          </div>
        </div>
      </section>

      {/* ── Local Workstation Runtime ───────────────────────────────────── */}
      <section className="ac-panel">
        <div className="ac-panel-hd">
          <div className="ac-panel-title-wrap">
            <Server size={17} strokeWidth={1.8} aria-hidden="true" />
            <h2 className="ac-panel-title">
              Local Workstation Runtime
              <span>التشغيل المحلي — جهاز التشغيل</span>
            </h2>
          </div>
          <span className="ac-chip">Windows · Cloudflare Tunnel</span>
        </div>

        <div className="ac-local-grid">
          {/* WhatsApp Gateway */}
          <article className="ac-service-card">
            <div className="ac-service-hd">
              <div>
                <div className="ac-service-name">WhatsApp 8-Line Gateway · بوابة واتساب 8 خطوط</div>
              </div>
              <span className={`ac-chip ${reachable ? 'is-ok' : 'is-bad'}`}>
                <span className="ac-dot" aria-hidden="true" />
                {reachable ? 'Online · متصل' : 'Offline · غير متصل'}
              </span>
            </div>
            <p className="ac-service-desc">
              OpenWA multi-session worker and HTTP gateway with persistent auth and inbound app-bridge to production.
            </p>
            <dl className="ac-kv">
              <dt>Endpoint · العنوان</dt>
              <dd>{gateway?.endpoint || '127.0.0.1:2785'}</dd>
              <dt>Tunnel · النفق</dt>
              <dd>{gateway?.tunnelUrl || 'Not active'}</dd>
              <dt>Active Lines · الخطوط</dt>
              <dd>{readyCount} / 8</dd>
              <dt>Primary · الرئيسي</dt>
              <dd>{primary ? `${primary.id} · ${fmtPhone(primary.phone)}` : '—'}</dd>
            </dl>
            <div className="ac-service-actions">
              <Link href="/admin/whatsapp" className="ac-btn ac-btn-primary">
                <MessageCircle size={14} aria-hidden="true" />
                <span>Open Station · فتح المحطة</span>
              </Link>
              {pairUrl ? (
                <a href={pairUrl} target="_blank" rel="noreferrer" className="ac-btn ac-btn-success">
                  <ExternalLink size={14} aria-hidden="true" />
                  <span>Mobile Pairing · ربط الموبايل</span>
                </a>
              ) : null}
            </div>
          </article>

          {/* Local Workflow Runner */}
          <article className="ac-service-card">
            <div className="ac-service-hd">
              <div>
                <div className="ac-service-name">Workflow Runner · منفّذ سير العمل</div>
              </div>
              <span className={`ac-chip ${runnerOnline ? 'is-ok' : 'is-warn'}`}>
                <span className="ac-dot" aria-hidden="true" />
                {runnerOnline ? 'Online · متصل' : 'Env-gated · غير متصل'}
              </span>
            </div>
            <p className="ac-service-desc">
              Local automation runner executing outreach, intake, and digest jobs from workflows/ through the WhatsApp gateway.
            </p>
            <dl className="ac-kv">
              <dt>Port · المنفذ</dt>
              <dd>2786 (local)</dd>
              <dt>Directory · المسار</dt>
              <dd>workflows/</dd>
              <dt>Jobs · الوظائف</dt>
              <dd>{runnerWorkflowsCount > 0 ? `${runnerWorkflowsCount} registered` : '—'}</dd>
              <dt>Gateway Var · المتغير</dt>
              <dd>WORKFLOW_OPS_URL</dd>
            </dl>
            <div className="ac-service-actions">
              <Link href="/admin/workflow_ops" className="ac-btn">
                <Workflow size={14} aria-hidden="true" />
                <span>Workflow Operations · تشغيل الأتمتة</span>
              </Link>
              <Link href="/admin/pc" className="ac-btn">
                <span>PC Console · جهاز التشغيل</span>
              </Link>
            </div>
          </article>

          {/* Mobile Pairing QR & Agency Contact */}
          <aside className="ac-qr-card">
            <div className="ac-qr-box">
              {reachable ? (
                /* eslint-disable-next-line @next/next/no-img-element */
                <img src="/api/admin/whatsapp/qr?target=pair-link" alt="Mobile pairing QR" />
              ) : (
                <span className="ac-qr-empty">
                  Gateway offline · البوابة غير متصلة
                </span>
              )}
            </div>
            <div className="ac-service-desc" style={{ textAlign: 'center' }}>
              Scan to open mobile pairing · امسح لفتح بوابة الربط
            </div>
            <a
              href={`https://wa.me/${SiteConfig.contact.whatsapp}`}
              target="_blank"
              rel="noreferrer"
              className="ac-btn ac-btn-success"
              style={{ width: '100%' }}
            >
              <Phone size={14} aria-hidden="true" />
              <span dir="ltr">{SiteConfig.contact.whatsappDisplay}</span>
            </a>
          </aside>
        </div>
      </section>

      {/* ── Cloud Applications Catalog ──────────────────────────────────── */}
      <section className="ac-panel">
        <div className="ac-panel-hd">
          <div className="ac-panel-title-wrap">
            <Boxes size={17} strokeWidth={1.8} aria-hidden="true" />
            <h2 className="ac-panel-title">
              Cloud Applications
              <span>تطبيقات وخدمات المنصة ({filteredApps.length} / {APPS_CATALOG.length})</span>
            </h2>
          </div>

          <div className="ac-search-well">
            <Search size={14} aria-hidden="true" style={{ color: 'var(--clay-text-faint)' }} />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search apps or tech · ابحث في التطبيقات…"
              aria-label="Search applications · البحث في التطبيقات"
            />
          </div>
        </div>

        <div className="ac-controls">
          <div className="ac-tabs" role="tablist" aria-label="App categories · تصنيفات التطبيقات">
            {CATEGORIES.map((cat) => (
              <button
                key={cat.key}
                type="button"
                role="tab"
                aria-selected={category === cat.key}
                className={`ac-tab${category === cat.key ? ' is-active' : ''}`}
                onClick={() => setCategory(cat.key)}
              >
                {cat.en} · {cat.ar}
              </button>
            ))}
          </div>
        </div>

        {filteredApps.length === 0 ? (
          <div className="ac-empty">
            No applications match “{query}” · لا توجد تطبيقات مطابقة لبحثك.
          </div>
        ) : (
          <div className="ac-apps-grid">
            {filteredApps.map((app) => {
              const target = resolveAppHref(app);
              const isHealthy = app.status === 'online' || app.status === 'running';
              return (
                <article key={app.id} className="ac-app-card">
                  <div className="ac-app-hd">
                    <div className="ac-app-titles">
                      <div className="ac-app-title">{app.name.en}</div>
                      <div className="ac-app-title-sub">{app.name.ar}</div>
                    </div>
                    <span className="ac-kpi-icon" aria-hidden="true">
                      {CATEGORY_ICONS[app.category]}
                    </span>
                  </div>

                  <p className="ac-app-desc">{app.description.en}</p>
                  <p className="ac-app-desc" dir="rtl" style={{ fontSize: 11.5 }}>
                    {app.description.ar}
                  </p>

                  <div className="ac-app-meta">
                    <span className={`ac-chip ${isHealthy ? 'is-ok' : 'is-warn'}`} title={app.status === 'unknown' ? 'Not measured here · لا يُقاس من هنا' : app.status}>
                      <span className="ac-dot" aria-hidden="true" />
                      {app.status === 'unknown' ? 'Not measured · غير مقاس' : app.port || app.status}
                    </span>
                    {app.badge ? <span className="ac-chip is-gold">{app.badge}</span> : null}
                    {app.tech.slice(0, 2).map((tech) => (
                      <span key={tech} className="ac-chip">
                        {tech}
                      </span>
                    ))}
                  </div>

                  <div className="ac-app-foot">
                    {target.external ? (
                      <a
                        href={target.href}
                        target="_blank"
                        rel="noreferrer"
                        className="ac-btn"
                        style={{ width: '100%' }}
                      >
                        <span>Open · فتح</span>
                        <ArrowUpRight size={14} aria-hidden="true" />
                      </a>
                    ) : (
                      <Link href={target.href} className="ac-btn" style={{ width: '100%' }}>
                        <span>Launch · تشغيل</span>
                        <ArrowUpRight size={14} aria-hidden="true" />
                      </Link>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
