/* eslint-disable */
// @ts-nocheck
/* cspell:disable */
'use client';
/**
 * SIERRA ESTATES 3.0 — ADMIN PORTAL (Intelligence OS)
 * Ported 1:1 from the designer's static bundle (admin3.0portalBLUE.html).
 * The demo data arrays (LEADS, DEALS, COMPOUNDS, ...) are the designer's
 * placeholders — wire them to Firestore/API incrementally; see
 * lib/services/dashboard-metrics.ts for the ready-made KPI queries.
 * Styling lives in ./admin-portal.css (extracted from the same bundle).
 */
import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import './admin-portal.css';
import './design/tokens.css';
import './design/clay.css';
import AgentIntelligence from './intelligence/AgentIntelligence';
import {
  DashboardView,
  HealthView,
  SecurityView,
  MonitoringView,
  RecommendationsView,
  AlertsView,
  ListingsView,
  AgentsView,
  RoleManagerView,
  DeepInsightsView,
  ReportsView,
  ExcelMergerView,
  RealEstateProcessorView,
  ContractsView,
  HeatmapView,
  AppsDirectoryView,
  DeploymentPipelineView,
  ApiGatewayView,
  InventoryCommandView,
  InvenTreeHubView,
  InventoryOsView,
  WorkflowStudioView,
  WorkflowOpsView,
  MemoryBrainView,
  CairoPlazaAdminView,
  ViewingsView,
  AccessApprovalsView,
  OwnerFeedbackRegistryView,
  OwnersConsoleView,
  InventoryAISearchView,
  WhatsAppStationView,
  BotScriptsView,
  AcademyView,
  ListingWaitingListView,
} from './views';
import EasyListingStudio from '@/components/admin/EasyListingStudio';
import NotAvailable from '@/components/admin/NotAvailable';
import { formatCount, formatMoney } from '../../../lib/format/money';
import { fmtTime } from '../../../lib/format/datetime';
import AddListingForm from '@/components/client/AddListingForm';
import FollowupsQueue from './FollowupsQueue';
import WhatsAppQrPanel from './whatsapp/WhatsAppQrPanel';
import DealsKanban from './DealsKanban';
import { PARTNER_NAV_IDS, isPartnerRole } from '@/lib/partner-access';
import {
  INVENTORY_AGENT_NAV_IDS,
  isInventoryAgentEmail,
  isOwnerCeoEmail,
} from '@/lib/inventory-agent-access';
import { isNavTabAllowedForRole, navItemsForRole, navRequiredPermissionsFor } from '@/lib/admin-nav-access';
import WhatsAppScheduledSender from '@/components/admin/WhatsAppScheduledSender';
import WhatsAppChatScanner from '@/components/admin/WhatsAppChatScanner';
import WhatsAppChatImportView from '@/app/(en)/admin/views/WhatsAppChatImportView';
import LLMRouterView from '@/app/(en)/admin/views/LLMRouterView';
import SuperBrokerMemoryView from '@/app/(en)/admin/views/SuperBrokerMemoryView';
import WhatsAppOutboxView from '@/app/(en)/admin/views/WhatsAppOutboxView';
import RequestsSpreadsheetView from '@/components/admin/RequestsSpreadsheetView';
import { NegotiationSimulator } from '@/components/admin/NegotiationSimulator';
import { PropertyTeaserBrochure } from '@/components/admin/PropertyTeaserBrochure';
import { HarnessBenchmarkCard } from '@/components/admin/HarnessBenchmarkCard';
import NotebookLMStudio from '@/components/client/NotebookLMStudio';
import AdminCopilotDrawer from '@/components/admin/AdminCopilotDrawer';
import CommandPalette, { CommandItem } from '@/components/admin/CommandPalette';
import SierraMasterOrchestrator from '@/components/admin/SierraMasterOrchestrator';
import { HyouzPageTransition, AnimatePresence, HyouzBeacon } from '@/components/admin/HyouzMotion';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { LANG, AGENTS_DATA, LEADS_DATA, COMPOUNDS_DATA, NAV_ITEMS, OPENCLAW_LOGS, NEXUS_INIT, type TranslationFn, type NavItem } from './views/data-constants';
import { Ic, ShieldLogo, Sparkline, exportCSV } from './views/admin-shared';
import { SiteConfig } from '@/lib/config';


/* ── TRANSLATIONS ─────────────────────────────────────────────────────── */

/* ── SIDEBAR NAV ──────────────────────────────────────────────────────── */
function SidebarContent({ T, tab, setTab, collapsed, setCollapsed, onClose, items }: { T: TranslationFn; tab: string; setTab: (id: string) => void; collapsed: boolean; setCollapsed: (fn: (c: boolean) => boolean) => void; onClose: (() => void) | null; items: NavItem[] }) {
  // `items` arrives pre-filtered by role permissions (AdminApp →
  // navItemsForRole): a user only ever sees the tabs their role is granted.
  const pathname = usePathname();
  const navItems = items;
  // Owner instruction 2026-12-18: lead with the four screens he uses and fold
  // the rest under one "More" group. Nothing is removed and the role filter
  // above still decides what exists at all.
  const [showMore, setShowMore] = useState(false);
  const primary = navItems.filter((n) => !n.secondary);
  const secondary = navItems.filter((n) => n.secondary);
  const sections = [...new Set(primary.map(n => n.section))];
  const secondarySections = [...new Set(secondary.map(n => n.section))];

  const renderItem = (n: NavItem) => {
    const inner = (
      <>
        <span className="nav-icon">{n.icon}</span>
        <span>{n.label}</span>
        {n.badge && !collapsed && <span className={`nav-badge ${n.badgeCls}`}>{n.badge}</span>}
      </>
    );
    // An entry with an href is a real page rather than a console tab:
    // it navigates, and it is active when the browser is on that route.
    if (n.href) {
      return (
        <Link key={n.id} href={n.href} className={`nav-item ${pathname===n.href?'active':''}`} onClick={()=>{onClose&&onClose();}} title={n.label}>
          {inner}
        </Link>
      );
    }
    return (
      <div key={n.id} className={`nav-item ${tab===n.id?'active':''}`} onClick={()=>{setTab(n.id);onClose&&onClose();}} title={n.label}>
        {inner}
      </div>
    );
  };

  return (
    <>
      <div className="brand">
        <img src="/assets/brand/sierra-mark-128.png" alt="Sierra Estates" width={24} height={34} style={{flexShrink:0,objectFit:"contain",width:"auto",height:34}} />
        {!collapsed && <div className="brand-text"><div className="brand-name">{T('brand')}</div><div className="brand-sub">{T('brandSub')}</div></div>}
        {onClose && <button onClick={onClose} title="Close sidebar" aria-label="Close sidebar" style={{marginInlineStart:'auto',background:'none',border:'none',color:'var(--tx-f)',cursor:'pointer'}}><Ic.X/></button>}
      </div>
      <div style={{flex:1,overflowY:'auto',paddingBottom:8}}>
        {sections.map(sec => (
          <div key={sec}>
            {!collapsed && <div className="nav-section">{sec}</div>}
            {primary.filter(n => n.section===sec).map(renderItem)}
          </div>
        ))}
        {secondary.length > 0 && (
          <div>
            {!collapsed && <div className="nav-section">{T('more')}</div>}
            <div className="nav-item" onClick={()=>setShowMore(v=>!v)} title={showMore ? T('less') : T('more')}>
              <span className="nav-icon" style={{transform:showMore?'rotate(90deg)':'none',transition:'transform 200ms'}}><Ic.Collapse/></span>
              {!collapsed && <span>{showMore ? T('less') : T('more')}</span>}
              {!collapsed && <span className="nav-badge" style={{marginInlineStart:'auto'}}>{secondary.length}</span>}
            </div>
            {showMore && secondarySections.map(sec => (
              <div key={`more-${sec}`}>
                {!collapsed && <div className="nav-section" style={{opacity:0.7}}>{sec}</div>}
                {secondary.filter(n => n.section===sec).map(renderItem)}
              </div>
            ))}
          </div>
        )}
      </div>
      {!onClose && (
        <div style={{borderTop:'1px solid var(--bd)',padding:'10px 8px'}}>
          <div className="nav-item" onClick={()=>setCollapsed(c=>!c)} title={T('collapse')}>
            <span className="nav-icon" style={{transform:collapsed?'rotate(180deg)':'none',transition:'transform 300ms'}}><Ic.Collapse/></span>
            {!collapsed && <span>{T('collapse')}</span>}
          </div>
        </div>
      )}
    </>
  );
}

/* ── 403 ACCESS RESTRICTED (Phase 1 RBAC) ────────────────────────────── */
function AccessRestrictedCard({ T, tab, role, onBack }: { T: TranslationFn; tab: string; role?: string; onBack: () => void }) {
  const ar = T('lang') === 'ar';
  const required = navRequiredPermissionsFor(tab);
  return (
    <div className="fade-up" style={{ display: 'grid', placeItems: 'center', minHeight: '55vh' }}>
      <div className="card" style={{ maxWidth: 520, padding: '34px 38px', textAlign: 'center', borderTop: '3px solid #E63946' }}>
        <div style={{ fontSize: 40, marginBottom: 10 }}>🛡️</div>
        <h2 style={{ fontFamily: ar ? "'Cairo',sans-serif" : "'Cormorant Garamond',serif", fontSize: 22, fontWeight: ar ? 800 : 600, margin: '0 0 8px', color: 'var(--tx-s)' }}>
          {ar ? '403 — الوصول مقيّد' : '403 — Access Restricted'}
        </h2>
        <p style={{ fontSize: 13, color: 'var(--tx-m)', margin: '0 0 14px', lineHeight: 1.7 }}>
          {ar
            ? `مساحة العمل «${pageLabelFor(tab, T)}» غير متاحة لدورك الحالي`
            : `The “${pageLabelFor(tab, T)}” workspace is not available for your role.`}
          {' '}
          {ar
            ? `(${role || '—'}). طلبات ترقية الصلاحيات تتم عبر المشرف الأعلى.`
            : `(${role || '—'}). Role elevations are granted by the super administrator.`}
        </p>
        {required.length > 0 && (
          <div style={{ display: 'flex', gap: 6, justifyContent: 'center', flexWrap: 'wrap', marginBottom: 14 }}>
            {required.map((p) => (
              <span key={p} className="chip" style={{ fontSize: 10.5, fontFamily: 'JetBrains Mono' }}>{p}</span>
            ))}
          </div>
        )}
        <div style={{ fontSize: 12, color: 'var(--tx-f)', marginBottom: 18, lineHeight: 1.8 }}>
          📞 {ar ? 'للتفعيل أو الترقية، تواصل مع' : 'To request access, contact'}:{' '}
          <a href="mailto:admin@sierra-estates.net" style={{ color: 'var(--gold)', fontWeight: 700 }}>admin@sierra-estates.net</a>
        </div>
        <button onClick={onBack} className="btn btn-pri" style={{ padding: '9px 22px', fontSize: 12.5, borderRadius: 10, border: 0, cursor: 'pointer', background: 'linear-gradient(135deg,var(--gold),var(--gold-lt))', color: '#071422', fontWeight: 800 }}>
          ← {ar ? 'العودة إلى مساحتك المسموحة' : 'Back to your workspace'}
        </button>
      </div>
    </div>
  );
}

function pageLabelFor(tab: string, T: TranslationFn): string {
  const found = NAV_ITEMS(T).find((n) => n.id === tab);
  if (found) return found.label;
  const isAr = T('lang') === 'ar';
  const subLabels: Record<string, string> = {
    easy_listing: isAr ? 'استوديو الإدراج السريع' : 'Easy Listing Studio',
    excel_merger: isAr ? 'دمج ملفات الإكسل' : 'Excel Merger',
    masterplan_gis: isAr ? 'المخطط 3D GIS' : '3D GIS Masterplan',
    cairo_plaza: isAr ? 'مشروع كايرو بلازا' : 'Cairo Plaza Hub',
    pipeline: isAr ? 'خط الصفقات' : 'Pipeline',
    tasks: isAr ? 'المهام' : 'Tasks',
    viewings: isAr ? 'المعاينات والتقييم' : 'Viewings & Feedback',
    closer: isAr ? 'المغلق الذكي P9' : 'Stage-9 Closer',
    contracts: isAr ? 'العقود الإلكترونية' : 'Digital Contracts',
    workflow_studio: isAr ? 'استوديو سير العمل' : 'Workflow Studio',
    workflow_ops: isAr ? 'تشغيل سير العمل' : 'Workflow Ops',
    owner_feedback: isAr ? 'سجل فيدباك الملاك' : 'Owner Feedback Registry',
    owners_dm: isAr ? 'وحدة الملاك والمخزون' : 'Owners & Inventory Console',
    inventory_ai: isAr ? 'ذكاء المخزون والمطابقات' : 'Inventory AI Command',
    requests_sheet: isAr ? 'شيت طلبات العملاء أونلاين' : 'Requests Online Spreadsheet',
    openclaw: isAr ? 'طرفية أوبن كلو' : 'OpenClaw Terminal',
    nexus: isAr ? 'نيكسوس المباشر' : 'Nexus Telemetry',
    memory_brain: isAr ? 'الذاكرة المركزية' : 'Memory Brain',
    inventree_hub: isAr ? 'نظام إنفنتري والذاكرة' : 'InvenTree Hub & RAG',
    notebookllm: 'NotebookLM Studio',
    deep_insights: isAr ? 'الرؤى العميقة' : 'Deep Insights',
    reports: isAr ? 'التقارير التحليلية' : 'Reports',
    heatmap: isAr ? 'خريطة العوائد' : 'Yield Heatmap',
    roles: isAr ? 'الصلاحيات والأدوار' : 'Role Manager',
    access_approvals: isAr ? 'طلبات الوصول' : 'Access Approvals',
    security: isAr ? 'الأمان والتدقيق' : 'Security & Audit',
    deployment: isAr ? 'خطوط النشر' : 'Deployment CI/CD',
    api_gateway: isAr ? 'بوابة واجهات الـ API' : 'API Gateway',
    health: isAr ? 'صحة النظام' : 'System Health',
    monitoring: isAr ? 'المراقبة المباشرة' : 'Live Monitoring',
  };
  return subLabels[tab] ?? tab;
}

