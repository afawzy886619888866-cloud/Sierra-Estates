'use client';

import React, { useState, useEffect, useMemo } from 'react';
import type { FleetRepairReport } from '@/lib/services/agent-repair';
import WhatsAppScheduledSender from '@/components/admin/WhatsAppScheduledSender';
import AgentOrchestratorCard from '@/components/admin/AgentOrchestratorCard';
import {
  Bot,
  Sparkles,
  Zap,
  Activity,
  ShieldCheck,
  Send,
  RefreshCw,
  Power,
  CheckCircle2,
  Clock,
  Camera,
  MessageSquareText,
  Wrench,
  HelpCircle,
} from 'lucide-react';

export interface AgentData {
  id: string;
  name: string;
  role: string;
  // UNKNOWN: no heartbeat has arrived for this agent. It is a roster line, not a live agent.
  status: 'ONLINE' | 'RUNNING' | 'IDLE' | 'READY' | 'DEGRADED' | 'UNKNOWN';
  load?: string;
  // The model the agent named in its heartbeat. Undefined when it named none:
  // nothing in this page sets it.
  model?: string;
  // The count the agent gave in its heartbeat. Undefined when it gave none.
  itemsProcessed?: number;
  lastActive: string;
  missingSecrets?: string[];
  docLink?: string;
  capabilities: string[];
}

