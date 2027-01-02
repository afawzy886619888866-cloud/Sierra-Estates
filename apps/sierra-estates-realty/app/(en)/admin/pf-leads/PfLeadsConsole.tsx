'use client';
/* cspell:disable */

/**
 * PROPERTY FINDER LEADS — /admin/pf-leads
 *
 * The CRM view the owner asked for at 11:32am on 2026-12-18: the leads that
 * arrive from Property Finder, and one screen that answers "who have we
 * contacted and who have we not" — with the not-contacted list first and
 * workable, because that list is the work.
 *
 * Three states, because the system really has three and calling them two would
 * be a lie:
 *   1. اتواصلنا  — a person recorded a contact (contacted_at is set);
 *   2. رسالة تلقائية بس — nobody recorded a contact, but the automatic PF
 *      greeting did go out on WhatsApp (evidence in whatsapp_queue);
 *   3. مفيش حاجة — nothing has gone out at all.
 *
 * Data: GET /api/admin/pf-leads (numbers from public.v_admin_pf_lead_numbers,
 * rows from public.v_admin_pf_leads, both migration 074).
 * Write: POST/DELETE /api/admin/pf-leads/:id/contact.
 *
 * When the contact record does not exist in the database yet, the API says so
 * (`tracking: 'not_recorded'`) and this page prints that sentence instead of a
 * confident zero.
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import '../itqane-console.css';
import './pf-leads.css';
import '../design/tokens.css';
import '../design/clay.css';
import { CONSOLE_NAV } from '../../../../components/admin/console-nav';
import { formatCairo } from '../../../../lib/tasks/cairo-time';

type Lang = 'ar' | 'en';
type Tab = 'waiting' | 'contacted' | 'all';
type Channel = 'whatsapp' | 'call' | 'meeting' | 'email' | 'other';

interface LeadDto {
  id: string;
  name: string;
  phone: string;
  email: string;
  status: string;
  stage: string;
  pfLeadId: string;
  summaryNotes: string;
  listingRef: string;
  interest: string;
  zone: string;
  compound: string;
  mode: string;
  leadType: string;
  budget: { min: number; max: number; currency: string } | null;
  assignedName: string;
  createdAt: string;
  contactedAt: string | null;
  contactedByName: string;
  contactChannel: string;
  contactNote: string;
  autoMessageAt: string | null;
  autoMessageCount: number;
  inboundMessageCount: number;
  lastOutboundMessageAt: string | null;
  isTest: boolean;
  unit: {
    title: string;
    compound: string;
    zone: string;
    price: number;
    currency: string;
    bedrooms: number;
    areaSqm: number;
  } | null;
}

interface Numbers {
  total: number;
  contacted: number | null;
  notContacted: number | null;
  autoOnly: number | null;
  untouched: number | null;
  replied: number | null;
  arrivedToday: number | null;
  arrived7d: number | null;
  unassigned: number | null;
  testRows: number | null;
  lastArrival: string | null;
  lastContactedAt: string | null;
  generatedAt: string | null;
}

interface Payload {
  ok: boolean;
  tracking: 'recorded' | 'not_recorded';
  numbers: Numbers;
  pending: LeadDto[];
  contacted: LeadDto[];
  truncated: boolean;
  me: { email: string; role: string };
}

/** A profile that can own a lead — /api/admin/team, filtered to people. */
interface TeamMember {
  id: string;
  name: string;
  email: string;
  role: string;
}

/** What the WhatsApp outbox reports about the gateway behind the sender. */
interface GatewayState {
  checked: boolean;
  up: boolean;
  detail: string;
}