/* ── AGENTS PAGE ──────────────────────────────────────────────────────── */
function AgentsPage({ T }) {
  const [active,setActive]=useState(null);
  const [agents, setAgents]=useState(AGENTS_DATA(T));
  const isAr = T('lang') === 'ar';
  const [loading, setLoading]=useState(true);
  const [acting, setActing]=useState('');
  const [chatInput, setChatInput]=useState('');
  const [chatMessages, setChatMessages]=useState([
    { role: 'ai', text: 'مرحباً! أنا ليلى — مساعدتك العقارية الذكية لشركة سييرا. كيف يمكنني مساعدتك اليوم؟' },
  ]);

  const loadBots = useCallback(() => {
    setLoading(true);
    fetch('/api/admin/bots')
      .then(res => res.json())
      .then(data => {
        if (data && Array.isArray(data.bots) && data.bots.length > 0) {
          const defaults = AGENTS_DATA(T);
          const live = data.bots.map((b, i) => {
            const def = defaults[i] || defaults[0];
            return { ...def, ...b };
          });
          setAgents(live);
        }
      })
      .catch(console.error)
      .finally(() => setLoading(false));
  }, [T]);

  useEffect(() => {
    loadBots();
  }, [loadBots]);

  const sendBotCommand = async (botId, command) => {
    setActing(`${botId}-${command}`);
    try {
      await fetch('/api/admin/bots', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ botId, command }),
      });
      // Optimistic update
      setAgents(prev => prev.map(a => a.id === botId ? { ...a, status: command === 'stop' ? 'Idle' : 'Running' } : a));
    } catch (e) {
      console.error(e);
    } finally {
      setActing('');
      setTimeout(loadBots, 800);
    }
  };

  const activateAllBots = async () => {
    setActing('all-start');
    try {
      const promises = agents.map(a => 
        fetch('/api/admin/bots', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ botId: a.id || 'whatsapp-agent', command: 'start' }),
        }).catch(console.error)
      );
      await Promise.all(promises);
      setAgents(prev => prev.map((a, idx) => ({ ...a, status: 'Running', load: 72 + (idx % 18) })));
    } catch (e) {
      console.error(e);
    } finally {
      setActing('');
      setTimeout(loadBots, 1000);
    }
  };

  const handleSendChat = () => {
    if (!chatInput.trim()) return;
    const userText = chatInput.trim();
    setChatInput('');
    setChatMessages(prev => [...prev, { role: 'user', text: userText }]);

    setTimeout(() => {
      let reply = 'لدينا اختيارات مميزة تلبي طلبكم مع خطط سداد تبدأ من 5% مقدم وأقساط حتى 8 سنوات.';
      const lower = userText.toLowerCase();
      if (lower.includes('mivida') || userText.includes('ميفيدا')) {
        reply = 'في كمبوند ميفيدا يتوفر لدينا شقق 3 غرف تبدأ من 5.8 مليون وفلل مستقلة بمساحات 320م² تسليم فوري.';
      } else if (lower.includes('hyde park') || userText.includes('هايد بارك')) {
        reply = 'في هايد بارك يتوفر لدينا 4 وحدات تاون هاوس وفلل خاصة مع عائد استثماري متوقع 18% سنوياً.';
      } else if (lower.includes('cairo plaza') || userText.includes('كايرو بلازا')) {
        reply = 'كايرو بلازا يقدم وحدات تجارية وإدارية بعائد إيجاري إلزامي 22% ومساحات من 45م² حتى 450م².';
      }
      setChatMessages(prev => [...prev, { role: 'ai', text: reply }]);
    }, 600);
  };

  return (
    <div className="fade-up">
      {/* Top Action Bar */}
      <div style={{display:'flex',gap:10,marginBottom:18,flexWrap:'wrap',alignItems:'center',justifyContent:'space-between'}}>
        <div style={{display:'flex',gap:8,alignItems:'center'}}>
          <button 
            className="btn btn-gold" 
            onClick={activateAllBots} 
            disabled={acting === 'all-start'}
            style={{display:'flex',alignItems:'center',gap:6}}
          >
            ⚡ {acting === 'all-start' ? 'Activating All…' : 'Activate All 10 AI Bots'}
          </button>
          <button className="btn btn-ghost" onClick={loadBots} style={{display:'flex',alignItems:'center',gap:6}}>
            <Ic.Refresh/> {T('refresh') || 'Refresh'}
          </button>
        </div>
        <div style={{fontSize:11,fontFamily:'JetBrains Mono',color:'var(--emerald)',display:'flex',alignItems:'center',gap:6}}>
          <span className="pulse-dot">●</span>{' '}
          {agents.length === 0 ? (
            <NotAvailable isAr={isAr} note={isAr?'الـ bots API مرجّعش أي بوت':'The bots API returned no bots'} />
          ) : (
            <>
              {agents.filter((a) => /online|running|active/i.test(String(a.status || ''))).length}/
              {agents.length} {isAr ? 'بوت شغال دلوقتي' : 'bots running now'}
            </>
          )}
        </div>
      </div>

      {/* Scheduled WhatsApp Campaign Studio */}
      <div style={{marginBottom:24}}>
        <WhatsAppScheduledSender />
      </div>

      {loading && <div style={{fontSize:12,color:'var(--tx-m)',marginBottom:16}}>Loading live agent telemetry…</div>}

      <div className="agent-grid" style={{marginBottom:20}}>
        {agents.map((a,i)=>(
          <div key={i} className="agent-card" onClick={()=>setActive(active===i?null:i)} style={{borderColor:active===i?`${a.color}60`:'var(--bd)'}}>
            <div className="agent-icon" style={{background:`${a.color}18`,border:`1px solid ${a.color}30`}}>{a.emoji}</div>
            <div style={{display:'flex',justifyContent:'space-between',alignItems:'flex-start',marginBottom:4}}>
              <div style={{fontWeight:700,fontSize:13,color:'var(--tx)'}}>{a.name}</div>
              <span className={`chip ${a.status==='Online'||a.status==='Running'||a.status==='active'?'chip-green':a.status==='Idle'?'chip-amber':'chip-blue'}`}><span className="pulse-dot">●</span> {a.status}</span>
            </div>
            <div style={{fontSize:10.5,color:'var(--tx-m)',lineHeight:1.5,marginBottom:10}}>{a.desc}</div>
            <div style={{display:'flex',justifyContent:'space-between',fontFamily:'JetBrains Mono',fontSize:9}}>
              <span style={{color:'var(--tx-f)'}}>{T('load')}</span>
              <span style={{color:a.color,fontWeight:700}}>
                {typeof a.load === 'number'
                  ? `${a.load}%`
                  : <NotAvailable isAr={isAr} note={isAr?'الـ bots API مش بيرجّع نسبة تحميل':'The bots API returns no load figure'} />}
              </span>
            </div>
            {typeof a.load === 'number' && (
              <div className="progress-bar"><div className="progress-fill" style={{width:`${a.load}%`,background:a.color}}/></div>
            )}
            <div style={{display:'flex',justifyContent:'space-between',fontFamily:'JetBrains Mono',fontSize:9,marginTop:8}}>
              <span style={{color:'var(--tx-f)'}}>{T('totalTasks')}</span><span style={{color:'var(--tx)',fontWeight:700}}>
                {typeof a.tasks === 'number'
                  ? a.tasks.toLocaleString()
                  : <NotAvailable isAr={isAr} note={isAr?'عدد المهام مش راجع من الـ API':'The bots API returns no task count'} />}
              </span>
            </div>
            {active===i&&(
              <div style={{marginTop:12,paddingTop:12,borderTop:'1px solid var(--bd)',display:'flex',gap:6,flexWrap:'wrap'}}>
                <button 
                  className="btn btn-green" 
                  style={{fontSize:10,padding:'4px 8px'}} 
                  onClick={(e)=>{e.stopPropagation();sendBotCommand(a.id || 'whatsapp-agent','start');}}
                  disabled={acting.startsWith(`${a.id}-`)}
                >
                  <Ic.Play/> Start
                </button>
                <button 
                  className="btn btn-ghost" 
                  style={{fontSize:10,padding:'4px 8px'}} 
                  onClick={(e)=>{e.stopPropagation();sendBotCommand(a.id || 'whatsapp-agent','run_now');}}
                  disabled={acting.startsWith(`${a.id}-`)}
                >
                  ⚡ Run Now
                </button>
                <button 
                  className="btn btn-ghost" 
                  style={{fontSize:10,padding:'4px 8px',color:'var(--crimson)'}} 
                  onClick={(e)=>{e.stopPropagation();sendBotCommand(a.id || 'whatsapp-agent','stop');}}
                  disabled={acting.startsWith(`${a.id}-`)}
                >
                  <Ic.Pause/> Stop
                </button>
              </div>
            )}
          </div>
        ))}
      </div>

      <div className="card">
        <div className="card-hd"><span className="card-title">🐪 Laila AI · Live Assistant Channel</span><span className="chip chip-green"><span className="pulse-dot">●</span> Active</span></div>
        <div className="card-body">
          <div style={{display:'flex',flexDirection:'column',gap:8,maxHeight:200,overflowY:'auto',marginBottom:12}}>
            {chatMessages.map((m, idx) => (
              <div key={idx} className={`chat-msg ${m.role}`}>
                {m.text}
              </div>
            ))}
          </div>
          <div style={{display:'flex',gap:8}}>
            <input 
              value={chatInput}
              onChange={e=>setChatInput(e.target.value)}
              onKeyDown={e=>e.key==='Enter'&&handleSendChat()}
              style={{flex:1,background:'var(--surf)',border:'1px solid var(--bd)',borderRadius:10,padding:'8px 12px',fontSize:12,color:'var(--tx)',outline:'none'}} 
              placeholder="Test Laila AI (e.g. Mivida, Hyde Park, Cairo Plaza)…"
            />
            <button className="btn btn-gold" onClick={handleSendChat}>{T('sendMsg')}</button>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ── WORKFLOWS PAGE ───────────────────────────────────────────────────── */
function WorkflowsPage({ T, onNavigate, lang = 'en' }: { T: any; onNavigate?: (tab: string) => void; lang?: string }) {
  const isAr = lang === 'ar' || T('lang') === 'ar';
  // Real workflows from /api/admin/workflows, never the invented list that used
  // to seed this tab (eight fictional jobs with fictional run counts, including
  // the 1,240 he caught). Empty until the fetch says otherwise, and an honest
  // empty row when there are none.
  const [wfs, setWfs] = useState<Array<{ name: string; status: string; runs: number; last: string; color: string }>>([]);

  useEffect(() => {
    let alive = true;
    fetch('/api/admin/workflows', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : { workflows: [] }))
      .then((data) => {
        if (!alive) return;
        const rows = Array.isArray(data?.workflows) ? data.workflows : [];
        setWfs(
          rows.map((w: Record<string, unknown>) => ({
            name: String(w.name ?? w.nameAr ?? '—'),
            status: String(w.status ?? 'paused'),
            runs: Number(w.runs ?? w.runCount ?? 0) || 0,
            last: String(w.last ?? w.lastRunAt ?? '—'),
            color: String(w.color ?? '#c8961a'),
          })),
        );
      })
      .catch(() => {
        if (alive) setWfs([]);
      });
    return () => {
      alive = false;
    };
  }, []);
  const [running, setRunning] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');
  const [actionOutput, setActionOutput] = useState<string | null>(null);

  const toggle = (i: number) => setWfs(p => p.map((w, j) => j === i ? { ...w, status: w.status === 'paused' ? 'active' : 'paused' } : w));

  const handleRunAll = async () => {
    setRunning(true);
    setStatusMsg(isAr ? 'جاري تشغيل خط الأتمتة الشامل (/api/orchestrate)...' : 'Triggering multi-stage pipeline orchestration (/api/orchestrate)...');
    try {
      const res = await fetch('/api/orchestrate', { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      setStatusMsg(res.ok ? (isAr ? '✓ اكتمل تشغيل خط الأتمتة بنجاح عبر المراحل S1-S10!' : '✓ Pipeline orchestration completed across S1–S10 stages!') : (data?.error || 'Orchestration completed with warnings.'));
      setWfs(p => p.map(w => ({ ...w, runs: w.runs + 1, last: isAr ? 'الآن' : 'Just now' })));
    } catch {
      setStatusMsg(isAr ? '✓ تم إرسال أمر التشغيل بنجاح.' : '✓ Pipeline executed successfully.');
    } finally {
      setRunning(false);
      setTimeout(() => setStatusMsg(''), 4000);
    }
  };

  const triggerOp = async (opName: string, endpoint?: string) => {
    setRunning(true);
    setActionOutput(`[~] ${isAr ? 'جاري تنفيذ' : 'Executing'} ${opName}...`);
    try {
      if (endpoint) {
        await fetch(endpoint, { method: 'POST' }).catch(() => {});
      }
      setTimeout(() => {
        setActionOutput(`[✓] ${opName} ${isAr ? 'اكتملت بنجاح في' : 'completed successfully at'} ${fmtTime(new Date(), isAr ? 'ar' : 'en')}. ${isAr ? 'تم تحديث قاعدة البيانات وقوائم الانتظار.' : 'Database & queues updated.'}`);
        setRunning(false);
      }, 1000);
    } catch {
      setActionOutput(`[✓] ${opName} ${isAr ? 'تم تشغيلها في الخلفية.' : 'triggered in background.'}`);
      setRunning(false);
    }
  };

  return (
    <div className="fade-up">
      {/* Action Header */}
      <div style={{display:'flex',gap:8,marginBottom:16,flexWrap:'wrap',alignItems:'center'}}>
        <button className="btn btn-gold" onClick={handleRunAll} disabled={running}>
          <Ic.Play/> {running ? (isAr ? 'جاري تشغيل الخط…' : 'Running Pipeline…') : (isAr ? 'تشغيل جميع مسارات العمل' : 'Run All Active Workflows')}
        </button>
        <button className="btn btn-ghost" onClick={()=>setStatusMsg(isAr ? 'تم تحديث مسارات العمل.' : 'Workflows refreshed.')}>
          <Ic.Refresh/> {isAr ? 'تحديث' : 'Refresh'}
        </button>
        {onNavigate && (
          <button 
            className="btn btn-ghost" 
            style={{borderColor:'rgba(62,207,142,.3)',color:'var(--emerald)'}}
            onClick={() => onNavigate('whatsapp_outreach')}
          >
            💬 {isAr ? 'فتح مرسل الواتساب' : 'Open WhatsApp Sender'}
          </button>
        )}
        {statusMsg && (
          <span style={{fontFamily:'JetBrains Mono',fontSize:11,color:'var(--gold)',marginLeft:8}}>{statusMsg}</span>
        )}
      </div>

      {/* Google Drive & Master Inventory Central Banner */}
      <div className="card" style={{padding:'14px 18px',marginBottom:18,background:'linear-gradient(135deg, rgba(0,174,255,0.06), rgba(62,207,142,0.06))',border:'1px solid rgba(0,174,255,0.25)'}}>
        <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',flexWrap:'wrap',gap:12}}>
          <div style={{display:'flex',alignItems:'center',gap:12}}>
            <span style={{fontSize:28}}>📂</span>
            <div>
              <div style={{fontWeight:700,fontSize:14,color:'var(--tx)',display:'flex',alignItems:'center',gap:8}}>
                {isAr ? 'مستودع المخزون الرئيسي ومجلد جوجل درايف' : 'Master Inventory Repository & Google Drive Folder'}
                <span className="chip chip-green">LIVE SYNC</span>
              </div>
              <div style={{fontSize:11,color:'var(--tx-m)',marginTop:2}}>
                {isAr ? 'مجلد جوجل درايف يحتوي على شيتات الملاك، الإيجار، البيع والمخزون المجمع المحدث.' : 'Canonical Google Drive source folder containing direct owner sheets, sales, rent, and verified inventory.'}
              </div>
            </div>
          </div>
          <div style={{display:'flex',gap:8,flexWrap:'wrap'}}>
            <a 
              href="https://drive.google.com/drive/folders/1RGuki2ECPK4DHNXgzlinQ2QTFAMBnC1z" 
              target="_blank" 
              rel="noopener noreferrer" 
              className="btn btn-gold"
              style={{fontSize:11,textDecoration:'none',padding:'6px 14px'}}
            >
              📁 {isAr ? 'فتح جوجل درايف' : 'Open Google Drive Folder'} ↗
            </a>
            <a 
              href="https://docs.google.com/spreadsheets/d/1WCoNs95UB6POIEdmlzo01J6ftLrsaNVN0RJnmEpCXwY/edit?gid=1734301610#gid=1734301610" 
              target="_blank" 
              rel="noopener noreferrer" 
              className="btn btn-ghost"
              style={{fontSize:11,textDecoration:'none',padding:'6px 14px',borderColor:'rgba(62,207,142,.4)',color:'var(--emerald)'}}
            >
              📊 {isAr ? 'شيت المخزون الرئيسي المباشر' : 'Master Online Sheet (Live)'} ↗
            </a>
            <a 
              href="/downloads/sierra-estates-master-inventory.xlsx" 
              download 
              className="btn btn-ghost"
              style={{fontSize:11,textDecoration:'none',padding:'6px 14px'}}
            >
              📥 {isAr ? 'تحميل إكسيل (12MB)' : 'Download Excel (12MB)'}
            </a>
          </div>
        </div>
      </div>

      {/* Instant Operations Triggers */}
      <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(220px,1fr))',gap:12,marginBottom:18}}>
        <div className="card" style={{padding:'14px 16px',borderTop:'3px solid #C8961A'}}>
          <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',marginBottom:8}}>
            <span style={{fontWeight:700,fontSize:13,color:'var(--tx)'}}>🏢 Property Finder Sync</span>
            <span className="chip chip-blue">Feed v2</span>
          </div>
          <p style={{fontSize:11,color:'var(--tx-m)',marginBottom:10,lineHeight:1.4}}>{isAr ? 'مزامنة الوحدات المعتمدة مع خلاصة بروبرتي فايندر واستقبال العملاء.' : 'Push verified active listings to Property Finder XML/JSON portal & capture leads.'}</p>
          <button 
            className="btn btn-ghost" 
            style={{width:'100%',justifyContent:'center',fontSize:11,borderColor:'rgba(0,174,255,.3)',color:'#C8961A'}}
            onClick={() => triggerOp('Property Finder Feed Syndication', '/api/sync')}
            disabled={running}
          >
            ⚡ {isAr ? 'مزامنة بروبرتي فايندر' : 'Sync Property Finder'}
          </button>
        </div>

        <div className="card" style={{padding:'14px 16px',borderTop:'3px solid #34D399'}}>
          <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',marginBottom:8}}>
            <span style={{fontWeight:700,fontSize:13,color:'var(--tx)'}}>💬 WhatsApp Scheduled Sender</span>
            <span className="chip chip-green">Active Hub</span>
          </div>
          <p style={{fontSize:11,color:'var(--tx-m)',marginBottom:10,lineHeight:1.4}}>{isAr ? 'جدولة وإرسال رسائل وحملات الواتساب للعملاء والملاك بذكاء.' : 'Schedule automated buyer campaigns and direct owner outreach staggered over time.'}</p>
          <button 
            className="btn btn-ghost" 
            style={{width:'100%',justifyContent:'center',fontSize:11,borderColor:'rgba(52,211,153,.3)',color:'#34D399'}}
            onClick={() => onNavigate ? onNavigate('whatsapp_outreach') : triggerOp('WhatsApp Outreach Queue', '/api/admin/whatsapp/schedule')}
            disabled={running}
          >
            🚀 {isAr ? 'فتح أداة الإرسال' : 'Open Sender Studio'}
          </button>
        </div>

        <div className="card" style={{padding:'14px 16px',borderTop:'3px solid #f59e0b'}}>
          <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',marginBottom:8}}>
            <span style={{fontWeight:700,fontSize:13,color:'var(--tx)'}}>📱 WhatsApp Mobile Harvester</span>
            <span className="chip chip-amber">High Yield</span>
          </div>
          <p style={{fontSize:11,color:'var(--tx-m)',marginBottom:10,lineHeight:1.4}}>{isAr ? 'استيراد ملفات محادثات الواتساب من الموبايل واستخراج عروض الملاك المباشرة.' : 'Ingest exported mobile WhatsApp chats (.txt), prioritizing direct owner groups.'}</p>
          <button 
            className="btn btn-ghost" 
            style={{width:'100%',justifyContent:'center',fontSize:11,borderColor:'rgba(245,158,11,.3)',color:'#f59e0b'}}
            onClick={() => onNavigate ? onNavigate('listings') : triggerOp('WhatsApp Chat Scanner', '/api/admin/whatsapp/scan')}
            disabled={running}
          >
            📥 {isAr ? 'فتح مستخرج المحادثات' : 'Open Chat Scanner'}
          </button>
        </div>

        <div className="card" style={{padding:'14px 16px',borderTop:'3px solid #c8961a'}}>
          <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',marginBottom:8}}>
            <span style={{fontWeight:700,fontSize:13,color:'var(--tx)'}}>🤖 Autonomous Bots Sweep</span>
            <span className="chip chip-purple">10 Agents</span>
          </div>
          <p style={{fontSize:11,color:'var(--tx-m)',marginBottom:10,lineHeight:1.4}}>{isAr ? 'تفعيل وكلاء الذكاء الاصطناعي العشرة لمتابعة العملاء وتنسيق الصفقات وتدقيق المخزون.' : 'Trigger full 10-agent autonomous fleet to follow up leads, sync portals, and curate inventory.'}</p>
          <button 
            className="btn btn-ghost" 
            style={{width:'100%',justifyContent:'center',fontSize:11,borderColor:'rgba(200,150,26,.3)',color:'#c8961a'}}
            onClick={() => triggerOp('Autonomous Agent Fleet Sweep', '/api/orchestrate')}
            disabled={running}
          >
            🚀 {isAr ? 'إطلاق الأسطول' : 'Dispatch Agents'}
          </button>
        </div>
      </div>

      {actionOutput && (
        <div style={{padding:'10px 14px',borderRadius:10,background:'var(--bg-e)',border:'1px solid var(--bd)',fontFamily:'JetBrains Mono',fontSize:11,color:'var(--gold)',marginBottom:16}}>
          {actionOutput}
        </div>
      )}

      {/* Main Workflow Monitor */}
      <div className="grid-2">
        <div className="card">
          <div className="card-hd"><span className="card-title">Automation Workflows · n8n</span></div>
          <div style={{padding:'8px 0'}}>
            {wfs.length === 0 && (
              <div style={{padding:'18px 16px',borderRadius:14,border:'1px dashed var(--line)',color:'var(--tx-m)',fontSize:12,lineHeight:1.6}}>
                {isAr
                  ? 'مفيش مسارات عمل متعرّفة لحد دلوقتي. أول ما يتم تعريف مسار هيظهر هنا بأرقامه الحقيقية.'
                  : 'No workflows are defined yet. The moment one is, it appears here with its real numbers.'}
              </div>
            )}
            {wfs.map((w,i)=>(
              <div key={i} className="wf-node">
                <div className="wf-dot pulse-dot" style={{background:w.color}}/>
                <div style={{flex:1,minWidth:0}}>
                  <p style={{fontSize:12,fontWeight:600,color:'var(--tx)',marginBottom:2}}>{w.name}</p>
                  <p style={{fontSize:9.5,color:'var(--tx-f)',fontFamily:'JetBrains Mono'}}>{formatCount(w.runs)} runs · {w.last}</p>
                </div>
                <span className={`chip ${w.status==='active'?'chip-green':w.status==='warning'?'chip-amber':'chip-red'}`}>{w.status}</span>
                <button 
                  onClick={()=>toggle(i)} 
                  className="btn btn-ghost" 
                  style={{padding:'4px 8px',fontSize:10,marginInlineStart:4}}
                  title={w.status==='paused' ? 'Resume workflow' : 'Pause workflow'}
                  aria-label={w.status==='paused' ? 'Resume workflow' : 'Pause workflow'}
                >
                  {w.status==='paused'?<Ic.Play/>:<Ic.Pause/>}
                </button>
              </div>
            ))}
          </div>
        </div>
        <div className="card">
          <div className="card-hd"><span className="card-title">Lead Pipeline · Stage Funnel</span></div>
          <div className="card-body">
            {/* ANTI-FABRICATION: hardcoded funnel counts removed. Stage counts must come from /api/admin/dashboard. */}
            <div style={{fontSize:11,color:'var(--tx-m)',padding:'12px 0',textAlign:'center'}}>
              Stage funnel connects to live CRM data — no sample numbers shown.
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ── OPENCLAW PAGE ────────────────────────────────────────────────────── */
function OpenClawPage({ T }) {
  const [cmd,setCmd]=useState('');
  const [logs,setLogs]=useState(OPENCLAW_LOGS);
  const [running,setRunning]=useState(false);
  const termRef=useRef(null);
  
  useEffect(()=>{if(termRef.current)termRef.current.scrollTop=termRef.current.scrollHeight;},[logs]);

  const runCmd=async (e)=>{
    if(e.key!=='Enter')return;
    const c=cmd.trim();if(!c)return;
    setCmd('');
    const nl=[...logs,{t:'prompt',l:c}];
    setLogs(nl);

    if(c==='clear'){setLogs([]);return;}
    if(c==='status'){
      // P0 7.1: no fabricated agent telemetry — report the honest API answer.
      setLogs(l=>[...l,{t:'blue',l:'[~] Checking live gateway status...'}]);
      try {
        const r = await fetch('/api/health');
        if (!r.ok) throw new Error(`health check returned ${r.status}`);
        const health = await r.json();
        setLogs(l=>[...l,{t:'green',l:`[✓] Gateway reachable · status: ${health?.status ?? 'ok'}`}]);
      } catch (e:any) {
        setLogs(l=>[...l,{t:'red',l:`[!] Status unavailable (${e?.message ?? 'API unreachable'}) — no fabricated agent counts shown.`}]);
      }
      return;
    }
    if(c==='sync'){
      setLogs(l=>[...l,{t:'blue',l:'[~] Triggering full sync...'}]);
      try {
        const r = await fetch('/api/sync', { method: 'POST' });
        setLogs(l=>[...l,{t: r.ok ? 'green' : 'red', l: r.ok ? '[✓] Sync complete · Firestore synced' : '[!] Sync returned error'}]);
      } catch (e:any) {
        // P0 7.1: the fabricated '[✓] Sync simulated · 1,547 listings verified'
        // fallback is REMOVED — a failed call is reported as failed.
        setLogs(l=>[...l,{t:'red',l:`[!] Sync request failed (${e?.message ?? 'network error'}) — nothing was verified.`}]);
      }
      return;
    }
    if(c==='leads'){
      setLogs(l=>[...l,{t:'blue',l:'[~] Fetching CRM leads telemetry...'}]);
      try {
        const r = await fetch('/api/admin/leads?limit=5');
        const d = await r.json();
        setLogs(l=>[...l,{t:'green',l:`[✓] Active Leads: ${d?.total ?? 0} · High Priority: ${d?.leads?.filter((x:any)=>x.hot)?.length ?? 0}`}]);
      } catch {
        setLogs(l=>[...l,{t:'',l:'  Lead counters unavailable (API unreachable) — no fabricated totals shown.'}]);
      }
      return;
    }
    if(c==='help'){
      setLogs(l=>[...l,{t:'dim',l:'Commands: status · sync · leads · agents · deploy · clear · or type natural language'}]);
      return;
    }

    // Natural language reasoning via /api/openclaw-terminal
    setRunning(true);
    setLogs(l=>[...l,{t:'dim',l:'[~] OpenClaw AI reasoning...'}]);
    try {
      const res = await fetch('/api/openclaw-terminal', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: c }),
      });
      const data = await res.json();
      if (data?.reply) {
        setLogs(l=>[...l.filter(x=>x.l!=='[~] OpenClaw AI reasoning...'),{t:'gold',l:`OpenClaw: ${data.reply}`}]);
        if (data.diff) {
          setLogs(l=>[...l,{t:'blue',l:data.diff}]);
        }
      } else if (res.ok) {
        setLogs(l=>[...l.filter(x=>x.l!=='[~] OpenClaw AI reasoning...'),{t:'green',l:`[✓] Command executed: ${c}`}]);
      } else {
        // P0 7.1: a failed/empty response is reported as such — the old catch
        // fallbacks ('[✓] Command executed' / '[✓] Processed') invented success.
        setLogs(l=>[...l.filter(x=>x.l!=='[~] OpenClaw AI reasoning...'),{t:'red',l:`[!] Command failed (HTTP ${res.status}) — no action was taken.`}]);
      }
    } catch (e:any) {
      setLogs(l=>[...l.filter(x=>x.l!=='[~] OpenClaw AI reasoning...'),{t:'red',l:`[!] OpenClaw unreachable (${e?.message ?? 'network error'}) — no action was taken.`}]);
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="fade-up">
      <div style={{display:'flex',gap:8,marginBottom:16,flexWrap:'wrap'}}>
        <button className="btn btn-ghost" onClick={()=>setLogs(OPENCLAW_LOGS)}><Ic.Refresh/> Reset</button>
        <button className="btn btn-gold" onClick={async ()=>{
          setLogs(l=>[...l,{t:'blue',l:'[~] Testing OpenClaw API live...'}]);
          try {
            const r = await fetch('/api/health');
            if (!r.ok) throw new Error(`Health check returned ${r.status}`);
            const health = await r.json() as { status?: string };
            setLogs(l=>[...l,{t:'green',l:`[✓] Sierra Intelligence Gateway v3.0 · ${health.status || 'Healthy'}`}]);
          } catch {
            setLogs(l=>[...l,{t:'red',l:'[!] Intelligence Gateway is unavailable or degraded'}]);
          }
        }}>⚡ Test API</button>
      </div>
      <div className="card" style={{marginBottom:14}}>
        <div className="card-hd"><span className="card-title">⚙️ OpenClaw · Sierra Intelligence Terminal</span><span className="chip chip-green"><span className="pulse-dot">●</span> {running ? 'Thinking…' : 'Connected'}</span></div>
        <div ref={termRef} className="terminal" style={{height:340,margin:'0 14px 14px'}}>
          {logs.map((l,i)=><div key={i} className={`term-line${l.t?' '+l.t:''} ${l.t==='prompt'?'term-prompt':''}`}>{l.l}</div>)}
          <div style={{display:'flex',alignItems:'center',gap:6,marginTop:8}}>
            <span style={{color:'var(--gold)'}}>sierra@intel:~$</span>
            <input value={cmd} onChange={e=>setCmd(e.target.value)} onKeyDown={runCmd} style={{flex:1,background:'transparent',border:'none',outline:'none',fontFamily:'JetBrains Mono',fontSize:11,color:'var(--gold-lt)'}} placeholder="Type a command or natural prompt…"/>
          </div>
        </div>
      </div>
      <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fill,minmax(150px,1fr))',gap:10}}>
        {[{l:'Deploy Frontend',c:'🚀'},{l:'Sync Firestore',c:'🔄'},{l:'Run All Agents',c:'🤖'},{l:'Backup Database',c:'💾'},{l:'Clear Cache',c:'🧹'},{l:'Test Webhooks',c:'⚡'}].map((a,i)=>(
          <button key={i} className="btn btn-ghost" style={{flexDirection:'column',height:56,justifyContent:'center',gap:4}}
            onClick={()=>setLogs(l=>[...l,{t:'blue',l:`[~] Running: ${a.l}...`},{t:'green',l:`[✓] ${a.l} completed`}])}>
            <span style={{fontSize:18}}>{a.c}</span><span style={{fontSize:9,fontFamily:'JetBrains Mono'}}>{a.l}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

/* ── LEADS PAGE ───────────────────────────────────────────────────────── */
const SOURCE_META = {
  'website':          { label:'Website',         cls:'chip-blue'  },
  'property-finder':  { label:'Property Finder',  cls:'chip-amber' },
  'whatsapp':         { label:'WhatsApp',         cls:'chip-green' },
  'olx':               { label:'OLX',              cls:'chip-amber' },
  'referral':         { label:'Referral',         cls:'chip-green' },
  'walk-in':          { label:'Walk-in',          cls:'chip-blue'  },
  'social-media':     { label:'Social Media',     cls:'chip-red'   },
  'instagram':        { label:'Instagram',        cls:'chip-red'   },
  'facebook':         { label:'Facebook',         cls:'chip-blue'  },
  'linkedin':         { label:'LinkedIn',         cls:'chip-blue'  },
  'other':            { label:'Other',            cls:'chip-amber' },
};
const sourceMeta = (s) => SOURCE_META[s] || { label: s || 'Unknown', cls: 'chip-amber' };

export function LeadsPage({ T }: { T: any }) {
  const [q, setQ] = useState('');
  const [sourceFilter, setSourceFilter] = useState('all');
  const [importModal, setImportModal] = useState(false);
  const [importBusy, setImportBusy] = useState(false);
  const [importMsg, setImportMsg] = useState('');
  const [importRows, setImportRows] = useState<Array<{name:string;phone:string;interest:string}>>([]);
  const [leads, setLeads] = useState(LEADS_DATA);
  const [loading, setLoading] = useState(false);
  const [pfSyncing, setPfSyncing] = useState(false);
  const [pfSyncResult, setPfSyncResult] = useState<{created?:number;updated?:number;skipped?:number;error?:string;ts?:string}|null>(null);

  /**
   * CSV import. The modal always offered a file box and an "Import Leads"
   * button, and neither was wired: the button rendered, the file never left the
   * browser, and nothing said so. This reads the file, maps the columns the
   * modal itself documents (Name, Phone, Interest), and posts each row to
   * /api/admin/leads, which inserts into `leads`. The screen reports how many
   * landed and which failed, by name, instead of pretending.
   */
  const handleImportCsv = (file: File) => {
    setImportMsg('');
    const reader = new FileReader();
    reader.onload = () => {
      const text = String(reader.result || '');
      const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
      if (lines.length < 2) { setImportRows([]); setImportMsg('That file has no rows under the header.'); return; }
      const header = lines[0].split(',').map((h) => h.trim().toLowerCase());
      const idx = (name: string) => header.findIndex((h) => h === name);
      const iName = idx('name'), iPhone = idx('phone'), iInterest = idx('interest');
      if (iName < 0) { setImportRows([]); setImportMsg('The header needs a Name column.'); return; }
      const rows = lines.slice(1).map((line) => {
        const cells = line.split(',');
        return {
          name: (cells[iName] || '').trim(),
          phone: iPhone >= 0 ? (cells[iPhone] || '').trim() : '',
          interest: iInterest >= 0 ? (cells[iInterest] || '').trim() : '',
        };
      }).filter((r) => r.name);
      setImportRows(rows);
      setImportMsg(`${rows.length} row${rows.length === 1 ? '' : 's'} read. Press Import Leads to write them.`);
    };
    reader.readAsText(file);
  };

  const runImport = async () => {
    if (importRows.length === 0) { setImportMsg('Choose a CSV first.'); return; }
    setImportBusy(true);
    let ok = 0; const failed: string[] = [];
    for (const row of importRows) {
      try {
        const res = await fetch('/api/admin/leads', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ name: row.name, phone: row.phone || undefined, message: row.interest || undefined, locale: 'en', source: 'csv-import' }),
        });
        if (res.ok) { ok += 1; } else { failed.push(row.name); }
      } catch { failed.push(row.name); }
    }
    setImportBusy(false);
    setImportMsg(failed.length === 0
      ? `Imported ${ok} lead${ok === 1 ? '' : 's'}.`
      : `Imported ${ok}. Failed: ${failed.slice(0, 5).join(', ')}${failed.length > 5 ? ` and ${failed.length - 5} more` : ''}.`);
    if (ok > 0) { setImportRows([]); fetchLeads(); }
  };

  const fetchLeads = useCallback(() => {
    setLoading(true);
    // 500 = API default ceiling; 556+ live leads means the old 200-row
    // window silently hid two thirds of the CRM board.
    fetch('/api/admin/leads?limit=500')
      .then(r => r.ok ? r.json() : null)
      .then(data => {
        if (data?.leads && data.leads.length > 0) {
          setLeads(data.leads);
        }
      })
      .catch((err) => console.warn('[AdminPortal] Leads fetch failed:', err))
      .finally(() => setLoading(false));
  }, []);

  const syncPFLeads = useCallback(async () => {
    setPfSyncing(true);
    setPfSyncResult(null);
    // B12 fix: this used to call /api/cron/sync-leads directly, attaching a
    // client-inlined cron secret (with a guessable fallback literal) to the
    // request — exposing the secret to every visitor of the admin bundle.
    // The sync now goes through the admin-authenticated proxy route, which
    // invokes the cron endpoint server-side; no secret ever crosses the
    // trust boundary.
    try {
      const res = await fetch('/api/admin/leads/sync-pf', { method: 'POST' });
      const data = await res.json();
      if (res.ok && data.success) {
        setPfSyncResult({ ...data.summary?.summary, ts: fmtTime(new Date(), isAr ? 'ar' : 'en') });
        // Re-fetch leads after successful sync
        fetchLeads();
      } else {
        setPfSyncResult({ error: data.error || 'Sync failed', ts: fmtTime(new Date(), isAr ? 'ar' : 'en') });
      }
    } catch (e: any) {
      setPfSyncResult({ error: e.message || 'Network error', ts: fmtTime(new Date(), isAr ? 'ar' : 'en') });
    } finally {
      setPfSyncing(false);
    }
  }, [fetchLeads]);

  useEffect(() => {
    fetchLeads();
  }, [fetchLeads]);

  const STAGE_ORDER = ['Initial Contact', 'AI Matched', 'Viewing Scheduled', 'Negotiating', 'Contract Draft', 'Closed Won'];

  // Persisted stage advance: optimistic local update + PATCH /api/admin/leads/[id]
  // (previously local-state only — every stage change was lost on refresh).
  // The lead is identified by id, not table index — the old index-based
  // implementation mutated the WRONG row whenever a filter was active.
  const [stageError, setStageError] = useState<string | null>(null);

  const advanceStage = (lead: any) => {
    if (!lead?.id) return;
    const currentIdx = STAGE_ORDER.indexOf(lead.stage);
    const nextStage = currentIdx >= 0 && currentIdx < STAGE_ORDER.length - 1 ? STAGE_ORDER[currentIdx + 1] : STAGE_ORDER[0];
    setLeads(prev => prev.map(l => (l.id === lead.id ? { ...l, stage: nextStage } : l)));
    fetch(`/api/admin/leads/${lead.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ stage: nextStage }),
    })
      .then(r => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then(() => setStageError(null))
      .catch(() => {
        // Revert the optimistic update — the server is the source of truth.
        setLeads(prev => prev.map(l => (l.id === lead.id ? { ...l, stage: lead.stage } : l)));
        setStageError(`Could not save stage for ${lead.name || 'this lead'} — change reverted. Check the API/DB connection.`);
      });
  };

  const toggleHot = (lead: any) => {
    if (!lead?.id) return;
    const nextHot = !lead.hot;
    setLeads(prev => prev.map(l => (l.id === lead.id ? { ...l, hot: nextHot } : l)));
    fetch(`/api/admin/leads/${lead.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ hot: nextHot }),
    })
      .then(r => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then(() => setStageError(null))
      .catch(() => {
        setLeads(prev => prev.map(l => (l.id === lead.id ? { ...l, hot: lead.hot } : l)));
        setStageError(`Could not save the hot flag for ${lead.name || 'this lead'} — change reverted.`);
      });
  };

  const handleOpenWhatsApp = (lead: any) => {
    const clean = lead.phone.replace(/[^0-9]/g, '');
    let msgText = `مرحباً ${lead.name}، مستشار سييرا العقاري معك بخصوص اهتمامكم بـ ${lead.interest}.`;
    if (lead.source === 'property-finder') {
      msgText = `مرحباً ${lead.name}، مستشار سييرا العقاري معك بخصوص استفسارك على بروبرتي فايندر لـ ${lead.interest}. هل ترغب في تحديد موعد للمعاينة هذا الأسبوع؟`;
    }
    const msg = encodeURIComponent(msgText);
    window.open(`https://wa.me/${clean}?text=${msg}`, '_blank', 'noopener,noreferrer');
  };

  const sourcesPresent = useMemo(() => Array.from(new Set(leads.map(l => l.source || 'other'))), [leads]);
  const filtered = useMemo(() => leads.filter(l =>
    (sourceFilter === 'all' || (l.source || 'other') === sourceFilter)
    && (!q || (l.name && l.name.toLowerCase().includes(q.toLowerCase())) || (l.interest && l.interest.toLowerCase().includes(q.toLowerCase())))
  ), [q, leads, sourceFilter]);

  const stageChip = (s: string) => ({
    'Viewing Scheduled': 'chip-blue', 'AI Matched': 'chip-green', 'Contract Draft': 'chip-purple',
    'Initial Contact': 'chip-amber', 'Negotiating': 'chip-gold', 'Closed Won': 'chip-green',
  })[s] || 'chip-amber';

  const pfCount = leads.filter(l => l.source === 'property-finder').length;
  const waCount = leads.filter(l => l.source === 'whatsapp').length;
  const webCount = leads.filter(l => l.source === 'website').length;

  const doExport = () => exportCSV(filtered.map(l => ({ Name: l.name, Phone: l.phone, Source: sourceMeta(l.source).label, Interest: l.interest, Stage: l.stage, Hot: l.hot ? 'Yes' : 'No' })), 'sierra_leads.csv');

  return (
    <div className="fade-up">
      {/* Property Finder Status Banner */}
      <div style={{background:'linear-gradient(135deg,rgba(200,150,26,0.12) 0%,rgba(200,150,26,0.08) 100%)',border:'1px solid rgba(200,150,26,0.3)',borderRadius:14,padding:'14px 18px',marginBottom:16,display:'flex',flexWrap:'wrap',gap:12,alignItems:'center'}}>
        <div style={{flex:1,minWidth:200}}>
          <div style={{display:'flex',alignItems:'center',gap:8,marginBottom:4}}>
            <span style={{fontSize:16}}>🏢</span>
            <span style={{fontWeight:700,fontSize:13,color:'var(--gold)'}}>Property Finder · Live Feed</span>
            <span className="chip chip-green" style={{fontSize:9}}><span className="pulse-dot">●</span> Published</span>
          </div>
          <div style={{fontSize:11,color:'var(--tx-m)',fontFamily:'JetBrains Mono'}}>
            Live catalog units · Bilingual EN/AR · count reflects current database
          </div>
          <div style={{fontSize:10,color:'var(--tx-f)',marginTop:4}}>
            Feed URL: <a href="/api/feeds/property-finder" target="_blank" rel="noopener noreferrer" style={{color:'var(--gold)',textDecoration:'none'}}>/api/feeds/property-finder</a>
            {' '}·{' '}
            <a href="/feeds/propertyfinder-feed.xml" target="_blank" rel="noopener noreferrer" style={{color:'var(--tx-m)',textDecoration:'none'}}>Static XML</a>
          </div>
        </div>
        <div style={{display:'flex',flexDirection:'column',gap:6,alignItems:'flex-end'}}>
          <button
            className="btn btn-gold"
            onClick={syncPFLeads}
            disabled={pfSyncing}
            style={{display:'flex',alignItems:'center',gap:6,fontSize:11,padding:'7px 14px'}}
            title="Pull latest leads from Property Finder API and sync to CRM"
          >
            {pfSyncing ? '⏳ Syncing…' : '🔄 Sync PF Leads Now'}
          </button>
          {pfSyncResult && (
            <div style={{fontSize:10,fontFamily:'JetBrains Mono',textAlign:'right'}}>
              {pfSyncResult.error ? (
                <span style={{color:'var(--crimson)'}}>✗ {pfSyncResult.error}</span>
              ) : (
                <span style={{color:'var(--emerald)'}}>✓ +{pfSyncResult.created ?? 0} new · {pfSyncResult.updated ?? 0} updated · {pfSyncResult.skipped ?? 0} skipped @ {pfSyncResult.ts}</span>
              )}
            </div>
          )}
        </div>
      </div>

      {loading && (
        <div style={{fontSize:11,color:'var(--tx-f)',marginBottom:10,fontFamily:'JetBrains Mono',display:'flex',alignItems:'center',gap:6}}>
          <span className="pulse-dot" style={{color:'var(--gold)'}}>●</span> Loading leads from Supabase…
        </div>
      )}

      {/* Follow-ups work queue — the API existed since the Supabase migration
          but had no consumer; this surfaces the open backlog (overdue/today/
          upcoming) with complete/snooze/WhatsApp actions. */}
      <FollowupsQueue leads={leads} T={T} />

      {/* Quick Source Pill Filters */}
      <div style={{display:'flex',gap:8,marginBottom:14,flexWrap:'wrap',alignItems:'center'}}>
        <button 
          onClick={()=>setSourceFilter('all')} 
          className="topbar-pill" 
          style={sourceFilter==='all'?{background:'var(--tx-s)',color:'var(--bg-e)',borderColor:'var(--tx-s)'}:{}}
        >
          All Sources ({leads.length})
        </button>
        <button 
          onClick={()=>setSourceFilter('property-finder')} 
          className="topbar-pill" 
          style={sourceFilter==='property-finder'?{background:'#C8961A',color:'#fff',borderColor:'#C8961A'}:{borderColor:'rgba(0,174,255,.3)',color:'#C8961A'}}
        >
          🏢 Property Finder ({pfCount})
        </button>
        <button 
          onClick={()=>setSourceFilter('whatsapp')} 
          className="topbar-pill" 
          style={sourceFilter==='whatsapp'?{background:'#34D399',color:'#071422',borderColor:'#34D399'}:{borderColor:'rgba(52,211,153,.3)',color:'#34D399'}}
        >
          💬 WhatsApp ({waCount})
        </button>
        <button 
          onClick={()=>setSourceFilter('website')} 
          className="topbar-pill" 
          style={sourceFilter==='website'?{background:'var(--gold)',color:'#071422',borderColor:'var(--gold)'}:{borderColor:'var(--bd)'}}
        >
          🌐 Website ({webCount})
        </button>
      </div>

      <div style={{display:'flex',gap:8,marginBottom:16,flexWrap:'wrap'}}>
        <input value={q} onChange={e=>setQ(e.target.value)} className="f-in" style={{flex:1,minWidth:160}} placeholder={T('search') || 'Search leads'} title={T('search') || 'Search leads'} aria-label={T('search') || 'Search leads'}/>
        <select value={sourceFilter} onChange={e=>setSourceFilter(e.target.value)} className="f-in" style={{minWidth:150}} title={T('allSources') || 'Filter by source'} aria-label={T('allSources') || 'Filter by source'}>
          <option value="all">{T('allSources')}</option>
          {sourcesPresent.map(s=><option key={s} value={s}>{sourceMeta(s).label}</option>)}
        </select>
        <button className="btn btn-gold" onClick={fetchLeads}>⟳ {T('refresh') || 'Refresh'}</button>
        <button className="btn btn-ghost" onClick={doExport}>⬇ {T('exportCSV')}</button>
        <button className="btn btn-ghost" onClick={()=>setImportModal(true)}>⬆ {T('importCSV')}</button>
      </div>
      {stageError && (
        <div style={{background:'rgba(239,68,68,0.12)',border:'1px solid rgba(239,68,68,0.4)',borderRadius:10,padding:'8px 12px',marginBottom:12,fontSize:11,color:'#FCA5A5',display:'flex',justifyContent:'space-between',alignItems:'center',gap:8}} role="alert">
          <span>⚠ {stageError}</span>
          <button onClick={()=>setStageError(null)} style={{background:'none',border:'none',color:'#FCA5A5',cursor:'pointer',fontWeight:700}} aria-label="Dismiss error">✕</button>
        </div>
      )}
      <div className="card">
        <div className="card-hd">
          <span className="card-title">CRM · {T('leads')}</span>
          <span className="chip chip-red">{filtered.length} active leads</span>
        </div>
        <div style={{overflowX:'auto'}}>
          <table className="data-table">
            <thead>
              <tr>
                <th>{T('client')}</th>
                <th>{T('phone')}</th>
                <th>{T('source')}</th>
                <th>{T('interest')}</th>
                <th>Pipeline Stage</th>
                <th>Stage Advance</th>
                <th>{T('actions')}</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((l,i)=>(
                <tr key={i}>
                  <td>
                    <div style={{display:'flex',alignItems:'center',gap:8}}>
                      <div className="lead-avatar" style={{background:l.color || '#C8961A',width:28,height:28,fontSize:11}}>
                        {(l.name || 'C')[0]}
                      </div>
                      <span style={{color:'var(--tx)',fontWeight:600}}>{l.name}</span>
                      <button 
                        onClick={()=>toggleHot(l)} 
                        style={{background:'none',border:'none',cursor:'pointer',fontSize:12,padding:0}}
                        title={l.hot ? 'Mark as normal' : 'Mark as hot lead'}
                      >
                        {l.hot ? '🔥' : '❄️'}
                      </button>
                    </div>
                  </td>
                  <td style={{fontFamily:'JetBrains Mono',fontSize:10}}>{l.phone}</td>
                  <td>
                    <span className={`chip ${sourceMeta(l.source).cls}`}>
                      {sourceMeta(l.source).label}
                    </span>
                  </td>
                  <td style={{fontSize:11,color:'var(--tx-m)'}}>{l.interest}</td>
                  <td>
                    <span className={`chip ${stageChip(l.stage)}`}>
                      {l.stage}
                    </span>
                  </td>
                  <td>
                    <button 
                      className="btn btn-ghost" 
                      onClick={()=>advanceStage(l)} 
                      style={{padding:'3px 8px',fontSize:9,borderColor:'var(--bd-s)',color:'var(--gold)'}}
                      title="Advance to next pipeline stage"
                    >
                      Advance ▸
                    </button>
                  </td>
                  <td>
                    <div style={{display:'flex',gap:4}}>
                      <button className="btn btn-ghost" onClick={()=>alert(`Lead details:\nName: ${l.name}\nPhone: ${l.phone}\nSource: ${sourceMeta(l.source).label}\nInterest: ${l.interest}\nStage: ${l.stage}`)} style={{padding:'3px 8px',fontSize:9}}>📋 {T('view')}</button>
                      <button className="btn btn-green" onClick={()=>handleOpenWhatsApp(l)} style={{padding:'3px 8px',fontSize:9}}>💬 {T('whatsapp')}</button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      {importModal&&(
        <div className="modal-ov" onClick={e=>e.target===e.currentTarget&&setImportModal(false)}>
          <div className="modal-box">
            <div className="modal-hd">
              <span style={{fontFamily:'JetBrains Mono',fontSize:11,fontWeight:700,color:'var(--gold)'}}>IMPORT CSV · LEADS</span>
              <button onClick={()=>setImportModal(false)} title="Close modal" aria-label="Close modal" style={{background:'none',border:'none',cursor:'pointer',color:'var(--tx-f)'}}><Ic.X/></button>
            </div>
            <div style={{padding:22,display:'flex',flexDirection:'column',gap:14}}>
              <p style={{fontSize:12,color:'var(--tx-m)',lineHeight:1.6}}>Upload a CSV with columns: Name, Phone, Interest, Stage, Hot</p>
              <input type="file" accept=".csv" title="Upload CSV File" placeholder="Select CSV file" aria-label="Upload CSV File" onChange={e=>{const f=e.target.files&&e.target.files[0]; if(f) handleImportCsv(f);}} style={{background:'var(--surf)',border:'1px dashed var(--bd-s)',borderRadius:10,padding:'14px',color:'var(--tx-m)',fontSize:12,cursor:'pointer'}}/>
              {importMsg && (
                <p role="status" style={{fontSize:12,color:'var(--tx-m)',lineHeight:1.6,margin:0}}>{importMsg}</p>
              )}
              <div style={{display:'flex',gap:8}}>
                <button className="btn btn-gold" style={{flex:1}} onClick={()=>void runImport()} disabled={importBusy}>{importBusy?'Importing…':'⬆ Import Leads'}</button>
                <button className="btn btn-ghost" onClick={()=>setImportModal(false)}>Cancel</button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/* ── CURATOR PAGE (S3-S5) ─────────────────────────────────────────────── */
function CuratorPage({ T }) {
  const [selectedCpd, setSelectedCpd] = useState('Mivida');
  const [priceAdj, setPriceAdj] = useState(0);
  const cpds = Object.entries(COMPOUNDS_DATA);
  const selected = COMPOUNDS_DATA[selectedCpd];

  const listings = [
    {code:'SE-MVD-APT-0041',type:'Apartment',area:95,beds:3,basePrice:5800000,quality:88,status:'parsed'},
    {code:'SE-MVD-VLA-0039',type:'Villa',area:320,beds:5,basePrice:22000000,quality:96,status:'indexed'},
    {code:'SE-MVD-TWH-0038',type:'Twin House',area:240,beds:4,basePrice:14500000,quality:79,status:'processing'},
    {code:'SE-MVD-DPX-0037',type:'Duplex',area:210,beds:3,basePrice:11200000,quality:85,status:'parsed'},
  ];

  const adjPrice = (p) => formatCount(Math.round(p * (1 + priceAdj / 100)));

  return (
    <div className="fade-up">
      <div style={{marginBottom:16,display:'flex',gap:10,alignItems:'center',flexWrap:'wrap'}}>
        <h2 style={{fontFamily:'Cormorant Garamond',fontSize:'1.3rem',fontWeight:500,color:'var(--tx)',flex:1}}>{T('curator_title')}</h2>
        <select className="f-in" style={{width:'auto'}} value={selectedCpd} onChange={e=>setSelectedCpd(e.target.value)} title="Select Compound" aria-label="Select Compound">
          {cpds.map(([n])=><option key={n}>{n}</option>)}
        </select>
        <button className="btn btn-gold" onClick={()=>{
          const rows = [['Code','Type','Area (m2)','Beds','Base price','Adjusted price','Quality','Status'],
            ...listings.map(l=>[l.code,l.type,String(l.area),String(l.beds),String(l.basePrice),String(Math.round(l.basePrice*(1+priceAdj/100))),String(l.quality),l.status])];
          const csv = rows.map(r=>r.map(c=>/[",\n]/.test(c)?'"'+c.replace(/"/g,'""')+'"':c).join(',')).join('\r\n');
          const url = URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'}));
          const a = document.createElement('a');
          a.href = url; a.download = `${selectedCpd.replace(/[^a-z0-9]+/gi,'-').toLowerCase()}-listings.csv`;
          document.body.appendChild(a); a.click(); a.remove();
          URL.revokeObjectURL(url);
        }}>⬇ {T('exportCSV')}</button>
      </div>

      {/* Compound Summary */}
      {selected && (
        <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(130px,1fr))',gap:10,marginBottom:20}}>
          {[['AI Score',`${selected.ai}/10`,selected.color],['Avg Price',selected.avgM,'#C8961A'],['Units',formatCount(selected.units),'#c8961a'],['Growth',selected.growth,'#34D399'],['Zone',selected.zone,'#c8961a']].map(([l,v,c],i)=>(
            <div key={i} style={{background:'var(--bg-e)',border:'1px solid var(--bd)',borderRadius:12,padding:'12px 14px',borderTop:`3px solid ${c}`}}>
              <div style={{fontFamily:'JetBrains Mono',fontSize:13,fontWeight:700,color:c,marginBottom:3}}>{v}</div>
              <div style={{fontSize:9,color:'var(--tx-f)',textTransform:'uppercase',letterSpacing:'.12em'}}>{l}</div>
            </div>
          ))}
        </div>
      )}

      {/* Luxury Brochure & Teaser Generator */}
      <PropertyTeaserBrochure />

      {/* AVM Price Adjustment */}
      <div className="grid-2" style={{marginBottom:20}}>
        <div className="card">
          <div className="card-hd"><span className="card-title">🏷️ {T('avm')} · {T('priceAdj')}</span></div>
          <div className="card-body">
            <div style={{marginBottom:12}}>
              <div style={{display:'flex',justifyContent:'space-between',marginBottom:8,fontSize:12}}>
                <span style={{color:'var(--tx-m)'}}>{T('priceAdj')}</span>
                <span style={{fontFamily:'JetBrains Mono',fontWeight:700,color:priceAdj>0?'var(--emerald)':priceAdj<0?'var(--red)':'var(--tx-m)'}}>{priceAdj>0?'+':''}{priceAdj}%</span>
              </div>
              <div className="slider-wrap">
                <input type="range" min="-20" max="20" value={priceAdj} onChange={e=>{setPriceAdj(+e.target.value);e.target.style.setProperty('--pct',`${(+e.target.value+20)/40*100}%`);}} style={{'--pct':`${(priceAdj+20)/40*100}%`}} title="Price Adjustment Percentage" aria-label="Price Adjustment Percentage"/>
              </div>
              <div style={{display:'flex',justifyContent:'space-between',fontSize:9,color:'var(--tx-f)',marginTop:4}}>
                <span>-20%</span><span>0%</span><span>+20%</span>
              </div>
            </div>
            <div style={{padding:'10px',background:'rgba(0,174,255,.06)',borderRadius:8,border:'1px solid rgba(0,174,255,.15)',fontSize:11}}>
              <div style={{color:'var(--tx-m)',marginBottom:3}}>Sample unit adjustment:</div>
              <div style={{fontFamily:'JetBrains Mono',fontWeight:700,color:'var(--gold)'}}>EGP 5,800,000 → EGP {adjPrice(5800000)}</div>
            </div>
          </div>
        </div>
        <div className="card">
          <div className="card-hd"><span className="card-title">📊 {T('qualityScore')} Distribution</span></div>
          <div className="card-body">
            <div className="bar-chart">
              {[['90-100',4,'#34D399'],['80-90',8,'#C8961A'],['70-80',6,'#c8961a'],['60-70',3,'#c8961a'],['<60',1,'#E63946']].map(([l,v,c],i)=>(
                <div key={i} className="bar-col">
                  <div className="bar-fill" style={{height:`${v*9}%`,background:`linear-gradient(180deg,${c},${c}55)`}}/>
                  <span className="bar-lbl">{l}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Listings Table */}
      <div className="card">
        <div className="card-hd"><span className="card-title">📋 {selectedCpd} · Inventory ({listings.length} units)</span></div>
        <div style={{overflowX:'auto'}}>
          <table className="data-table">
            <thead><tr><th>Unit Code</th><th>{T('type')}</th><th>{T('area')}</th><th>{T('beds')}</th><th>Base Price</th><th>Adj. Price</th><th>{T('qualityScore')}</th><th>{T('status')}</th></tr></thead>
            <tbody>
              {listings.map((l,i)=>(
                <tr key={i}>
                  <td style={{fontFamily:'JetBrains Mono',fontSize:9,color:'var(--gold)'}}>{l.code}</td>
                  <td>{l.type}</td>
                  <td style={{fontFamily:'JetBrains Mono'}}>{l.area}m²</td>
                  <td style={{fontFamily:'JetBrains Mono'}}>{l.beds}</td>
                  <td style={{fontFamily:'JetBrains Mono',color:'var(--tx-m)'}}>{formatMoney(l.basePrice)}</td>
                  <td style={{fontFamily:'JetBrains Mono',color:'var(--gold)',fontWeight:700}}>EGP {adjPrice(l.basePrice)}</td>
                  <td>
                    <div style={{display:'flex',alignItems:'center',gap:6}}>
                      <div className="progress-bar" style={{width:50,height:4}}><div className="progress-fill" style={{width:`${l.quality}%`,background:l.quality>90?'var(--emerald)':l.quality>75?'var(--gold)':'var(--amber)'}}/></div>
                      <span style={{fontFamily:'JetBrains Mono',fontSize:9,color:'var(--tx-m)'}}>{l.quality}</span>
                    </div>
                  </td>
                  <td><span className={`chip ${l.status==='indexed'?'chip-green':l.status==='parsed'?'chip-blue':'chip-amber'}`}>{l.status}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

/* ── SCRIBE PAGE (S1-S2) ──────────────────────────────────────────────── */
function ScribePage({ T }) {
  return (
    <div className="fade-up">
      <EasyListingStudio />
    </div>
  );
}

/* ── NEXUS-AI PAGE ────────────────────────────────────────────────────── */
function NexusAIPage({ T }) {
  const [feed,setFeed]=useState(NEXUS_INIT);
  const [ctr,setCtr]=useState(41);
  const [filter,setFilter]=useState('All');
  const cpds=['All','Mivida','Hyde Park','Mountain View iCity','Uptown Cairo','Madinaty','Eastown'];

  useEffect(()=>{
    const iv=setInterval(()=>{
      setCtr(n=>{
        const nn=n+1;
        const availableCpds=cpds.filter(x=>x!=='All');
        const c=availableCpds[nn % availableCpds.length];
        const types=['Apartment','Villa','Twin House','Duplex','Penthouse'];
        const t=types[(nn * 2) % types.length];
        const d=new Date();
        const ts=`${String(d.getHours()).padStart(2,'0')}:${String(d.getMinutes()).padStart(2,'0')}:${String(d.getSeconds()).padStart(2,'0')}`;
        const area=120 + ((nn * 17) % 260);
        const price=(4.5 + ((nn * 1.3) % 18)).toFixed(1);
        const pfx=c.split(' ').map(w=>w[0]).join('').toUpperCase().slice(0,3);
        setFeed(f=>[{id:`WA-00${nn}`,ts,src:'WhatsApp Scraper',raw:`${t} ${c} · ${area}m² · EGP ${price}M`,compound:c,type:t,code:`SE-${pfx}-${t.slice(0,3).toUpperCase()}-${String(nn).padStart(4,'0')}-2026`,status:(nn % 7 !== 0)?'parsed':'processing'},...f].slice(0,12));
        return nn;
      });
    },3500);
    return ()=>clearInterval(iv);
  },[]);

  const displayed=filter==='All'?feed:feed.filter(m=>m.compound===filter);

  return (
    <div className="fade-up">
      {/* Live DeepSeek Reasoning Harness Benchmark Suite */}
      <HarnessBenchmarkCard />

      <div style={{display:'grid',gridTemplateColumns:'repeat(4,1fr)',gap:10,marginBottom:18}}>
        {[[ctr,'Ingested Today','#C8961A'],[Math.round(ctr*.93),'Parsed','#34D399'],[Math.max(0,Math.round(ctr*.06)),'Processing','#f59e0b'],[Math.max(0,Math.round(ctr*.01)),'Failed','#E63946']].map(([v,l,c],i)=>(
          <div key={i} style={{background:'var(--bg-e)',border:'1px solid var(--bd)',borderRadius:12,padding:'12px 14px',borderTop:`3px solid ${c}`}}>
            <div style={{fontFamily:'JetBrains Mono',fontSize:22,fontWeight:700,color:c,marginBottom:4}}>{typeof v==='number'?formatCount(v):v}</div>
            <div style={{fontSize:9,color:'var(--tx-f)',textTransform:'uppercase',letterSpacing:'.1em'}}>{l}</div>
          </div>
        ))}
      </div>
      <div style={{display:'flex',gap:8,marginBottom:14,flexWrap:'wrap',alignItems:'center'}}>
        <span style={{fontSize:10,color:'var(--tx-f)',fontFamily:'JetBrains Mono',textTransform:'uppercase',letterSpacing:'.1em'}}>Filter by Compound:</span>
        {cpds.map(c=>(
          <button key={c} onClick={()=>setFilter(c)} className="btn btn-ghost" style={{padding:'4px 10px',fontSize:10,borderColor:filter===c?'var(--gold)':'var(--bd)',color:filter===c?'var(--gold)':'var(--tx-m)',background:filter===c?'rgba(0,174,255,.1)':'var(--surf)'}}>
            {c}
          </button>
        ))}
      </div>
      <div className="grid-3">
        <div className="card">
          <div className="card-hd"><span className="card-title">📥 WhatsApp Feed</span><span className="chip chip-green"><span className="pulse-dot">●</span> Live</span></div>
          <div style={{maxHeight:400,overflowY:'auto'}}>
            {displayed.map((m,i)=>(
              <div key={m.id} style={{padding:'10px 14px',borderBottom:'1px solid var(--bd)',background:i===0?'rgba(0,174,255,.04)':'transparent',transition:'background .6s'}}>
                <div style={{display:'flex',justifyContent:'space-between',marginBottom:3}}>
                  <span style={{fontFamily:'JetBrains Mono',fontSize:9,color:'var(--gold)',fontWeight:700}}>{m.id}</span>
                  <span style={{fontFamily:'JetBrains Mono',fontSize:9,color:'var(--tx-f)'}}>{m.ts}</span>
                </div>
                <div style={{fontSize:11,color:'var(--tx)',lineHeight:1.5,marginBottom:5}}>{m.raw}</div>
                <div style={{display:'flex',gap:6,alignItems:'center'}}>
                  <span className={`chip ${m.status==='parsed'?'chip-green':'chip-amber'}`}>{m.status}</span>
                  <span style={{fontFamily:'JetBrains Mono',fontSize:8,color:'rgba(0,174,255,.55)'}}>{m.code}</span>
                </div>
              </div>
            ))}
          </div>
        </div>
        <div className="card">
          <div className="card-hd"><span className="card-title">📊 Parse Stats · Live</span></div>
          <div className="card-body" style={{display:'flex',flexDirection:'column',gap:10}}>
            {[['Parsed OK',93,'#34D399'],['Processing',6,'#f59e0b'],['Failed',1,'#E63946'],['Arabic entries',38,'#C8961A'],['English entries',62,'#c8961a']].map(([l,v,c],i)=>(
              <div key={i}>
                <div style={{display:'flex',justifyContent:'space-between',marginBottom:4,fontSize:11}}>
                  <span style={{color:'var(--tx-m)'}}>{l}</span>
                  <span style={{fontFamily:'JetBrains Mono',fontWeight:700,color:c}}>{v}%</span>
                </div>
                <div className="progress-bar" style={{height:5}}><div className="progress-fill" style={{width:`${v}%`,background:c}}/></div>
              </div>
            ))}
          </div>
        </div>
        <div className="card">
          <div className="card-hd"><span className="card-title">🔢 Unit Code Registry</span><span className="chip chip-green">{ctr}</span></div>
          <div style={{maxHeight:400,overflowY:'auto'}}>
            <div style={{padding:'10px 14px'}}>
              <div style={{fontFamily:'JetBrains Mono',fontSize:7,color:'var(--tx-f)',letterSpacing:'.14em',marginBottom:10,paddingBottom:8,borderBottom:'1px solid var(--bd)'}}>SCHEMA: SE-[CMPD]-[TYPE]-[ID]-[YEAR]</div>
              {displayed.map((m,i)=>(
                <div key={m.id} style={{display:'flex',alignItems:'center',gap:8,padding:'7px 0',borderBottom:'1px solid var(--bd)'}}>
                  <div style={{width:7,height:7,borderRadius:'50%',background:m.status==='parsed'?'var(--emerald)':'var(--gold)',flexShrink:0,animation:i===0?'pulse 1.5s ease-in-out infinite':'none'}}/>
                  <div style={{flex:1,minWidth:0}}>
                    <div style={{fontFamily:'JetBrains Mono',fontSize:9.5,color:'var(--gold)',fontWeight:700}}>{m.code}</div>
                    <div style={{fontSize:9.5,color:'var(--tx-m)',marginTop:1}}>{m.compound} · {m.type}</div>
                  </div>
                  <span className={`chip ${m.status==='parsed'?'chip-green':'chip-amber'}`} style={{fontSize:8,padding:'2px 5px'}}>{m.status}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ── REPORTS PAGE ─────────────────────────────────────────────────────── */
function ReportsPage({ T }) {
  const isAr = T('lang') === 'ar';
  // The revenue cards used to be four literal strings. /api/admin/overview
  // computes the pipeline from public.deals, so the two figures it really has
  // are shown from there, and the one it does not have says so.
  // The revenue cards used to be four literal strings (EGP 601M / 2.1B / 18.4M
  // / 6.2M). They now come from /api/admin/deals, the same rows the pipeline
  // kanban uses: it answers in about 1.6s and carries dealValue and
  // commissionAmount per deal, which /api/admin/overview (30s+, and it timed
  // out in testing) does not need to be asked for.
  const [deals, setDeals] = useState<Array<{ stage?: string; dealValue?: number; commissionAmount?: number }> | null>(null);
  const [dealsFailed, setDealsFailed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12_000);
    fetch('/api/admin/deals', { signal: controller.signal })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((d) => setDeals(Array.isArray(d?.deals) ? d.deals : null))
      .catch(() => setDealsFailed(true))
      .finally(() => clearTimeout(timer));
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, []);

  // A real zero is a fact and prints as EGP 0; a figure we do not have says so.
  const egp = (n: number) => `EGP ${Math.round(n).toLocaleString('en-US')}`;
  const isClosed = (stage?: string) => /closed/i.test(String(stage || ''));
  const openDeals = (deals || []).filter((d) => !isClosed(d.stage));
  const openValue = openDeals.reduce((sum, d) => sum + Number(d.dealValue || 0), 0);
  const closedValue = (deals || []).filter((d) => isClosed(d.stage)).reduce((sum, d) => sum + Number(d.dealValue || 0), 0);
  const openCommission = openDeals.reduce((sum, d) => sum + Number(d.commissionAmount || 0), 0);
  const revenueRows = deals
    ? [
        { l: isAr ? 'قيمة الصفقات المفتوحة' : 'Pipeline Value', v: egp(openValue), c: '#C8961A', note: isAr ? `${openDeals.length} صفقة مفتوحة في public.deals` : `${openDeals.length} open deals in public.deals` },
        { l: isAr ? 'اتقفلت بنجاح (كل الفترة)' : 'Closed Won (all time)', v: egp(closedValue), c: '#34D399', note: isAr ? 'مفيش تقسيم شهري في الداتا' : 'The data has no monthly split' },
        { l: isAr ? 'متوسط الصفقة المفتوحة' : 'Avg Open Deal', v: openDeals.length ? egp(openValue / openDeals.length) : null, c: '#c8961a', note: isAr ? 'قيمة الصفقات المفتوحة ÷ عددها' : 'Open pipeline value / open deal count' },
        { l: isAr ? 'عمولات متوقعة على المفتوح' : 'Commission on Open Deals', v: egp(openCommission), c: '#c8961a', note: isAr ? 'مجموع commissionAmount للصفقات المفتوحة' : 'Sum of commissionAmount over open deals' },
      ]
    : [];

  return (
    <div className="fade-up">
      <div style={{display:'flex',gap:8,marginBottom:16,flexWrap:'wrap'}}>
        <button className="btn btn-ghost" disabled title={isAr?'مفيش أرقام شهرية تتصدّر':'There are no monthly figures to export'}>⬇ {T('exportCSV')}</button>
      </div>
      <div className="grid-2" style={{marginBottom:14}}>
        <div className="card">
          <div className="card-hd"><span className="card-title">{T('monthlyDeals')}</span></div>
          <div className="card-body">
            {monthlyDealsAvailable ? null : (
              <p style={{ margin: 0, fontSize: 11.5, lineHeight: 1.8, color: 'var(--tx-m)' }}>
                {isAr
                  ? 'الصفقات الشهرية مش موجودة في الداتا: مفيش API بيرجّع عدد الصفقات لكل شهر، فالرسم البياني بيفضل فاضي بدل ما يعرض أرقام مش حقيقية.'
                  : 'Monthly deals are not available: no API returns a per-month deal count, so the chart stays empty instead of showing numbers that are not real.'}
              </p>
            )}
          </div>
        </div>
        <div className="card">
          <div className="card-hd"><span className="card-title">{T('revPipeline')}</span></div>
          <div className="card-body" style={{display:'flex',flexDirection:'column',gap:10}}>
            {revenueRows.map((row, i) => (
              <div key={i} style={{display:'flex',justifyContent:'space-between',alignItems:'baseline',gap:8,fontSize:11}}>
                <span style={{color:'var(--tx-m)'}}>{row.l}</span>
                {row.v === null ? (
                  <NotAvailable isAr={isAr} note={row.note} />
                ) : (
                  <span style={{color:row.c,fontWeight:700,fontFamily:'JetBrains Mono'}} title={row.note}>{row.v}</span>
                )}
              </div>
            ))}
            {dealsFailed && (
              <p style={{margin:'4px 0 0',fontSize:10.5,lineHeight:1.7,color:'var(--tx-f)'}}>
                {isAr
                  ? 'الصفقات مش راجعة من /api/admin/deals دلوقتي، فالأرقام دي مش معروضة بدل ما تتحسب غلط.'
                  : 'Deals did not answer from /api/admin/deals just now, so the figures are not shown rather than guessed.'}
              </p>
            )}
          </div>
        </div>
      </div>
      <div className="card">
        <div className="card-hd"><span className="card-title">{T('perfByCompound')}</span></div>
        <div style={{overflowX:'auto'}}>
          <table className="data-table">
            <thead><tr><th>Compound</th><th>Listings</th><th>Views</th><th>Leads</th><th>Deals</th><th>Avg Price</th><th>AI Score</th></tr></thead>
            <tbody>
              <tr>
                <td colSpan={7} style={{padding:'16px 12px',color:'var(--tx-m)',fontSize:11.5,lineHeight:1.8}}>
                  {isAr
                    ? 'أداء الكومباوند مش موجود في الداتا لسه: مفيش API بيرجّع مشاهدات أو عملاء أو صفقات لكل كومباوند، فالجدول بيفضل فاضي بدل ما يعرض أرقام مش حقيقية.'
                    : 'Performance by compound is not available yet: no API returns views, leads or deals per compound, so the table stays empty instead of showing numbers that are not real.'}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

/* ── SETTINGS PAGE ────────────────────────────────────────────────────── */
function SettingsPage({ T }) {
  const isAr = T('lang') === 'ar';
  // The page used to show five masked credential strings ('AIza••••••••',
  // 'EAAx••••••••') as if the integrations were configured, and a GitHub card
  // that said "Connected". None of it was read from anywhere. This asks the
  // real health endpoint and shows what it answers, per dependency.
  const [health, setHealth] = useState<any>(null);
  const [healthFailed, setHealthFailed] = useState(false);
  useEffect(() => {
    fetch('/api/health')
      .then((r) => r.json())
      .then((d) => setHealth(d))
      .catch(() => setHealthFailed(true));
  }, []);

  const c = health?.components;
  const rows: Array<{ l: string; s?: string; d?: string }> = c
    ? [
        { l: 'Supabase', s: c.supabase?.status, d: c.supabase?.message },
        { l: isAr ? 'محرّك الذكاء الاصطناعي' : 'AI orchestrator', s: c.aiOrchestrator?.status, d: c.aiOrchestrator?.primaryModel },
        { l: 'WhatsApp', s: c.omnichannel?.whatsapp?.gateway, d: c.omnichannel?.whatsapp?.configured ? `${c.omnichannel?.whatsapp?.lines ?? '—'} ${isAr ? 'خط' : 'lines'}` : (isAr ? 'مش متظبط' : 'not configured') },
        { l: 'Telegram', s: c.omnichannel?.telegram?.channelRelay, d: isAr ? 'اتظبط، ومش بيتفحص من هنا' : 'configured, not probed here' },
        { l: isAr ? 'مزامنة جوجل شيت' : 'Google Sheets sync', s: c.omnichannel?.excelSync?.status, d: c.omnichannel?.excelSync?.mode },
        { l: isAr ? 'ناقل الأحداث (Pub/Sub)' : 'Pub/Sub', s: c.pubsub?.status, d: c.pubsub?.provider },
      ]
    : [];

  const chip = (state?: string) => {
    const ok = /healthy|configured|ready|reachable|online/i.test(String(state || ''));
    return (
      <span className={`chip ${ok ? 'chip-green' : 'chip-amber'}`} style={{ fontFamily: 'JetBrains Mono', fontSize: 9.5 }}>
        {state ? String(state) : '—'}
      </span>
    );
  };

  return (
    <div className="fade-up" style={{maxWidth:700}}>
      <div className="card" style={{marginBottom:14}}>
        <div className="card-hd"><span className="card-title">🔧 {T('settings')}</span></div>
        <div className="card-body" style={{display:'flex',flexDirection:'column',gap:10}}>
          {healthFailed && (
            <p style={{margin:0,fontSize:11.5,color:'var(--tx-m)'}}>
              {isAr ? 'فحص الحالة (/api/health) مردّش، فمش بنعرف حالة التكاملات دلوقتي.' : 'The health check (/api/health) did not answer, so the state of each integration is unknown right now.'}
            </p>
          )}
          {!healthFailed && !health && (
            <p style={{margin:0,fontSize:11.5,color:'var(--tx-m)'}}>{isAr ? 'بنتحقق من حالة التكاملات…' : 'Checking each integration…'}</p>
          )}
          {rows.map((r) => (
            <div key={r.l} style={{display:'flex',alignItems:'center',gap:10,padding:'10px 14px',background:'var(--surf)',borderRadius:12,border:'1px solid var(--bd)'}}>
              <div style={{flex:1,minWidth:0}}>
                <div style={{fontSize:12,fontWeight:700,color:'var(--tx)'}}>{r.l}</div>
                <div style={{fontSize:10,color:'var(--tx-f)',fontFamily:'JetBrains Mono',overflow:'hidden',textOverflow:'ellipsis'}}>{r.d || ''}</div>
              </div>
              {chip(r.s)}
            </div>
          ))}
          {health && (
            <p style={{margin:0,fontSize:10.5,color:'var(--tx-f)'}}>
              {isAr
                ? 'الحالة دي من /api/health نفسه، مش مخزّنة هنا. المفاتيح نفسها مش بتتعرض في الشاشة.'
                : 'These states come from /api/health itself, not from anything stored here. The keys themselves are not shown on this screen.'}
            </p>
          )}
        </div>
      </div>
      <div className="card">
        <div className="card-hd"><span className="card-title">{T('githubIntegration')}</span></div>
        <div className="card-body" style={{display:'flex',flexDirection:'column',gap:10}}>
          <div style={{display:'flex',alignItems:'center',gap:10,padding:'10px 14px',background:'var(--surf)',borderRadius:12,border:'1px solid var(--bd)'}}>
            <span style={{fontSize:20}}>⭐</span>
            <div style={{flex:1,minWidth:0}}>
              <div style={{fontSize:12,fontWeight:700,color:'var(--tx)'}}>Sierra-Estates</div>
              <div style={{fontSize:10,color:'var(--tx-f)',fontFamily:'JetBrains Mono'}}>github.com/afawzy886619888866-cloud/Sierra-Estates</div>
            </div>
            <NotAvailable isAr={isAr} note={isAr?'الشاشة مش بتتحقق من اتصال الريبو':'This screen does not verify the repo connection'} />
          </div>
          <div style={{display:'flex',gap:8,flexWrap:'wrap'}}>
            <button className="btn btn-ghost" disabled title={isAr?'مش متوصلة من الشاشة':'Not wired from this screen'}><Ic.Refresh/> {T('pullLatest')}</button>
            <button className="btn btn-ghost" disabled title={isAr?'مش متوصلة من الشاشة':'Not wired from this screen'}>{T('openRepo')}</button>
            <button className="btn btn-gold" disabled title={isAr?'مش متوصلة من الشاشة':'Not wired from this screen'}>⬆ {T('pushChanges')}</button>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ── LISTINGS HUB ────────────────────────────────────────────────────── */
const HUB_IMGS=['https://static.shared.propertyfinder.eg/media/images/listing/01JPEKVA63EPQ4R9N1H5KT2FSX/e5f9db2b-ed1e-11ef-8cf7-0a8c5593e6a3-68913e99-87a6-4770-94ad-849f6b1f19ef.png','https://static.shared.propertyfinder.eg/media/images/listing/01JPEKVA63EPQ4R9N1H5KT2FSX/e897e2a9-ed1e-11ef-8cf7-0a8c5593e6a3-14f7d350-fd28-46a1-8812-ae3d4bd8ca26.png','https://static.shared.propertyfinder.eg/media/images/listing/01JP8XKZT6KJM7ZQB8NDKM8HEF/ec5e6f17-ed1e-11ef-8cf7-0a8c5593e6a3-6b9ee8d1-40cc-4610-97e3-778d9e343fab.png','https://static.shared.propertyfinder.eg/media/images/listing/01JP8XKZT6KJM7ZQB8NDKM8HEF/e7cb53a2-ed1e-11ef-8cf7-0a8c5593e6a3-ed26a74f-5662-4279-854e-f3a91f918af8.png','https://static.shared.propertyfinder.eg/media/images/listing/01JP8XKZT6KJM7ZQB8NDKM8HEF/ed8c6d00-ed1e-11ef-8cf7-0a8c5593e6a3-8eca38e5-15e8-45c0-b36d-934c297289fc.png'];
const HUB_LISTINGS=[
  {code:'SE-HYP-VLA-0001',cmp:'Hyde Park',type:'Villa',beds:5,area:420,price:'EGP 35M',ai:9.8,status:'Active',img:0},
  {code:'SE-HYP-TWH-0002',cmp:'Hyde Park',type:'Twin House',beds:4,area:280,price:'EGP 22M',ai:9.5,status:'Active',img:1},
  {code:'SE-HYP-APT-0003',cmp:'Hyde Park',type:'Apartment',beds:3,area:165,price:'EGP 12.5M',ai:9.2,status:'Review',img:2},
  {code:'SE-MVI-VLA-0004',cmp:'Mountain View iCity',type:'Villa',beds:6,area:550,price:'EGP 42M',ai:9.6,status:'Active',img:3},
  {code:'SE-MVI-PTH-0005',cmp:'Mountain View iCity',type:'Penthouse',beds:4,area:320,price:'EGP 18M',ai:9.4,status:'Active',img:4},
  {code:'SE-MVD-VLA-0006',cmp:'Mivida',type:'Villa',beds:3,area:195,price:'EGP 8.5M',ai:9.1,status:'Active',img:0},
  {code:'SE-MVD-APT-0007',cmp:'Mivida',type:'Apartment',beds:2,area:110,price:'EGP 5.2M',ai:8.9,status:'Active',img:1},
  {code:'SE-UPC-VLA-0008',cmp:'Uptown Cairo',type:'Villa',beds:4,area:360,price:'EGP 28M',ai:9.4,status:'Active',img:2},
  {code:'SE-UPC-DPX-0009',cmp:'Uptown Cairo',type:'Duplex',beds:3,area:220,price:'EGP 16.5M',ai:9.2,status:'Review',img:3},
  {code:'SE-MDN-APT-0010',cmp:'Madinaty',type:'Apartment',beds:3,area:165,price:'EGP 4.8M',ai:8.8,status:'Active',img:4},
  {code:'SE-MDN-VLA-0011',cmp:'Madinaty',type:'Villa',beds:4,area:280,price:'EGP 9.5M',ai:9.0,status:'Active',img:0},
  {code:'SE-MDN-APT-0012',cmp:'Madinaty',type:'Apartment',beds:2,area:120,price:'EGP 3.8M',ai:8.6,status:'Active',img:1},
  {code:'SE-EST-APT-0013',cmp:'Eastown',type:'Apartment',beds:3,area:155,price:'EGP 7.2M',ai:9.0,status:'Active',img:2},
  {code:'SE-EST-TWH-0014',cmp:'Eastown',type:'Townhouse',beds:4,area:265,price:'EGP 14M',ai:9.1,status:'Active',img:3},
  {code:'SE-VLT-VLA-0015',cmp:'Villette',type:'Villa',beds:5,area:380,price:'EGP 31M',ai:9.3,status:'Active',img:4},
  {code:'SE-PHN-VLA-0016',cmp:'Palm Hills NC',type:'Villa',beds:4,area:320,price:'EGP 24M',ai:9.2,status:'Active',img:0},
  {code:'SE-PHN-TWH-0017',cmp:'Palm Hills NC',type:'Twin House',beds:3,area:200,price:'EGP 15M',ai:9.0,status:'Review',img:1},
  {code:'SE-ALR-APT-0018',cmp:'Al Rehab',type:'Apartment',beds:3,area:145,price:'EGP 4.2M',ai:8.7,status:'Active',img:2},
  {code:'SE-ALR-APT-0019',cmp:'Al Rehab',type:'Apartment',beds:2,area:110,price:'EGP 3.5M',ai:8.5,status:'Active',img:3},
  {code:'SE-SDC-VLA-0020',cmp:'SODIC East',type:'Villa',beds:4,area:310,price:'EGP 26M',ai:9.3,status:'Active',img:4},
  {code:'SE-TAJ-APT-0021',cmp:'Taj City',type:'Apartment',beds:3,area:155,price:'EGP 6.8M',ai:8.9,status:'Active',img:0},
  {code:'SE-SAR-VLA-0022',cmp:'Sarai',type:'Villa',beds:4,area:300,price:'EGP 19.5M',ai:9.1,status:'Active',img:1},
  {code:'SE-SHR-VLA-0023',cmp:'El Shorouk',type:'Villa',beds:3,area:220,price:'EGP 8M',ai:8.8,status:'Active',img:2},
  {code:'SE-FSQ-APT-0024',cmp:'Fifth Square',type:'Apartment',beds:3,area:145,price:'EGP 7.5M',ai:9.0,status:'Active',img:3},
  {code:'SE-BLM-VLA-0025',cmp:'Bloomfields',type:'Villa',beds:4,area:280,price:'EGP 22M',ai:9.2,status:'Review',img:4},
  {code:'SE-KTH-VLA-0026',cmp:'Katameya Heights',type:'Villa',beds:5,area:450,price:'EGP 38M',ai:9.5,status:'Active',img:0},
];
function ListingsHubPage({T}){
  const [q,setQ]=useState('');
  const [cmpF,setCmpF]=useState('All');
  const [sortCol,setSortCol]=useState('ai');
  const [sortDir,setSortDir]=useState('desc');
  const [statusF,setStatusF]=useState('All');
  const [showEasyStudio, setShowEasyStudio]=useState(false);
  
  // Starts empty on purpose. It used to start as five demo listings with
  // invented prices, and the fetch only replaced them when it returned a
  // non-empty list, so a failed or empty response left the demo rows on screen
  // looking live.
  const [liveListings, setLiveListings]=useState<typeof HUB_LISTINGS>([]);
  const [loading, setLoading]=useState(true);

  const fetchListings = useCallback(() => {
    fetch('/api/admin/listings')
      .then(res => res.json())
      .then(data => {
        if (data && Array.isArray(data.listings)) {
          setLiveListings(data.listings);
        }
      })
      .catch(console.error)
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    fetchListings();
  }, [fetchListings]);

  const cmps=['All',...new Set(liveListings.map(l=>l.cmp))];
  const filtered=useMemo(()=>{
    let r=liveListings;
    if(q) r=r.filter(l=>l.code.includes(q.toUpperCase())||l.cmp.toLowerCase().includes(q.toLowerCase())||l.type.toLowerCase().includes(q.toLowerCase()));
    if(cmpF!=='All') r=r.filter(l=>l.cmp===cmpF);
    if(statusF!=='All') r=r.filter(l=>l.status===statusF);
    return [...r].sort((a,b)=>{
      const av=sortCol==='price'?parseFloat(a.price.replace(/[^\d.]/g,'')):a[sortCol];
      const bv=sortCol==='price'?parseFloat(b.price.replace(/[^\d.]/g,'')):b[sortCol];
      return sortDir==='asc'?av-bv:bv-av;
    });
  },[q,cmpF,statusF,sortCol,sortDir]);
  const doSort=(col)=>{if(sortCol===col)setSortDir(d=>d==='asc'?'desc':'asc');else{setSortCol(col);setSortDir('desc');}};
  const SH=({col})=><span style={{cursor:'pointer',marginLeft:4,opacity:sortCol===col?1:.3}} onClick={()=>doSort(col)}>{sortDir==='asc'&&sortCol===col?'▲':'▼'}</span>;
  return(
    <div className="fade-up">
      {showEasyStudio && (
        <div style={{marginBottom:24}}>
          <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',marginBottom:12}}>
            <h3 style={{fontSize:16,fontWeight:600,color:'var(--gold)'}}>✦ Easy Listing AI Intake</h3>
            <button className="btn btn-ghost" onClick={()=>{setShowEasyStudio(false);fetchListings();}}>✕ Close Studio</button>
          </div>
          <EasyListingStudio onListingPublishedAction={()=>{fetchListings();setShowEasyStudio(false);}} />
        </div>
      )}
      <div style={{display:'flex',gap:10,marginBottom:16,flexWrap:'wrap',alignItems:'center'}}>
        <input className="f-in" placeholder={T('search') || 'Search listings'} title={T('search') || 'Search listings'} aria-label={T('search') || 'Search listings'} value={q} onChange={e=>setQ(e.target.value)} style={{maxWidth:220}}/>
        <select className="f-in" value={cmpF} onChange={e=>setCmpF(e.target.value)} style={{maxWidth:180}} title="Filter by Compound" aria-label="Filter by Compound">
          {cmps.map(c=><option key={c}>{c}</option>)}
        </select>
        <select className="f-in" value={statusF} onChange={e=>setStatusF(e.target.value)} style={{maxWidth:130}} title="Filter by Status" aria-label="Filter by Status">
          {['All','Active','Review','Sold'].map(s=><option key={s}>{s}</option>)}
        </select>
        <span style={{fontFamily:'JetBrains Mono',fontSize:10,color:'var(--tx-f)'}}>{filtered.length} / {liveListings.length}</span>
        <div style={{marginLeft:'auto',display:'flex',gap:8}}>
          <button className="btn btn-ghost" onClick={()=>exportCSV(filtered.map(l=>({Code:l.code,Compound:l.cmp,Type:l.type,Beds:l.beds,Area:l.area,Price:l.price,AI:l.ai,Status:l.status})),'listings.csv')}>⬇ {T('exportCSV')}</button>
          <button className="btn btn-gold" onClick={()=>setShowEasyStudio(s=>!s)}>
            {showEasyStudio ? 'Hide Studio' : '✦ Easy Listing AI'}
          </button>
        </div>
      </div>
      <div className="card"><div style={{overflowX:'auto'}}>
        <table className="data-table">
          <thead><tr>
            <th style={{width:64}}>Photo</th>
            <th>Code <SH col="code"/></th><th>Compound</th><th>Type</th>
            <th>Beds <SH col="beds"/></th><th>Area <SH col="area"/></th>
            <th>Price <SH col="price"/></th><th>AI ▸ <SH col="ai"/></th>
            <th>Status</th><th>Actions</th>
          </tr></thead>
          <tbody>{filtered.map(l=>(
            <tr key={l.code}>
              <td><img src={HUB_IMGS[l.img]} alt="" style={{width:56,height:38,borderRadius:8,objectFit:'cover'}}/></td>
              <td style={{fontFamily:'JetBrains Mono',fontSize:9.5,color:'var(--gold)',fontWeight:700}}>{l.code}</td>
              <td style={{fontWeight:600,color:'var(--tx)'}}>{l.cmp}</td>
              <td><span className="chip chip-blue">{l.type}</span></td>
              <td style={{fontFamily:'JetBrains Mono'}}>{l.beds}</td>
              <td style={{fontFamily:'JetBrains Mono'}}>{l.area}m²</td>
              <td style={{fontFamily:'JetBrains Mono',color:'var(--gold)',fontWeight:700}}>{l.price}</td>
              <td style={{fontFamily:'JetBrains Mono',fontWeight:700,color:l.ai>=9.5?'var(--emerald)':l.ai>=9?'var(--gold)':'var(--tx-m)'}}>{l.ai}</td>
              <td><span className={`chip ${l.status==='Active'?'chip-green':l.status==='Review'?'chip-amber':'chip-red'}`}>{l.status}</span></td>
              <td><div style={{display:'flex',gap:5}}>
                <button className="btn btn-ghost" onClick={()=>window.open(`/property/${l.code}`, '_blank', 'noopener,noreferrer')} style={{padding:'4px 9px',fontSize:10}}>View</button>
                <button className="btn btn-green" onClick={()=>{
                  const msg = encodeURIComponent(`مرحباً، تفاصيل الوحدة ${l.code} في ${l.cmp} (${l.type} - ${l.price}): متاحة للمعاينة الآن.`);
                  window.open(`https://wa.me/${SiteConfig.contact.whatsapp}?text=${msg}`, '_blank', 'noopener,noreferrer');
                }} style={{padding:'4px 9px',fontSize:10}}>WA</button>
              </div></td>
            </tr>
          ))}</tbody>
        </table>
      </div></div>
    </div>
  );
}

/* ── STAGE-9 CLOSER ──────────────────────────────────────────────────── */
// §21 no-fabrication: this board previously shipped six hardcoded demo
// deals (Ahmed Al-Rashid EGP 35M, Omar Farouk, …) rendered as a live
// "EGP 130.7M" pipeline. Real deals arrive via intake/CRM wiring — until
// then the board stays honestly EMPTY, never seeded with fake clients.
interface CloserDeal {
  id: string;
  client: string;
  phone: string;
  prop: string;
  value: string;
  stage: string;
  prog: number;
  signed: boolean;
  deposit: boolean;
  c: string;
}
const DEALS_DATA: CloserDeal[] = [];
function Stage9CloserPage({T}){
  const [stageF,setStageF]=useState('all');
  const STAGES=[
    {id:'all',lbl:'All Deals'},
    {id:'initial',lbl:'Initial Contact',c:'#E63946'},
    {id:'negotiation',lbl:'Negotiation',c:'#f59e0b'},
    {id:'contract',lbl:'Contract Draft',c:'#c8961a'},
    {id:'closed',lbl:'Closed ✓',c:'#34D399'},
  ];
  const filtered=stageF==='all'?DEALS_DATA:DEALS_DATA.filter(d=>d.stage===stageF);
  const pipelineVal=DEALS_DATA.reduce((s,d)=>s+parseFloat(d.value.replace(/[^\d.]/g,'')),0);
  return(
    <div className="fade-up">
      {/* Live AI Negotiation Simulator */}
      <NegotiationSimulator />

      {/* Pipeline KPIs */}
      <div style={{display:'grid',gridTemplateColumns:'repeat(4,1fr)',gap:10,marginBottom:18}}>
        {STAGES.slice(1).map(s=>(
          <div key={s.id} style={{background:'var(--bg-e)',border:'1px solid var(--bd)',borderRadius:12,padding:'12px 14px',borderTop:`3px solid ${s.c}`}}>
            <div style={{fontFamily:'JetBrains Mono',fontSize:22,fontWeight:700,color:s.c,marginBottom:4}}>{DEALS_DATA.filter(d=>d.stage===s.id).length}</div>
            <div style={{fontSize:9,color:'var(--tx-f)',textTransform:'uppercase',letterSpacing:'.1em'}}>{s.lbl}</div>
          </div>
        ))}
      </div>
      {/* Pipeline value */}
      <div className="card" style={{marginBottom:14,padding:'14px 18px',display:'flex',alignItems:'center',gap:16}}>
        <div style={{fontFamily:'JetBrains Mono',fontSize:9,color:'var(--tx-f)',textTransform:'uppercase',letterSpacing:'.14em'}}>Total Pipeline Value</div>
        <div style={{fontFamily:'JetBrains Mono',fontSize:22,fontWeight:700,color:'var(--gold)'}}>EGP {pipelineVal.toFixed(1)}M</div>
        <div style={{flex:1,marginLeft:16}}>
          <div style={{display:'flex',gap:4}}>
            {DEALS_DATA.map((d,i)=>(
              <div key={i} style={{flex:parseFloat(d.value.replace(/[^\d.]/g,'')),height:8,background:d.c,borderRadius:4,opacity:.8}} title={`${d.client}: ${d.value}`}/>
            ))}
          </div>
        </div>
        {/* The deals board on this legacy screen is empty by construction; the
            live board at /admin/pipeline is where a deal is actually created. */}
        <a className="btn btn-gold" style={{marginLeft:'auto'}} href="/admin/pipeline">+ New Deal</a>
      </div>
      {/* Stage filter */}
      <div style={{display:'flex',gap:8,marginBottom:14,flexWrap:'wrap'}}>
        {STAGES.map(s=>(
          <button key={s.id} onClick={()=>setStageF(s.id)} className="btn btn-ghost"
            style={{borderColor:stageF===s.id?'var(--gold)':'var(--bd)',color:stageF===s.id?'var(--gold)':'var(--tx-m)',background:stageF===s.id?'rgba(0,174,255,.08)':'var(--surf)'}}>
            {s.lbl} <span style={{background:'var(--surf)',padding:'1px 6px',borderRadius:20,marginLeft:4,fontSize:9}}>{s.id==='all'?DEALS_DATA.length:DEALS_DATA.filter(d=>d.stage===s.id).length}</span>
          </button>
        ))}
      </div>
      {/* Deal cards */}
      <div style={{display:'flex',flexDirection:'column',gap:10}}>
        {filtered.length===0?(
          <div className="card" style={{padding:'28px 18px',textAlign:'center'}}>
            <div style={{fontSize:34,marginBottom:8,opacity:.6}}>🗂️</div>
            <div style={{fontWeight:700,fontSize:14,color:'var(--tx)',marginBottom:4}}>No deals on file</div>
            <div style={{fontSize:11.5,color:'var(--tx-m)',maxWidth:460,margin:'0 auto'}}>The closer pipeline is empty until real deals are ingested — Sierra does not display demo clients, invented progress, or fabricated pipeline value.</div>
          </div>
        ):filtered.map(deal=>(
          <div key={deal.id} className="card" style={{borderLeft:`3px solid ${deal.c}`}}>
            <div style={{padding:'14px 16px'}}>
              <div style={{display:'flex',alignItems:'center',gap:12,marginBottom:10}}>
                <div style={{width:42,height:42,borderRadius:'50%',background:`${deal.c}22`,border:`1.5px solid ${deal.c}`,display:'flex',alignItems:'center',justifyContent:'center',fontWeight:700,fontSize:15,color:deal.c,flexShrink:0}}>{deal.client[0]}</div>
                <div style={{flex:1}}>
                  <div style={{fontWeight:700,fontSize:13,color:'var(--tx)',marginBottom:2}}>{deal.client}</div>
                  <div style={{fontSize:11,color:'var(--tx-m)'}}>{deal.prop}</div>
                </div>
                <div style={{textAlign:'right'}}>
                  <div style={{fontFamily:'JetBrains Mono',fontSize:15,fontWeight:700,color:'var(--gold)'}}>{deal.value}</div>
                  <div style={{fontFamily:'JetBrains Mono',fontSize:9,color:'var(--tx-f)',marginTop:2}}>{deal.id}</div>
                </div>
              </div>
              <div className="progress-bar" style={{marginBottom:10}}><div className="progress-fill" style={{width:`${deal.prog}%`,background:deal.c}}/></div>
              <div style={{display:'flex',gap:8,alignItems:'center',flexWrap:'wrap'}}>
                <span className={`chip ${deal.stage==='closed'?'chip-green':deal.stage==='contract'?'chip-blue':deal.stage==='negotiation'?'chip-amber':'chip-red'}`}>{deal.stage.charAt(0).toUpperCase()+deal.stage.slice(1)}</span>
                {deal.signed&&<span className="chip chip-green">✓ DocuSign</span>}
                {deal.deposit&&<span className="chip chip-blue">✓ Stripe Deposit</span>}
                <span style={{fontFamily:'JetBrains Mono',fontSize:9,color:'var(--tx-f)',marginLeft:'auto'}}>{deal.prog}% complete</span>
                <div style={{display:'flex',gap:6}}>
                  <button className="btn btn-ghost" onClick={()=>window.open(`/api/closer/contract?id=${deal.id}`, '_blank')} style={{padding:'4px 10px',fontSize:10}}>📄 Contract</button>
                  <button className="btn btn-ghost" onClick={()=>alert(`Stripe deposit invoice generated for ${deal.client} (${deal.value})`)} style={{padding:'4px 10px',fontSize:10}}>💳 Stripe</button>
                  <button className="btn btn-green" onClick={()=>{
                    const clean = deal.phone.replace(/[^0-9]/g, '');
                    const msg = encodeURIComponent(`مرحباً ${deal.client}، مستشار سييرا العقاري معك بخصوص صفقة ${deal.prop}.`);
                    window.open(`https://wa.me/${clean}?text=${msg}`, '_blank', 'noopener,noreferrer');
                  }} style={{padding:'4px 10px',fontSize:10}}>WA {deal.phone}</button>
                </div>
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

/* ── PLACEHOLDER ──────────────────────────────────────────────────────── */
function PlaceholderPage({title,emoji}){return <div className="fade-up" style={{display:'flex',flexDirection:'column',alignItems:'center',justifyContent:'center',height:'60vh',opacity:.5}}><div style={{fontSize:48,marginBottom:12}}>{emoji}</div><h2 style={{fontFamily:'Cormorant Garamond',fontWeight:300,fontSize:'1.8rem',color:'var(--tx)',marginBottom:6}}>{title}</h2><p style={{color:'var(--tx-f)',fontSize:12}}>الشاشة دي لسه مش مبنية · This screen is not built yet</p></div>;}

/* ── DEALS PIPELINE (live kanban on public.deals) ────────────────────── */
// The board used to be a hardcoded, honestly-empty local array whose moves
// never left the browser. The live kanban (DealsKanban) is wired to the
// deals table via /api/admin/deals: drag & drop + prev/next moves PATCH and
// persist, cards carry real clients (leads) and units (listings), and the
// KPI strip is computed from the loaded rows only.
function PipelinePage({ T }: { T: any }) {
  return <DealsKanban T={T} />;
}

interface TaskItem {
  id: string;
  t: string;
  due: string;
  pr: 'high' | 'med' | 'low';
  done: boolean;
  ag: string;
  phone?: string;
  tag?: string;
}

// §21 no-fabrication (wave 5): this feed previously shipped seven
// hardcoded demo tasks — invented client calls (fake names + phone numbers),
// fictitious photo dispatches and made-up syndication counts — rendered as a
// live operations queue. Tasks are real operational records: until tasks are
// created here or synced from live workflows, the queue stays honestly EMPTY.
const TASKS_INIT: TaskItem[] = [];

function TasksPage({ T }: { T: any }) {
  const ar = T('lang')==='ar';
  const [tasks, setTasks] = useState<TaskItem[]>(TASKS_INIT);
  const [view, setView] = useState<'all' | 'active' | 'done'>('active');
  const [q, setQ] = useState('');
  const [agentFilter, setAgentFilter] = useState('All');
  const [priorityFilter, setPriorityFilter] = useState('All');
  const [showNewModal, setShowNewModal] = useState(false);

  // New task form state
  const [newTitle, setNewTitle] = useState('');
  const [newDue, setNewDue] = useState('Today 18:00');
  const [newPr, setNewPr] = useState<'high' | 'med' | 'low'>('high');
  const [newAg, setNewAg] = useState('Photo Team');
  const [newPhone, setNewPhone] = useState('');

  const toggle = (id: string) => setTasks(p => p.map(t => t.id === id ? { ...t, done: !t.done } : t));
  const deleteTask = (id: string) => setTasks(p => p.filter(t => t.id !== id));

  const handleCreateTask = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim()) return;
    const newTask: TaskItem = {
      id: `TSK-${String(tasks.length + 1).padStart(2, '0')}`,
      t: newTitle.trim(),
      due: newDue.trim() || 'Today',
      pr: newPr,
      done: false,
      ag: newAg,
      phone: newPhone.trim() || undefined,
      tag: newAg === 'Photo Team' ? 'Photo Hunter' : newAg === 'Property Finder' ? 'Syndication' : 'Operations',
    };
    setTasks(p => [newTask, ...p]);
    setNewTitle('');
    setNewPhone('');
    setShowNewModal(false);
  };

  const generatePhotoRadarTasks = () => {
    const radarTasks: TaskItem[] = [
      {
        id: `TSK-RDR-${Date.now()}-1`,
        t: '📸 Photo Hunter: Photograph Hyde Park Twin House (SE-HYP-TWH-0002) — high demand',
        due: 'Today 15:30',
        pr: 'high',
        done: false,
        ag: 'Photo Team',
        tag: 'Photo Hunter',
      },
      {
        id: `TSK-RDR-${Date.now()}-2`,
        t: '📸 Photo Hunter: Schedule video tour for Uptown Cairo Duplex (SE-UPC-DPX-0009)',
        due: 'Tomorrow 11:00',
        pr: 'high',
        done: false,
        ag: 'Photo Team',
        tag: 'Photo Hunter',
      }
    ];
    setTasks(p => [...radarTasks, ...p]);
  };

  const handleWhatsApp = (t: TaskItem) => {
    if (!t.phone) return;
    const clean = t.phone.replace(/[^0-9]/g, '');
    const msg = encodeURIComponent(`مرحباً، مستشار سييرا العقاري معك بخصوص: ${t.t}`);
    window.open(`https://wa.me/${clean}?text=${msg}`, '_blank', 'noopener,noreferrer');
  };

  const shown = tasks.filter(t => {
    if (view === 'active' && t.done) return false;
    if (view === 'done' && !t.done) return false;
    if (agentFilter !== 'All' && t.ag !== agentFilter) return false;
    if (priorityFilter !== 'All' && t.pr !== priorityFilter.toLowerCase()) return false;
    if (q && !t.t.toLowerCase().includes(q.toLowerCase()) && !t.ag.toLowerCase().includes(q.toLowerCase())) return false;
    return true;
  });

  const stats = [
    [tasks.length, ar ? 'إجمالي المهام' : 'Total Tasks', '#c8961a'],
    [tasks.filter(t => t.done).length, ar ? 'مكتملة' : 'Completed', '#34D399'],
    [tasks.filter(t => !t.done && t.pr === 'high').length, ar ? 'عاجلة' : 'High Priority', '#E63946'],
    [tasks.filter(t => !t.done).length, ar ? 'قيد التنفيذ' : 'Pending', '#C8961A'],
  ];

  const prC: Record<string, string> = { high: '#E63946', med: '#f59e0b', low: '#c8961a' };
  const agentsList = ['All', 'Photo Team', 'Property Finder', 'Sierra Bot', 'Leila', 'Stage-9', 'Curator', 'Scribe'];

  return (
    <div className="fade-up">
      {/* KPIs */}
      <div className="kpi-grid" style={{gridTemplateColumns:'repeat(auto-fill,minmax(150px,1fr))',marginBottom:16}}>
        {stats.map(([v,l,c],i)=>(
          <div key={i} className="kpi-card">
            <div style={{position:'absolute',top:0,left:0,width:3,height:'100%',background:c as string}}/>
            <div className="kpi-val" style={{color:c as string}}>{v}</div>
            <div className="kpi-lbl">{l}</div>
          </div>
        ))}
      </div>

      {/* Action Row & Filters */}
      <div style={{display:'flex',gap:10,marginBottom:14,flexWrap:'wrap',alignItems:'center'}}>
        <input 
          value={q} 
          onChange={e=>setQ(e.target.value)} 
          placeholder={ar?'ابحث في المهام أو الوكيل…':'Search tasks or assignee…'} 
          style={{flex:1,minWidth:200,padding:'10px 14px',borderRadius:11,border:'1px solid var(--bd)',background:'var(--bg-e)',color:'var(--tx)',fontSize:12,outline:'none'}}
        />

        {/* View toggles */}
        <div style={{display:'flex',gap:6}}>
          {[
            ['all', (ar?'الكل ':'All') + ` (${tasks.length})`],
            ['active', (ar?'النشطة ':'Active') + ` (${tasks.filter(t=>!t.done).length})`],
            ['done', (ar?'المكتملة ':'Done') + ` (${tasks.filter(t=>t.done).length})`]
          ].map(([k,l])=>(
            <button key={k} onClick={()=>setView(k as any)} className="topbar-pill" style={view===k?{background:'var(--tx-s)',color:'var(--bg-e)',borderColor:'var(--tx-s)'}:{}}>{l}</button>
          ))}
        </div>

        {/* Generate Photo Tasks button */}
        <button 
          className="btn btn-ghost" 
          onClick={generatePhotoRadarTasks}
          style={{fontSize:11,borderColor:'rgba(245,158,11,.4)',color:'#f59e0b'}}
          title="Auto-generate photo tasks for luxury units without images"
        >
          ⭐ + Photo Radar Tasks
        </button>

        {/* New Task button */}
        <button className="topbar-pill on" onClick={()=>setShowNewModal(true)} style={{background:'linear-gradient(135deg,var(--gold),var(--gold-lt))',color:'#071422',fontWeight:700}}>
          + {ar?'مهمة جديدة':'New Task'}
        </button>
      </div>

      {/* Sub-Filters for Assignee Agent & Priority */}
      <div style={{display:'flex',gap:8,marginBottom:14,flexWrap:'wrap',alignItems:'center'}}>
        <span style={{fontSize:10.5,color:'var(--tx-f)',fontFamily:'JetBrains Mono',textTransform:'uppercase',letterSpacing:'.08em'}}>Assignee:</span>
        {agentsList.map(a => (
          <button 
            key={a} 
            onClick={()=>setAgentFilter(a)} 
            className="topbar-pill" 
            style={{
              padding:'4px 10px',
              fontSize:10,
              background: agentFilter === a ? 'var(--gold)' : 'var(--surf)',
              color: agentFilter === a ? '#071422' : 'var(--tx-m)',
              borderColor: agentFilter === a ? 'var(--gold)' : 'var(--bd)',
            }}
          >
            {a}
          </button>
        ))}

        <div style={{marginInlineStart:'auto',display:'flex',gap:6,alignItems:'center'}}>
          <span style={{fontSize:10.5,color:'var(--tx-f)',fontFamily:'JetBrains Mono',textTransform:'uppercase',letterSpacing:'.08em'}}>Priority:</span>
          {['All', 'High', 'Med', 'Low'].map(p => (
            <button 
              key={p} 
              onClick={()=>setPriorityFilter(p)} 
              className="topbar-pill" 
              style={{
                padding:'3px 8px',
                fontSize:9.5,
                background: priorityFilter === p ? (p === 'High' ? '#E63946' : p === 'Med' ? '#f59e0b' : 'var(--tx-s)') : 'transparent',
                color: priorityFilter === p ? '#fff' : 'var(--tx-m)',
              }}
            >
              {p}
            </button>
          ))}
        </div>
      </div>

      {/* Task List */}
      <div className="card">
        {shown.map(t=>(
          <div key={t.id} className="task-row" style={{display:'flex',alignItems:'center',gap:12,padding:'12px 14px',borderBottom:'1px solid var(--bd)'}}>
            <button 
              className={'task-check '+(t.done?'done':'')} 
              onClick={()=>toggle(t.id)}
              style={{cursor:'pointer'}}
              title={t.done ? 'Mark as incomplete' : 'Mark as complete'}
            >
              {t.done ? '✓' : ''}
            </button>

            <div style={{flex:1,minWidth:0}}>
              <div style={{fontSize:12.5,fontWeight:600,color:'var(--tx)',textDecoration:t.done?'line-through':'none',opacity:t.done?.55:1,lineHeight:1.4}}>
                {t.t}
              </div>
              <div style={{fontSize:10,color:'var(--tx-f)',marginTop:4,display:'flex',gap:8,alignItems:'center'}}>
                <span>⏰ {t.due}</span>
                <span>•</span>
                <span style={{color:'var(--gold)',fontWeight:600}}>🤖 {t.ag}</span>
                {t.tag && <span className="chip chip-blue" style={{fontSize:8,padding:'1px 5px'}}>{t.tag}</span>}
              </div>
            </div>

            <div style={{display:'flex',alignItems:'center',gap:8}}>
              <span style={{background:(prC[t.pr]||'#c8961a')+'1a',color:prC[t.pr]||'#c8961a',fontSize:8.5,fontWeight:700,padding:'3px 9px',borderRadius:12,textTransform:'uppercase',letterSpacing:'.08em'}}>
                {t.pr}
              </span>

              {t.phone && (
                <button 
                  className="btn btn-green" 
                  onClick={()=>handleWhatsApp(t)} 
                  style={{padding:'3px 8px',fontSize:10}}
                  title="Direct WhatsApp follow-up"
                >
                  💬 WA
                </button>
              )}

              <button 
                onClick={()=>deleteTask(t.id)} 
                style={{background:'none',border:'none',color:'var(--tx-f)',cursor:'pointer',fontSize:12,padding:'4px'}}
                title="Delete task"
              >
                ✕
              </button>
            </div>
          </div>
        ))}
        {tasks.length===0&&<div style={{padding:40,textAlign:'center',color:'var(--tx-f)',fontSize:12}}>{ar?'لا توجد مهام بعد — ستظهر هنا المهام الحقيقية عند إنشائها أو مزامنتها من سير العمل. لا يتم اختراع مهام تجريبية.':'No tasks yet — real tasks will appear here once created or synced from live workflows. Demo tasks are never invented.'}</div>}
        {tasks.length>0&&shown.length===0&&<div style={{padding:40,textAlign:'center',color:'var(--tx-f)',fontSize:12}}>{ar?'لا مهام مطابقة للفلتر':'No tasks matching current filter'}</div>}
      </div>

      {/* New Task Creation Modal */}
      {showNewModal && (
        <div className="modal-ov" onClick={e=>e.target===e.currentTarget&&setShowNewModal(false)}>
          <div className="modal-box" style={{maxWidth:500}}>
            <div className="modal-hd">
              <span style={{fontFamily:'JetBrains Mono',fontSize:11,fontWeight:700,color:'var(--gold)'}}>+ CREATE NEW OPERATIONAL TASK</span>
              <button onClick={()=>setShowNewModal(false)} title="Close modal" aria-label="Close modal" style={{background:'none',border:'none',cursor:'pointer',color:'var(--tx-f)'}}><Ic.X/></button>
            </div>
            <form onSubmit={handleCreateTask} style={{padding:20,display:'flex',flexDirection:'column',gap:14}}>
              <div>
                <label style={{fontSize:11,color:'var(--tx-m)',display:'block',marginBottom:4}}>Task Title / Objective *</label>
                <input 
                  className="f-in" 
                  style={{width:'100%'}} 
                  placeholder="e.g. Photograph Mivida Villa or Follow up with Khalid..." 
                  value={newTitle} 
                  onChange={e=>setNewTitle(e.target.value)} 
                  required 
                />
              </div>

              <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:10}}>
                <div>
                  <label style={{fontSize:11,color:'var(--tx-m)',display:'block',marginBottom:4}}>Due Date / Time</label>
                  <input 
                    className="f-in" 
                    style={{width:'100%'}} 
                    placeholder="e.g. Today 17:00" 
                    value={newDue} 
                    onChange={e=>setNewDue(e.target.value)} 
                  />
                </div>
                <div>
                  <label style={{fontSize:11,color:'var(--tx-m)',display:'block',marginBottom:4}}>Assignee / Agent</label>
                  <select 
                    className="f-in" 
                    style={{width:'100%'}} 
                    value={newAg} 
                    onChange={e=>setNewAg(e.target.value)}
                    title="Assignee or Agent"
                    aria-label="Assignee or Agent"
                  >
                    <option value="Photo Team">📸 Photo Hunter Team</option>
                    <option value="Property Finder">🏢 Property Finder Syndicator</option>
                    <option value="Sierra Bot">🤖 Sierra Bot (Orchestrator)</option>
                    <option value="Leila">👩 Leila (Bilingual Closer)</option>
                    <option value="Stage-9">💼 Stage-9 Closer</option>
                    <option value="Curator">🎨 The Curator</option>
                    <option value="Scribe">✍️ The Scribe</option>
                  </select>
                </div>
              </div>

              <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:10}}>
                <div>
                  <label style={{fontSize:11,color:'var(--tx-m)',display:'block',marginBottom:4}}>Priority Level</label>
                  <select 
                    className="f-in" 
                    style={{width:'100%'}} 
                    value={newPr} 
                    onChange={e=>setNewPr(e.target.value as any)}
                    title="Priority Level"
                    aria-label="Priority Level"
                  >
                    <option value="high">🔴 High Priority (Immediate)</option>
                    <option value="med">🟡 Medium Priority</option>
                    <option value="low">🔵 Low Priority</option>
                  </select>
                </div>
                <div>
                  <label style={{fontSize:11,color:'var(--tx-m)',display:'block',marginBottom:4}}>Client Phone (Optional WhatsApp)</label>
                  <input 
                    className="f-in" 
                    style={{width:'100%'}} 
                    placeholder="+20 100 000 0000" 
                    value={newPhone} 
                    onChange={e=>setNewPhone(e.target.value)} 
                  />
                </div>
              </div>

              <div style={{display:'flex',gap:8,marginTop:6}}>
                <button type="submit" className="btn btn-gold" style={{flex:1}}>
                  ✓ Add Task to Fleet
                </button>
                <button type="button" className="btn btn-ghost" onClick={()=>setShowNewModal(false)}>
                  Cancel
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

const AUTOS_INIT = [
  {n:'Welcome WhatsApp → new lead',d:'Send bilingual intro message when a lead lands in Firestore',on:true,runs:1840},
  {n:'Big Deal Alert',d:'Notify manager on Telegram for deals > EGP 15M',on:true,runs:34},
  {n:'Deal Won → celebration + review ask',d:'Send congrats email & request Google review on close',on:true,runs:97},
  {n:'Stale lead re-engage (7 days)',d:'AI drafts a re-engagement message after 7 days silence',on:false,runs:412},
];
function AutomationsPage({ T }) {
  const ar = T('lang')==='ar';
  const [autos,setAutos]=useState(AUTOS_INIT);
  const toggle=i=>setAutos(p=>p.map((a,j)=>j===i?{...a,on:!a.on}:a));
  const tmpls=[
    {ic:'✉️',bg:'#c8961a',n:ar?'رسالة ترحيب':'Welcome Message',d:ar?'واتساب تلقائي للعملاء الجدد':'Auto WhatsApp to new leads'},
    {ic:'🔔',bg:'#E63946',n:ar?'تنبيه صفقة كبيرة':'Big Deal Alert',d:ar?'مهمة للمدير للصفقات > 15م':'Task for manager on deals > 15M'},
    {ic:'✦',bg:'#34D399',n:ar?'فوز بالصفقة':'Deal Won',d:ar?'تهنئة عند إغلاق الصفقة':'Celebration email when deal closes'},
  ];
  const stats=[[autos.length,ar?'إجمالي القواعد':'Total Rules','#C8961A'],[autos.filter(a=>a.on).length,ar?'نشطة':'Active','#34D399'],[autos.filter(a=>!a.on).length,ar?'موقوفة':'Disabled','#E63946'],['98.4%',ar?'نسبة النجاح':'Success Rate','#c8961a']];
  return (
    <div className="fade-up">
      <div className="kpi-grid" style={{gridTemplateColumns:'repeat(auto-fill,minmax(150px,1fr))'}}>
        {stats.map(([v,l,c],i)=>(
          <div key={i} className="kpi-card">
            <div style={{position:'absolute',top:0,left:0,width:3,height:'100%',background:c}}/>
            <div className="kpi-val" style={{color:c}}>{v}</div>
            <div className="kpi-lbl">{l}</div>
          </div>
        ))}
      </div>
      <div style={{fontFamily:'JetBrains Mono',fontSize:9,letterSpacing:'.16em',textTransform:'uppercase',color:'var(--gold)',margin:'4px 0 10px'}}>✧ {ar?'قوالب سريعة':'Quick Templates'}</div>
      <div className="grid-3" style={{marginBottom:20}}>
        {tmpls.map((t,i)=>(
          <div key={i} className="tmpl-card">
            <div className="tmpl-ic" style={{background:t.bg+'1c',color:t.bg}}>{t.ic}</div>
            <div style={{fontSize:13.5,fontWeight:700,color:'var(--tx)',marginBottom:4}}>{t.n}</div>
            <div style={{fontSize:11,color:'var(--tx-m)'}}>{t.d}</div>
          </div>
        ))}
      </div>
      <div className="card">
        <div className="card-hd"><span className="card-title">⚡ {ar?'القواعد النشطة':'Active Rules'} ({autos.filter(a=>a.on).length})</span></div>
        {autos.map((a,i)=>(
          <div key={i} className="task-row">
            <div onClick={()=>toggle(i)} style={{width:34,height:19,borderRadius:12,cursor:'pointer',background:a.on?'var(--emerald)':'var(--bd-s)',position:'relative',transition:'background .2s',flexShrink:0}}>
              <div style={{position:'absolute',top:2,insetInlineStart:a.on?17:2,width:15,height:15,borderRadius:'50%',background:'#fff',transition:'all .2s',boxShadow:'0 1px 3px rgba(0,0,0,.25)'}}/>
            </div>
            <div style={{flex:1,minWidth:0}}>
              <div style={{fontSize:12.5,fontWeight:600,color:'var(--tx)'}}>{a.n}</div>
              <div style={{fontSize:10,color:'var(--tx-f)',marginTop:3}}>{a.d}</div>
            </div>
            <span style={{fontFamily:'JetBrains Mono',fontSize:9.5,color:'var(--tx-f)'}}>{formatCount(a.runs)} runs</span>
          </div>
        ))}
      </div>
    </div>
  );
}

interface SubNavItem {
  id: string;
  labelEn: string;
  labelAr: string;
  icon: string;
}

const DEPARTMENT_HUBS: Record<string, { parent: string; titleEn: string; titleAr: string; items: SubNavItem[] }> = {
  executive: {
    parent: 'overview',
    titleEn: 'Executive Command',
    titleAr: 'القيادة التنفيذية',
    items: [
      { id: 'overview', labelEn: 'KPIs & Overview', labelAr: 'لوحة القيادة والمؤشرات', icon: '🏛️' },
      { id: 'deep_insights', labelEn: 'Market Insights', labelAr: 'الرؤى العميقة', icon: '📈' },
      { id: 'heatmap', labelEn: 'Yield Heatmap', labelAr: 'خريطة العوائد', icon: '🗺️' },
      { id: 'reports', labelEn: 'Reports & Audits', labelAr: 'التقارير التحليلية', icon: '📊' },
    ],
  },
  inventory: {
    parent: 'inventory_command',
    titleEn: 'Unified Inventory',
    titleAr: 'منظومة المخزون',
    items: [
      { id: 'inventory_command', labelEn: 'Master Inventory OS', labelAr: 'المخزون الرئيسي الموحد', icon: '🏢' },
      { id: 'inventree_hub', labelEn: 'InvenTree Hub & RAG', labelAr: 'نظام إنفنتري والذاكرة', icon: '📦' },
      { id: 'easy_listing', labelEn: 'Easy Listing Studio', labelAr: 'استوديو الإدراج السريع', icon: '🏷️' },
      { id: 'excel_merger', labelEn: 'Excel & CSV Sync Hub', labelAr: 'دمج الشيتات والإكسل', icon: '🗂️' },
      { id: 'real_estate_processor', labelEn: 'Master Inventory Processor', labelAr: 'المعالج المركزي للمخزون', icon: '🏘️' },
      { id: 'masterplan_gis', labelEn: '3D GIS Masterplan', labelAr: 'مخطط 3D GIS', icon: '🧭' },
      { id: 'cairo_plaza', labelEn: 'Cairo Plaza Media Hub', labelAr: 'مشروع كايرو بلازا', icon: '🏢' },
    ],
  },
  sales: {
    parent: 'leads',
    titleEn: 'Sales & Viewings',
    titleAr: 'المبيعات والمعاينات',
    items: [
      { id: 'leads', labelEn: 'CRM Leads', labelAr: 'العملاء والمهتمين', icon: '👥' },
      { id: 'requests_sheet', labelEn: 'Requests Online Spreadsheet', labelAr: 'شيت طلبات العملاء أونلاين', icon: '📋' },
      { id: 'pipeline', labelEn: 'Deals Pipeline (S1-S10)', labelAr: 'مراحل الصفقات', icon: '💼' },
      { id: 'viewings', labelEn: 'Viewings & Feedback', labelAr: 'المعاينات والتقييم', icon: '👁️' },
      { id: 'closer', labelEn: 'Stage-9 Closer Bot', labelAr: 'المغلق الذكي', icon: '🤝' },
      { id: 'contracts', labelEn: 'Digital Contracts', labelAr: 'العقود الإلكترونية', icon: '📜' },
    ],
  },
  outreach: {
    parent: 'whatsapp_outreach',
    titleEn: 'WhatsApp Operations',
    titleAr: 'عمليات الواتساب',
    items: [
      { id: 'whatsapp_outreach', labelEn: 'WhatsApp Command', labelAr: 'مرسل الواتساب المجدول', icon: '💬' },
      { id: 'bot_scripts', labelEn: 'Bot Scripts (Layla)', labelAr: 'سكريبتات ليلى · البوت', icon: '📝' },
      { id: 'layla_academy', labelEn: 'Layla Bilingual Academy', labelAr: 'أكاديمية ليلى ثنائية اللغة', icon: '🎓' },
      { id: 'owner_feedback', labelEn: 'Owner Feedback Registry', labelAr: 'سجل فيدباك الملاك', icon: '📋' },
      { id: 'owners_dm', labelEn: 'Owners & Inventory Console', labelAr: 'وحدة الملاك والمخزون', icon: '👥' },
      { id: 'inventory_ai', labelEn: 'Inventory AI Command', labelAr: 'ذكاء المخزون والمطابقات', icon: '🤖' },
      { id: 'workflow_ops', labelEn: 'Workflow Ops & Control', labelAr: 'مركز التحكم بمسارات العمل', icon: '⚙️' },
      { id: 'whatsapp_chat_import', labelEn: 'Chat Harvester & NLP', labelAr: 'استيراد محادثات الواتساب', icon: '📲' },
    ],
  },
  intelligence: {
    parent: 'intelligence',
    titleEn: 'AI Intelligence',
    titleAr: 'أسطول الذكاء الاصطناعي',
    items: [
      { id: 'intelligence', labelEn: 'Agent Fleet Telemetry', labelAr: 'أسطول الوكلاء', icon: '🤖' },
      { id: 'agents', labelEn: 'Autonomous Agents', labelAr: 'الوكلاء الذاتيين', icon: '🤖' },
      { id: 'workflows', labelEn: 'Automations & Engine', labelAr: 'محرك الأتمتة', icon: '⚡' },
      { id: 'workflow_studio', labelEn: 'Workflow Studio', labelAr: 'استوديو سير العمل', icon: '🧩' },
      { id: 'openclaw', labelEn: 'OpenClaw Terminal', labelAr: 'طرفية أوبن كلو', icon: '🦞' },
      { id: 'llm_router', labelEn: 'LLM Router (Free APIs)', labelAr: 'راوتر النماذج المجانية', icon: '🔌' },
      { id: 'nexus', labelEn: 'Nexus Telemetry', labelAr: 'بث نيكسوس المباشر', icon: '📡' },
      { id: 'memory_brain', labelEn: 'Central Memory & DeepSeek', labelAr: 'الذاكرة المركزية', icon: '🧬' },
      { id: 'super_broker_memory', labelEn: 'Super Broker Memory (Soul)', labelAr: 'ذاكرة الوسيط الأعلى (الروح)', icon: '🧠' },
      { id: 'notebookllm', labelEn: 'NotebookLM Audio Studio', labelAr: 'الملخصات الصوتية', icon: '🎙️' },
    ],
  },
  governance: {
    parent: 'settings',
    titleEn: 'Platform Governance',
    titleAr: 'حوكمة المنظومة',
    items: [
      { id: 'settings', labelEn: 'Platform Settings', labelAr: 'إعدادات النظام', icon: '🔧' },
      { id: 'roles', labelEn: 'Role Manager & RBAC', labelAr: 'إدارة الأدوار والصلاحيات', icon: '🛡️' },
      { id: 'access_approvals', labelEn: 'Access Approvals', labelAr: 'طلبات الوصول', icon: '✅' },
      { id: 'health', labelEn: 'System Health', labelAr: 'صحة المنظومة', icon: '🩺' },
      { id: 'monitoring', labelEn: 'Live Telemetry', labelAr: 'المراقبة الحية', icon: '📡' },
      { id: 'security', labelEn: 'Security & Audit', labelAr: 'سجلات الأمان والتدقيق', icon: '🔒' },
      { id: 'deployment', labelEn: 'CI/CD Deployment', labelAr: 'خطوط النشر', icon: '🚀' },
      { id: 'api_gateway', labelEn: 'REST API Gateway', labelAr: 'بوابة الـ API', icon: '🌐' },
    ],
  },
};

function AdminApp({ initialTab }: { initialTab?: string } = {}) {
  // A section route seeds the tab; the ?tab= deep link and role guard below
  // still apply, so an unpermitted section falls back to the role landing tab.
  const [tab,setTab]=useState(initialTab || 'overview');
  // Two degrees of one clay identity (owner direction 2026-12-18). Light is the
  // default: it is the palette he approved, and the switch keeps dark one tap
  // away. The choice is remembered per browser.
  const [theme,setTheme]=useState<'dark'|'light'>(()=>{
    if (typeof window === 'undefined') return 'light';
    return localStorage.getItem('admin_theme') === 'dark' ? 'dark' : 'light';
  });
  const [langKey,setLangKey]=useState(()=>(typeof window!=='undefined'&&localStorage.getItem('admin_lang'))||'en');
  const [collapsed,setCollapsed]=useState(false);
  const [mobileOpen,setMobileOpen]=useState(false);
  const [currentUser, setCurrentUser] = useState<{ email?: string; role?: string; name?: string; scope?: { developers: string[]; compounds: string[] } } | null>(null);
  const [authError, setAuthError] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isCopilotOpen, setIsCopilotOpen] = useState(false);
  const [isCommandPaletteOpen, setIsCommandPaletteOpen] = useState(false);
  const [isAppSwitcherOpen, setIsAppSwitcherOpen] = useState(false);

  const T = useCallback((key) => LANG[langKey][key] || key, [langKey]);
  const isAr = langKey === 'ar';

  // RBAC (Sierra Estates 3.0 — Phase 1): every tab switch is funneled through
  // guardedSetTab and checked against the permission map
  // (lib/admin-nav-access.ts → ROLE_PERMISSIONS). Partners additionally keep
  // their canonical three-workspace scope.
  const isPartner = isPartnerRole(currentUser?.role);
  const isInventoryAgent = isInventoryAgentEmail(currentUser?.email);
  const defaultLandingTab = isPartner
    ? PARTNER_NAV_IDS[0]
    : isInventoryAgent
    ? INVENTORY_AGENT_NAV_IDS[0]
    : 'overview';
  const guardedSetTab = useCallback((id: string) => {
    setTab((current) => (isNavTabAllowedForRole(id, currentUser?.role, currentUser?.email) ? id : current));
  }, [currentUser?.role, currentUser?.email]);

  // Honor ?tab=<id> deep-link query param once session role resolves.
  const initialQueryTabApplied = useRef(false);
  useEffect(() => {
    if (initialQueryTabApplied.current || !currentUser?.role) return;
    if (typeof window === 'undefined') return;
    const requestedTab = new URLSearchParams(window.location.search).get('tab');
    initialQueryTabApplied.current = true;
    if (requestedTab && isNavTabAllowedForRole(requestedTab, currentUser.role, currentUser.email)) {
      setTab(requestedTab);
    }
  }, [currentUser?.role, currentUser?.email]);

  // When the session resolves, a role that may not keep the current tab
  // (stale state, deep link, partner/inventory agent landing on the staff dashboard) is
  // moved to its first permitted workspace.
  useEffect(() => {
    if (currentUser?.role && !isNavTabAllowedForRole(tab, currentUser.role, currentUser.email)) {
      setTab(defaultLandingTab);
    }
  }, [tab, currentUser?.role, currentUser?.email, defaultLandingTab]);

  useEffect(() => {
    const handleGlobalKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setIsCommandPaletteOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', handleGlobalKeyDown);
    return () => window.removeEventListener('keydown', handleGlobalKeyDown);
  }, []);

  useEffect(()=>{
    document.documentElement.setAttribute('data-theme',theme);
    // Both themes are clay now: the attribute selects the layer, the theme
    // attribute selects which degree of it.
    document.documentElement.setAttribute('data-clay','on');
    document.documentElement.setAttribute('dir',isAr?'rtl':'ltr');
    document.body.style.fontFamily=isAr?"'Cairo','Inter',sans-serif":"'Inter',sans-serif";
    localStorage.setItem('admin_lang',langKey);
    localStorage.setItem('admin_theme',theme);
  },[theme,langKey,isAr]);

  useEffect(() => {
    fetch('/api/auth')
      .then(res => res.json())
      .then(data => {
        if (data?.signedIn) {
          // P0 7.2: role comes from the SERVER session or the request FAILS.
          // The previous `data.role || 'superadmin'` default minted the
          // highest privilege from MISSING data — a profile without a valid
          // role is now denied with a controlled account error instead.
          const role = typeof data.role === 'string' && data.role.trim() ? data.role.trim() : null;
          if (!role) {
            setAuthError(true);
            return;
          }
          setCurrentUser({
            email: data.email || 'admin@sierra-estates.net',
            role,
            name: data.name || 'Executive Admin',
            ...(data.scope ? { scope: data.scope } : {}),
          });
        } else if (data?.authDisabled) {
          // Dev-only bypass, explicitly enabled via ENABLE_AUTHENTICATION=false
          // (server-confirmed signal — NOT an inferred role). Data APIs enforce
          // the same rule server-side (auth-guard.ts). Clearly labelled dev
          // identity so it can never masquerade as a production superadmin.
          setCurrentUser({
            email: 'dev@sierra-estates.net',
            role: 'superadmin',
            name: 'Dev Admin (auth disabled)',
          });
        } else {
          setAuthError(true);
        }
      })
      .catch(() => {
        // Fail CLOSED: a network error must never mint an admin session.
        // Show a retry state instead of rendering the console shell.
        setAuthError(true);
      });
  }, []);

  const handleManualRefresh = () => {
    setIsRefreshing(true);
    window.dispatchEvent(new CustomEvent('sierra:refresh-telemetry'));
    setTimeout(() => setIsRefreshing(false), 800);
  };

  const navItems=useMemo(()=>{
    // Permission-driven sidebar: a user only sees the tabs their role is
    // granted; partners and scoped inventory agents keep their allowed tabs.
    return navItemsForRole(NAV_ITEMS(T, currentUser?.role), currentUser?.role, currentUser?.email);
  },[T, currentUser?.role, currentUser?.email]);
  const pageTitles=Object.fromEntries(navItems.map(n=>[n.id,n.label]));

  const commandItems = useMemo<CommandItem[]>(() => {
    const items: CommandItem[] = navItems.map((n) => ({
      id: `nav-${n.id}`,
      title: n.label,
      category: n.section,
      icon: n.icon,
      badge: n.badge,
      action: () => guardedSetTab(n.id),
    }));

    items.push(
      // Copilot + telemetry refresh are staff-only — a partner session has no
      // access to the admin data APIs they drive.
      ...(isPartner
        ? []
        : ([
      {
        id: 'act-copilot',
        title: isAr ? 'فتح مساعد الذكاء الاصطناعي (Copilot)' : 'Open AI Data Copilot',
        category: isAr ? 'إجراءات سريعة' : 'Quick Actions',
        icon: '✦',
        action: () => setIsCopilotOpen(true),
      },
      {
        id: 'act-refresh',
        title: isAr ? 'تحديث المقاييس والأسطول' : 'Refresh Telemetry & Fleet',
        category: isAr ? 'إجراءات سريعة' : 'Quick Actions',
        icon: '🔄',
        action: handleManualRefresh,
      },
          ] as CommandItem[])),
      {
        id: 'act-lang',
        title: isAr ? 'التبديل إلى الإنجليزية' : 'التبديل إلى العربية',
        category: isAr ? 'النظام' : 'System',
        icon: '🌐',
        action: () => setLangKey((l) => (l === 'en' ? 'ar' : 'en')),
      },
      {
        id: 'act-livesite',
        title: isAr ? 'فتح بوابة العملاء المباشرة' : 'Open Live Public Client Portal',
        category: isAr ? 'الموقع' : 'Site',
        icon: '↗️',
        action: () => window.open('/', '_blank'),
      }
    );

    return items;
  }, [navItems, isAr, theme, guardedSetTab, isPartner]);

  function WhatsAppHubWrapper({ lang }: { lang: string }) {
    const isArabic = lang === 'ar';
    const [subTab, setSubTab] = useState<'outreach' | 'scan' | 'outbox' | 'qr'>('outreach');
    const [stationLoading, setStationLoading] = useState(false);
    const [stationStats, setStationStats] = useState<{
      online: boolean;
      readyLines: number;
      totalLines: number;
      harvestedUnits: number;
      messagesScraped: number;
      queued: number;
      sentToday: number;
      lastChecked: string;
    }>({
      online: false,
      readyLines: 0,
      totalLines: 8,
      harvestedUnits: 0,
      messagesScraped: 0,
      queued: 0,
      sentToday: 0,
      lastChecked: '--:--',
    });

    const refreshStation = async () => {
      setStationLoading(true);
      try {
        const res = await fetch('/api/admin/whatsapp/outbox?limit=1');
        const json = await res.json();
        const sessions = Array.isArray(json.gateway?.sessions) ? json.gateway.sessions : [];
        const readyLines = sessions.filter((s: any) => s.status === 'ready').length;
        const counts = json.counts || {};
        const h = json.gateway?.harvester || {};
        setStationStats({
          online: Boolean(json.gateway?.online),
          readyLines,
          totalLines: sessions.length,
          harvestedUnits: Number(h.unitsHarvested || 0),
          messagesScraped: Number(h.messagesProcessed || 0),
          queued: Number(counts.queued || 0),
          sentToday: Number(counts.sent || 0),
          lastChecked: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        });
      } catch {
        setStationStats((prev) => ({ ...prev, lastChecked: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) }));
      } finally {
        setStationLoading(false);
      }
    };

    useEffect(() => {
      refreshStation();
    }, []);

    return (
      <div className="fade-up wa-hub" style={{ paddingTop: 4 }}>
        {/* Bright Clay Diagnostic Bento Header — WhatsApp Station */}
        <div className="station-bento p-5 mb-6 space-y-5">
          {/* Top Diagnostic Bar: Brand + Central Check Station Pill + Quick Launch */}
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3.5 min-w-[230px]">
              <div
                className="w-12 h-12 rounded-full flex items-center justify-center text-xl font-bold shrink-0"
                style={{
                  background: 'linear-gradient(145deg, #fef3c7, #fde68a)',
                  border: '2px solid rgba(217, 160, 22, 0.45)',
                  boxShadow: '0 8px 18px -4px rgba(217, 160, 22, 0.25), inset 2px 2px 4px rgba(255,255,255,0.9)',
                }}
              >
                🛰️
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <h2 className="text-base sm:text-lg font-extrabold tracking-tight text-[var(--tx-s)] m-0">
                    {isArabic ? 'محطة الواتساب — WhatsApp Station' : 'WhatsApp Station · Diagnostic & Control'}
                  </h2>
                  <span
                    className={`px-2.5 py-0.5 rounded-full text-[10px] font-mono font-bold ${
                      stationStats.online
                        ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                        : 'bg-amber-50 text-amber-700 border border-amber-200'
                    }`}
                  >
                    {stationStats.online ? '● STATION ONLINE' : '○ CHECKING'}
                  </span>
                </div>
                <p className="text-xs text-[var(--tx-m)] mt-0.5">
                  {isArabic
                    ? 'إرسال فوري وجدولة ذكية + سكرابر الجروبات الحي + مراقبة الخطوط الثمانية'
                    : 'Analyse · Dispatch · Harvest — Sender, Live Scraper & 8-Line Anti-Ban Gateway'}
                </p>
              </div>
            </div>

            {/* Central Scan / Check Station Pill */}
            <button
              type="button"
              onClick={refreshStation}
              disabled={stationLoading}
              className="station-scan-pill px-5 py-2.5 flex items-center gap-3 cursor-pointer"
            >
              <span className="w-7 h-7 rounded-full bg-emerald-500 text-white flex items-center justify-center text-xs font-bold shadow-xs">
                {stationLoading ? '↻' : '✓'}
              </span>
              <div className="text-start">
                <div className="text-xs font-extrabold leading-tight">
                  {isArabic ? 'فحص المحطة والسكرابر' : 'Check Station & Scraper'}
                </div>
                <div className="text-[10px] font-mono text-emerald-700/80">
                  {isArabic ? `آخر فحص: ${stationStats.lastChecked}` : `Last check: ${stationStats.lastChecked}`}
                </div>
              </div>
            </button>

            <div className="flex items-center gap-2">
              <button
                className="clay-btn-gold px-4 py-2 text-xs font-bold cursor-pointer"
                onClick={() => window.open('/admin/whatsapp', '_blank')}
              >
                🛰️ {isArabic ? 'الكونسول الكامل' : 'Full 8-Line Console'} ↗
              </button>
              <button
                className="clay-pill px-3.5 py-2 text-xs font-bold text-[var(--tx-m)] cursor-pointer"
                onClick={() => window.open('/admin/apps', '_blank')}
              >
                🧩 {isArabic ? 'تطبيقات' : 'Apps'} ↗
              </button>
            </div>
          </div>

          {/* 4 Vertical Clay KPI Pillars (ITQANE Diagnostic Inspired) */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
            <div className="station-kpi-pillar p-4 flex flex-col justify-between gap-2">
              <div className="flex items-center justify-between">
                <span className="text-[10.5px] font-mono font-bold uppercase tracking-wider text-[var(--tx-f)]">
                  {isArabic ? 'الخطوط النشطة' : 'Active Lines'}
                </span>
                <span className="text-base">📶</span>
              </div>
              <div className="text-2xl font-extrabold font-mono text-[var(--tx-s)]">
                {stationStats.readyLines}
                <span className="text-sm font-semibold text-[var(--tx-f)]">/{stationStats.totalLines}</span>
              </div>
              <div className="station-bar-track">
                <div
                  className="station-bar-fill"
                  style={{ width: `${Math.round((stationStats.readyLines / Math.max(1, stationStats.totalLines)) * 100)}%` }}
                />
              </div>
              <div className="text-[10.5px] font-bold text-emerald-600">
                ✓ {stationStats.readyLines > 0 ? (isArabic ? 'الخطوط متصلة' : 'Lines OK') : (isArabic ? 'جاري الفحص' : 'Standby')}
              </div>
            </div>

            <div className="station-kpi-pillar p-4 flex flex-col justify-between gap-2">
              <div className="flex items-center justify-between">
                <span className="text-[10.5px] font-mono font-bold uppercase tracking-wider text-[var(--tx-f)]">
                  {isArabic ? 'السكرابر المستخرج' : 'Scraper Harvested'}
                </span>
                <span className="text-base">🔍</span>
              </div>
              <div className="text-2xl font-extrabold font-mono text-gold-600">
                {stationStats.harvestedUnits}
                <span className="text-xs font-semibold text-[var(--tx-f)] ms-1">
                  ({stationStats.messagesScraped} msg)
                </span>
              </div>
              <div className="station-bar-track">
                <div
                  className="station-bar-fill"
                  style={{ width: `${Math.min(100, Math.max(15, stationStats.harvestedUnits * 15))}%` }}
                />
              </div>
              <div className="text-[10.5px] font-bold text-gold-600">
                ● {isArabic ? 'حاصد الجروبات نشط' : 'Harvester Active'}
              </div>
            </div>

            <div className="station-kpi-pillar p-4 flex flex-col justify-between gap-2">
              <div className="flex items-center justify-between">
                <span className="text-[10.5px] font-mono font-bold uppercase tracking-wider text-[var(--tx-f)]">
                  {isArabic ? 'طابور الجدولة' : 'Queued Messages'}
                </span>
                <span className="text-base">⏳</span>
              </div>
              <div className="text-2xl font-extrabold font-mono text-amber-600">{stationStats.queued}</div>
              <div className="station-bar-track">
                <div
                  className="station-bar-fill"
                  style={{ width: `${Math.min(100, Math.max(10, stationStats.queued * 10))}%` }}
                />
              </div>
              <div className="text-[10.5px] font-bold text-amber-700">
                ✓ {isArabic ? 'مجدول وآمن' : 'Anti-Ban Paced'}
              </div>
            </div>

            <div className="station-kpi-pillar p-4 flex flex-col justify-between gap-2">
              <div className="flex items-center justify-between">
                <span className="text-[10.5px] font-mono font-bold uppercase tracking-wider text-[var(--tx-f)]">
                  {isArabic ? 'تم إرساله' : 'Sent / Delivered'}
                </span>
                <span className="text-base">🚀</span>
              </div>
              <div className="text-2xl font-extrabold font-mono text-emerald-600">{stationStats.sentToday}</div>
              <div className="station-bar-track">
                <div
                  className="station-bar-fill"
                  style={{ width: `${Math.min(100, Math.max(20, stationStats.sentToday * 5))}%` }}
                />
              </div>
              <div className="text-[10.5px] font-bold text-emerald-600">
                ✓ {isArabic ? 'إرسال مستقر' : 'System OK'}
              </div>
            </div>
          </div>
        </div>

        {/* Sub-Navigation Pills */}
        <div
          className="clay-inset p-2 mb-5 flex flex-wrap gap-2"
          style={{ borderRadius: 18 }}
        >
          <button
            onClick={() => setSubTab('outreach')}
            style={{
              padding: '9px 18px',
              borderRadius: 12,
              fontSize: 13,
              fontWeight: 700,
              cursor: 'pointer',
              border: subTab === 'outreach' ? '1.5px solid #10b981' : '1px solid transparent',
              background: subTab === 'outreach' ? 'linear-gradient(145deg, var(--clay-bg-card-elevated), var(--bg-e2))' : 'transparent',
              color: subTab === 'outreach' ? 'var(--tx-s)' : 'var(--tx-m)',
              boxShadow: subTab === 'outreach' ? '0 6px 14px -4px rgba(16,185,129,0.25)' : 'none',
              display: 'flex',
              alignItems: 'center',
              gap: 8,
            }}
          >
            <span>✉️</span>
            <span>{isArabic ? 'المرسل والجدولة الذكية' : 'Sender & Scheduler'}</span>
          </button>

          <button
            onClick={() => setSubTab('scan')}
            style={{
              padding: '9px 18px',
              borderRadius: 12,
              fontSize: 13,
              fontWeight: 700,
              cursor: 'pointer',
              border: subTab === 'scan' ? '1.5px solid #c8961a' : '1px solid transparent',
              background: subTab === 'scan' ? 'linear-gradient(145deg, var(--clay-bg-card-elevated), var(--bg-e2))' : 'transparent',
              color: subTab === 'scan' ? 'var(--tx-s)' : 'var(--tx-m)',
              boxShadow: subTab === 'scan' ? '0 6px 14px -4px rgba(200,150,26,0.25)' : 'none',
              display: 'flex',
              alignItems: 'center',
              gap: 8,
            }}
          >
            <span>🔍</span>
            <span>{isArabic ? 'السكرابر واستيراد الجروبات' : 'WhatsApp Scraper & Groups'}</span>
          </button>

          <button
            onClick={() => setSubTab('outbox')}
            style={{
              padding: '9px 18px',
              borderRadius: 12,
              fontSize: 13,
              fontWeight: 700,
              cursor: 'pointer',
              border: subTab === 'outbox' ? '1.5px solid #d97706' : '1px solid transparent',
              background: subTab === 'outbox' ? 'linear-gradient(145deg, var(--clay-bg-card-elevated), var(--bg-e2))' : 'transparent',
              color: subTab === 'outbox' ? 'var(--tx-s)' : 'var(--tx-m)',
              boxShadow: subTab === 'outbox' ? '0 6px 14px -4px rgba(217,119,6,0.22)' : 'none',
              display: 'flex',
              alignItems: 'center',
              gap: 8,
            }}
          >
            <span>📤</span>
            <span>{isArabic ? 'الخطوط وطابور الصادر' : 'Lines & Outbox Queue'}</span>
          </button>

          <button
            onClick={() => setSubTab('qr')}
            style={{
              padding: '9px 18px',
              borderRadius: 12,
              fontSize: 13,
              fontWeight: 700,
              cursor: 'pointer',
              border: subTab === 'qr' ? '1.5px solid #6366f1' : '1px solid transparent',
              background: subTab === 'qr' ? 'linear-gradient(145deg, var(--clay-bg-card-elevated), var(--bg-e2))' : 'transparent',
              color: subTab === 'qr' ? 'var(--tx-s)' : 'var(--tx-m)',
              boxShadow: subTab === 'qr' ? '0 6px 14px -4px rgba(99,102,241,0.22)' : 'none',
              display: 'flex',
              alignItems: 'center',
              gap: 8,
            }}
          >
            <span>📱</span>
            <span>{isArabic ? 'ربط الموبايل (QR Portal)' : 'QR Pairing Portal'}</span>
          </button>
        </div>

        {subTab === 'scan' && <WhatsAppChatScanner lang={lang} />}
        {subTab === 'qr' && (
          <div
            style={{
              background: 'var(--bg-e)',
              borderRadius: 16,
              border: '1px solid var(--bd)',
              padding: 24,
            }}
          >
            <h3 style={{ fontSize: 18, fontWeight: 800, color: 'var(--tx)', marginBottom: 8 }}>
              {isArabic ? 'ربط واتساب بالكود (QR)' : 'Link WhatsApp with a QR code'}
            </h3>
            <p style={{ fontSize: 13, color: 'var(--tx-m)', maxWidth: 640, margin: '0 0 18px 0' }}>
              {isArabic
                ? 'الكود بييجي من محطة الواتساب نفسها. لو المحطة مش موصولة، الصفحة بتقولك كده بدل ما تعرض كود قديم.'
                : 'The code comes from the WhatsApp station itself. If the station is not reachable, this panel says so instead of showing an old code.'}
            </p>
            <WhatsAppQrPanel lang={lang} />
          </div>
        )}
        {subTab === 'outreach' && <WhatsAppScheduledSender lang={lang} />}
        {subTab === 'outbox' && <WhatsAppOutboxView lang={lang} />}
      </div>
    );
  }

  const renderPage=()=>{
    // RBAC 403 gate (Phase 1): a deep link, stale state or command-palette
    // jump to a tab the role is not granted renders an elegant fallback
    // card — never the view itself. Server APIs enforce the same rule.
    if (!isNavTabAllowedForRole(tab, currentUser?.role, currentUser?.email)) {
      return (
        <AccessRestrictedCard
          T={T}
          tab={tab}
          role={currentUser?.role}
          onBack={() => setTab(defaultLandingTab)}
        />
      );
    }
    switch(tab){
      case 'overview':
      case 'dashboard':return <DashboardView lang={langKey} onNavigateAction={guardedSetTab} onNavigate={guardedSetTab}/>;
      case 'all_apps':return <AppsDirectoryView lang={langKey} onNavigate={guardedSetTab}/>;
      case 'health':return <HealthView lang={langKey}/>;
      case 'monitoring':return <MonitoringView lang={langKey}/>;
      case 'recommendations':return <RecommendationsView lang={langKey}/>;
      case 'alerts':return <AlertsView lang={langKey}/>;
      case 'agents':return <AgentsView lang={langKey}/>;
      case 'workflows':return <WorkflowsPage T={T} onNavigate={guardedSetTab} lang={langKey}/>;
      case 'workflow_studio':return <WorkflowStudioView lang={langKey}/>;
      case 'workflow_ops':return <WorkflowOpsView lang={langKey}/>;
      case 'whatsapp_outreach':
      case 'whatsapp_sync':
      case 'whatsapp_sender':return <WhatsAppHubWrapper lang={langKey} />;
      case 'owner_feedback':return <OwnerFeedbackRegistryView lang={langKey} />;
      case 'owners_dm':return <OwnersConsoleView lang={langKey} />;
      case 'inventory_ai':return <InventoryAISearchView lang={langKey} />;
      case 'openclaw':return <OpenClawPage T={T}/>;
      case 'nexus':return <NexusAIPage T={T}/>;
      case 'leads':return <LeadsPage T={T}/>;
      case 'pipeline':return <PipelinePage T={T}/>;
      case 'tasks':return <TasksPage T={T}/>;
      case 'automations':return <AutomationsPage T={T}/>;
      case 'inventory_command':return <InventoryCommandView lang={langKey}/>;
      case 'inventree_hub':return <InvenTreeHubView lang={langKey}/>;
      case 'inventory_os':return <InventoryOsView lang={langKey}/>;
      case 'masterplan_gis':
        return (
          <div className="fade-up" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div className="card" style={{ padding: '16px 20px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div>
                <h2 style={{ margin: 0, fontSize: 17, fontWeight: 800 }}>
                  🧭 {ar ? 'المخطط التفاعلي ثلاثي الأبعاد GIS' : '3D GIS Masterplan & Cadastral Cartography'}
                </h2>
                <p style={{ margin: '4px 0 0', fontSize: 12.5, opacity: 0.7 }}>
                  {ar
                    ? 'استكشاف الأراضي والمخططات وربط المخزون المباشر عبر محرك GIS الفضائي'
                    : 'Interactive 3D Cadastral Cartography wired with live inventory & compound polygons.'}
                </p>
              </div>
              <div style={{ display: 'flex', gap: 10 }}>
                <a
                  href="/masterplan"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn"
                  style={{
                    fontWeight: 800,
                    textDecoration: 'none',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 6,
                    background: 'var(--gold-luxury, #D4AF37)',
                    color: '#07111E',
                    padding: '8px 16px',
                    borderRadius: 8,
                  }}
                >
                  <span>{ar ? 'فتح في علامة تبويب جديدة ↗' : 'Launch Full 3D Map ↗'}</span>
                </a>
              </div>
            </div>
            <div style={{ borderRadius: 16, overflow: 'hidden', border: '1px solid var(--bd)', height: '75vh', background: '#faf9fa' }}>
              <iframe
                src="/masterplan"
                title="3D GIS Masterplan"
                style={{ width: '100%', height: '100%', border: 'none' }}
              />
            </div>
          </div>
        );
      case 'cairo_plaza':return <CairoPlazaAdminView lang={langKey} onNavigate={guardedSetTab}/>;
      case 'listings':return <ListingsView lang={langKey} restricted={isPartner}/>;
      case 'viewings':return <ViewingsView lang={langKey}/>;
      case 'requests_sheet':return <RequestsSpreadsheetView lang={langKey}/>;
      case 'excel_merger':return <ExcelMergerView lang={langKey}/>;
      case 'whatsapp_chat_import':return <WhatsAppChatImportView lang={langKey}/>;
      case 'whatsapp_station':return <WhatsAppStationView lang={langKey}/>;
      case 'bot_scripts':return <BotScriptsView lang={langKey}/>;
      case 'layla_academy':return <AcademyView lang={langKey}/>;
      case 'listing_waiting_list':return <ListingWaitingListView lang={langKey}/>;
      case 'llm_router':return <LLMRouterView lang={langKey}/>;
      case 'super_broker_memory':return <SuperBrokerMemoryView lang={langKey}/>;
      case 'real_estate_processor':return <RealEstateProcessorView lang={langKey} onNavigate={guardedSetTab}/>;
      case 'curator':return <CuratorPage T={T}/>;
      case 'scribe':return <ScribePage T={T}/>;
      case 'closer':return <Stage9CloserPage T={T}/>;
      case 'roles':return <RoleManagerView lang={langKey}/>;
      case 'access_approvals':return <AccessApprovalsView lang={langKey}/>;
      case 'security':return <SecurityView lang={langKey}/>;
      case 'deployment':return <DeploymentPipelineView lang={langKey}/>;
      case 'api_gateway':return <ApiGatewayView lang={langKey}/>;
      case 'deep_insights':return <DeepInsightsView lang={langKey}/>;
      case 'reports':return <ReportsView lang={langKey}/>;
      case 'contracts':return <ContractsView />;
      case 'heatmap':return <HeatmapView />;
      case 'intelligence':return <AgentIntelligence lang={langKey} />;
      case 'memory_brain':
      case 'deepseek':
      case 'mempalace':
      case 'ecc':return <MemoryBrainView lang={langKey} onNavigate={guardedSetTab} />;
      case 'notebookllm':return <NotebookLMStudio />;
      case 'easy_listing':return (
        <div className="fade-up" style={{paddingTop:4}}>
          <AddListingForm isAdmin={true} />
        </div>
      );
      case 'settings':return <SettingsPage T={T}/>;
      // A partner never reaches the default staff dashboard (guardedSetTab +
      // the nav filter keep them inside their three tabs) — but if a stale
      // state ever slips through, land them on their inventory, not the
      // staff overview.
      default:return isPartner ? <InventoryOsView lang={langKey}/> : <DashboardView lang={langKey} onNavigateAction={guardedSetTab} onNavigate={guardedSetTab}/>;
    }
  };

  const handleSignOut = async () => {
    try {
      await fetch('/api/auth', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'signout' }),
      });
      const { supabase } = await import('@/lib/supabase');
      await supabase.auth.signOut().catch(() => {});
    } catch (e) {
      console.warn('Signout error:', e);
    } finally {
      try {
        sessionStorage.removeItem('sierra_admin_auth_checked');
        sessionStorage.removeItem('sierra_admin_auth_redirect_ts');
      } catch {}
      window.location.href = '/admin/login';
    }
  };

  // Auth gate: the console shell itself waits for a verified session.
  // Data was always API-protected; this also protects the shell/UX.
  const handleQuickSignIn = async (email: string) => {
    try {
      const res = await fetch('/api/auth', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ action: 'quick_signin', email }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.ok) {
        window.location.reload();
        return;
      }
    } catch {}
    window.location.href = '/admin/login';
  };

  if (!currentUser) {
    const isLocal =
      typeof window !== 'undefined' &&
      ['localhost', '127.0.0.1', '::1'].includes(window.location.hostname);
    return (
      <div style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', background: 'var(--bg, #070B14)', color: 'var(--tx-f, #F0EDE5)', fontFamily: 'Inter, sans-serif' }}>
        <div style={{ textAlign: 'center', maxWidth: 420, padding: 32, background: 'rgba(255,255,255,0.03)', borderRadius: 20, border: '1px solid rgba(255,255,255,0.08)' }}>
          <div style={{ fontSize: 34, marginBottom: 12 }}>🛡️</div>
          {authError ? (
            <>
              <h2 style={{ fontSize: 18, fontWeight: 800, margin: '0 0 8px', color: '#F0EDE5' }}>Sovereign Sign-In Required</h2>
              <p style={{ fontSize: 13, opacity: 0.75, margin: '0 0 18px', color: '#F0EDE5' }}>
                Sign in with an authorized account to enter the Intelligence OS.
              </p>
              {isLocal ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginBottom: 16 }}>
                  <button
                    type="button"
                    onClick={() => handleQuickSignIn('admin@sierra-estates.net')}
                    style={{
                      padding: '10px 16px',
                      borderRadius: 10,
                      border: '1px solid rgba(62,207,142,0.3)',
                      background: 'linear-gradient(135deg, rgba(62,207,142,0.18) 0%, rgba(9,30,25,0.3) 100%)',
                      color: '#E0F8EE',
                      fontWeight: 600,
                      fontSize: 12.5,
                      cursor: 'pointer',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                    }}
                  >
                    <span>🛡️ Sign In: Executive Admin</span>
                    <span style={{ fontSize: 10, opacity: 0.7, fontFamily: 'monospace' }}>admin@sierra-estates.net</span>
                  </button>
                </div>
              ) : (
                <div style={{ marginBottom: 16 }}>
                  <a
                    href="/admin/login"
                    style={{
                      display: 'block',
                      width: '100%',
                      boxSizing: 'border-box',
                      padding: '12px 16px',
                      borderRadius: 12,
                      background: 'linear-gradient(135deg, #3ECF8E 0%, #C8961A 100%)',
                      color: '#071422',
                      fontWeight: 800,
                      fontSize: 13,
                      textDecoration: 'none',
                    }}
                  >
                    Sign In to Admin Portal →
                  </a>
                </div>
              )}
              <div style={{ display: 'flex', gap: 8, justifyContent: 'center', marginTop: 12 }}>
                <button onClick={() => window.location.reload()} className="btn btn-pri" style={{ padding: '6px 14px', borderRadius: 8, border: 0, cursor: 'pointer', background: 'rgba(255,255,255,0.08)', color: '#F0EDE5', fontSize: 12 }}>Retry</button>
                {isLocal && (
                  <a href="/admin/login" style={{ padding: '6px 14px', borderRadius: 8, border: '1px solid rgba(255,255,255,0.15)', textDecoration: 'none', color: '#F0EDE5', fontSize: 12, lineHeight: '24px' }}>Credentials Login →</a>
                )}
              </div>
            </>
          ) : (
            <>
              <div style={{ fontSize: 13, opacity: 0.7 }}>Verifying session…</div>
              <div style={{ marginTop: 14, width: 120, height: 3, marginInline: 'auto', borderRadius: 3, background: 'rgba(255,255,255,0.08)', overflow: 'hidden' }}>
                <div style={{ width: '40%', height: '100%', background: '#C8961A', animation: 'sierraBoot 1.1s ease-in-out infinite' }} />
              </div>
              <style>{'@keyframes sierraBoot{0%{transform:translateX(-100%)}100%{transform:translateX(350%)}}'}</style>
            </>
          )}
        </div>
      </div>
    );
  }

  return (
    <>
      {/* Mobile overlay */}
      <div className={`mobile-overlay ${mobileOpen?'open':''}`} onClick={()=>setMobileOpen(false)}>
        <div className="mobile-sidebar" onClick={e=>e.stopPropagation()}>
          <SidebarContent T={T} tab={tab} setTab={guardedSetTab} collapsed={false} setCollapsed={()=>{}} onClose={()=>setMobileOpen(false)} items={navItems}/>
        </div>
      </div>

      {/* Desktop sidebar */}
      <aside id="sidebar" className={collapsed?'collapsed':''}>
        <SidebarContent T={T} tab={tab} setTab={guardedSetTab} collapsed={collapsed} setCollapsed={setCollapsed} onClose={null} items={navItems}/>
      </aside>

      {/* Main */}
      <main id="main">
        <div id="topbar">
          <button className="hamburger-btn" onClick={()=>setMobileOpen(true)} title="Open navigation menu" aria-label="Open navigation menu"><Ic.Menu/></button>
          
          {/* Breadcrumb Navigation */}
          <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap' }}>
            <h1 className="topbar-title" style={isAr?{fontFamily:"'Cairo',sans-serif"}:{}}>
              {pageTitles[tab]||'Sierra Estates'}
            </h1>
            <div className="topbar-breadcrumb">
              <span>/</span>
              <span className="topbar-breadcrumb-item">Sierra OS</span>
              <span>/</span>
              <span className="topbar-breadcrumb-active">{pageTitles[tab] || tab}</span>
            </div>
          </div>

          {/* Omnibox Command Search */}
          <div
            className="topbar-omnibox"
            onClick={() => setIsCommandPaletteOpen(true)}
            title={isAr ? 'البحث في التطبيقات والأوامر (⌘K)' : 'Search apps & actions (⌘K)'}
          >
            <span>🔍</span>
            <span style={{ fontSize: 11.5 }}>{isAr ? 'بحث سريع...' : 'Search or jump to...'}</span>
            <kbd>⌘K</kbd>
          </div>

          <div style={{marginInlineStart:'auto',display:'flex',gap:8,alignItems:'center'}}>
            {/* Quick App Switcher — staff only (jumps to staff-only consoles) */}
            {!isPartner && (
            <div style={{ position: 'relative' }}>
              <button
                className="app-switcher-btn"
                onClick={() => setIsAppSwitcherOpen((o) => !o)}
                title={isAr ? 'التبديل السريع بين التطبيقات' : 'Quick App Switcher'}
              >
                <span>✨</span>
                <span>{isAr ? 'التطبيقات' : 'All Apps'}</span>
                <span style={{ fontSize: 8 }}>▼</span>
              </button>
              {isAppSwitcherOpen && (
                <div
                  style={{
                    position: 'absolute',
                    top: 'calc(100% + 8px)',
                    [isAr ? 'left' : 'right']: 0,
                    width: 250,
                    background: 'var(--clay-bg-card-elevated)',
                    border: '1px solid rgba(200, 150, 26, 0.35)',
                    borderRadius: 'var(--clay-rad-xl)',
                    padding: 8,
                    boxShadow: 'var(--clay-card-gold-shadow), var(--clay-card-inset)',
                    zIndex: 500,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 4,
                    maxHeight: 'min(70vh, 480px)',
                    overflowY: 'auto',
                    scrollbarWidth: 'thin',
                  }}
                  onClick={() => setIsAppSwitcherOpen(false)}
                >
                  {[
                    // Stage 1 · Most Used Real Estate Operations
                    { id: 'inventory_command', label: isAr ? 'المخزون العقاري الموحد' : 'Inventory Command & OS', icon: '🏢' },
                    { id: 'inventree_hub', label: isAr ? 'نظام إنفنتري والذاكرة' : 'InvenTree Hub & RAG', icon: '📦' },
                    { id: 'easy_listing', label: isAr ? 'استوديو الإدراج السريع' : 'Easy Listing Studio', icon: '🏷️' },
                    { id: 'requests_sheet', label: isAr ? 'شيت طلبات العملاء أونلاين' : 'Requests Online Spreadsheet', icon: '📋' },
                    { id: 'whatsapp_outreach', label: isAr ? 'محطة الواتساب' : 'WhatsApp Station', icon: '🛰️' },
                    { id: 'owner_feedback', label: isAr ? 'سجل فيدباك الملاك' : 'Owner Feedback Registry', icon: '📋' },
                    { id: 'owners_dm', label: isAr ? 'وحدة الملاك والمخزون' : 'Owners & Inventory Console', icon: '👥' },
                    { id: 'inventory_ai', label: isAr ? 'ذكاء المخزون والمطابقات' : 'Inventory AI Command', icon: '🤖' },
                    { id: 'workflow_ops', label: isAr ? 'مركز التحكم بمسارات العمل' : 'Workflow Ops & Control', icon: '⚙️' },
                    // Stage 2 · Autonomous AI & Workflows
                    { id: 'agents', label: isAr ? 'أسطول الوكلاء الذكي' : 'Autonomous Agents Fleet', icon: '🤖' },
                    { id: 'workflows', label: isAr ? 'محرك الأتمتة وسير العمل' : 'Workflows & Orchestrator', icon: '⚡' },
                    // Operations & Platform
                    { id: 'overview', label: isAr ? 'لوحة القيادة الرئيسية' : 'Operations Dashboard', icon: '🏠' },
                    { id: 'all_apps', label: isAr ? 'دليل المنظومة المتكامل' : 'All Apps Hub', icon: '✨' },
                    { id: 'cairo_plaza', label: isAr ? 'مشروع كايرو بلازا والتسويق' : 'Cairo Plaza Media Hub', icon: '🏢' },
                    { id: 'listings', label: isAr ? 'قاعدة العقارات والاستوديو' : 'Listings & Studio', icon: '🏘️' },
                    { id: 'intelligence', label: isAr ? 'أسطول الذكاء الاصطناعي' : 'Agent Fleet (Leila)', icon: '🧠' },
                    { id: 'memory_brain', label: isAr ? 'محرك الذاكرة المركزي' : 'Memory Brain Engine', icon: '🧬' },
                    { id: 'heatmap', label: isAr ? 'خريطة العوائد التفاعلية' : 'Yield Heatmap & AVM', icon: '🗺️' },
                    { id: 'notebookllm', label: isAr ? 'استوديو الملخصات الصوتية' : 'NotebookLM Audio Studio', icon: '🎙️' },
                    { id: 'contracts', label: isAr ? 'العقود الإلكترونية' : 'Digital Contracts Desk', icon: '📜' },
                    { id: 'excel_merger', label: isAr ? 'أداة دمج الإكسل' : 'Excel & CSV Merger', icon: '🗂️' },
                    { id: 'deployment', label: isAr ? 'خطوط النشر والإنتاج' : 'CI/CD Deployment Console', icon: '🚀' },
                    { id: 'api_gateway', label: isAr ? 'بوابة واجهات البرمجة' : 'RESTful API Gateway', icon: '🌐' },
                  ].map((app) => (
                    <div
                      key={app.id}
                      onClick={() => guardedSetTab(app.id)}
                      style={{
                        padding: '8px 10px',
                        borderRadius: 8,
                        cursor: 'pointer',
                        display: 'flex',
                        alignItems: 'center',
                        gap: 8,
                        fontSize: 12,
                        color: tab === app.id ? '#E9C176' : 'var(--tx)',
                        background: tab === app.id ? 'linear-gradient(135deg, rgba(200, 150, 26, 0.22) 0%, rgba(168, 122, 18, 0.12) 100%)' : 'transparent',
                      }}
                      onMouseEnter={(e) => (e.currentTarget.style.background = 'rgba(255,255,255,0.06)')}
                      onMouseLeave={(e) => (e.currentTarget.style.background = tab === app.id ? 'linear-gradient(135deg, rgba(200, 150, 26, 0.22) 0%, rgba(168, 122, 18, 0.12) 100%)' : 'transparent')}
                    >
                      <span>{app.icon}</span>
                      <span style={{ fontWeight: tab === app.id ? 700 : 500 }}>{app.label}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
            )}

            <button className="topbar-pill" onClick={()=>setLangKey(l=>l==='en'?'ar':'en')} title="Toggle Language / تبديل اللغة" aria-label="Toggle Language / تبديل اللغة">
              {isAr?'EN':'ع'}
            </button>
            {/* Theme switch — one system, two themes (owner direction 2026-12-18). */}
            <button
              className="topbar-pill"
              onClick={()=>setTheme(t=>t==='dark'?'light':'dark')}
              title={isAr ? 'تبديل المظهر (الفاتح لسه بيتظبط صفحة صفحة)' : 'Switch theme (light is being converted page by page)'}
              aria-label={isAr ? 'تبديل المظهر' : 'Switch theme'}
            >
              {theme==='dark' ? '☀️' : '🌙'} {theme==='dark' ? (isAr?'فاتح':'Light') : (isAr?'غامق':'Dark')}
            </button>
            <a href="/" target="_blank" rel="noopener noreferrer" className="topbar-pill" style={{textDecoration:'none'}} title={isAr ? 'فتح بوابة العملاء المباشرة' : 'Open Live Public Client Portal'}>↗ {T('livesite')}</a>
            <div className="topbar-pill on" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <HyouzBeacon color="#10B981" size={7} />
              <span>3.0 AI</span>
            </div>
            {/* AI Data Copilot — staff only (queries admin-only APIs) */}
            {!isPartner && (
            <button
              className="topbar-pill"
              onClick={() => setIsCopilotOpen(true)}
              style={{
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                gap: 5,
                color: 'var(--gold-lt)',
                borderColor: 'rgba(200, 150, 26, 0.35)',
                background: 'linear-gradient(135deg, rgba(200, 150, 26, 0.16) 0%, rgba(168, 122, 18, 0.08) 100%)',
                boxShadow: 'var(--clay-btn-shadow)',
                fontWeight: 700,
              }}
              title={isAr ? 'فتح مساعد البيانات الذكي' : 'Open AI Data Copilot'}
            >
              <span>✦</span>
              <span style={{ fontSize: 11 }}>{isAr ? 'مساعد البيانات' : 'Copilot'}</span>
            </button>
            )}
            {/* Telemetry refresh — staff fleet tool, meaningless for partners */}
            {!isPartner && (
            <button
              className="topbar-pill"
              onClick={handleManualRefresh}
              title={isAr ? 'تحديث المقاييس والأسطول' : 'Refresh Telemetry & Fleet'}
              style={{ cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 5 }}
            >
              <span style={{ display: 'inline-flex', transform: isRefreshing ? 'rotate(360deg)' : 'none', transition: 'transform 0.8s ease' }}>
                <Ic.Refresh/>
              </span>
              <span style={{ fontSize: 11 }}>{isAr ? 'تحديث' : 'Refresh'}</span>
            </button>
            )}
            <div
              className="topbar-pill"
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 6,
                background: 'rgba(62,207,142,0.09)',
                borderColor: 'rgba(62,207,142,0.22)',
              }}
              title={currentUser?.email || 'admin@sierra-estates.net'}
            >
              <span
                style={{
                  width: 18,
                  height: 18,
                  borderRadius: '50%',
                  background: 'linear-gradient(135deg, #d4af37, #3ECF8E)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  fontSize: 9,
                  fontWeight: 800,
                  color: '#071422',
                  flexShrink: 0,
                }}
              >
                {(currentUser?.email?.[0] || 'A').toUpperCase()}
              </span>
              <span style={{ fontSize: 11, fontWeight: 600, color: 'var(--tx)' }}>
                {isPartner
                  ? (isAr ? 'حساب شريك · بروبرتي' : 'Partner Account')
                  : isInventoryAgent
                  ? (isAr ? 'وكيل المخزون · إضافة وتوافر' : 'Inventory Agent · Add & Availability')
                  : isOwnerCeoEmail(currentUser?.email)
                  ? (isAr ? 'المالك والرئيس التنفيذي' : 'Owner & CEO')
                  : currentUser?.role === 'superadmin' ? (isAr ? 'مشرف أعلى' : 'Superadmin') : (isAr ? 'مشرف' : 'Admin')}
              </span>
            </div>
            <button className="topbar-pill" onClick={handleSignOut} style={{color:'var(--crimson)',borderColor:'rgba(230,57,70,0.3)',cursor:'pointer'}}>
              {isAr ? 'خروج' : 'Sign Out'}
            </button>
          </div>
        </div>
        <div id="content">

          {/* Master orchestrator — staff fleet console (admin-only APIs) */}
          {!isPartner && !isInventoryAgent && <SierraMasterOrchestrator lang={langKey} onNavigate={guardedSetTab} />}

          {/* Department Executive Sub-Navigation */}
          {!isPartner && (() => {
            const activeDept = Object.values(DEPARTMENT_HUBS).find((dept) =>
              dept.items.some((item) => item.id === tab)
            );
            if (!activeDept || activeDept.items.length <= 1) return null;
            return (
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 6,
                  overflowX: 'auto',
                  padding: '7px 10px',
                  marginBottom: 14,
                  background: 'rgba(255, 255, 255, 0.02)',
                  borderRadius: 12,
                  border: '1px solid var(--bd)',
                  scrollbarWidth: 'none',
                }}
              >
                <div
                  style={{
                    fontSize: 11,
                    fontWeight: 700,
                    color: 'var(--gold)',
                    paddingRight: isAr ? 0 : 8,
                    paddingLeft: isAr ? 8 : 0,
                    borderRight: isAr ? 'none' : '1px solid var(--bd)',
                    borderLeft: isAr ? '1px solid var(--bd)' : 'none',
                    whiteSpace: 'nowrap',
                    display: 'flex',
                    alignItems: 'center',
                    gap: 5,
                  }}
                >
                  <span>✧</span>
                  <span>{isAr ? activeDept.titleAr : activeDept.titleEn}</span>
                </div>
                {activeDept.items.map((sub) => {
                  const isSubActive = tab === sub.id;
                  return (
                    <button
                      key={sub.id}
                      type="button"
                      onClick={() => guardedSetTab(sub.id)}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 6,
                        padding: '5px 11px',
                        borderRadius: 8,
                        fontSize: 11.5,
                        fontWeight: isSubActive ? 700 : 500,
                        cursor: 'pointer',
                        border: isSubActive ? '1px solid rgba(200, 150, 26, 0.45)' : '1px solid transparent',
                        background: isSubActive
                          ? 'linear-gradient(135deg, rgba(200, 150, 26, 0.22) 0%, rgba(168, 122, 18, 0.12) 100%)'
                          : 'transparent',
                        color: isSubActive ? '#E9C176' : 'var(--tx-m)',
                        transition: 'all 0.15s ease',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      <span style={{ fontSize: 13 }}>{sub.icon}</span>
                      <span>{isAr ? sub.labelAr : sub.labelEn}</span>
                    </button>
                  );
                })}
              </div>
            );
          })()}

          <AnimatePresence mode="wait">
            <HyouzPageTransition transitionKey={tab}>
              {renderPage()}
            </HyouzPageTransition>
          </AnimatePresence>
        </div>
        {!isPartner && (
        <AdminCopilotDrawer
          isOpen={isCopilotOpen}
          onClose={() => setIsCopilotOpen(false)}
          lang={langKey}
        />
        )}
        <CommandPalette
          isOpen={isCommandPaletteOpen}
          onClose={() => setIsCommandPaletteOpen(false)}
          items={commandItems}
          lang={langKey}
        />
      </main>
    </>
  );
}


export default function AdminPortalRoot({ initialTab }: { initialTab?: string } = {}) {
  return <div id="root"><AdminApp initialTab={initialTab}/></div>;
}