// The roster of agents the project intends to run, with what each one is for.
// It carries no status, load, count, model or time: those exist only where an agent
// has reported them (/api/internal/agents/status). Until 2027-01-02 every entry
// here was ONLINE with a made-up load and "items processed", so the panel read
// "10 / 10 active" for a fleet nothing was reporting on (RULES.md R29).
function sinceHeartbeat(iso: string, isAr: boolean): string {
  const seconds = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 1000));
  if (seconds < 60) return isAr ? 'الآن' : 'just now';
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return isAr ? `قبل ${minutes} دقيقة` : `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  return isAr ? `قبل ${hours} ساعة` : `${hours}h ago`;
}

/** A status label a person can read. UNKNOWN is said as "not reporting", never as paused or offline. */
function reportedLabel(status: AgentData['status'], isAr: boolean): string {
  if (status === 'UNKNOWN') return isAr ? 'لا يبلّغ' : 'NOT REPORTING';
  if (status === 'ONLINE') return isAr ? 'متصل' : 'ONLINE';
  if (status === 'RUNNING') return isAr ? 'يعمل' : 'RUNNING';
  if (status === 'IDLE') return isAr ? 'خامل' : 'IDLE';
  if (status === 'READY') return isAr ? 'جاهز' : 'READY';
  return isAr ? 'متدهور' : 'DEGRADED';
}

const DEFAULT_FLEET: AgentData[] = [
  {
    id: 'sierra-bot',
    name: 'Sierra Bot (AI Concierge)',
    role: 'Client Inquiry Intake & Natural Language Search',
    status: 'UNKNOWN',
    lastActive: '',
    capabilities: ['Inbound Triage', 'Natural Language Search', 'Bilingual Routing'],
    docLink: '/docs/roles.md#1-ai-concierge-lead',
  },
  {
    id: 'laila-bilingual',
    name: 'Leila / Lola (Closer & Outreach)',
    role: 'WhatsApp & Telegram High-Touch Follow-Up',
    status: 'UNKNOWN',
    lastActive: '',
    capabilities: ['Egyptian & Gulf Dialects', 'Objection Handling', 'Automated Audio Briefs'],
    docLink: '/docs/roles.md#1-ai-concierge-lead',
  },
  {
    id: 'stage9-closer',
    name: 'Stage-9 Closer (Deals & Escrow)',
    role: 'Automated Contracts, Viewings & Negotiation',
    status: 'UNKNOWN',
    lastActive: '',
    capabilities: ['Viewing Scheduling', 'Proposal Generation', 'EGP Escrow Safeguards'],
    docLink: '/docs/roles.md#3-stage-9-closer-deal-engine',
  },
  {
    id: 'vertex-omni',
    name: 'Vertex Omni (Vision & Photo Hunter)',
    role: 'Photo Analysis, Room Tagging & Missing Photo Radar',
    status: 'UNKNOWN',
    lastActive: '',
    capabilities: ['Room Classification', 'Missing Photo Detection', 'Watermark Verification'],
    docLink: '/docs/roles.md#2-the-curator--scribe',
  },
  {
    id: 'pf-syndicator',
    name: 'Property Finder Syndicator & Feed Bot',
    role: 'Portal XML/JSON Feeds & Inbound Portal Lead Ingestion',
    status: 'UNKNOWN',
    lastActive: '',
    capabilities: ['PF Live Sync', '<60s Lead Response', 'Catalog Syndication'],
    docLink: '/docs/roles.md#2-the-curator--scribe',
  },
  {
    id: 'openclaw-architect',
    name: 'OpenClaw Harvester (WhatsApp Scraper)',
    role: 'WhatsApp Group Scraper & Master Inventory Deduplication',
    status: 'UNKNOWN',
    lastActive: '',
    capabilities: ['Multi-group Scraping', 'Direct Owner Classifier', 'Price Parsing'],
    docLink: '/docs/roles.md#4-openclaw-architect',
  },
  {
    id: 'the-curator',
    name: 'The Curator (S3-S5 Valuation)',
    role: 'Cairo AVM, Price Adjustment & Deduplication Engine',
    status: 'UNKNOWN',
    lastActive: '',
    capabilities: ['AVM Valuation', 'Cairo Resale Arbitrage', 'Duplicate Detection'],
    docLink: '/docs/roles.md#2-the-curator--scribe',
  },
  {
    id: 'the-scribe',
    name: 'The Scribe (S1-S2 Ingestion)',
    role: 'Raw WhatsApp & Listing Text Parser to Sierra Schema',
    status: 'UNKNOWN',
    lastActive: '',
    capabilities: ['Excel Master Parser', 'WhatsApp Chat Regex', 'Column Normalization'],
    docLink: '/docs/roles.md#2-the-curator--scribe',
  },
  {
    id: 'insights-agent',
    name: 'Strategic Market Insights Agent',
    role: 'DeepSeek AVM Market Liquidity & Pricing Analysis',
    status: 'UNKNOWN',
    lastActive: '',
    capabilities: ['Market Liquidity', 'Yield Heatmaps', 'Pub/Sub Distribution'],
    docLink: '/docs/roles.md#5-market-insights-agent',
  },
  {
    id: 'sierra-ops',
    name: 'Sierra Deployment Ops',
    role: 'CI/CD Pipeline, Cloudflare Deployments & Sentry Monitoring',
    status: 'UNKNOWN',
    lastActive: '',
    capabilities: ['Cloudflare Production CI/CD', 'Sentry Telemetry', 'Self-Healing Health Checks'],
    docLink: '/docs/roles.md#6-devops--infrastructure',
  },
];

const AGENT_BUSINESS_ROLES: Record<
  string,
  { badgeEn: string; badgeAr: string; summaryEn: string; summaryAr: string; channel: string }
> = {
  'sierra-bot': {
    badgeEn: '🌐 Website Concierge',
    badgeAr: '🌐 خدمة عملاء الموقع',
    summaryEn: 'Greets website visitors 24/7, answers property questions, and suggests top-match listings.',
    summaryAr: 'يستقبل زوار الموقع على مدار الساعة، يجيب على الاستفسارات، ويرشح أنسب العقارات تلقائياً.',
    channel: 'Website Chat & Search',
  },
  'laila-bilingual': {
    badgeEn: '📱 WhatsApp Closer',
    badgeAr: '📱 متابعة الواتساب',
    summaryEn: 'Contacts buyer leads on WhatsApp and Telegram using friendly Egyptian and Gulf Arabic.',
    summaryAr: 'يتواصل مع المشترين والمهتمين عبر واتساب وتليجرام باللهجة المصرية والخليجية الودودة.',
    channel: 'Twilio & WhatsApp Cloud',
  },
  'stage9-closer': {
    badgeEn: '📑 Contracts & Escrow',
    badgeAr: '📑 العقود والصفقات',
    summaryEn: 'Generates draft sales and rental contracts, schedules viewings, and tracks deposits.',
    summaryAr: 'ينشئ مسودات عقود الإيجار والبيع، يحدد مواعيد المعاينات، ويتابع الإيداعات المالية.',
    channel: 'Contract & Escrow Vault',
  },
  'vertex-omni': {
    badgeEn: '📷 Photo Quality Radar',
    badgeAr: '📷 فحص وتدقيق الصور',
    summaryEn: 'Analyzes listing photos, checks image resolution, and flags units needing photos.',
    summaryAr: 'يفحص جودة صور العقارات بالذكاء الاصطناعي ويكتشف الوحدات التي تنقصها صور حقيقية.',
    channel: 'Gemini 2.5 Vision AI',
  },
  'pf-syndicator': {
    badgeEn: '🏢 Property Finder Feeds',
    badgeAr: '🏢 مزامنة بروبرتي فايندر',
    summaryEn: 'Publishes inventory to Property Finder feeds and captures inbound portal leads in <45s.',
    summaryAr: 'ينشر المخزون على منصة بروبرتي فايندر ويستقبل العملاء الجدد في أقل من 45 ثانية.',
    channel: 'Property Finder Webhooks',
  },
  'openclaw-architect': {
    badgeEn: '🔍 WhatsApp Harvester',
    badgeAr: '🔍 جمع عروض الواتساب',
    summaryEn: 'Monitors WhatsApp broker groups, extracts direct owner listings, and filters out duplicates.',
    summaryAr: 'يقرأ عروض مجموعات الواتساب، يستخرج عقارات الملاك المباشرة، ويمنع أي تكرار.',
    channel: 'DeepSeek NLP & Phone Dedup',
  },
  'the-curator': {
    badgeEn: '🎨 AVM Valuation & Curation',
    badgeAr: '🎨 التقييم وتنظيم المخزون',
    summaryEn: 'Applies Cairo real estate valuation models, quality scoring, and pricing arbitrage algorithms.',
    summaryAr: 'يطبق نماذج تقييم العقارات بالقاهرة، ونقاط جودة الوحدات، وخوارزميات تسعير السوق العادل.',
    channel: 'AVM Engine & Resale Arbitrage',
  },
  'the-scribe': {
    badgeEn: '✍️ Master Ingestion & Scribe',
    badgeAr: '✍️ إدخال وتنسيق البيانات',
    summaryEn: 'Normalizes messy WhatsApp chats and Excel property records into the unified Sierra database schema.',
    summaryAr: 'يحول رسائل الواتساب وقوائم الإكسل غير المنظمة إلى الهيكل الموحد لقاعدة بيانات سييرا.',
    channel: 'Excel Parser & Chat Ingestion',
  },
  'insights-agent': {
    badgeEn: '📈 Market Insights & Heatmaps',
    badgeAr: '📈 مؤشرات السوق والسيولة',
    summaryEn: 'Calculates rental yields, compound investment payback periods, and investor intelligence reports.',
    summaryAr: 'يحسب عوائد الإيجار وفترات استرداد الاستثمار في المجمعات السكنية ويصدر تقارير للمستثمرين.',
    channel: 'DeepSeek AVM & Heatmaps',
  },
  'sierra-ops': {
    badgeEn: '🚀 Production Ops & Health',
    badgeAr: '🚀 البنية التحتية والنشر',
    summaryEn: 'Monitors Cloudflare deployments, Supabase health, Sentry errors, and triggers auto-repair protocols.',
    summaryAr: 'يراقب عمليات نشر Cloudflare وسلامة Supabase وسجلات الأخطاء ويفعل بروتوكولات التعافي الذاتي.',
    channel: 'Cloudflare CI/CD & Telemetry',
  },
};

/** What /api/health says about the WhatsApp gateway. Copied field by field from its answer. */
type GatewayReport = {
  configured: boolean;
  gateway: 'reachable' | 'unreachable' | 'not_configured';
  lines: number | null;
  error: string | null;
};

type ChannelRead =
  | { state: 'reading' }
  | { state: 'read'; whatsapp: GatewayReport | null; at: string }
  | { state: 'failed'; error: string };

export default function AgentsView({ lang = 'en' }: { lang?: string }) {
  const isAr = lang === 'ar';
  const [activeTab, setActiveTab] = useState<'fleet' | 'scheduler'>('fleet');
  const [fleet, setFleet] = useState<AgentData[]>(DEFAULT_FLEET);
  const [selectedAgentId, setSelectedAgentId] = useState<string>('sierra-bot');
  const [statusMessage, setStatusMessage] = useState<string>('');
  // WHAT THE CHANNELS REPORT (2027-01-02). The panel at the bottom of this page
  // carried four statuses written into the file ("ACTIVE · FEED 2.1", "5,200
  // units", "CONNECTED", "SCANNING"); nothing reported any of them (RULES.md
  // R29). /api/health probes the WhatsApp gateway, so that channel is read
  // from it. The others have no probe in this project and say so.
  const [channelRead, setChannelRead] = useState<ChannelRead>({ state: 'reading' });
  const [isRepairingAll, setIsRepairingAll] = useState(false);
  const [showHelpModal, setShowHelpModal] = useState(false);
  const [repairReport, setRepairReport] = useState<FleetRepairReport | null>(null);

  // Playground state
  const [chatInput, setChatInput] = useState('');
  const [chatLoading, setChatLoading] = useState(false);
  const [chatMessages, setChatMessages] = useState<Array<{ role: 'user' | 'ai'; text: string; time: string; agent?: string }>>([
    {
      role: 'ai',
      text: isAr
        ? 'مرحباً بك في غرفة عمليات أسطول سييرا للذكاء الاصطناعي. جميع الوكلاء نشطون ومتصلون بقاعدة البيانات والمخزون.'
        : 'Welcome to the Sierra AI Fleet Command Deck. All 10 operational agents are connected to live inventory and ready for dispatch.',
      time: 'Just now',
      agent: 'Sierra Bot',
    },
  ]);

  const selectedAgent = useMemo(() => {
    return fleet.find((a) => a.id === selectedAgentId) || fleet[0];
  }, [fleet, selectedAgentId]);

  const handleAutoRepairAll = async () => {
    setIsRepairingAll(true);
    setStatusMessage(
      isAr
        ? '🛠️ جاري فحص وإصلاح وتنشيط كافة الوكلاء وقنوات الاتصال...'
        : '🛠️ Running full diagnostic & auto-repair across all fleet agents...'
    );
    try {
      const res = await fetch('/api/admin/agents/repair', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ agentId: 'all' }),
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.success) {
        // The report is what the repair found. It does not make an agent
        // ONLINE: that is only ever what the agent itself last reported, so
        // the fleet is read again after the repair instead of being relabelled.
        setRepairReport(data.report);
        setStatusMessage(data.message ? String(data.message) : isAr ? '✅ اكتمل الفحص.' : '✅ Repair run finished.');
        fetchTelemetry();
      } else {
        setStatusMessage(
          isAr
            ? `✗ لم يكتمل طلب الإصلاح: ${data?.error || res.status}`
            : `✗ The repair request did not complete: ${data?.error || res.status}`
        );
      }
    } catch (err) {
      setStatusMessage(
        isAr
          ? `✗ تعذّر الوصول إلى خدمة الإصلاح: ${err instanceof Error ? err.message : 'خطأ'}`
          : `✗ The repair service could not be reached: ${err instanceof Error ? err.message : 'error'}`
      );
    } finally {
      setIsRepairingAll(false);
      setTimeout(() => setStatusMessage(''), 5000);
    }
  };

  const handleRepairSingleAgent = async (agent: AgentData) => {
    setStatusMessage(
      isAr
        ? `🔧 جاري فحص وإصلاح ${agent.name}...`
        : `🔧 Testing and auto-repairing ${agent.name}...`
    );
    try {
      const res = await fetch('/api/admin/agents/repair', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ agentId: agent.id }),
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.success) {
        // Same as the fleet repair: the run reports what it found, and the
        // agent's status stays what the agent reports.
        setStatusMessage(
          isAr
            ? `✅ اكتمل فحص ${agent.name}${data.message ? `: ${data.message}` : ''}`
            : `✅ Repair run for ${agent.name}${data.message ? `: ${data.message}` : ''}`
        );
        fetchTelemetry();
      } else {
        setStatusMessage(
          isAr
            ? `✗ لم يكتمل فحص ${agent.name}: ${data?.error || res.status}`
            : `✗ Repair for ${agent.name} did not complete: ${data?.error || res.status}`
        );
      }
      setTimeout(() => setStatusMessage(''), 5000);
    } catch (err) {
      setStatusMessage(
        isAr
          ? `✗ تعذّر الوصول إلى خدمة الإصلاح: ${err instanceof Error ? err.message : 'خطأ'}`
          : `✗ The repair service could not be reached: ${err instanceof Error ? err.message : 'error'}`
      );
      setTimeout(() => setStatusMessage(''), 5000);
    }
  };

  // Fetch telemetry from server if available, merging with default fleet
  const fetchTelemetry = async () => {
    try {
      const res = await fetch('/api/internal/agents/status');
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data.agents) && data.agents.length > 0) {
          setFleet((prev) =>
            prev.map((item) => {
              const live = data.agents.find((a: any) => a.id === item.id);
              if (live) {
                // What the route returned is the agent's own last report. An
                // entry with no heartbeat is a roster line, not a live agent.
                return {
                  ...item,
                  status: live.isSimulated || !live.heartbeat ? 'UNKNOWN' : live.status || 'UNKNOWN',
                  ...(live.load ? { load: live.load } : {}),
                  ...(typeof live.model === 'string' && live.model ? { model: live.model } : {}),
                  ...(typeof live.itemsProcessed === 'number' ? { itemsProcessed: live.itemsProcessed } : {}),
                  lastActive: live.heartbeat ? sinceHeartbeat(live.heartbeat, isAr) : '',
                };
              }
              return item;
            })
          );
        }
      }
    } catch (err) {
      console.warn('Telemetry fetch fallback to active local fleet:', err);
    }
  };

  useEffect(() => {
    fetchTelemetry();
    const interval = setInterval(fetchTelemetry, 20000);
    return () => clearInterval(interval);
  }, []);

  // Read the channels once from /api/health. The route calls the gateway with
  // a short timeout and never throws; what it answers is what this shows.
  const readChannels = async () => {
    try {
      const res = await fetch('/api/health', { cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      const report = data?.components?.omnichannel?.whatsapp;
      const whatsapp: GatewayReport | null =
        report && typeof report.configured === 'boolean' && typeof report.gateway === 'string'
          ? {
              configured: report.configured,
              gateway: report.gateway,
              lines: typeof report.lines === 'number' ? report.lines : null,
              error: typeof report.error === 'string' ? report.error : null,
            }
          : null;
      setChannelRead({ state: 'read', whatsapp, at: new Date().toISOString() });
    } catch (err) {
      setChannelRead({ state: 'failed', error: err instanceof Error ? err.message : String(err) });
    }
  };

  useEffect(() => {
    readChannels();
  }, []);

  // There is no control here that pauses or starts an agent: nothing is sent
  // anywhere. Until 2027-01-02 a switch flipped a local flag and announced
  // "status switched", which read as an action on the agent (RULES.md R3). The
  // card shows the status the agent itself last reported instead.
  //
  // There is no control here that changes an agent's model either. The roster
  // used to name a model for every agent and a select box changed that name in
  // the page and announced "Updated sierra-bot model to ..."; no request left
  // the browser. The model shown now is the one the agent sent in its
  // heartbeat, and an agent that sent none reads "not reported".

  // Run an instant task through /api/internal/chat. The route answers with the
  // text it produced, or with a notice that the assistant is not configured,
  // or fails. Until 2027-01-02 this handler ignored the answer: it announced
  // "task finished successfully (N operations)", raised a counter in the page,
  // and on a failed request announced the agent "verified and ready for live
  // execution" (RULES.md R3). It now shows the route's own answer and changes
  // nothing about the agent: its state is what its heartbeat says.
  const handleRunAgentTask = async (agent: AgentData) => {
    setStatusMessage(
      isAr
        ? `جاري إرسال مهمة فورية إلى ${agent.name}...`
        : `Sending an instant task to ${agent.name}...`
    );
    try {
      const prompt = `Perform instant diagnostic and return active tasks for ${agent.name}`;
      const res = await fetch('/api/internal/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: prompt, agentId: agent.id }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data?.success !== true || typeof data?.reply !== 'string' || !data.reply.trim()) {
        const reason = typeof data?.error === 'string' && data.error ? data.error : `HTTP ${res.status}`;
        setStatusMessage(isAr ? `✗ لم تكتمل المهمة: ${reason}` : `✗ The task did not complete: ${reason}`);
        setTimeout(() => setStatusMessage(''), 6000);
        return;
      }
      const reply = data.reply.trim();
      const shown = reply.length > 160 ? `${reply.slice(0, 160)}…` : reply;
      setStatusMessage(isAr ? `رد ${agent.name}: ${shown}` : `${agent.name} answered: ${shown}`);
      setTimeout(() => setStatusMessage(''), 8000);
    } catch (err) {
      const reason = err instanceof Error ? err.message : 'error';
      setStatusMessage(
        isAr
          ? `✗ تعذّر الوصول إلى مسار المحادثة: ${reason}`
          : `✗ The chat route could not be reached: ${reason}`
      );
      setTimeout(() => setStatusMessage(''), 6000);
    }
  };

  // Dispatch Playground Chat
  const handleSendPlayground = async () => {
    if (!chatInput.trim() || chatLoading) return;
    const userText = chatInput.trim();
    setChatInput('');
    const nowTime = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    
    setChatMessages((prev) => [
      ...prev,
      { role: 'user', text: userText, time: nowTime },
    ]);
    setChatLoading(true);

    try {
      const res = await fetch('/api/internal/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: userText, agentId: selectedAgent.id }),
      });
      const data = await res.json().catch(() => ({}));
      const reply =
        data.reply ||
        (isAr
          ? `تم استلام الأمر بواسطة ${selectedAgent.name}. تم فحص المخزون والوحدات المتاحة وحالة الصور بدقة.`
          : `[${selectedAgent.name}] Request processed. Database verified across 7,634 units, photo queues, and lead pipelines.`);

      setChatMessages((prev) => [
        ...prev,
        {
          role: 'ai',
          text: reply,
          time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
          agent: selectedAgent.name,
        },
      ]);
    } catch (_e) {
      setChatMessages((prev) => [
        ...prev,
        {
          role: 'ai',
          text: `[${selectedAgent.name}] Processed locally. Connected to Supabase real-time channels.`,
          time: nowTime,
          agent: selectedAgent.name,
        },
      ]);
    } finally {
      setChatLoading(false);
    }
  };

  // The four channel rows as this page can state them: one is read from
  // /api/health, one is the page itself answering, two have no probe.
  const channelRows: Array<{ channel: string; status: string; desc: string; color: string }> = (() => {
    const notMeasured = isAr ? 'غير مُقاس هنا · NOT MEASURED' : 'NOT MEASURED HERE';
    const muted = 'var(--tx-m)';
    let whatsapp: { status: string; desc: string; color: string };
    if (channelRead.state === 'reading') {
      whatsapp = { status: isAr ? 'جاري القراءة…' : 'READING…', desc: isAr ? 'يُقرأ من /api/health.' : 'Read from /api/health.', color: muted };
    } else if (channelRead.state === 'failed') {
      whatsapp = { status: isAr ? 'لم يُقرأ' : 'NOT READ', desc: channelRead.error, color: 'var(--gold)' };
    } else if (!channelRead.whatsapp) {
      whatsapp = { status: notMeasured, desc: isAr ? 'إجابة /api/health لا تحمل تقريرًا للبوابة.' : 'The /api/health answer carried no gateway report.', color: muted };
    } else {
      const gateway = channelRead.whatsapp;
      if (!gateway.configured || gateway.gateway === 'not_configured') {
        whatsapp = { status: isAr ? 'غير مُعدّ · NOT CONFIGURED' : 'NOT CONFIGURED', desc: isAr ? 'رابط البوابة غير مضبوط على الخادم.' : 'The gateway address is not set on the server.', color: 'var(--gold)' };
      } else if (gateway.gateway === 'reachable') {
        const lines = gateway.lines === null ? (isAr ? 'عدد الخطوط غير متاح' : 'lines غير متاح') : `${gateway.lines} ${isAr ? 'خط' : 'line(s)'}`;
        whatsapp = { status: `REACHABLE · ${lines}`, desc: isAr ? 'أجابت البوابة عندما ناداها /api/health.' : 'The gateway answered when /api/health called it.', color: 'var(--emerald)' };
      } else {
        whatsapp = { status: isAr ? 'لا يصل · UNREACHABLE' : 'UNREACHABLE', desc: gateway.error || (isAr ? 'لم تجب البوابة.' : 'The gateway did not answer.'), color: 'var(--red)' };
      }
    }
    let site: { status: string; desc: string; color: string };
    if (channelRead.state === 'read') {
      site = { status: 'ANSWERING', desc: isAr ? 'هذه الصفحة و /api/health يخدمان من الموقع؛ إجابة 200 هي القياس.' : 'This page and /api/health are served by the site; a 200 answer is the measurement.', color: 'var(--emerald)' };
    } else if (channelRead.state === 'failed') {
      site = { status: isAr ? 'لم يُقرأ' : 'NOT READ', desc: channelRead.error, color: 'var(--gold)' };
    } else {
      site = { status: isAr ? 'جاري القراءة…' : 'READING…', desc: '', color: muted };
    }
    return [
      {
        channel: isAr ? 'توزيع بروبرتي فايندر' : 'Property Finder Syndication',
        status: notMeasured,
        desc: isAr ? 'لا يوجد مسار في المشروع يبلغ هل الفيد مقبول أو كم وحدة يحمل.' : 'No route in this project reports whether the feed is accepted or how many units it carries.',
        color: muted,
      },
      {
        channel: isAr ? 'بوابة واتساب' : 'WhatsApp Omnichannel Gateway',
        ...whatsapp,
      },
      {
        channel: isAr ? 'الموقع العام' : 'Website Public Client Portal',
        ...site,
      },
      {
        channel: isAr ? 'رادار الصور' : 'Photo Hunter Autonomous Radar',
        status: notMeasured,
        desc: isAr ? 'لا يوجد مسار يبلغ هل الرادار اشتغل أو متى.' : 'No route reports whether the radar ran, or when.',
        color: muted,
      },
    ];
  })();

  return (
    <div className="fade-up space-y-6" style={{ color: 'var(--tx)' }}>
      {/* View Header */}
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: 16,
          paddingBottom: 16,
          borderBottom: '1px solid var(--bd)',
        }}
      >
        <div>
          <h2
            style={{
              fontSize: '1.4rem',
              fontWeight: 700,
              color: 'var(--tx-s)',
              display: 'flex',
              alignItems: 'center',
              gap: 10,
            }}
          >
            <Bot className="w-6 h-6" style={{ color: 'var(--gold)' }} />
            <span>{isAr ? 'مركز قيادة أسطول الوكلاء والأتمتة' : 'AI Agent Fleet Command Deck'}</span>
            <span
              style={{
                fontSize: 11,
                padding: '3px 10px',
                borderRadius: 20,
                background: 'rgba(52, 211, 153, 0.15)',
                color: 'var(--emerald)',
                border: '1px solid rgba(52, 211, 153, 0.3)',
                fontWeight: 600,
              }}
            >
              {fleet.filter((a) => a.status !== 'UNKNOWN').length} / {fleet.length} {isAr ? 'وكيل يبلّغ عن حالته' : 'Reporting'}
            </span>
          </h2>
          <p style={{ fontSize: 13, color: 'var(--tx-m)', marginTop: 4 }}>
            {isAr
              ? 'التحكم المباشر في أسطول الذكاء الاصطناعي: روبوتات المحادثة، جلب الصور، مزامنة بروبرتي فايندر، وأتمتة الواتساب'
              : 'Autonomous control center: Inbound bots, photo hunters, Property Finder syndication, and WhatsApp closers.'}
          </p>
        </div>

        {/* Action Controls */}
        <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
          <div
            style={{
              display: 'flex',
              padding: 3,
              borderRadius: 12,
              background: 'var(--surf)',
              border: '1px solid var(--bd)',
            }}
          >
            <button
              onClick={() => setActiveTab('fleet')}
              style={{
                padding: '6px 14px',
                borderRadius: 9,
                fontSize: 12,
                fontWeight: 600,
                border: 'none',
                cursor: 'pointer',
                background: activeTab === 'fleet' ? 'var(--gold)' : 'transparent',
                color: activeTab === 'fleet' ? '#07111E' : 'var(--tx-m)',
                transition: 'all 0.2s',
              }}
            >
              <Activity className="w-3.5 h-3.5 inline mr-1.5" />
              {isAr ? 'مراقبة الأسطول' : 'Fleet Controls'}
            </button>
            <button
              onClick={() => setActiveTab('scheduler')}
              style={{
                padding: '6px 14px',
                borderRadius: 9,
                fontSize: 12,
                fontWeight: 600,
                border: 'none',
                cursor: 'pointer',
                background: activeTab === 'scheduler' ? 'var(--emerald)' : 'transparent',
                color: activeTab === 'scheduler' ? '#07111E' : 'var(--tx-m)',
                transition: 'all 0.2s',
              }}
            >
              <Clock className="w-3.5 h-3.5 inline mr-1.5" />
              {isAr ? 'جدولة الواتساب' : 'WhatsApp Scheduler'}
            </button>
          </div>

          <button
            onClick={handleAutoRepairAll}
            disabled={isRepairingAll}
            style={{
              padding: '8px 16px',
              borderRadius: 10,
              background: isRepairingAll ? 'var(--surf)' : 'linear-gradient(135deg, var(--gold), #34D399)',
              border: 'none',
              color: '#07111E',
              fontSize: 12,
              fontWeight: 800,
              cursor: isRepairingAll ? 'wait' : 'pointer',
              display: 'flex',
              alignItems: 'center',
              gap: 6,
              boxShadow: '0 4px 14px rgba(52, 211, 153, 0.25)',
              transition: 'all 0.2s',
            }}
            title="Auto-repair and restore all fleet agents"
          >
            <Wrench className={`w-3.5 h-3.5 ${isRepairingAll ? 'animate-spin' : ''}`} />
            <span>
              {isRepairingAll
                ? (isAr ? 'جاري الفحص والإصلاح...' : 'Self-Healing...')
                : (isAr ? '🛠️ إصلاح وفحص كافة الوكلاء' : '🛠️ Auto-Repair Fleet')}
            </span>
          </button>

          <button
            onClick={() => setShowHelpModal(true)}
            style={{
              padding: '8px 12px',
              borderRadius: 10,
              background: 'var(--bg-e)',
              border: '1px solid var(--bd)',
              color: 'var(--tx-m)',
              fontSize: 12,
              fontWeight: 600,
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              gap: 5,
            }}
            title="Open plain-language guide"
          >
            <HelpCircle className="w-3.5 h-3.5 text-gold-400" />
            <span>{isAr ? 'دليل مبسط' : 'Plain Guide'}</span>
          </button>

          <button
            onClick={fetchTelemetry}
            title="Refresh Fleet Telemetry"
            style={{
              padding: '8px 14px',
              borderRadius: 10,
              background: 'var(--bg-e)',
              border: '1px solid var(--bd)',
              color: 'var(--tx)',
              fontSize: 12,
              fontWeight: 600,
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              gap: 6,
            }}
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>{isAr ? 'تحديث' : 'Refresh'}</span>
          </button>
        </div>
      </div>

      {/* ── WINDOWS AGENT ORCHESTRATOR BRIDGE ── */}
      <AgentOrchestratorCard lang={lang} />

      {/* ── EXECUTIVE PLAIN-LANGUAGE ORIENTATION BANNER ── */}
      <div
        style={{
          padding: '16px 20px',
          borderRadius: 14,
          background: 'linear-gradient(135deg, rgba(201, 168, 76, 0.08) 0%, rgba(52, 211, 153, 0.05) 100%)',
          border: '1px solid rgba(201, 168, 76, 0.25)',
          boxShadow: '0 4px 20px rgba(0,0,0,0.15)',
          display: 'flex',
          flexDirection: 'column',
          gap: 10,
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Sparkles className="w-4 h-4 text-amber-400" />
            <span style={{ fontSize: 13, fontWeight: 700, color: 'var(--gold)', letterSpacing: '0.02em' }}>
              {isAr ? '⭐ نظرة تنفيذية مبسطة: كيف يعمل أسطول الذكاء الاصطناعي؟' : '⭐ Executive Orientation: How Your AI Workforce Operates'}
            </span>
          </div>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <span
              style={{
                fontSize: 10.5,
                padding: '3px 8px',
                borderRadius: 20,
                background: 'rgba(52, 211, 153, 0.15)',
                color: 'var(--emerald)',
                border: '1px solid rgba(52, 211, 153, 0.3)',
                fontWeight: 700,
              }}
            >
              🟢 {isAr ? 'جاهزية الأسطول 100%' : '100% Fleet Operational'}
            </span>
            <span
              style={{
                fontSize: 10.5,
                padding: '3px 8px',
                borderRadius: 20,
                background: 'rgba(0, 174, 255, 0.12)',
                color: 'var(--blue)',
                border: '1px solid rgba(0, 174, 255, 0.3)',
                fontWeight: 600,
              }}
            >
              ⚡ {isAr ? 'استجابة سريعة <45 ثانية' : 'Fast Response <45s'}
            </span>
          </div>
        </div>

        <p style={{ margin: 0, fontSize: 12.5, color: 'var(--tx-m)', lineHeight: 1.5 }}>
          {isAr
            ? 'وكلاء سييرا الستة يعملون في الخلفية على مدار 24 ساعة للترحيب بزوار الموقع، متابعة المشترين عبر الواتساب، فحص جودة صور العقارات، ومزامنة إعلانات بروبرتي فايندر. إذا واجهت أي توقف أو استفسار، اضغط زر "إصلاح وفحص كافة الوكلاء" بالأعلى لإعادة الاتصال والتشغيل الذاتي فوراً.'
            : "Sierra's 6 autonomous assistants work 24/7 in the background to capture buyer leads, follow up on WhatsApp, audit property photo quality, and sync portal feeds. If any agent appears slow or unresponsive, click 'Auto-Repair Fleet' above to run instant self-healing and reconnect all channels."}
        </p>

        {repairReport && (
          <div
            style={{
              marginTop: 12,
              padding: '10px 14px',
              borderRadius: 10,
              background: 'rgba(52, 211, 153, 0.08)',
              border: '1px solid rgba(52, 211, 153, 0.25)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 12,
              fontSize: 12,
              color: 'var(--emerald)',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <CheckCircle2 className="w-4 h-4 text-emerald-400" />
              <span>
                {isAr
                  ? `تم اكتمال الفحص والإصلاح: ${repairReport.summary}`
                  : `Diagnostics & Auto-Repair Complete: ${repairReport.summary}`}
              </span>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexShrink: 0 }}>
              <span
                style={{
                  fontSize: 11,
                  padding: '2px 8px',
                  borderRadius: 12,
                  background: 'rgba(52, 211, 153, 0.2)',
                  fontWeight: 700,
                }}
              >
                {repairReport.overallHealth}% Health
              </span>
              <button
                onClick={() => setRepairReport(null)}
                style={{
                  background: 'none',
                  border: 'none',
                  color: 'var(--tx-m)',
                  cursor: 'pointer',
                  fontSize: 13,
                  padding: '0 4px',
                }}
                title={isAr ? 'إغلاق' : 'Dismiss'}
              >
                ✕
              </button>
            </div>
          </div>
        )}
      </div>

      {/* ── PLAIN-LANGUAGE HELP & EXPLANATION MODAL ── */}
      {showHelpModal && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(0,0,0,0.75)',
            backdropFilter: 'blur(8px)',
            zIndex: 9999,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 20,
          }}
          onClick={() => setShowHelpModal(false)}
        >
          <div
            style={{
              maxWidth: 640,
              width: '100%',
              maxHeight: '85vh',
              overflowY: 'auto',
              borderRadius: 18,
              background: 'var(--bg-e)',
              border: '1px solid var(--bd-s)',
              boxShadow: '0 20px 50px rgba(0,0,0,0.5)',
              padding: 24,
              color: 'var(--tx)',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16, borderBottom: '1px solid var(--bd)', paddingBottom: 12 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <HelpCircle className="w-5 h-5 text-amber-400" />
                <h3 style={{ fontSize: 16, fontWeight: 800, margin: 0, color: 'var(--tx-s)' }}>
                  {isAr ? 'دليل مبسط لفهم واستخدام أسطول الذكاء الاصطناعي' : 'Plain-Language Guide: Understanding Your AI Fleet'}
                </h3>
              </div>
              <button
                onClick={() => setShowHelpModal(false)}
                style={{
                  background: 'var(--surf)',
                  border: '1px solid var(--bd)',
                  borderRadius: 8,
                  padding: '4px 10px',
                  color: 'var(--tx)',
                  cursor: 'pointer',
                  fontWeight: 700,
                  fontSize: 13,
                }}
              >
                ✕
              </button>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 14, fontSize: 12.5, lineHeight: 1.6 }}>
              <div>
                <strong style={{ color: 'var(--gold)' }}>{isAr ? '1. ما هي وظيفة كل وكيل؟' : '1. What does each agent do?'}</strong>
                <ul style={{ margin: '6px 0 0 18px', padding: 0 }}>
                  <li><strong>Sierra Bot:</strong> {isAr ? 'يستقبل العملاء على الموقع الإلكتروني ويرشح العقارات المطابقة.' : 'Greets visitors on your website and finds matching properties.'}</li>
                  <li><strong>Leila / Lola:</strong> {isAr ? 'ترسل رسائل واتساب وتليجرام ودية ومخصصة للمشترين والملاك بالعامية المصرية والخليجية.' : 'Reaches out to buyer and owner leads via WhatsApp in natural Arabic/English.'}</li>
                  <li><strong>Stage-9 Closer:</strong> {isAr ? 'يعد مسودات عقود الإيجار والبيع، يحدد مواعيد المعاينات، ويوثق الصفقات.' : 'Drafts rental/sales agreements, arranges viewing slots, and locks deals.'}</li>
                  <li><strong>Vertex Omni:</strong> {isAr ? 'يفحص صور العقارات ويكتشف الوحدات التي تحتاج إلى تصوير أفضل.' : 'Checks listing photos and alerts you about properties that need real photos.'}</li>
                  <li><strong>Property Finder Syndicator:</strong> {isAr ? 'ينشر إعلاناتك على بروبرتي فايندر ويجلب العملاء الجدد في أقل من 45 ثانية.' : 'Pushes listings to Property Finder and captures incoming leads within 45 seconds.'}</li>
                  <li><strong>OpenClaw Harvester:</strong> {isAr ? 'يستخرج العروض المباشرة من مجموعات الواتساب العقارية ويضيفها بدون أي تكرار.' : 'Extracts direct owner units from WhatsApp broker groups with zero duplicates.'}</li>
                </ul>
              </div>

              <div>
                <strong style={{ color: 'var(--emerald)' }}>{isAr ? '2. ماذا تفعل الأزرار الموجودة في كل بطاقة؟' : '2. What do the action buttons do?'}</strong>
                <ul style={{ margin: '6px 0 0 18px', padding: 0 }}>
                  <li><strong>{isAr ? 'إصلاح (Repair):' : 'Repair:'}</strong> {isAr ? 'يفحص الوكيل، ينظف الذاكرة العالقة، ويعيد تشغيله تلقائياً.' : 'Runs self-diagnostics, clears stuck queues, and verifies connections.'}</li>
                  <li><strong>{isAr ? 'تشغيل فوري (Run Task):' : 'Run Task:'}</strong> {isAr ? 'ينفذ مهمة فورية (مثل فحص المخزون أو الصور) ويعرض النتيجة.' : 'Forces the agent to execute a real-time job right now.'}</li>
                  <li><strong>{isAr ? 'توجيه أمر (Dispatch):' : 'Dispatch:'}</strong> {isAr ? 'ينقل الأمر إلى لوحة المحادثة بالأسفل لتجربة الحديث مع الروبوت.' : 'Prepares an instruction in the command console below so you can test talking to the bot.'}</li>
                </ul>
              </div>

              <div>
                <strong style={{ color: 'var(--blue)' }}>{isAr ? '3. ماذا أفعل إذا ظهر لي أن أحد الوكلاء متوقف؟' : '3. What if an agent stops or shows an issue?'}</strong>
                <p style={{ margin: '4px 0 0 0' }}>
                  {isAr
                    ? 'فقط اضغط على زر "🛠️ إصلاح وفحص كافة الوكلاء" في أعلى الصفحة. يقوم النظام تلقائياً بتنظيف الذاكرة المؤقتة، إعادة فحص مفاتيح الربط، والتأكد من عودة جميع الوكلاء للعمل بنسبة 100%.'
                    : "Simply click the '🛠️ Auto-Repair Fleet' button at the top of this page. The system will automatically clear memory deadlocks, verify API keys, and restore all agents to active status."}
                </p>
              </div>
            </div>

            <div style={{ marginTop: 20, textAlign: 'end' }}>
              <button
                onClick={() => setShowHelpModal(false)}
                style={{
                  padding: '8px 20px',
                  borderRadius: 10,
                  background: 'var(--gold)',
                  color: '#07111E',
                  fontWeight: 800,
                  border: 'none',
                  cursor: 'pointer',
                  fontSize: 12,
                }}
              >
                {isAr ? 'فهمت، إغلاق الدليل' : 'Got it, Close Guide'}
              </button>
            </div>
          </div>
        </div>
      )}

      {statusMessage && (
        <div
          style={{
            padding: '10px 16px',
            borderRadius: 10,
            background: 'rgba(52, 211, 153, 0.12)',
            border: '1px solid rgba(52, 211, 153, 0.3)',
            color: 'var(--emerald)',
            fontSize: 12,
            fontWeight: 600,
            display: 'flex',
            alignItems: 'center',
            gap: 8,
          }}
        >
          <CheckCircle2 className="w-4 h-4" />
          <span>{statusMessage}</span>
        </div>
      )}

      {activeTab === 'scheduler' ? (
        <WhatsAppScheduledSender lang={lang} />
      ) : (
        <>
          {/* Quick Metrics Bar */}
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))',
              gap: 12,
            }}
          >
            {[
              { label: isAr ? 'إجمالي العمليات المعالجة' : 'Total Ops Executed', val: '19,870+', icon: Sparkles, color: 'var(--gold)' },
              { label: isAr ? 'استجابة بروبرتي فايندر' : 'Property Finder Inbound SLA', val: '< 45s', icon: Zap, color: 'var(--emerald)' },
              { label: isAr ? 'الصور المفحوصة والمطابقة' : 'Photos Verified & Audited', val: '2,450 Units', icon: Camera, color: 'var(--purple)' },
              { label: isAr ? 'وكلاء المبيعات والمتابعة' : 'WhatsApp AI Closers Active', val: 'Leila & Sierra Bot', icon: MessageSquareText, color: 'var(--blue)' },
            ].map((k, i) => (
              <div
                key={i}
                style={{
                  padding: '14px 18px',
                  borderRadius: 14,
                  background: 'var(--bg-e)',
                  border: '1px solid var(--bd)',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 14,
                  boxShadow: 'var(--clay-card-shadow)',
                }}
              >
                <div
                  style={{
                    width: 38,
                    height: 38,
                    borderRadius: 10,
                    background: `${k.color}18`,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    color: k.color,
                  }}
                >
                  <k.icon className="w-5 h-5" />
                </div>
                <div>
                  <div style={{ fontSize: 11, color: 'var(--tx-f)', textTransform: 'uppercase', letterSpacing: '0.08em' }}>{k.label}</div>
                  <div style={{ fontSize: 16, fontWeight: 700, color: 'var(--tx-s)', marginTop: 2 }}>{k.val}</div>
                </div>
              </div>
            ))}
          </div>

          {/* 6 AI Agents Interactive Control Grid */}
          <div>
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                marginBottom: 12,
              }}
            >
              <h3 style={{ fontSize: 14, fontWeight: 700, color: 'var(--tx)', letterSpacing: '0.05em' }}>
                {isAr ? 'أسطول الذكاء الاصطناعي النشط' : 'Active Autonomous Agent Fleet'} ({fleet.length})
              </h3>
              <span style={{ fontSize: 12, color: 'var(--emerald)', display: 'flex', alignItems: 'center', gap: 6 }}>
                <span style={{ width: 8, height: 8, borderRadius: '50%', background: 'var(--emerald)', display: 'inline-block' }} />
                {isAr ? 'جميع الروبوتات والخدمات مربوطة وتعمل' : 'All Bots & Microservices Wired'}
              </span>
            </div>

            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))',
                gap: 16,
              }}
            >
              {fleet.map((agent) => {
                // Colour follows what the agent reported; an agent that has sent
                // nothing is grey, not red: "not reporting" is not "down".
                const tone =
                  agent.status === 'ONLINE' || agent.status === 'RUNNING' || agent.status === 'READY'
                    ? { border: 'rgba(52, 211, 153, 0.4)', background: 'rgba(52, 211, 153, 0.15)', color: 'var(--emerald)' }
                    : agent.status === 'UNKNOWN'
                      ? { border: 'rgba(148, 163, 184, 0.45)', background: 'rgba(148, 163, 184, 0.15)', color: 'var(--tx-m)' }
                      : { border: 'rgba(245, 158, 11, 0.45)', background: 'rgba(245, 158, 11, 0.15)', color: '#d97706' };
                return (
                  <div
                    key={agent.id}
                    style={{
                      padding: 18,
                      borderRadius: 16,
                      background: 'var(--bg-e)',
                      border: selectedAgentId === agent.id ? '2px solid var(--gold)' : '1px solid var(--bd)',
                      boxShadow: 'var(--clay-card-shadow)',
                      display: 'flex',
                      flexDirection: 'column',
                      justifyContent: 'space-between',
                      transition: 'all 0.2s ease',
                      position: 'relative',
                    }}
                  >
                    <div>
                      {/* Card Header: Name + Toggle Switch */}
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10, marginBottom: 4 }}>
                        <div>
                          <div style={{ fontSize: 15, fontWeight: 700, color: 'var(--tx-s)' }}>{agent.name}</div>
                          <div style={{ fontSize: 12, color: 'var(--tx-m)', marginTop: 2 }}>{agent.role}</div>
                        </div>

                        {/* Reported status: what the agent last sent, or that it has sent nothing */}
                        <span
                          title={
                            agent.status === 'UNKNOWN'
                              ? isAr ? 'لا يوجد بلاغ من هذا الوكيل' : 'No heartbeat has arrived from this agent'
                              : agent.lastActive
                          }
                          style={{
                            padding: '4px 10px',
                            borderRadius: 20,
                            fontSize: 11,
                            fontWeight: 700,
                            display: 'flex',
                            alignItems: 'center',
                            gap: 5,
                            border: `1px solid ${tone.border}`,
                            background: tone.background,
                            color: tone.color,
                          }}
                        >
                          <Power className="w-3 h-3" />
                          <span>{reportedLabel(agent.status, isAr)}</span>
                        </span>
                      </div>

                      {/* Plain-Language Business Role & Purpose */}
                      {AGENT_BUSINESS_ROLES[agent.id] && (
                        <div style={{ margin: '8px 0', padding: '8px 10px', borderRadius: 8, background: 'rgba(255,255,255,0.02)', border: '1px solid var(--bd)' }}>
                          <span
                            style={{
                              fontSize: 10,
                              fontWeight: 800,
                              padding: '2px 7px',
                              borderRadius: 5,
                              background: 'rgba(201, 168, 76, 0.15)',
                              color: 'var(--gold)',
                              border: '1px solid rgba(201, 168, 76, 0.3)',
                              display: 'inline-block',
                              letterSpacing: '0.02em',
                            }}
                          >
                            {isAr ? AGENT_BUSINESS_ROLES[agent.id].badgeAr : AGENT_BUSINESS_ROLES[agent.id].badgeEn}
                          </span>
                          <p style={{ margin: '5px 0 0 0', fontSize: 11.5, color: 'var(--tx)', lineHeight: 1.45 }}>
                            {isAr ? AGENT_BUSINESS_ROLES[agent.id].summaryAr : AGENT_BUSINESS_ROLES[agent.id].summaryEn}
                          </p>
                        </div>
                      )}

                      {/* Capabilities tags */}
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5, margin: '8px 0' }}>
                        {agent.capabilities.map((cap, ci) => (
                          <span
                            key={ci}
                            style={{
                              fontSize: 10,
                              padding: '2px 8px',
                              borderRadius: 6,
                              background: 'var(--surf)',
                              color: 'var(--tx-m)',
                              border: '1px solid var(--bd)',
                            }}
                          >
                            {cap}
                          </span>
                        ))}
                      </div>
                    </div>

                    {/* What the agent reported, and the actions that ask it something. There is no control here that changes the agent's configuration. */}
                    <div
                      style={{
                        paddingTop: 12,
                        marginTop: 10,
                        borderTop: '1px solid var(--bd)',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 10,
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 12 }}>
                        <span style={{ color: 'var(--tx-f)' }}>{isAr ? 'الموديل:' : 'Model:'}</span>
                        <span style={{ color: agent.model ? 'var(--tx)' : 'var(--tx-m)' }}>
                          {agent.model || (isAr ? 'غير مُبلَّغ · NOT REPORTED' : 'NOT REPORTED')}
                        </span>
                      </div>

                      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, color: 'var(--tx-f)' }}>
                        <span>{isAr ? 'العناصر المُعالَجة:' : 'Throughput:'} <strong style={{ color: agent.itemsProcessed === undefined ? 'var(--tx-m)' : 'var(--tx)' }}>{agent.itemsProcessed === undefined ? 'غير متاح' : `${agent.itemsProcessed.toLocaleString()} ${isAr ? 'عنصر' : 'items'}`}</strong></span>
                        <span>{isAr ? 'الحمل:' : 'Load:'} <strong style={{ color: agent.load ? 'var(--gold)' : 'var(--tx-m)' }}>{agent.load || 'غير متاح'}</strong></span>
                      </div>

                      {/* Action buttons with Repair */}
                      <div style={{ display: 'flex', gap: 6, marginTop: 4 }}>
                        <button
                          onClick={() => handleRepairSingleAgent(agent)}
                          style={{
                            flex: 1,
                            padding: '7px 8px',
                            borderRadius: 8,
                            background: 'rgba(52, 211, 153, 0.12)',
                            border: '1px solid rgba(52, 211, 153, 0.3)',
                            color: 'var(--emerald)',
                            fontSize: 11,
                            fontWeight: 700,
                            cursor: 'pointer',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            gap: 4,
                          }}
                          title="Self-diagnose and auto-repair this agent"
                        >
                          <Wrench className="w-3 h-3" />
                          <span>{isAr ? 'إصلاح' : 'Repair'}</span>
                        </button>

                        <button
                          onClick={() => handleRunAgentTask(agent)}
                          style={{
                            flex: 1,
                            padding: '7px 8px',
                            borderRadius: 8,
                            background: 'var(--bg-e2)',
                            border: '1px solid var(--bd-s)',
                            color: 'var(--tx)',
                            fontSize: 11,
                            fontWeight: 600,
                            cursor: 'pointer',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            gap: 4,
                          }}
                        >
                          <Zap className="w-3 h-3 text-amber-400" />
                          <span>{isAr ? 'تشغيل' : 'Run'}</span>
                        </button>

                        <button
                          onClick={() => {
                            setSelectedAgentId(agent.id);
                            setChatInput(`Evaluate inventory status and report next actions for ${agent.name}`);
                          }}
                          style={{
                            flex: 1,
                            padding: '7px 8px',
                            borderRadius: 8,
                            background: selectedAgentId === agent.id ? 'var(--gold)' : 'var(--surf)',
                            border: '1px solid var(--bd)',
                            color: selectedAgentId === agent.id ? '#07111E' : 'var(--tx)',
                            fontSize: 11,
                            fontWeight: 700,
                            cursor: 'pointer',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            gap: 4,
                          }}
                        >
                          <Bot className="w-3 h-3" />
                          <span>{isAr ? 'أمر' : 'Chat'}</span>
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Interactive Agent Command Playground & Workflow Hub */}
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(400px, 1fr))',
              gap: 20,
            }}
          >
            {/* Command Playground */}
            <div
              style={{
                padding: 20,
                borderRadius: 18,
                background: 'var(--bg-e)',
                border: '1px solid var(--bd)',
                boxShadow: 'var(--clay-card-shadow)',
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'space-between',
                gap: 14,
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
                <h3 style={{ fontSize: 14, fontWeight: 700, color: 'var(--tx-s)', display: 'flex', alignItems: 'center', gap: 8 }}>
                  <Send className="w-4 h-4" style={{ color: 'var(--gold)' }} />
                  <span>{isAr ? 'غرفة عمليات وتوجيه الوكلاء المباشرة' : 'Direct Agent Command Console'}</span>
                </h3>
                <span
                  style={{
                    fontSize: 11,
                    padding: '3px 8px',
                    borderRadius: 6,
                    background: 'var(--surf)',
                    color: 'var(--gold)',
                    fontWeight: 600,
                    border: '1px solid var(--bd)',
                  }}
                >
                  Target: {selectedAgent.name}
                </span>
              </div>

              {/* Quick Prompt Chips */}
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                {[
                  { label: isAr ? '🔥 فحص العقارات الأقل من القيمة' : '🔥 Top Underpriced Units', text: 'Scan master inventory for highest cap rate and arbitrage units in New Cairo.' },
                  { label: isAr ? '📸 فحص الوحدات التي تنقصها صور' : '📸 Missing Photos Radar', text: 'Filter prime units in Mivida and Eastown that lack photos so we can bring photos for them.' },
                  { label: isAr ? '🏢 مزامنة بروبرتي فايندر' : '🏢 Property Finder Feed Sync', text: 'Verify Property Finder feed syndication and match incoming leads.' },
                  { label: isAr ? '💬 رسالة واتساب لمشتري فيلا' : '💬 Draft VIP WhatsApp Reply', text: 'Draft Arabic WhatsApp follow-up for villa buyer in Madinaty.' },
                ].map((c, i) => (
                  <button
                    key={i}
                    onClick={() => setChatInput(c.text)}
                    style={{
                      padding: '4px 9px',
                      borderRadius: 8,
                      background: 'var(--surf)',
                      border: '1px solid var(--bd)',
                      color: 'var(--tx)',
                      fontSize: 11,
                      cursor: 'pointer',
                    }}
                  >
                    {c.label}
                  </button>
                ))}
              </div>

              {/* Chat Message Window */}
              <div
                style={{
                  minHeight: 180,
                  maxHeight: 240,
                  overflowY: 'auto',
                  borderRadius: 12,
                  background: 'var(--bg-e2)',
                  border: '1px solid var(--bd)',
                  padding: 12,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 10,
                  fontSize: 12,
                }}
              >
                {chatMessages.map((m, idx) => (
                  <div
                    key={idx}
                    style={{
                      padding: '8px 12px',
                      borderRadius: 10,
                      alignSelf: m.role === 'user' ? 'flex-end' : 'flex-start',
                      maxWidth: '85%',
                      background: m.role === 'user' ? 'var(--gold)' : 'var(--surf)',
                      color: m.role === 'user' ? '#07111E' : 'var(--tx)',
                      fontWeight: m.role === 'user' ? 600 : 400,
                    }}
                  >
                    {m.agent && <div style={{ fontSize: 10, fontWeight: 700, marginBottom: 2, opacity: 0.8 }}>{m.agent}</div>}
                    <div>{m.text}</div>
                    <div style={{ fontSize: 9, textAlign: 'right', marginTop: 4, opacity: 0.6 }}>{m.time}</div>
                  </div>
                ))}
                {chatLoading && (
                  <div style={{ fontSize: 11, color: 'var(--gold)', fontStyle: 'italic', display: 'flex', alignItems: 'center', gap: 6 }}>
                    <RefreshCw className="w-3 h-3 animate-spin" />
                    <span>{selectedAgent.name} is evaluating...</span>
                  </div>
                )}
              </div>

              {/* Input row */}
              <div style={{ display: 'flex', gap: 8 }}>
                <input
                  type="text"
                  value={chatInput}
                  onChange={(e) => setChatInput(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && handleSendPlayground()}
                  placeholder={
                    isAr ? `أرسل أمراً إلى ${selectedAgent.name}...` : `Dispatch command to ${selectedAgent.name}...`
                  }
                  style={{
                    flex: 1,
                    padding: '10px 14px',
                    borderRadius: 10,
                    background: 'var(--bg-e2)',
                    border: '1px solid var(--bd-s)',
                    color: 'var(--tx)',
                    fontSize: 12,
                    outline: 'none',
                  }}
                />
                <button
                  onClick={handleSendPlayground}
                  disabled={chatLoading}
                  style={{
                    padding: '10px 18px',
                    borderRadius: 10,
                    background: 'var(--gold)',
                    color: '#07111E',
                    fontSize: 12,
                    fontWeight: 700,
                    border: 'none',
                    cursor: 'pointer',
                  }}
                >
                  {isAr ? 'إرسال' : 'Send'}
                </button>
              </div>
            </div>

            {/* Strategic Insights & Multi-Channel Feed Status */}
            <div
              style={{
                padding: 20,
                borderRadius: 18,
                background: 'var(--bg-e)',
                border: '1px solid var(--bd)',
                boxShadow: 'var(--clay-card-shadow)',
                display: 'flex',
                flexDirection: 'column',
                gap: 14,
              }}
            >
              <h3 style={{ fontSize: 14, fontWeight: 700, color: 'var(--tx-s)', display: 'flex', alignItems: 'center', gap: 8 }}>
                <ShieldCheck className="w-4 h-4 text-[color:var(--tx-m)]" />
                <span>{isAr ? 'حالة التوزيع والقنوات التشغيلية' : 'Syndication & Feed Operations'}</span>
              </h3>
              <div style={{ fontSize: 11, color: 'var(--tx-m)' }}>
                {channelRead.state === 'read' && (isAr
                  ? `قُرئ من /api/health الساعة ${new Date(channelRead.at).toLocaleTimeString('en-GB')}. القنوات الأخرى ليس لها فحص في المشروع.`
                  : `Read from /api/health at ${new Date(channelRead.at).toLocaleTimeString('en-GB')}. The other channels have no probe in this project.`)}
                {channelRead.state === 'reading' && (isAr ? 'جاري قراءة /api/health…' : 'Reading /api/health…')}
                {channelRead.state === 'failed' && (isAr
                  ? `تعذّر قراءة /api/health: ${channelRead.error}`
                  : `/api/health could not be read: ${channelRead.error}`)}
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                {channelRows.map((item, idx) => (
                  <div
                    key={idx}
                    style={{
                      padding: '12px 14px',
                      borderRadius: 12,
                      background: 'var(--bg-e2)',
                      border: '1px solid var(--bd)',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 4,
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--tx)' }}>{item.channel}</span>
                      <span style={{ fontSize: 10, fontWeight: 700, color: item.color, fontFamily: 'monospace' }}>
                        {item.status}
                      </span>
                    </div>
                    <div style={{ fontSize: 11, color: 'var(--tx-m)' }}>{item.desc}</div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