const DICT = {
  ar: {
    brand: 'ليدز Property Finder',
    brandSub: 'سييرا إستيتس',
    tagline: 'ليدز Property Finder',
    taglineSub: 'مين كلّمناه ومين لسه مستني — والقايمة اللي محتاجة شغل الأول',
    navSwitch: 'الانتقال السريع',
    sideFoot: 'سييرا إستيتس · CRM',
    refresh: 'تحديث',
    loading: 'بيحمّل…',
    lastLoad: 'آخر تحديث',
    never: 'لسه',
    kpiTotal: 'إجمالي الليدز',
    kpiTotalHint: 'كل اللي وصل من Property Finder',
    kpiLast: 'آخر ليد وصل',
    kpiLastHint: 'أحدث ليد في القايمة',
    kpiContacted: 'اتواصلنا معاهم',
    kpiContactedHint: 'مسجّل إن حد كلّمهم',
    kpiWaiting: 'مستنيين تواصل',
    kpiWaitingHint: 'محدش سجّل إنه كلّمهم',
    kpiUnknown: 'مش متسجّل',
    tabWaiting: 'مستنيين تواصل',
    tabContacted: 'اتواصلنا معاهم',
    tabAll: 'الكل',
    search: 'بحث بالاسم أو الموبايل أو رقم الوحدة',
    noTrackingTitle: 'حالة التواصل مش متسجّلة في النظام لحد دلوقتي',
    noTrackingBody:
      'مفيش خانة كانت بتسجّل إن حد كلّم الليد، فالصفحة دي مش بتقول صفر ومش بتخترع أرقام. الليدز اللي تحت جاية من Property Finder فعلاً. أول ما تسجّل تواصل من هنا، التسجيل يبدأ والحساب يبقى حقيقي.',
    noTrackingSchema:
      'كمان الـmigration اللي بتضيف خانة التسجيل لسه ما اشتغلتش على قاعدة البيانات دي (supabase/migrations/20261218_074_pf_lead_contact_tracking.sql).',
    emptyWaiting: 'مفيش ليد مستني — كل الليدز اللي وصلت متسجل إن حد كلّمها.',
    emptyContacted: 'لسه محدش سجّل تواصل. اضغط «تم التواصل» على أي ليد عشان التسجيل يبدأ.',
    emptyAll: 'مفيش ليدز من Property Finder لسه.',
    emptyNoTracking: 'مفيش ليدز من Property Finder في القاعدة دي لسه.',
    unassigned: 'مش متعيّن',
    stateContacted: 'اتواصلنا',
    stateAuto: 'رسالة تلقائية بس',
    stateNothing: 'مفيش تواصل',
    stateUnknown: 'مش متسجّل',
    markContacted: 'تم التواصل',
    undo: 'تراجع',
    undoConfirm: 'تشيل تسجيل التواصل من الليد ده؟',
    channel: 'اتكلمتوا إزاي؟',
    chWhatsapp: 'واتساب',
    chCall: 'تليفون',
    chMeeting: 'لقاء',
    chEmail: 'إيميل',
    chOther: 'تاني',
    note: 'ملاحظة (اختياري)',
    notePlaceholder: 'مثال: عايز ٣ غرف في القاهرة الجديدة، ميزانية ٦ مليون',
    confirm: 'تسجيل التواصل',
    cancel: 'إلغاء',
    saving: 'بيسجّل…',
    saved: 'اتسجل إنك كلّمت الليد',
    undone: 'اتشال تسجيل التواصل',
    errSave: 'ماحصلش تسجيل — جرّب تاني',
    errLoad: 'مش قادر أقرا الليدز دلوقتي',
    replied: 'ردّ',
    autoSent: 'رسالة تلقائية اتبعتت',
    arrived: 'وصل',
    owner: 'المسؤول',
    phone: 'الموبايل',
    call: 'اتصال',
    whatsapp: 'واتساب',
    unitAsked: 'الوحدة اللي سأل عنها',
    noUnit: 'مفيش وحدة محددة',
    refOnly: 'رقم العرض على PF',
    truncated: 'بيبان أول',
    truncatedRest: '— في غيرهم في القاعدة',
    testRow: 'TEST',
    testNote: 'صفوف اختبار مش بتتحسب في الأرقام',
    budget: 'الميزانية',
    rent: 'إيجار',
    sale: 'بيع',
    sellerLead: 'مالك بيعرض',
    buyerLead: 'مشتري',
    noPhone: 'مفيش موبايل مسجّل',
    notesLabel: 'ملاحظات الليد',
    contactRecord: 'تسجيل التواصل',
    by: 'بواسطة',
    viewNote: 'مرتب: اللي محدش كلّمه الأول، والأحدث قبل الأقدم',
    pickLead: 'اختيار الليد',
    selectAll: 'حدد الظاهر',
    clearSel: 'مسح التحديد',
    selectedCount: 'محدد',
    assignLabel: 'إسناد إلى',
    assignBtn: 'أسند المحدد',
    assigning: 'بيسند…',
    assignedPrefix: 'تم إسناد',
    assignedTo: 'إلى',
    errAssign: 'ماحصلش الإسناد',
    bulkWhats: 'واتساب للمحدد',
    composeTitle: 'رسالة واتساب للمحدد',
    composeHint:
      'اكتب النص زي ما تحب يتبعت بالظبط. مفيش رسالة بتتبعت من غير موافقتك على النص ده، وبعدها موافقة تانية لكل رسالة في الأوت بوكس.',
    composePlaceholder: 'مثال: أهلاً، بخصوص الوحدة اللي حضرتك سألت عنها في…',
    approveLabel: 'أوافق على إرسال النص ده للمحددين',
    sendBtn: 'إرسال',
    sendingLabel: 'بيبعت…',
    closePanel: 'إغلاق',
    gatewayDown: 'الواتساب مش شغال دلوقتي — الإرسال مقفول لحد ما يرجع',
    gatewayUp: 'الواتساب شغال',
    recipients: 'المستلمين',
    queuedMsg: 'اتحطت في طابور الإرسال:',
    skippedNoPhoneMsg: 'من غير موبايل:',
    skippedOptOutMsg: 'مرفوضين (طلبوا عدم التواصل):',
    queuedToast: 'الرسالة في الطابور — محتاجة موافقة في الأوت بوكس قبل الإرسال',
    errSend: 'مابعتناش',
    openChat: 'افتح محادثة',
    reassignWarn: 'منهم عندهم مسؤول بالفعل — الإسناد هيغيّر المسؤول',
  },
  en: {
    brand: 'Property Finder leads',
    brandSub: 'Sierra Estates',
    tagline: 'Property Finder leads',
    taglineSub: 'Who we contacted, who is still waiting — the list that needs work first',
    navSwitch: 'Jump to',
    sideFoot: 'Sierra Estates · CRM',
    refresh: 'Refresh',
    loading: 'Loading…',
    lastLoad: 'Last load',
    never: 'never',
    kpiTotal: 'Total leads',
    kpiTotalHint: 'Everything Property Finder sent',
    kpiLast: 'Last lead in',
    kpiLastHint: 'Newest arrival',
    kpiContacted: 'Contacted',
    kpiContactedHint: 'Someone recorded a contact',
    kpiWaiting: 'Waiting',
    kpiWaitingHint: 'Nobody recorded a contact',
    kpiUnknown: 'not recorded',
    tabWaiting: 'Waiting',
    tabContacted: 'Contacted',
    tabAll: 'All',
    search: 'Search name, phone or listing reference',
    noTrackingTitle: 'Contact status is not recorded in this system yet',
    noTrackingBody:
      'Nothing has ever stored whether a person contacted the lead, so this page will not print a zero or invent numbers. The leads below are real Property Finder leads. From the first contact you record here, the count becomes real.',
    noTrackingSchema:
      'The migration that adds the record has not run on this database either (supabase/migrations/20261218_074_pf_lead_contact_tracking.sql).',
    emptyWaiting: 'Nobody is waiting — every lead that arrived has a recorded contact.',
    emptyContacted: 'No contact recorded yet. Press “Contacted” on any lead to start the record.',
    emptyAll: 'No Property Finder leads yet.',
    emptyNoTracking: 'No Property Finder leads in this database yet.',
    unassigned: 'Unassigned',
    stateContacted: 'Contacted',
    stateAuto: 'Auto message only',
    stateNothing: 'No contact',
    stateUnknown: 'Not recorded',
    markContacted: 'Contacted',
    undo: 'Undo',
    undoConfirm: 'Remove the contact record from this lead?',
    channel: 'How did you reach them?',
    chWhatsapp: 'WhatsApp',
    chCall: 'Call',
    chMeeting: 'Meeting',
    chEmail: 'Email',
    chOther: 'Other',
    note: 'Note (optional)',
    notePlaceholder: 'e.g. wants 3 bedrooms in New Cairo, budget 6M',
    confirm: 'Record contact',
    cancel: 'Cancel',
    saving: 'Saving…',
    saved: 'Contact recorded',
    undone: 'Contact record removed',
    errSave: 'Not saved — try again',
    errLoad: 'Cannot read the leads right now',
    replied: 'replied',
    autoSent: 'auto message sent',
    arrived: 'arrived',
    owner: 'Owner',
    phone: 'Phone',
    call: 'Call',
    whatsapp: 'WhatsApp',
    unitAsked: 'Property asked about',
    noUnit: 'No specific unit',
    refOnly: 'PF listing ref',
    truncated: 'Showing the first',
    truncatedRest: '— there are more in the database',
    testRow: 'TEST',
    testNote: 'test rows are never counted',
    budget: 'Budget',
    rent: 'rent',
    sale: 'sale',
    sellerLead: 'owner listing',
    buyerLead: 'buyer',
    noPhone: 'no phone on record',
    notesLabel: 'Lead notes',
    contactRecord: 'Contact record',
    by: 'by',
    viewNote: 'Ordered: never-contacted first, newest before oldest',
    pickLead: 'Select lead',
    selectAll: 'Select shown',
    clearSel: 'Clear selection',
    selectedCount: 'selected',
    assignLabel: 'Hand to',
    assignBtn: 'Assign selected',
    assigning: 'Assigning…',
    assignedPrefix: 'Assigned',
    assignedTo: 'to',
    errAssign: 'Not assigned',
    bulkWhats: 'WhatsApp the selected',
    composeTitle: 'WhatsApp message to the selected leads',
    composeHint:
      'Write the exact text you want sent. Nothing leaves without your approval of this text, and then a second approval per message in the outbox.',
    composePlaceholder: 'e.g. Hello, about the unit you asked about in…',
    approveLabel: 'I approve sending this exact text to the selected leads',
    sendBtn: 'Send',
    sendingLabel: 'Sending…',
    closePanel: 'Close',
    gatewayDown: 'WhatsApp is down right now — sending is locked until it is back',
    gatewayUp: 'WhatsApp is up',
    recipients: 'Recipients',
    queuedMsg: 'Queued:',
    skippedNoPhoneMsg: 'no phone:',
    skippedOptOutMsg: 'opted out:',
    queuedToast: 'Queued — each message still needs approval in the outbox before it sends',
    errSend: 'Not sent',
    openChat: 'Open chat',
    reassignWarn: 'of them already have an owner — assigning replaces it',
  },
} as const;

/**
 * The two dictionaries carry identical keys and different literal strings, so
 * the union of the two objects is not assignable to either one. Index it by the
 * key set instead and hold the values as plain strings, which is what both
 * dictionaries really are.
 */
type DictKey = keyof (typeof DICT)['ar'];
type Dict = Record<DictKey, string>;

const CHANNEL_LABEL: Record<Channel, keyof Dict> = {
  whatsapp: 'chWhatsapp',
  call: 'chCall',
  meeting: 'chMeeting',
  email: 'chEmail',
  other: 'chOther',
};

function digitsOnly(value: string): string {
  return (value || '').replace(/[^0-9]/g, '');
}

/** A wa.me link from any Egyptian spelling of the number. */
function whatsappLink(phone: string): string {
  let d = digitsOnly(phone);
  if (d.startsWith('00')) d = d.slice(2);
  if (d.startsWith('0')) d = `20${d.slice(1)}`;
  return `https://wa.me/${d}`;
}

function fmtNumber(value: number | null | undefined): string {
  if (value === null || value === undefined) return '—';
  return new Intl.NumberFormat('en-US').format(value);
}

function money(value: number, currency: string): string {
  if (!Number.isFinite(value) || value <= 0) return '—';
  return `${new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 }).format(value)} ${currency}`;
}

/** "من ٣ ساعات" with the plural the number actually takes. */
function agoLabel(iso: string | null, lang: Lang): string {
  if (!iso) return '';
  const then = Date.parse(iso);
  if (!Number.isFinite(then)) return '';
  const ar = lang === 'ar';
  const minutes = Math.max(0, Math.round((Date.now() - then) / 60000));
  if (minutes < 1) return ar ? 'دلوقتي' : 'just now';
  const plural = (n: number, one: string, two: string, few: string, many: string) =>
    n === 1 ? one : n === 2 ? two : n <= 10 ? `${n} ${few}` : `${n} ${many}`;
  if (minutes < 60) {
    return ar ? `من ${plural(minutes, 'دقيقة', 'دقيقتين', 'دقائق', 'دقيقة')}` : `${minutes}m ago`;
  }
  const hours = Math.round(minutes / 60);
  if (hours < 24) {
    return ar ? `من ${plural(hours, 'ساعة', 'ساعتين', 'ساعات', 'ساعة')}` : `${hours}h ago`;
  }
  const days = Math.round(hours / 24);
  if (days < 7) {
    return ar ? `من ${plural(days, 'يوم', 'يومين', 'أيام', 'يوم')}` : `${days}d ago`;
  }
  return formatCairo(new Date(iso), lang, false);
}

export default function PfLeadsConsole() {
  const [lang, setLang] = useState<Lang>('en');
  const [theme, setTheme] = useState<'dark' | 'light'>('dark');

  useEffect(() => {
    const storedTheme = window.localStorage.getItem('admin_theme');
    const nextTheme = storedTheme === 'light' ? 'light' : 'dark';
    setTheme(nextTheme);
    document.documentElement.setAttribute('data-theme', nextTheme);
    document.documentElement.setAttribute('data-clay', 'on');

    const storedLang = window.localStorage.getItem('admin_lang');
    if (storedLang === 'en' || storedLang === 'ar') setLang(storedLang);
  }, []);

  const switchTheme = () => {
    const next = theme === 'dark' ? 'light' : 'dark';
    setTheme(next);
    window.localStorage.setItem('admin_theme', next);
    document.documentElement.setAttribute('data-theme', next);
    document.documentElement.setAttribute('data-clay', 'on');
  };

  const t: Dict = DICT[lang];
  const isAr = lang === 'ar';

  const [data, setData] = useState<Payload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [lastLoad, setLastLoad] = useState('');
  const [tab, setTab] = useState<Tab>('waiting');
  const [query, setQuery] = useState('');
  // Owner requirement 2026-12-18: "screens must not feel crowded". The book is
  // 858 leads; the list used to render every one of them in a single scroll.
  // Fifty at a time, with the real total on the pager underneath.
  const [page, setPage] = useState(0);
  const [openId, setOpenId] = useState<string | null>(null);
  const [channel, setChannel] = useState<Channel>('whatsapp');
  const [note, setNote] = useState('');
  const [savingId, setSavingId] = useState<string | null>(null);
  const [toast, setToast] = useState<{ message: string; kind: 'ok' | 'bad' } | null>(null);

  // ── selection: hand leads to a person, or message a group ──────────────
  const [selected, setSelected] = useState<string[]>([]);
  const [team, setTeam] = useState<TeamMember[]>([]);
  const [assignTo, setAssignTo] = useState('');
  const [assigning, setAssigning] = useState(false);
  const [composeOpen, setComposeOpen] = useState(false);
  const [composeText, setComposeText] = useState('');
  const [composeApproved, setComposeApproved] = useState(false);
  const [sending, setSending] = useState(false);
  const [sendResult, setSendResult] = useState<string | null>(null);
  const [gateway, setGateway] = useState<GatewayState>({ checked: false, up: false, detail: '' });

  const showToast = useCallback((message: string, kind: 'ok' | 'bad' = 'ok') => {
    setToast({ message, kind });
    window.setTimeout(() => setToast(null), 3200);
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/admin/pf-leads', { cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const payload = (await res.json()) as Payload;
      setData(payload);
      setLastLoad(new Date().toLocaleTimeString(isAr ? 'ar-EG-u-nu-latn' : 'en-GB', { hour: '2-digit', minute: '2-digit' }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'error');
    } finally {
      setLoading(false);
    }
  }, [isAr]);

  useEffect(() => {
    void load();
  }, [load]);

  const recordContact = useCallback(
    async (lead: LeadDto) => {
      setSavingId(lead.id);
      try {
        const res = await fetch(`/api/admin/pf-leads/${encodeURIComponent(lead.id)}/contact`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ channel, note: note.trim() || null }),
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        showToast(t.saved, 'ok');
        setOpenId(null);
        setNote('');
        setChannel('whatsapp');
        await load();
      } catch {
        showToast(t.errSave, 'bad');
      } finally {
        setSavingId(null);
      }
    },
    [channel, load, note, showToast, t.errSave, t.saved],
  );

  const clearContact = useCallback(
    async (lead: LeadDto) => {
      if (!window.confirm(t.undoConfirm)) return;
      setSavingId(lead.id);
      try {
        const res = await fetch(`/api/admin/pf-leads/${encodeURIComponent(lead.id)}/contact`, { method: 'DELETE' });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        showToast(t.undone, 'ok');
        await load();
      } catch {
        showToast(t.errSave, 'bad');
      } finally {
        setSavingId(null);
      }
    },
    [load, showToast, t.errSave, t.undone, t.undoConfirm],
  );

  /** Staff who can own a lead. Bots are profiles too, so they are filtered out
   *  here rather than in the API: a lead is owned by a person. */
  const loadTeam = useCallback(async () => {
    try {
      const res = await fetch('/api/admin/team', { cache: 'no-store' });
      if (!res.ok) return;
      const payload = (await res.json()) as { team?: TeamMember[] };
      const people = (payload.team ?? []).filter(
        (member) =>
          ['admin', 'agent', 'broker'].includes(String(member.role ?? '').toLowerCase()) &&
          !/bot|ai bots/i.test(String(member.name ?? '')),
      );
      setTeam(people);
      // Default to the person reading the page — the owner's own profile.
      setAssignTo((current) => {
        if (current) return current;
        // Wait for the session identity before choosing a default. On the first
        // pass `data` is still null, and falling back to people[0] pre-filled the
        // bar with whichever colleague sorts first — one click from handing 300
        // leads to the wrong person. It defaulted to Layla Mansour in production.
        if (!data?.me?.email) return '';
        const mine = people.find((member) => member.email === data.me.email);
        return mine?.id ?? '';
      });
    } catch {
      /* the assignment control simply stays empty */
    }
  }, [data?.me?.email]);

  useEffect(() => {
    void loadTeam();
  }, [loadTeam]);

  /** The gateway behind the WhatsApp sender. Read once when the composer opens:
   *  a send is refused while it is down, so the panel must say so before he
   *  types, not after he presses send. */
  const loadGateway = useCallback(async () => {
    setGateway({ checked: false, up: false, detail: '' });
    try {
      const res = await fetch('/api/admin/whatsapp/outbox?limit=1', { cache: 'no-store' });
      const payload = (await res.json()) as {
        gateway?: { reachable?: boolean; error?: string; activeSessions?: number; totalSessions?: number };
      };
      const g = payload.gateway ?? {};
      const up = g.reachable === true;
      setGateway({
        checked: true,
        up,
        detail: up
          ? `${g.activeSessions ?? 0}/${g.totalSessions ?? 0}`
          : String(g.error ?? 'unreachable'),
      });
    } catch {
      setGateway({ checked: true, up: false, detail: 'unreachable' });
    }
  }, []);

  const tracking = data?.tracking ?? 'recorded';
  const numbers = data?.numbers;

  const matches = useCallback(
    (lead: LeadDto) => {
      const q = query.trim().toLowerCase();
      if (!q) return true;
      return (
        lead.name.toLowerCase().includes(q) ||
        digitsOnly(lead.phone).includes(digitsOnly(q)) ||
        lead.listingRef.toLowerCase().includes(q) ||
        (lead.unit?.title ?? '').toLowerCase().includes(q) ||
        lead.compound.toLowerCase().includes(q) ||
        lead.zone.toLowerCase().includes(q)
      );
    },
    [query],
  );

  const rows = useMemo(() => {
    if (!data) return [];
    if (tab === 'waiting') return data.pending.filter(matches);
    if (tab === 'contacted') return data.contacted.filter(matches);
    return [...data.pending, ...data.contacted]
      .filter(matches)
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  }, [data, matches, tab]);

  const PAGE_SIZE = 50;
  const pageCount = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const currentPage = Math.min(page, pageCount - 1);
  const pageRows = rows.slice(currentPage * PAGE_SIZE, currentPage * PAGE_SIZE + PAGE_SIZE);

  useEffect(() => {
    setPage(0);
  }, [query, tab]);

  const waitingCount = numbers?.notContacted ?? null;
  const contactedCount = numbers?.contacted ?? null;

  const navItems = useMemo(() => CONSOLE_NAV.filter((item) => item.href !== '/admin/pf-leads'), []);

  // ── selection actions ────────────────────────────────────────────────────
  const toggleSelected = useCallback((id: string) => {
    setSelected((prev) => (prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]));
  }, []);

  const selectAllVisible = useCallback(() => {
    setSelected(rows.map((row) => row.id));
  }, [rows]);

  const clearSelection = useCallback(() => {
    setSelected([]);
    setComposeOpen(false);
    setComposeApproved(false);
    setSendResult(null);
  }, []);

  /** Hand the selected leads to a person — one statement server-side. */
  const assignSelected = useCallback(async () => {
    if (!assignTo || selected.length === 0) return;
    setAssigning(true);
    try {
      const res = await fetch('/api/admin/pf-leads/bulk', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'assign', ids: selected, assignedTo: assignTo }),
      });
      const payload = (await res.json().catch(() => ({}))) as { updated?: number; error?: string };
      if (!res.ok) throw new Error(payload.error || `HTTP ${res.status}`);
      const name = team.find((member) => member.id === assignTo)?.name ?? '';
      showToast(`${t.assignedPrefix} ${payload.updated ?? selected.length} ${t.assignedTo} ${name}`, 'ok');
      setSelected([]);
      await load();
    } catch (err) {
      showToast(`${t.errAssign} (${err instanceof Error ? err.message : 'error'})`, 'bad');
    } finally {
      setAssigning(false);
    }
  }, [assignTo, load, selected, showToast, t.assignedPrefix, t.assignedTo, t.errAssign, team]);

  /** Selected leads that already carry a name. Assigning replaces the owner,
   *  so the bar says how many before he presses it. */
  const reassignCount = useMemo(
    () => rows.filter((row) => selected.includes(row.id) && row.assignedName).length,
    [rows, selected],
  );

  const openCompose = useCallback(() => {
    setComposeOpen(true);
    setComposeApproved(false);
    setSendResult(null);
    void loadGateway();
  }, [loadGateway]);

  /**
   * Queue one message for the selected leads.
   *
   * Three things must all hold before this call happens, and all three are in
   * the UI on purpose: a written message, his explicit approval of that exact
   * text, and a reachable gateway. The drain then requires a per-message
   * approval in the outbox before anything leaves, so this queues — it does
   * not send.
   */
  const sendBulkMessage = useCallback(async () => {
    const message = composeText.trim();
    if (!message || !composeApproved || !gateway.up || selected.length === 0) return;
    setSending(true);
    setSendResult(null);
    try {
      const res = await fetch('/api/admin/whatsapp/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ leadIds: selected, customMessage: message }),
      });
      const payload = (await res.json().catch(() => ({}))) as {
        totalDispatched?: number;
        dispatched?: number;
        skippedNoPhone?: number;
        skippedOptOut?: number;
        error?: string;
      };
      if (!res.ok) throw new Error(payload.error || `HTTP ${res.status}`);
      const queued = payload.totalDispatched ?? payload.dispatched ?? 0;
      const bits = [`${t.queuedMsg} ${queued}`];
      if (payload.skippedNoPhone) bits.push(`${t.skippedNoPhoneMsg} ${payload.skippedNoPhone}`);
      if (payload.skippedOptOut) bits.push(`${t.skippedOptOutMsg} ${payload.skippedOptOut}`);
      setSendResult(bits.join(' · '));
      setComposeApproved(false);
      showToast(t.queuedToast, 'ok');
    } catch (err) {
      showToast(`${t.errSend} (${err instanceof Error ? err.message : 'error'})`, 'bad');
    } finally {
      setSending(false);
    }
  }, [composeApproved, composeText, gateway.up, selected, showToast, t.errSend, t.queuedMsg, t.queuedToast, t.skippedNoPhoneMsg, t.skippedOptOutMsg]);

  const stateOf = (lead: LeadDto): { key: 'contacted' | 'auto' | 'nothing' | 'unknown'; label: string } => {
    if (lead.contactedAt) return { key: 'contacted', label: t.stateContacted };
    if (tracking === 'not_recorded') return { key: 'unknown', label: t.stateUnknown };
    if (lead.autoMessageAt) return { key: 'auto', label: t.stateAuto };
    return { key: 'nothing', label: t.stateNothing };
  };

  const unitLabel = (lead: LeadDto): string => {
    if (lead.unit) {
      const bits = [lead.unit.title || lead.unit.compound, lead.unit.zone].filter(Boolean).join(' · ');
      const size = lead.unit.areaSqm ? `${lead.unit.areaSqm} م²` : '';
      const beds = lead.unit.bedrooms ? `${lead.unit.bedrooms} غرف` : '';
      return [bits, [beds, size].filter(Boolean).join(' / '), money(lead.unit.price, lead.unit.currency)]
        .filter(Boolean)
        .join(' — ');
    }
    if (lead.compound || lead.zone) return [lead.compound, lead.zone].filter(Boolean).join(' · ');
    if (lead.interest) return lead.interest;
    if (lead.listingRef) return `${t.refOnly}: ${lead.listingRef}`;
    return t.noUnit;
  };

  const kpis = [
    { label: t.kpiTotal, value: fmtNumber(numbers?.total ?? null), hint: t.kpiTotalHint, tone: 'is-neutral' },
    {
      label: t.kpiLast,
      value: numbers?.lastArrival ? agoLabel(numbers.lastArrival, lang) : '—',
      hint: numbers?.lastArrival ? formatCairo(new Date(numbers.lastArrival), lang) : t.kpiLastHint,
      tone: 'is-neutral',
    },
    {
      label: t.kpiContacted,
      value: fmtNumber(contactedCount),
      hint:
        contactedCount === null
          ? t.kpiUnknown
          : numbers?.lastContactedAt
            ? `${t.lastLoad}: ${agoLabel(numbers.lastContactedAt, lang)}`
            : t.kpiContactedHint,
      tone: 'is-ok',
    },
    {
      label: t.kpiWaiting,
      value: fmtNumber(waitingCount),
      hint:
        waitingCount === null
          ? t.kpiUnknown
          : numbers?.autoOnly
            ? `${t.kpiWaitingHint} · ${fmtNumber(numbers.autoOnly)} ${t.stateAuto}`
            : t.kpiWaitingHint,
      tone: 'is-warn',
    },
  ];

  return (
    <div className="iq-root pf-root" dir={isAr ? 'rtl' : 'ltr'}>
      <div className="iq-shell">
        <aside className="iq-sidebar">
          <div className="iq-brand">
            <div className="iq-brand-logo">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/assets/brand/sierra-mark-128.png" alt="Sierra Estates" />
            </div>
            <div>
              <div className="iq-brand-name">{t.brand}</div>
              <div className="iq-brand-sub">SIERRA ESTATES · {t.brandSub}</div>
            </div>
          </div>

          <nav className="iq-nav">
            <div className="iq-nav-label">{t.navSwitch}</div>
            {navItems.map((item) => (
              <button
                key={item.href}
                type="button"
                className="iq-nav-item"
                onClick={() => {
                  window.location.href = item.href;
                }}
              >
                <span className="iq-nav-ic">{item.emoji}</span>
                <span>{item.labels[lang]}</span>
              </button>
            ))}
          </nav>

          <div className="iq-side-foot">
            <div className="iq-side-cap">{t.sideFoot}</div>
            {data?.me?.email ? <div className="iq-side-cap pf-me">{data.me.email}</div> : null}
          </div>
        </aside>

        <div className="iq-main">
          <header className="iq-header">
            <div className="iq-header-title">
              <h1>{t.tagline}</h1>
              <p>{t.taglineSub}</p>
            </div>

            <button type="button" className="iq-btn iq-btn-ghost iq-btn-sm" onClick={() => void load()}>
              ↻ {loading ? t.loading : t.refresh}
            </button>

            <div className="iq-langs">
              <span className="iq-chip">
                {t.lastLoad}: {lastLoad || t.never}
              </span>
              <button
                type="button"
                className="iq-lang-btn"
                onClick={switchTheme}
                title={isAr ? 'تبديل المظهر' : 'Switch theme'}
                aria-label={isAr ? 'تبديل المظهر' : 'Switch theme'}
              >
                {theme === 'dark' ? (
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                    <circle cx="12" cy="12" r="4.2" fill="currentColor" />
                    <g stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
                      <path d="M12 2.6v2.4M12 19v2.4M2.6 12H5M19 12h2.4M5.3 5.3l1.7 1.7M17 17l1.7 1.7M18.7 5.3L17 7M7 17l-1.7 1.7" />
                    </g>
                  </svg>
                ) : (
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                    <path d="M20 14.2A8.2 8.2 0 0 1 9.8 4a8.4 8.4 0 1 0 10.2 10.2Z" fill="currentColor" />
                  </svg>
                )}
              </button>
              <button
                type="button"
                className={`iq-lang-btn ${isAr ? 'is-active' : ''}`}
                onClick={() => {
                  const next: Lang = isAr ? 'en' : 'ar';
                  setLang(next);
                  window.localStorage.setItem('admin_lang', next);
                }}
              >
                {isAr ? 'EN' : 'ع'}
              </button>
            </div>
          </header>

          <div className="iq-content">
            {error && (
              <div className="pf-banner is-bad" role="alert">
                {t.errLoad} ({error})
              </div>
            )}

            {tracking === 'not_recorded' && (
              <div className="pf-banner is-warn" role="status">
                <strong>{t.noTrackingTitle}</strong>
                <p>{t.noTrackingBody}</p>
                <p className="pf-banner-sub">{t.noTrackingSchema}</p>
              </div>
            )}

            <section className="iq-row r-4">
              {kpis.map((kpi) => (
                <div className={`iq-statcard ${kpi.tone}`} key={kpi.label}>
                  <div className="iq-stat-label">{kpi.label}</div>
                  <div className="iq-stat-value">{kpi.value}</div>
                  <div className="pf-kpi-hint">{kpi.hint}</div>
                </div>
              ))}
            </section>

            <section className="iq-panel">
              <div className="iq-panel-inner">
                <div className="iq-panel-hd">
                  <span className="iq-panel-ic">🎯</span>
                  <span className="iq-panel-title">{t.tagline}</span>
                  <span className="iq-panel-meta">{t.viewNote}</span>
                </div>

                <div className="iq-panel-bd">
                  <div className="pf-toolbar">
                    <div className="pf-tabs" role="tablist">
                      {(
                        [
                          ['waiting', t.tabWaiting, waitingCount],
                          ['contacted', t.tabContacted, contactedCount],
                          ['all', t.tabAll, numbers?.total ?? null],
                        ] as const
                      ).map(([key, label, count]) => (
                        <button
                          key={key}
                          type="button"
                          role="tab"
                          aria-selected={tab === key}
                          className={`iq-btn iq-btn-sm ${tab === key ? 'iq-btn-gold' : 'iq-btn-ghost'}`}
                          onClick={() => setTab(key)}
                        >
                          {label}
                          <span className="iq-chip pf-tab-count">{fmtNumber(count)}</span>
                        </button>
                      ))}
                    </div>
                    <input
                      className="iq-input pf-search"
                      value={query}
                      onChange={(event) => setQuery(event.target.value)}
                      placeholder={t.search}
                      aria-label={t.search}
                    />
                  </div>

                  {/* Selection bar — the whole point of it is that 858 unowned
                      leads are useless until someone's name is on them. */}
                  <div className="pf-selbar">
                    <label className="pf-selall">
                      <input
                        type="checkbox"
                        checked={rows.length > 0 && selected.length === rows.length}
                        onChange={() => (selected.length === rows.length ? clearSelection() : selectAllVisible())}
                        aria-label={t.selectAll}
                      />
                      <span>{t.selectAll}</span>
                    </label>
                    <span className="pf-selcount">
                      {selected.length} {t.selectedCount}
                    </span>
                    {selected.length > 0 && (
                      <button type="button" className="iq-btn iq-btn-ghost iq-btn-sm" onClick={clearSelection}>
                        {t.clearSel}
                      </button>
                    )}
                    <div className="pf-selactions">
                      <select
                        className="iq-input pf-assignsel"
                        value={assignTo}
                        onChange={(event) => setAssignTo(event.target.value)}
                        aria-label={t.assignLabel}
                        disabled={assigning}
                      >
                        {team.length === 0 && <option value="">—</option>}
                        {team.map((member) => (
                          <option key={member.id} value={member.id}>
                            {member.name}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        className="iq-btn iq-btn-gold iq-btn-sm"
                        disabled={!assignTo || selected.length === 0 || assigning}
                        onClick={() => void assignSelected()}
                        title={reassignCount > 0 ? `${reassignCount} ${t.reassignWarn}` : undefined}
                      >
                        {assigning ? t.assigning : `${t.assignBtn} (${selected.length})`}
                      </button>
                      {reassignCount > 0 && (
                        <span className="pf-reassign">
                          {reassignCount} {t.reassignWarn}
                        </span>
                      )}
                      <button
                        type="button"
                        className="iq-btn iq-btn-ghost iq-btn-sm"
                        disabled={selected.length === 0}
                        onClick={openCompose}
                      >
                        {t.bulkWhats}
                      </button>
                      {selected.length === 1 &&
                        (() => {
                          const only = rows.find((row) => row.id === selected[0]);
                          if (!only?.phone) return null;
                          return (
                            <a
                              className="iq-btn iq-btn-ghost iq-btn-sm"
                              href={whatsappLink(only.phone)}
                              target="_blank"
                              rel="noreferrer noopener"
                            >
                              {t.openChat}
                            </a>
                          );
                        })()}
                    </div>
                  </div>

                  {composeOpen && (
                    <div className="pf-compose">
                      <div className="pf-compose-hd">
                        <strong>{t.composeTitle}</strong>
                        <span className="iq-chip">
                          {selected.length} {t.recipients}
                        </span>
                        <span className={`pf-gw ${gateway.up ? 'is-up' : 'is-down'}`}>
                          {!gateway.checked
                            ? t.loading
                            : gateway.up
                              ? `${t.gatewayUp} · ${gateway.detail}`
                              : `${t.gatewayDown} (${gateway.detail})`}
                        </span>
                      </div>
                      <p className="pf-compose-hint">{t.composeHint}</p>
                      <textarea
                        className="iq-input pf-compose-text"
                        rows={4}
                        value={composeText}
                        onChange={(event) => {
                          setComposeText(event.target.value);
                          setComposeApproved(false);
                          setSendResult(null);
                        }}
                        placeholder={t.composePlaceholder}
                        maxLength={900}
                      />
                      <label className="pf-compose-approve">
                        <input
                          type="checkbox"
                          checked={composeApproved}
                          onChange={(event) => setComposeApproved(event.target.checked)}
                          disabled={!gateway.up || !composeText.trim()}
                        />
                        <span>{t.approveLabel}</span>
                      </label>
                      <div className="pf-compose-actions">
                        <button
                          type="button"
                          className="iq-btn iq-btn-green iq-btn-sm"
                          disabled={!gateway.up || !composeApproved || !composeText.trim() || sending}
                          onClick={() => void sendBulkMessage()}
                        >
                          {sending ? t.sendingLabel : t.sendBtn}
                        </button>
                        <button
                          type="button"
                          className="iq-btn iq-btn-ghost iq-btn-sm"
                          onClick={() => {
                            setComposeOpen(false);
                            setSendResult(null);
                          }}
                        >
                          {t.closePanel}
                        </button>
                        {sendResult && <span className="pf-compose-result">{sendResult}</span>}
                      </div>
                    </div>
                  )}

                  {loading && !data ? (
                    <div className="pf-empty">{t.loading}</div>
                  ) : rows.length === 0 ? (
                    <div className="pf-empty">
                      {tracking === 'not_recorded'
                        ? t.emptyNoTracking
                        : tab === 'waiting'
                          ? t.emptyWaiting
                          : tab === 'contacted'
                            ? t.emptyContacted
                            : t.emptyAll}
                    </div>
                  ) : (
                    <div className="pf-list">
                      {pageRows.map((lead) => {
                        const state = stateOf(lead);
                        const isOpen = openId === lead.id;
                        return (
                          <article className={`pf-lead ${lead.isTest ? 'is-test' : ''}`} key={lead.id}>
                            <div className="pf-lead-hd">
                              <span className="pf-pick">
                                <input
                                  type="checkbox"
                                  className="pf-pick-box"
                                  checked={selected.includes(lead.id)}
                                  onChange={() => toggleSelected(lead.id)}
                                  aria-label={`${t.pickLead}: ${lead.name}`}
                                />
                                <span className={`pf-dot is-${state.key}`} aria-hidden="true" />
                              </span>
                              <div className="pf-lead-id">
                                <div className="pf-lead-name">
                                  <strong>{lead.name}</strong>
                                  <span className={`pf-state is-${state.key}`}>{state.label}</span>
                                  {lead.isTest && <span className="pf-test">{t.testRow}</span>}
                                  {lead.mode && (
                                    <span className="pf-tag">{lead.mode === 'rent' ? t.rent : t.sale}</span>
                                  )}
                                  {lead.leadType === 'seller' && <span className="pf-tag">{t.sellerLead}</span>}
                                </div>
                                <div className="pf-lead-meta">
                                  <span className="pf-meta-unit">🏢 {unitLabel(lead)}</span>
                                  <span>🕒 {t.arrived} {agoLabel(lead.createdAt, lang)}</span>
                                  <span>👤 {lead.assignedName || t.unassigned}</span>
                                  {lead.inboundMessageCount > 0 && (
                                    <span className="pf-meta-reply">✉️ {t.replied} {fmtNumber(lead.inboundMessageCount)}</span>
                                  )}
                                  {!lead.contactedAt && lead.autoMessageAt && (
                                    <span className="pf-meta-auto">
                                      🤖 {t.autoSent} {agoLabel(lead.autoMessageAt, lang)}
                                    </span>
                                  )}
                                  {lead.budget && (
                                    <span>💰 {money(lead.budget.max, lead.budget.currency)}</span>
                                  )}
                                </div>
                              </div>

                              <div className="pf-lead-actions">
                                {lead.phone ? (
                                  <>
                                    <a className="pf-phone" href={`tel:${digitsOnly(lead.phone)}`} dir="ltr">
                                      {lead.phone}
                                    </a>
                                    <a
                                      className="pf-wa"
                                      href={whatsappLink(lead.phone)}
                                      target="_blank"
                                      rel="noreferrer noopener"
                                    >
                                      {t.whatsapp}
                                    </a>
                                  </>
                                ) : (
                                  <span className="pf-nophone">{t.noPhone}</span>
                                )}
                                {lead.contactedAt ? (
                                  <button
                                    type="button"
                                    className="iq-btn iq-btn-ghost iq-btn-sm"
                                    onClick={() => void clearContact(lead)}
                                    disabled={savingId === lead.id}
                                  >
                                    ↩ {t.undo}
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    className="iq-btn iq-btn-gold iq-btn-sm"
                                    onClick={() => {
                                      setOpenId(isOpen ? null : lead.id);
                                      setNote('');
                                      setChannel('whatsapp');
                                    }}
                                    aria-expanded={isOpen}
                                  >
                                    ✓ {t.markContacted}
                                  </button>
                                )}
                              </div>
                            </div>

                            {lead.contactedAt && (
                              <div className="pf-contact-record">
                                <span className="pf-cr-label">{t.contactRecord}</span>
                                <span>
                                  {t.by} {lead.contactedByName || '—'} ·{' '}
                                  {t[CHANNEL_LABEL[(lead.contactChannel as Channel) || 'other']] ?? lead.contactChannel}{' '}
                                  · {formatCairo(new Date(lead.contactedAt), lang)}
                                </span>
                                {lead.contactNote && <span className="pf-cr-note">“{lead.contactNote}”</span>}
                              </div>
                            )}

                            {isOpen && (
                              <div className="pf-mark">
                                <div className="pf-mark-row">
                                  <span className="pf-mark-label">{t.channel}</span>
                                  <div className="pf-channels">
                                    {(Object.keys(CHANNEL_LABEL) as Channel[]).map((key) => (
                                      <button
                                        key={key}
                                        type="button"
                                        className={`pf-chip ${channel === key ? 'is-on' : ''}`}
                                        onClick={() => setChannel(key)}
                                      >
                                        {t[CHANNEL_LABEL[key]]}
                                      </button>
                                    ))}
                                  </div>
                                </div>
                                <label className="pf-mark-row">
                                  <span className="pf-mark-label">{t.note}</span>
                                  <input
                                    className="iq-input"
                                    value={note}
                                    onChange={(event) => setNote(event.target.value)}
                                    placeholder={t.notePlaceholder}
                                    maxLength={500}
                                  />
                                </label>
                                <div className="pf-mark-actions">
                                  <button
                                    type="button"
                                    className="iq-btn iq-btn-green iq-btn-sm"
                                    onClick={() => void recordContact(lead)}
                                    disabled={savingId === lead.id}
                                  >
                                    {savingId === lead.id ? t.saving : t.confirm}
                                  </button>
                                  <button
                                    type="button"
                                    className="iq-btn iq-btn-ghost iq-btn-sm"
                                    onClick={() => setOpenId(null)}
                                  >
                                    {t.cancel}
                                  </button>
                                </div>
                              </div>
                            )}
                          </article>
                        );
                      })}
                    </div>
                  )}

                  {rows.length > PAGE_SIZE && (
                    <div className="pf-foot" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                      <span>
                        {currentPage * PAGE_SIZE + 1}–{Math.min(rows.length, (currentPage + 1) * PAGE_SIZE)} / {rows.length}
                      </span>
                      <span style={{ display: 'inline-flex', gap: 8, alignItems: 'center' }}>
                        <button
                          type="button"
                          onClick={() => setPage(Math.max(0, currentPage - 1))}
                          disabled={currentPage === 0}
                          style={{ padding: '4px 10px', borderRadius: 8, border: '1px solid var(--iq-edge, rgba(148,163,184,0.34))', background: 'transparent', color: 'inherit', cursor: currentPage === 0 ? 'default' : 'pointer', opacity: currentPage === 0 ? 0.4 : 1 }}
                        >
                          ‹
                        </button>
                        <span>{currentPage + 1} / {pageCount}</span>
                        <button
                          type="button"
                          onClick={() => setPage(Math.min(pageCount - 1, currentPage + 1))}
                          disabled={currentPage >= pageCount - 1}
                          style={{ padding: '4px 10px', borderRadius: 8, border: '1px solid var(--iq-edge, rgba(148,163,184,0.34))', background: 'transparent', color: 'inherit', cursor: currentPage >= pageCount - 1 ? 'default' : 'pointer', opacity: currentPage >= pageCount - 1 ? 0.4 : 1 }}
                        >
                          ›
                        </button>
                      </span>
                    </div>
                  )}
                  {data?.truncated && (
                    <div className="pf-foot">
                      {t.truncated} {rows.length} {t.truncatedRest}
                    </div>
                  )}
                  {numbers?.testRows ? <div className="pf-foot">{t.testNote}</div> : null}
                </div>
              </div>
            </section>
          </div>
        </div>
      </div>

      {toast && <div className={`iq-toast pf-toast is-${toast.kind}`}>{toast.message}</div>}
    </div>
  );
}
