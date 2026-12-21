'use client';
/* cspell:disable */

/**
 * SIERRA ESTATES — STAFF TASKS CONSOLE (/admin/tasks)
 *
 * Every employee opens this page and sees their own tasks; managers see the
 * whole team grouped per person. Tasks carry a due date AND time, and the
 * reminder sweep (/api/cron/tasks-reminders) sends one Telegram message to the
 * assignee when the time comes.
 *
 * Data surfaces:
 *   GET   /api/admin/tasks              → board, staff roster, counts
 *   POST  /api/admin/tasks              → create (manual or a confirmed proposal)
 *   PATCH /api/admin/tasks/:id          → status / due / priority / reassign
 *   DELETE/api/admin/tasks/:id          → managers only
 *   POST  /api/admin/tasks/capture      → read a note, PROPOSE tasks (no write)
 *
 * Everything the page shows comes from those routes; there is no seeded demo
 * row anywhere. An empty board renders an empty board.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import '../itqane-console.css';
import './tasks.css';
import '../design/tokens.css';
import '../design/clay.css';
import { fmtTime } from '@/lib/format/datetime';
import { CONSOLE_NAV } from '../../../components/admin/console-nav';
import {
  cairoParts,
  cairoWallClockToUtc,
  formatCairo,
  relativeCairoLabel,
} from '../../../lib/tasks/cairo-time';

type Lang = 'ar' | 'en';

/** Counts on this page are Western digits in both languages (house rule). */
const fmtCount = (n: number): string => new Intl.NumberFormat('en-US').format(n);

interface TaskDto {
  id: string;
  title: string;
  notes: string;
  type: string;
  status: string;
  priority: string;
  dueAt: string | null;
  completedAt: string | null;
  completedBy: string | null;
  completedByName: string | null;
  assigneeId: string | null;
  assigneeName: string | null;
  assigneeEmail: string | null;
  linkedType: string | null;
  linkedId: string | null;
  leadId: string | null;
  source: string;
  createdByName: string | null;
  captureText: string | null;
  captureConfidence: number | null;
  remindAt: string | null;
  reminderSentAt: string | null;
  reminderStatus: string | null;
  assignedBy: string | null;
  assignedByName: string | null;
  deferDays: number | null;
  promisedBy: string | null;
  createdAt: string | null;
  updatedAt: string | null;
}

interface StaffDto {
  id: string;
  name: string;
  email: string;
  role: string;
  telegramLinked: boolean;
  openTasks: number;
  /** Can a reminder reach this person at all, and through what. From the same
   *  resolver the reminder sweep uses, so the page cannot disagree with it. */
  reachable?: boolean;
  /** Only a shared role lane exists for this person — not their own Telegram. */
  laneOnly?: boolean;
  channelSource?: 'profile' | 'role' | 'none';
  channelLane?: string | null;
  channelReason?: string | null;
  open?: number;
  overdue?: number;
  dueToday?: number;
  nextDueAt?: string | null;
}

/** The reminder channel, stated as a fact the page can print. */
interface ChannelState {
  staff: number;
  reachable: number;
  laneOnly?: number;
  unreachable: number;
  why: 'no_staff' | 'no_chat_id' | 'some_missing' | 'all_reachable';
  sendingEnabled: boolean;
}

interface ReminderPreview {
  task: { id: string; title: string; status: string | null; dueAt: string | null; remindAt: string | null; reminderSentAt: string | null; reminderStatus: string | null };
  assignee: { id: string; name: string; role: string | null } | null;
  channel: { reachable: boolean; source: string; lane: string | null; chatIdMasked: string | null; reason: string };
  state: { closed: boolean; alreadySent: boolean; dueForReminder: boolean; hasDueDate: boolean };
  message: string;
  sendingEnabled: boolean;
  note: string;
}

interface Counts {
  open: number;
  overdue: number;
  dueToday: number;
  dueThisWeek: number;
  noDate: number;
  unassigned: number;
  doneThisWeek: number;
  awaitingReminderChannel: number;
}

interface Board {
  tasks: TaskDto[];
  staff: StaffDto[];
  teamLoad?: StaffDto[];
  channel?: ChannelState;
  counts: Counts;
  me: {
    id: string;
    name: string;
    role: string;
    canManage: boolean;
    canWrite: boolean;
    capabilities?: string[];
  };
}

interface Proposal {
  key: string;
  selected: boolean;
  title: string;
  type: string;
  priority: string;
  date: string;
  time: string;
  hasTime: boolean;
  confidence: number;
  evidence: string[];
  assumptions: string[];
  sourceText: string;
}

const DICT = {
  ar: {
    brand: 'المهام',
    brandSub: 'فريق سييرا',
    tagline: 'مهام الفريق',
    taglineSub: 'كل واحد يشوف شغله، والتنبيه يوصله في وقته',
    refresh: 'تحديث',
    lastLoad: 'آخر تحديث',
    never: 'لسه',
    loading: 'بيحمّل…',
    kpiOverdue: 'متأخرة',
    kpiToday: 'النهاردة',
    kpiOpen: 'مفتوحة',
    kpiDone: 'خلصت الأسبوع',
    teamLoadTitle: 'حِمل الفريق',
    teamLoadHint: 'مين عليه إيه، ومين ينفع يوصله تذكير',
    colOverdue: 'متأخرة',
    colToday: 'النهاردة',
    colNext: 'أقرب موعد',
    colChannel: 'قناة التذكير',
    chProfile: 'شات شخصي',
    chLane: 'لينك الدور',
    chNone: 'مافيش قناة',
    chLaneHint: 'لينك الدور شات مشترك لكل الدور — التذكير الشخصي مش بيروح عليه',
    linkTelegram: 'اربط تليجرام',
    linkPlaceholder: 'chat id',
    linkSave: 'احفظ',
    linkClear: 'امسح',
    linkSaved: 'اتربط — التذكير هيوصله',
    linkCleared: 'اتشال',
    linkFail: 'معرفناش نحفظ الشات',
    linkSelfHint: 'الشخص يفتح شات مع البوت ويبعت /start، وبعدها الـ id بتاعه يتحط هنا.',
    channelNoneTitle: 'مافيش حد يمكن يوصله تذكير',
    channelSomeTitle: 'التذكير مش واصل لكل الفريق',
    channelFix: 'كل شخص يبعت رسالة للبوت على تليجرام مرة واحدة، وبعدها الشات بتاعه يتسجل على البروفايل ويوصله التذكير.',
    channelReachableOf: 'من',
    channelCanReceive: 'يمكن يصلهم تذكير',
    previewReminder: 'معاينة التذكير',
    previewTitle: 'التذكير اللي هيوصله',
    previewClose: 'إغلاق',
    previewLoading: 'بنحضّر الرسالة…',
    previewErr: 'معرفناش نجهّز التذكير',
    previewSendingOff: 'الإرسال مقفول — دي الرسالة زي ما هي',
    previewSendingOn: 'الإرسال شغال على السيرفر',
    previewAlreadySent: 'اتبعت تذكير للمهمة دي قبل كده',
    previewClosed: 'المهمة مقفولة',
    previewNoDate: 'المهمة من غير موعد، فمافيش تذكير',
    previewDue: 'مستحق دلوقتي',
    previewNotYet: 'لسه ماوصلش ميعاده',
    sendNow: 'ابعت التذكير دلوقتي',
    sendNowBusy: 'بيبعت…',
    sendNowDone: 'اتبعت للتليجرام',
    sendNowFail: 'الإرسال فشل',
    remindLead: 'التذكير قبل الموعد',
    lead30: '٣٠ دقيقة',
    lead60: 'ساعة',
    lead1440: 'يوم',
    leadNone: 'بدون تذكير',
    kpiOverdueHint: 'فات موعدها',
    kpiTodayHint: 'مستحقة النهاردة',
    kpiOpenHint: 'كل المهام الشغالة',
    kpiDoneHint: 'اتقفلت في ٧ أيام',
    filterAssignee: 'المسؤول',
    filterStatus: 'الحالة',
    filterPriority: 'الأولوية',
    filterSearch: 'بحث',
    searchPlaceholder: 'اسم المهمة أو ملاحظة…',
    all: 'الكل',
    unassigned: 'غير مسند',
    me: 'أنا',
    showDone: 'اعرض اللي خلص',
    boardTitle: 'المهام',
    boardMeta: 'مجمّعة حسب المسؤول',
    emptyTitle: 'مفيش مهام مطابقة',
    emptyHint: 'جرّب تغيّر الفلتر، أو أضف مهمة من اليمين.',
    groupUnassigned: 'غير مسند',
    groupLate: 'متأخرة',
    newTask: 'مهمة جديدة',
    taskTitle: 'المهمة',
    taskTitlePlaceholder: 'مثال: معاينة مع العميل',
    taskNotes: 'ملاحظات',
    taskNotesPlaceholder: 'تفاصيل مختصرة…',
    taskDate: 'التاريخ',
    taskTime: 'الوقت',
    taskPriority: 'الأولوية',
    taskAssignee: 'المسؤول',
    add: 'أضف',
    adding: 'بيضيف…',
    capture: 'تسجيل سريع من رسالة',
    captureHint: 'الصق رسالة أو ملاحظة، والنظام يقترح المهمة والموعد. مفيش حاجة بتتحفظ غير لما توافق.',
    capturePlaceholder: 'مثال: معاينة مع العميل يوم الأحد الساعة ٥',
    analyze: 'حلّل',
    analyzing: 'بيحلّل…',
    addSelected: 'أضف المحدد',
    noneSelected: 'اختار مهمة واحدة على الأقل',
    noProposals: 'مفيش موعد واضح في الكلام. تقدر تضيفها يدوي.',
    evidence: 'اللي اتقرأ',
    assumptions: 'افتراضات',
    confidence: 'ثقة',
    team: 'الفريق',
    teamHint: 'مين عليه تليجرام ومين لأ',
    telegramYes: 'تليجرام',
    telegramNo: 'مفيش تليجرام',
    openCount: 'مهمة',
    statusPending: 'معلّقة',
    statusProgress: 'شغّالة',
    statusOverdue: 'متأخرة',
    statusDone: 'خلصت',
    statusCancelled: 'ملغية',
    actStart: 'ابدأ',
    actDone: 'خلّص',
    actReopen: 'رجّع',
    actCancel: 'ألغي',
    actDelete: 'امسح',
    prioLow: 'منخفضة',
    prioMedium: 'عادية',
    prioHigh: 'عالية',
    prioUrgent: 'عاجلة',
    typeCall: 'مكالمة',
    typeWhatsapp: 'واتساب',
    typeEmail: 'إيميل',
    typeMeeting: 'اجتماع',
    typeViewing: 'معاينة',
    typeOther: 'مهمة',
    linkedClientRequest: 'طلب عميل',
    linkedLead: 'عميل محتمل',
    linkedUnit: 'وحدة',
    linkedViewing: 'معاينة',
    linkedDeal: 'صفقة',
    sourceAuto: 'تلقائي',
    sourceSystem: 'نظام',
    noDue: 'من غير موعد',
    reminded: 'اتبعت تذكير',
    noChannel: 'مفيش تليجرام للمسؤول',
    errLoad: 'مش قادر أحمل المهام',
    errCreate: 'المهمة ما اتضافتش',
    errUpdate: 'التعديل ما اتحفظش',
    errDelete: 'المسح ما تمّش',
    errCapture: 'مش قادر أقرا الرسالة',
    errAuth: 'الجلسة انتهت — سجّل دخول تاني',
    errForbidden: 'الحساب ده مش عليه صلاحية',
    schemaMissing: 'جدول المهام مش متطبّق على الداتابيز لسه (migration 065). الصفحة شغالة بس مفيش بيانات.',
    readOnly: 'حساب للقراءة فقط',
    created: 'المهمة اتضافت',
    updated: 'اتحفظ',
    deleted: 'اتمسحت',
    addedN: 'اتضاف',
    tasksWord: 'مهمة',
    langSwitch: 'EN',
    navSwitch: 'روابط',
    viewMine: 'مهامي',
    viewShared: 'المشتركة',
    viewAll: 'كل المهام',
    statusWaiting: 'مستنية حد',
    statusDeferred: 'هتتعمل خلال مدة',
    actWait: 'مستنية حد',
    actDefer: 'هيخلص خلال',
    actDoneShort: 'تم',
    waitPrompt: 'مستنية مين؟ (مثال: المالك، أمنة)',
    deferPrompt: 'هتخلص خلال كام يوم؟ (1-90)',
    assignedByChip: 'من',
    addedByChip: 'أضافها',
    doneByChip: 'خلّصها',
    registerMeta: 'سجل واحد · الفريق كله',
    promisedChip: 'وعد',
    days: 'يوم',
    viewHint: 'شغلك لوحدك، اللي بينك وبين حد، وكل حاجة في السجل',
    groupBots: 'البوتات',
    groupGithub: 'GitHub',
    waitingOn: 'بانتظار',
    waitingOnMe: 'مستنية منك',
    githubEmpty: 'مفيش عناصر GitHub في السجل — الربط مش متوصل، فالعدد ده صفر حقيقي مش تقدير.',
    sharedEmpty: 'مفيش مهام مشتركة لحد الآن.',
    sideFoot: 'صفحة المهام · سييرا إستيتس',
  },
  en: {
    brand: 'TASKS',
    brandSub: 'Sierra team',
    tagline: 'Team tasks',
    taglineSub: 'Everyone sees their own work, and the reminder lands on time',
    refresh: 'Refresh',
    lastLoad: 'Last load',
    never: 'never',
    loading: 'Loading…',
    kpiOverdue: 'Overdue',
    kpiToday: 'Due today',
    kpiOpen: 'Open',
    kpiDone: 'Done this week',
    teamLoadTitle: 'Team load',
    teamLoadHint: 'who owes what, and who a reminder can reach',
    colOverdue: 'Overdue',
    colToday: 'Today',
    colNext: 'Next due',
    colChannel: 'Reminder channel',
    chProfile: 'personal chat',
    chLane: 'role lane',
    chNone: 'no channel',
    chLaneHint: 'a role lane is a chat shared by that whole role — personal reminders never go there',
    linkTelegram: 'Link Telegram',
    linkPlaceholder: 'chat id',
    linkSave: 'Save',
    linkClear: 'Clear',
    linkSaved: 'Linked — the reminder will reach them',
    linkCleared: 'Cleared',
    linkFail: 'Could not save that chat id',
    linkSelfHint: 'The person opens a chat with the bot and sends /start; their id goes here.',
    channelNoneTitle: 'No one can receive a reminder yet',
    channelSomeTitle: 'Reminders do not reach everyone',
    channelFix: 'Each person messages the Telegram bot once; their chat is then saved on their profile and reminders reach them.',
    channelReachableOf: 'of',
    channelCanReceive: 'can receive a reminder',
    previewReminder: 'Preview reminder',
    previewTitle: 'The reminder they would get',
    previewClose: 'Close',
    previewLoading: 'Building the message…',
    previewErr: 'Could not build the reminder',
    previewSendingOff: 'Sending is off — this is the message as it stands',
    previewSendingOn: 'Sending is on at the server',
    previewAlreadySent: 'A reminder was already sent for this task',
    previewClosed: 'The task is closed',
    previewNoDate: 'No due date, so no reminder',
    previewDue: 'due now',
    previewNotYet: 'not due yet',
    sendNow: 'Send reminder now',
    sendNowBusy: 'Sending…',
    sendNowDone: 'Sent to Telegram',
    sendNowFail: 'The send failed',
    remindLead: 'Remind before due',
    lead30: '30 minutes',
    lead60: '1 hour',
    lead1440: '1 day',
    leadNone: 'No reminder',
    kpiOverdueHint: 'past their time',
    kpiTodayHint: 'due today',
    kpiOpenHint: 'everything open',
    kpiDoneHint: 'closed in 7 days',
    filterAssignee: 'Assignee',
    filterStatus: 'Status',
    filterPriority: 'Priority',
    filterSearch: 'Search',
    searchPlaceholder: 'task title or note…',
    all: 'All',
    unassigned: 'Unassigned',
    me: 'Me',
    showDone: 'Show closed',
    boardTitle: 'Tasks',
    boardMeta: 'grouped by assignee',
    emptyTitle: 'No matching tasks',
    emptyHint: 'Change a filter, or add a task on the right.',
    groupUnassigned: 'Unassigned',
    groupLate: 'overdue',
    newTask: 'New task',
    taskTitle: 'Task',
    taskTitlePlaceholder: 'e.g. viewing with the client',
    taskNotes: 'Notes',
    taskNotesPlaceholder: 'short detail…',
    taskDate: 'Date',
    taskTime: 'Time',
    taskPriority: 'Priority',
    taskAssignee: 'Assignee',
    add: 'Add',
    adding: 'Adding…',
    capture: 'Quick capture from a message',
    captureHint: 'Paste a message or note and the system proposes the task and its time. Nothing is saved until you agree.',
    capturePlaceholder: 'e.g. viewing with the client on Sunday at 5',
    analyze: 'Read it',
    analyzing: 'Reading…',
    addSelected: 'Add selected',
    noneSelected: 'Select at least one',
    noProposals: 'No clear date in that text. You can still add it by hand.',
    evidence: 'Read',
    assumptions: 'Assumptions',
    confidence: 'confidence',
    team: 'Team',
    teamHint: 'who has Telegram and who does not',
    telegramYes: 'Telegram',
    telegramNo: 'no Telegram',
    openCount: 'open',
    statusPending: 'Pending',
    statusProgress: 'In progress',
    statusOverdue: 'Overdue',
    statusDone: 'Done',
    statusCancelled: 'Cancelled',
    actStart: 'Start',
    actDone: 'Done',
    actReopen: 'Reopen',
    actCancel: 'Cancel',
    actDelete: 'Delete',
    prioLow: 'Low',
    prioMedium: 'Normal',
    prioHigh: 'High',
    prioUrgent: 'Urgent',
    typeCall: 'Call',
    typeWhatsapp: 'WhatsApp',
    typeEmail: 'Email',
    typeMeeting: 'Meeting',
    typeViewing: 'Viewing',
    typeOther: 'Task',
    linkedClientRequest: 'client request',
    linkedLead: 'lead',
    linkedUnit: 'unit',
    linkedViewing: 'viewing',
    linkedDeal: 'deal',
    sourceAuto: 'auto',
    sourceSystem: 'system',
    noDue: 'no date',
    reminded: 'reminder sent',
    noChannel: 'assignee has no Telegram',
    errLoad: 'Could not load tasks',
    errCreate: 'The task was not created',
    errUpdate: 'The change was not saved',
    errDelete: 'The delete did not happen',
    errCapture: 'Could not read that text',
    errAuth: 'Session expired — sign in again',
    errForbidden: 'This account is not allowed',
    schemaMissing: 'The tasks table is not applied to this database yet (migration 065). The page runs, but there is no data.',
    readOnly: 'Read-only account',
    created: 'Task created',
    updated: 'Saved',
    deleted: 'Deleted',
    addedN: 'added',
    tasksWord: 'task(s)',
    langSwitch: 'ع',
    navSwitch: 'Links',
    viewMine: 'My tasks',
    viewShared: 'Shared',
    viewAll: 'All tasks',
    statusWaiting: 'Waiting on someone',
    statusDeferred: 'Promised in N days',
    actWait: 'Waiting on',
    actDefer: 'Will be done in',
    actDoneShort: 'Done',
    waitPrompt: 'Waiting on whom? (e.g. the owner, Amnah)',
    deferPrompt: 'Done within how many days? (1-90)',
    assignedByChip: 'from',
    addedByChip: 'added by',
    doneByChip: 'done by',
    registerMeta: 'one register · the whole team',
    promisedChip: 'promised',
    days: 'days',
    viewHint: 'Your own work, what you share with someone, and everything in the register',
    groupBots: 'Bots',
    groupGithub: 'GitHub',
    waitingOn: 'waiting on',
    waitingOnMe: 'waiting on you',
    githubEmpty: 'No GitHub items in the register — the sync is not connected, so this zero is real, not an estimate.',
    sharedEmpty: 'Nothing shared yet.',
    sideFoot: 'Tasks · Sierra Estates',
  },
} as const;

type Dict = Record<keyof (typeof DICT)['ar'], string>;

const STATUS_LABEL_KEY: Record<string, keyof Dict> = {
  pending: 'statusPending',
  in_progress: 'statusProgress',
  overdue: 'statusOverdue',
  completed: 'statusDone',
  cancelled: 'statusCancelled',
  waiting: 'statusWaiting',
  deferred: 'statusDeferred',
};

const PRIORITY_LABEL_KEY: Record<string, keyof Dict> = {
  low: 'prioLow',
  medium: 'prioMedium',
  high: 'prioHigh',
  urgent: 'prioUrgent',
};

const TYPE_LABEL_KEY: Record<string, keyof Dict> = {
  call: 'typeCall',
  whatsapp: 'typeWhatsapp',
  email: 'typeEmail',
  meeting: 'typeMeeting',
  viewing: 'typeViewing',
  other: 'typeOther',
};

const LINKED_LABEL_KEY: Record<string, keyof Dict> = {
  client_request: 'linkedClientRequest',
  lead: 'linkedLead',
  unit: 'linkedUnit',
  viewing: 'linkedViewing',
  deal: 'linkedDeal',
};

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

/** ISO instant → the two inputs a person edits, in Cairo wall-clock time. */
function isoToInputs(iso: string | null): { date: string; time: string } {
  if (!iso) return { date: '', time: '' };
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return { date: '', time: '' };
  const p = cairoParts(at);
  return {
    date: `${p.year}-${pad2(p.month)}-${pad2(p.day)}`,
    time: `${pad2(p.hour)}:${pad2(p.minute)}`,
  };
}

/** The date/time a person picked in Cairo → the ISO instant the API stores. */
function inputsToIso(date: string, time: string): string | null {
  if (!date) return null;
  const [year, month, day] = date.split('-').map(Number);
  const [hour, minute] = (time || '10:00').split(':').map(Number);
  if (!year || !month || !day) return null;
  return cairoWallClockToUtc(year, month, day, hour || 0, minute || 0).toISOString();
}

export default function TasksConsole() {
  const [lang, setLang] = useState<Lang>('ar');
  // Theme lives on <html> so the whole document flips, not just this page's
  // wrapper. Read once on mount, write through the same keys AdminPortal uses.
  const [theme, setTheme] = useState<'dark' | 'light'>('light');

  useEffect(() => {
    const stored = window.localStorage.getItem('admin_theme');
    const next = stored === 'dark' ? 'dark' : 'light';
    setTheme(next);
    document.documentElement.setAttribute('data-theme', next);
    document.documentElement.setAttribute('data-clay', 'on');
    // Publish the language this page is actually showing. Other admin pages
    // read `admin_lang`, and a stale value there is what left the units studio
    // in English inside an Arabic admin: the key said 'en' while this page
    // showed Arabic. Writing it on mount keeps every page on one answer.
    window.localStorage.setItem('admin_lang', lang);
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

  const [board, setBoard] = useState<Board | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<{ message: string; code?: string } | null>(null);
  const [lastLoad, setLastLoad] = useState<string>('');
  const [toast, setToast] = useState<{ message: string; kind: 'ok' | 'bad' } | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // The three questions he actually asks: what is on me, what did I hand out,
  // and what is the team carrying.
  const [view, setView] = useState<'mine' | 'shared' | 'all'>('mine');
  const [filters, setFilters] = useState({
    assignee: 'all',
    status: 'all',
    priority: 'all',
    q: '',
    includeDone: false,
  });

  const [draft, setDraft] = useState({
    title: '',
    notes: '',
    date: '',
    time: '',
    priority: 'medium',
    assigneeId: '',
    remindLeadMinutes: '30',
  });
  const [creating, setCreating] = useState(false);

  // The reminder a person would actually receive. Built by the API from the same
  // wording function the sweep uses, so a preview cannot drift from the real
  // message. Nothing here sends: sending is the sweep's job, behind its switch.
  const [preview, setPreview] = useState<{
    id: string;
    loading: boolean;
    data: ReminderPreview | null;
    error: string | null;
  } | null>(null);

  const openPreview = useCallback(async (taskId: string) => {
    setPreview({ id: taskId, loading: true, data: null, error: null });
    try {
      const res = await fetch(`/api/admin/tasks/reminder-preview?taskId=${encodeURIComponent(taskId)}`, {
        credentials: 'include',
        cache: 'no-store',
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json?.success) {
        setPreview({ id: taskId, loading: false, data: null, error: json?.error ?? null });
        return;
      }
      setPreview({ id: taskId, loading: false, data: json as ReminderPreview, error: null });
    } catch {
      setPreview({ id: taskId, loading: false, data: null, error: null });
    }
  }, []);

  const [noteText, setNoteText] = useState('');
  const [proposals, setProposals] = useState<Proposal[]>([]);
  const [capturing, setCapturing] = useState(false);
  const [captureRan, setCaptureRan] = useState(false);

  const showToast = useCallback((message: string, kind: 'ok' | 'bad' = 'ok') => {
    setToast({ message, kind });
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 3600);
  }, []);

  const loadBoard = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (filters.assignee !== 'all') params.set('assignee', filters.assignee);
      if (filters.status !== 'all') params.set('status', filters.status);
      if (filters.priority !== 'all') params.set('priority', filters.priority);
      if (filters.q.trim()) params.set('q', filters.q.trim());
      if (filters.includeDone) params.set('includeDone', '1');

      const res = await fetch(`/api/admin/tasks?${params.toString()}`, {
        credentials: 'include',
        cache: 'no-store',
      });
      const json = await res.json().catch(() => ({}));
      if (res.status === 401) {
        setError({ message: t.errAuth, code: 'unauthorized' });
        setBoard(null);
        return;
      }
      if (res.status === 403) {
        setError({ message: t.errForbidden, code: 'forbidden' });
        setBoard(null);
        return;
      }
      if (!res.ok) {
        setError({
          message: json?.error === 'tasks_schema_missing' ? t.schemaMissing : t.errLoad,
          code: json?.error,
        });
        setBoard(null);
        return;
      }
      setBoard({
        tasks: Array.isArray(json.tasks) ? json.tasks : [],
        staff: Array.isArray(json.staff) ? json.staff : [],
        counts: json.counts ?? {
          open: 0, overdue: 0, dueToday: 0, dueThisWeek: 0, noDate: 0,
          unassigned: 0, doneThisWeek: 0, awaitingReminderChannel: 0,
        },
        me: json.me ?? { id: '', name: '', role: '', canManage: false, canWrite: false },
      });
      setLastLoad(fmtTime(new Date(), isAr ? 'ar' : 'en'));
    } catch (err) {
      setError({ message: `${t.errLoad} — ${err instanceof Error ? err.message : 'network'}` });
      setBoard(null);
    } finally {
      setLoading(false);
    }
  }, [filters, t.errAuth, t.errForbidden, t.errLoad, t.schemaMissing, isAr]);

  useEffect(() => {
    const handle = setTimeout(() => { void loadBoard(); }, filters.q ? 320 : 0);
    return () => clearTimeout(handle);
  }, [loadBoard, filters.q]);

  const me = board?.me;
  const canManage = !!me?.canManage;
  const canWrite = !!me?.canWrite;

  const staffById = useMemo(() => {
    const map = new Map<string, StaffDto>();
    for (const member of board?.staff ?? []) map.set(member.id, member);
    return map;
  }, [board]);

  const now = new Date();

  const sortedTasks = useMemo(() => {
    const myId = board?.me?.id ?? '';
    const list = [...(board?.tasks ?? [])].filter((task) => {
      if (view === 'mine') return task.assigneeId === myId;
      if (view === 'shared') {
        // Shared means exactly two parties and one of them is me: either I
        // handed it to someone, or someone handed it to me. A task I assigned
        // to myself is mine alone, and a task between two other people is not
        // mine to see here.
        const by = task.assignedBy ?? '';
        const to = task.assigneeId ?? '';
        if (by === myId) return !!to && to !== myId;
        if (to === myId) return !!by && by !== myId;
        return false;
      }
      return true;
    });
    list.sort((a, b) => {
      const aDone = ['completed', 'cancelled'].includes(a.status);
      const bDone = ['completed', 'cancelled'].includes(b.status);
      if (aDone !== bDone) return aDone ? 1 : -1;
      const aDue = a.dueAt ? new Date(a.dueAt).getTime() : Number.POSITIVE_INFINITY;
      const bDue = b.dueAt ? new Date(b.dueAt).getTime() : Number.POSITIVE_INFINITY;
      return aDue - bDue;
    });
    return list;
  }, [board, view]);

  // Every view states its own size, so "what is where" is one glance.
  const scopeCounts = useMemo(() => {
    const myId = board?.me?.id ?? '';
    const all = board?.tasks ?? [];
    let mine = 0;
    let shared = 0;
    for (const task of all) {
      const by = task.assignedBy ?? '';
      const to = task.assigneeId ?? '';
      if (to === myId) mine += 1;
      if ((by === myId && to && to !== myId) || (to === myId && by && by !== myId)) shared += 1;
    }
    return { mine, shared, all: all.length };
  }, [board]);

  const grouped = useMemo(() => {
    const myId = board?.me?.id ?? '';
    const nameOf = (id: string | null | undefined) =>
      (id ? staffById.get(id)?.name ?? '' : '') || t.groupUnassigned;

    // Shared: grouped by the other person, with what is waiting on whom.
    if (view === 'shared') {
      const groups = new Map<string, TaskDto[]>();
      for (const task of sortedTasks) {
        const other = task.assignedBy === myId ? task.assigneeId : task.assignedBy;
        const key = other ?? '__unknown__';
        const list = groups.get(key) ?? [];
        list.push(task);
        groups.set(key, list);
      }
      return Array.from(groups.entries()).map(([key, tasks]) => ({
        key,
        name: key === '__unknown__' ? t.groupUnassigned : nameOf(key),
        note: tasks[0]?.assigneeId === myId ? t.waitingOnMe : `${t.waitingOn} ${nameOf(tasks[0]?.assigneeId)}`,
        tasks,
      }));
    }

    // Mine, or the person filter: one list.
    if (view === 'mine' || filters.assignee !== 'all') {
      return [{ key: 'all', name: '', note: '', tasks: sortedTasks }];
    }

    // All: the team by person, then the bots, then GitHub — every task in the
    // register is in exactly one of these groups, so the counts add up.
    const isBot = (task: TaskDto) => task.source === 'api' || task.source === 'system';
    const isGithub = (task: TaskDto) => task.source === 'github';
    const groups = new Map<string, TaskDto[]>();
    const bots: TaskDto[] = [];
    const github: TaskDto[] = [];
    for (const task of sortedTasks) {
      if (isGithub(task)) { github.push(task); continue; }
      if (isBot(task)) { bots.push(task); continue; }
      const key = task.assigneeId ?? '__unassigned__';
      const list = groups.get(key) ?? [];
      list.push(task);
      groups.set(key, list);
    }
    const people = Array.from(groups.entries()).map(([key, tasks]) => ({
      key,
      name: key === '__unassigned__' ? t.groupUnassigned : nameOf(key),
      note: '',
      tasks,
    }));
    if (bots.length) people.push({ key: '__bots__', name: t.groupBots, note: '', tasks: bots });
    people.push({ key: '__github__', name: t.groupGithub, note: github.length ? '' : t.githubEmpty, tasks: github });
    return people;
  }, [board, view, filters.assignee, sortedTasks, staffById, t.groupUnassigned, t.groupBots, t.groupGithub, t.waitingOn, t.waitingOnMe, t.githubEmpty]);

  // ── A person's own Telegram, and one reminder sent now ──────────────────
  // Linking is the missing half of the reminder: the sweep can only address a
  // chat id that exists. A role lane is a shared chat, so it is shown but never
  // counted as this person's channel.
  const [linkDrafts, setLinkDrafts] = useState<Record<string, string>>({});
  const [linkBusy, setLinkBusy] = useState<string | null>(null);

  const saveTelegramChat = useCallback(
    async (staffId: string, chatId: string | null) => {
      setLinkBusy(staffId);
      try {
        const res = await fetch(`/api/admin/tasks/staff/${encodeURIComponent(staffId)}/telegram`, {
          method: 'PATCH',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ chatId }),
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok || !json?.success) {
          showToast(json?.error ?? t.linkFail, 'bad');
          return;
        }
        setLinkDrafts((drafts) => ({ ...drafts, [staffId]: '' }));
        showToast(chatId ? t.linkSaved : t.linkCleared);
        await loadBoard();
      } catch {
        showToast(t.linkFail, 'bad');
      } finally {
        setLinkBusy(null);
      }
    },
    [loadBoard, showToast, t.linkCleared, t.linkFail, t.linkSaved],
  );

  const [sendBusy, setSendBusy] = useState<string | null>(null);

  const sendReminderNow = useCallback(
    async (taskId: string) => {
      setSendBusy(taskId);
      try {
        const res = await fetch(`/api/admin/tasks/${encodeURIComponent(taskId)}/reminder`, {
          method: 'POST',
          credentials: 'include',
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok || !json?.success) {
          showToast(json?.reason ? `${t.sendNowFail} — ${json.reason}` : t.sendNowFail, 'bad');
          return;
        }
        showToast(json.messageId ? `${t.sendNowDone} · #${json.messageId}` : t.sendNowDone);
        await loadBoard();
        await openPreview(taskId);
      } catch {
        showToast(t.sendNowFail, 'bad');
      } finally {
        setSendBusy(null);
      }
    },
    [loadBoard, openPreview, showToast, t.sendNowDone, t.sendNowFail],
  );

  const patchTask = useCallback(
    async (task: TaskDto, patch: Record<string, unknown>) => {
      try {
        const res = await fetch(`/api/admin/tasks/${encodeURIComponent(task.id)}`, {
          method: 'PATCH',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(patch),
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok) {
          showToast(json?.error ? `${t.errUpdate}: ${json.error}` : t.errUpdate, 'bad');
          return false;
        }
        showToast(t.updated, 'ok');
        void loadBoard();
        return true;
      } catch {
        showToast(t.errUpdate, 'bad');
        return false;
      }
    },
    [loadBoard, showToast, t.errUpdate, t.updated],
  );

  const deleteTask = useCallback(
    async (task: TaskDto) => {
      if (!window.confirm(isAr ? `أمسح "${task.title}"؟` : `Delete "${task.title}"?`)) return;
      try {
        const res = await fetch(`/api/admin/tasks/${encodeURIComponent(task.id)}`, {
          method: 'DELETE',
          credentials: 'include',
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok) {
          showToast(json?.error ? `${t.errDelete}: ${json.error}` : t.errDelete, 'bad');
          return;
        }
        showToast(t.deleted, 'ok');
        void loadBoard();
      } catch {
        showToast(t.errDelete, 'bad');
      }
    },
    [isAr, loadBoard, showToast, t.errDelete, t.deleted],
  );

  const createTask = useCallback(async () => {
    if (!draft.title.trim()) return;
    setCreating(true);
    try {
      const res = await fetch('/api/admin/tasks', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: draft.title.trim(),
          notes: draft.notes.trim() || null,
          priority: draft.priority,
          dueAt: inputsToIso(draft.date, draft.time),
          assigneeId: draft.assigneeId || undefined,
          remindLeadMinutes: Number(draft.remindLeadMinutes),
          source: 'manual',
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        showToast(json?.error ? `${t.errCreate}: ${json.error}` : t.errCreate, 'bad');
        return;
      }
      setDraft({
        title: '',
        notes: '',
        date: '',
        time: '',
        priority: 'medium',
        assigneeId: draft.assigneeId,
        remindLeadMinutes: draft.remindLeadMinutes,
      });
      showToast(t.created, 'ok');
      void loadBoard();
    } catch {
      showToast(t.errCreate, 'bad');
    } finally {
      setCreating(false);
    }
  }, [draft, loadBoard, showToast, t.created, t.errCreate]);

  const analyzeNote = useCallback(async () => {
    if (!noteText.trim()) return;
    setCapturing(true);
    setCaptureRan(false);
    try {
      const res = await fetch('/api/admin/tasks/capture', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: noteText.trim() }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        showToast(json?.error ? `${t.errCapture}: ${json.error}` : t.errCapture, 'bad');
        return;
      }
      const next: Proposal[] = (Array.isArray(json.proposals) ? json.proposals : []).map(
        (p: Record<string, unknown>, index: number) => {
          const inputs = isoToInputs((p.dueAt as string) ?? null);
          return {
            key: `${index}-${String(p.title ?? '')}`,
            selected: true,
            title: String(p.title ?? ''),
            type: String(p.type ?? 'other'),
            priority: String(p.priority ?? 'medium'),
            date: inputs.date,
            time: inputs.time,
            hasTime: !!p.hasTime,
            confidence: Number(p.confidence ?? 0),
            evidence: Array.isArray(p.evidence) ? (p.evidence as string[]) : [],
            assumptions: Array.isArray(p.assumptions) ? (p.assumptions as string[]) : [],
            sourceText: String(p.sourceText ?? ''),
          };
        },
      );
      setProposals(next);
      setCaptureRan(true);
    } catch {
      showToast(t.errCapture, 'bad');
    } finally {
      setCapturing(false);
    }
  }, [noteText, showToast, t.errCapture]);

  const addSelectedProposals = useCallback(async () => {
    const chosen = proposals.filter((p) => p.selected && p.title.trim());
    if (chosen.length === 0) {
      showToast(t.noneSelected, 'bad');
      return;
    }
    setCapturing(true);
    let added = 0;
    for (const proposal of chosen) {
      try {
        const res = await fetch('/api/admin/tasks', {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            title: proposal.title.trim(),
            priority: proposal.priority,
            type: proposal.type,
            dueAt: inputsToIso(proposal.date, proposal.time),
            source: 'auto',
            captureText: noteText.trim(),
            captureConfidence: proposal.confidence,
          }),
        });
        if (res.ok) added += 1;
      } catch {
        /* counted as not added */
      }
    }
    setCapturing(false);
    if (added > 0) {
      showToast(`${t.addedN} ${added} ${t.tasksWord}`, 'ok');
      setProposals([]);
      setNoteText('');
      setCaptureRan(false);
      void loadBoard();
    } else {
      showToast(t.errCreate, 'bad');
    }
  }, [loadBoard, noteText, proposals, showToast, t.addedN, t.errCreate, t.noneSelected, t.tasksWord]);

  const toggleDone = (task: TaskDto) => {
    const isDone = ['completed', 'cancelled'].includes(task.status);
    void patchTask(task, { status: isDone ? 'pending' : 'completed' });
  };

  // Nav is filtered on the caller's real capabilities, not shown to everyone:
  // the WhatsApp centre pairs SIM lines and can message real clients, so it is
  // the operator's page (whatsapp:manage), not a link for every employee.
  const navItems = useMemo(() => {
    const capabilities = board?.me?.capabilities ?? [];
    return CONSOLE_NAV.filter((item) => {
      if (item.href === '/admin/tasks') return false;
      if (item.key === 'whatsapp') return capabilities.includes('whatsapp:manage');
      return true;
    });
  }, [board?.me?.capabilities]);

  const kpis = [
    { label: t.kpiOverdue, value: board?.counts.overdue ?? 0, hint: t.kpiOverdueHint, tone: 'bad', fill: 'is-peach' },
    { label: t.kpiToday, value: board?.counts.dueToday ?? 0, hint: t.kpiTodayHint, tone: 'warn', fill: 'is-mint' },
    { label: t.kpiOpen, value: board?.counts.open ?? 0, hint: t.kpiOpenHint, tone: 'cyan', fill: '' },
    { label: t.kpiDone, value: board?.counts.doneThisWeek ?? 0, hint: t.kpiDoneHint, tone: 'ok', fill: '' },
  ] as const;

  return (
    <div className="iq-root" dir={isAr ? 'rtl' : 'ltr'}>
      <div className="iq-shell">
        <aside className="iq-sidebar">
          <div className="iq-brand">
            <div className="iq-brand-logo"><img src="/assets/brand/sierra-mark-128.png" alt="Sierra Estates" /></div>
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
                onClick={() => { window.location.href = item.href; }}
              >
                <span className="iq-nav-ic">{item.emoji}</span>
                <span>{item.labels[lang]}</span>
              </button>
            ))}
          </nav>

          <div className="iq-side-foot">
            <div className="iq-side-cap">{t.sideFoot}</div>
          </div>
        </aside>

        <div className="iq-main">
          <header className="iq-header">
            <div className="iq-header-title">
              <h1>{t.tagline}</h1>
              <p>{t.taglineSub}</p>
            </div>

            <button type="button" className="iq-btn iq-btn-ghost iq-btn-sm" onClick={() => void loadBoard()}>
              ↻ {loading ? t.loading : t.refresh}
            </button>
            <div className="iq-langs">
              <span className="iq-chip">{t.lastLoad}: {lastLoad || t.never}</span>
              {/* Light/dark switch. Same keys the console uses (admin_theme,
                  data-theme, data-clay), so the choice follows him between
                  pages. The clay tokens in design/tokens.css carry both
                  themes; tasks.css maps them onto the --iq-* palette. */}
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
                    <path
                      d="M20 14.2A8.2 8.2 0 0 1 9.8 4a8.4 8.4 0 1 0 10.2 10.2Z"
                      fill="currentColor"
                    />
                  </svg>
                )}
              </button>
              <button
                type="button"
                className={`iq-lang-btn ${isAr ? 'is-active' : ''}`}
                onClick={() => setLang(isAr ? 'en' : 'ar')}
              >
                {t.langSwitch}
              </button>
            </div>
          </header>

          <div className="iq-content">
            {error && (
              <div className={`tk-banner ${error.code === 'tasks_schema_missing' ? 'is-info' : 'is-bad'}`} role="alert">
                {error.message}
                {error.code === 'tasks_schema_missing' && (
                  <>
                    {' '}
                    <code>supabase/migrations/20261214_069_staff_task_module.sql</code>
                  </>
                )}
              </div>
            )}

            <section className="iq-row r-4">
              {kpis.map((kpi) => (
                <div className={`iq-statcard ${kpi.fill}`} key={kpi.label}>
                  <div className="iq-stat-label">{kpi.label}</div>
                  <div className="iq-stat-value">{kpi.value}</div>
                  <div className={`iq-chip ${kpi.tone}`}>{kpi.hint}</div>
                </div>
              ))}
            </section>

            {board?.channel && board.channel.staff > 0 && board.channel.reachable < board.channel.staff && (
              <div className={`tk-banner ${board.channel.reachable === 0 ? 'is-bad' : 'is-info'}`} role="status">
                <b>
                  {board.channel.reachable === 0 ? t.channelNoneTitle : t.channelSomeTitle}
                </b>
                {' · '}
                {fmtCount(board.channel.reachable)} {t.channelReachableOf} {fmtCount(board.channel.staff)}{' '}
                {t.channelCanReceive}
                <div style={{ marginTop: 4 }}>{t.channelFix}</div>
              </div>
            )}

            <section className="iq-row r-2a">
              <div className="iq-panel">
                <div className="iq-panel-inner">
                  <div className="iq-panel-hd">
                    <span className="iq-panel-ic">✅</span>
                    <span className="iq-panel-title">{t.boardTitle}</span>
                    <span className="iq-panel-meta">
                      {t.registerMeta}
                    </span>
                  </div>
                  <div className="iq-panel-bd">
                    <div className="tk-toolbar" style={{ borderBottom: 'none', paddingBottom: 0 }}>
                      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', width: '100%' }}>
                        {([
                          ['mine', t.viewMine, scopeCounts.mine],
                          ['shared', t.viewShared, scopeCounts.shared],
                          ['all', t.viewAll, scopeCounts.all],
                        ] as const).map(([key, label, count]) => (
                          <button
                            key={key}
                            type="button"
                            className={`iq-btn iq-btn-sm ${view === key ? 'iq-btn-gold' : 'iq-btn-ghost'}`}
                            onClick={() => setView(key)}
                          >
                            {label}
                            <span className={`iq-chip ${view === key ? 'gold' : ''}`} style={{ marginInlineStart: 6 }}>{count}</span>
                          </button>
                        ))}
                        <span className="tk-evidence" style={{ alignSelf: 'center' }}>{t.viewHint}</span>
                      </div>
                    </div>
                    <div className="tk-toolbar">
                      {/* The register is shared, so everyone filters by person,
                          not only a manager: "what is Amnah on?" is a question a
                          colleague asks, not a privilege. */}
                      <label className="tk-field">
                        <span>{t.filterAssignee}</span>
                        <select
                          className="tk-select"
                          value={filters.assignee}
                          onChange={(e) => setFilters((f) => ({ ...f, assignee: e.target.value }))}
                        >
                          <option value="all">{t.all}</option>
                          <option value={me?.id ?? 'me'}>{t.me}</option>
                          <option value="unassigned">{t.unassigned}</option>
                          {(board?.staff ?? []).map((member) => (
                            <option key={member.id} value={member.id}>
                              {member.name}
                            </option>
                          ))}
                        </select>
                      </label>

                      <label className="tk-field">
                        <span>{t.filterStatus}</span>
                        <select
                          className="tk-select"
                          value={filters.status}
                          onChange={(e) => setFilters((f) => ({ ...f, status: e.target.value }))}
                        >
                          <option value="all">{t.all}</option>
                          <option value="pending">{t.statusPending}</option>
                          <option value="in_progress">{t.statusProgress}</option>
                          <option value="overdue">{t.statusOverdue}</option>
                          <option value="completed">{t.statusDone}</option>
                        </select>
                      </label>

                      <label className="tk-field">
                        <span>{t.filterPriority}</span>
                        <select
                          className="tk-select"
                          value={filters.priority}
                          onChange={(e) => setFilters((f) => ({ ...f, priority: e.target.value }))}
                        >
                          <option value="all">{t.all}</option>
                          <option value="urgent">{t.prioUrgent}</option>
                          <option value="high">{t.prioHigh}</option>
                          <option value="medium">{t.prioMedium}</option>
                          <option value="low">{t.prioLow}</option>
                        </select>
                      </label>

                      <label className="tk-field tk-grow">
                        <span>{t.filterSearch}</span>
                        <input
                          className="tk-input"
                          value={filters.q}
                          placeholder={t.searchPlaceholder}
                          onChange={(e) => setFilters((f) => ({ ...f, q: e.target.value }))}
                        />
                      </label>

                      <label className="tk-field" style={{ flex: '0 0 auto' }}>
                        <span>&nbsp;</span>
                        <span className="iq-chip">
                          <input
                            type="checkbox"
                            checked={filters.includeDone}
                            onChange={(e) => setFilters((f) => ({ ...f, includeDone: e.target.checked }))}
                          />{' '}
                          {t.showDone}
                        </span>
                      </label>
                    </div>

                    {loading && !board ? (
                      <div className="tk-empty">{t.loading}</div>
                    ) : sortedTasks.length === 0 ? (
                      <div className="tk-empty">
                        <div><b>{t.emptyTitle}</b></div>
                        <div>{t.emptyHint}</div>
                      </div>
                    ) : (
                      <div className="tk-list">
                        {grouped.map((group) => {
                          const late = group.tasks.filter(
                            (task) => task.dueAt && new Date(task.dueAt).getTime() < now.getTime() && !['completed', 'cancelled'].includes(task.status),
                          ).length;
                          return (
                            <div className="tk-group" key={group.key}>
                              {group.name && (
                                <div className="tk-group-hd">
                                  <span>{group.name}</span>
                                  <span className="tk-count">{group.tasks.length}</span>
                                  {group.note && <span className="tk-evidence">{group.note}</span>}
                                  {late > 0 && <span className="tk-group-late">{late} {t.groupLate}</span>}
                                </div>
                              )}
                              {group.tasks.map((task) => {
                                const done = ['completed', 'cancelled'].includes(task.status);
                                const due = task.dueAt ? new Date(task.dueAt) : null;
                                const isLate = !!due && due.getTime() < now.getTime() && !done;
                                const assignee = task.assigneeId ? staffById.get(task.assigneeId) : undefined;
                                return (
                                  <article className={`tk-task ${isLate ? 'is-late' : ''} ${done ? 'is-done' : ''}`} key={task.id}>
                                    <button
                                      type="button"
                                      className={`tk-check ${done ? 'is-on' : ''}`}
                                      aria-label={done ? t.actReopen : t.actDone}
                                      disabled={!canWrite}
                                      onClick={() => toggleDone(task)}
                                    >
                                      {done ? '✓' : ''}
                                    </button>

                                    <div className="tk-main">
                                      <div className="tk-title">{task.title}</div>
                                      <div className="tk-meta">
                                        <span className={`iq-chip ${isLate ? 'bad' : due ? 'cyan' : ''}`}>
                                          {due ? relativeCairoLabel(due, now, lang) : t.noDue}
                                        </span>
                                        {due && <span className="iq-chip">{formatCairo(due, lang, true)}</span>}
                                        <span className={`iq-chip ${task.priority === 'urgent' ? 'bad' : task.priority === 'high' ? 'warn' : ''}`}>
                                          {t[PRIORITY_LABEL_KEY[task.priority] ?? 'prioMedium']}
                                        </span>
                                        <span className="iq-chip">{t[TYPE_LABEL_KEY[task.type] ?? 'typeOther']}</span>
                                        {task.status !== 'pending' && !done && (
                                          <span className="iq-chip warn">{t[STATUS_LABEL_KEY[task.status] ?? 'statusPending']}</span>
                                        )}
                                        {task.source === 'auto' && <span className="iq-chip gold">{t.sourceAuto}</span>}
                                        {task.source === 'system' && <span className="iq-chip">{t.sourceSystem}</span>}
                                        {task.linkedType && (
                                          <span className="iq-chip">
                                            {t[LINKED_LABEL_KEY[task.linkedType] ?? 'linkedLead']}
                                            {task.linkedId ? ` · ${task.linkedId}` : ''}
                                          </span>
                                        )}
                                        {task.assignedByName && (
                                          <span className="iq-chip gold">
                                            {t.assignedByChip}: {task.assignedByName}
                                          </span>
                                        )}
                                        {task.createdByName && task.createdByName !== task.assignedByName && (
                                          <span className="iq-chip">
                                            {t.addedByChip}: {task.createdByName}
                                          </span>
                                        )}
                                        {done && task.completedByName && (
                                          <span className="iq-chip ok">
                                            ✓ {t.doneByChip}: {task.completedByName}
                                            {task.completedAt ? ` · ${formatCairo(new Date(task.completedAt), lang, true)}` : ''}
                                          </span>
                                        )}
                                        {task.deferDays ? (
                                          <span className="iq-chip warn">
                                            {t.promisedChip}: {task.deferDays} {t.days}
                                          </span>
                                        ) : null}
                                        {!canManage && assignee && <span className="iq-chip">{assignee.name}</span>}
                                        {task.reminderSentAt && <span className="iq-chip ok">🔔 {t.reminded}</span>}
                                        {!task.reminderSentAt && task.reminderStatus === 'skipped_no_channel' && (
                                          <span className="iq-chip warn">{t.noChannel}</span>
                                        )}
                                      </div>
                                      {task.notes && <div className="tk-note">{task.notes}</div>}
                                    </div>

                                    <div className="tk-actions">
                                      <button
                                        type="button"
                                        className="iq-btn iq-btn-ghost iq-btn-sm"
                                        onClick={() => void openPreview(task.id)}
                                      >
                                        🔔 {t.previewReminder}
                                      </button>
                                      {!done && (
                                        <button type="button" className="iq-btn iq-btn-green iq-btn-sm" disabled={!canWrite} onClick={() => void patchTask(task, { status: 'completed' })}>
                                          {t.actDoneShort}
                                        </button>
                                      )}
                                      {!done && (
                                        <button
                                          type="button"
                                          className="iq-btn iq-btn-ghost iq-btn-sm"
                                          disabled={!canWrite}
                                          onClick={() => {
                                            const who = window.prompt(t.waitPrompt, '');
                                            if (who !== null) void patchTask(task, { status: 'waiting', waitingOn: who || null });
                                          }}
                                        >
                                          {t.actWait}
                                        </button>
                                      )}
                                      {!done && (
                                        <button
                                          type="button"
                                          className="iq-btn iq-btn-ghost iq-btn-sm"
                                          disabled={!canWrite}
                                          onClick={() => {
                                            const days = window.prompt(t.deferPrompt, '3');
                                            if (days === null) return;
                                            const parsed = Number(days);
                                            if (!Number.isFinite(parsed) || parsed < 1 || parsed > 90) return;
                                            void patchTask(task, { status: 'deferred', deferDays: parsed });
                                          }}
                                        >
                                          {t.actDefer}
                                        </button>
                                      )}
                                      {!done && task.status !== 'in_progress' && (
                                        <button type="button" className="iq-btn iq-btn-ghost iq-btn-sm" disabled={!canWrite} onClick={() => void patchTask(task, { status: 'in_progress' })}>
                                          {t.actStart}
                                        </button>
                                      )}
                                      {!done && (
                                        <button type="button" className="iq-btn iq-btn-ghost iq-btn-sm" disabled={!canWrite} onClick={() => void patchTask(task, { status: 'cancelled' })}>
                                          {t.actCancel}
                                        </button>
                                      )}
                                      {canManage && (
                                        <button type="button" className="iq-btn iq-btn-ghost iq-btn-sm" onClick={() => void deleteTask(task)}>
                                          {t.actDelete}
                                        </button>
                                      )}
                                    </div>
                                  </article>
                                );
                              })}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                <div className="iq-panel">
                  <div className="iq-panel-inner">
                    <div className="iq-panel-hd">
                      <span className="iq-panel-ic">➕</span>
                      <span className="iq-panel-title">{t.newTask}</span>
                    </div>
                    <div className="iq-panel-bd">
                      <label className="tk-field">
                        <span>{t.taskTitle}</span>
                        <input
                          className="tk-input"
                          value={draft.title}
                          placeholder={t.taskTitlePlaceholder}
                          onChange={(e) => setDraft((d) => ({ ...d, title: e.target.value }))}
                          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) void createTask(); }}
                        />
                      </label>
                      <label className="tk-field">
                        <span>{t.taskNotes}</span>
                        <textarea
                          className="tk-textarea"
                          value={draft.notes}
                          placeholder={t.taskNotesPlaceholder}
                          onChange={(e) => setDraft((d) => ({ ...d, notes: e.target.value }))}
                        />
                      </label>
                      <div className="tk-row-2">
                        <label className="tk-field">
                          <span>{t.taskDate}</span>
                          <input
                            type="date"
                            className="tk-input"
                            value={draft.date}
                            onChange={(e) => setDraft((d) => ({ ...d, date: e.target.value }))}
                          />
                        </label>
                        <label className="tk-field">
                          <span>{t.taskTime}</span>
                          <input
                            type="time"
                            className="tk-input"
                            value={draft.time}
                            onChange={(e) => setDraft((d) => ({ ...d, time: e.target.value }))}
                          />
                        </label>
                      </div>
                      <div className="tk-row-2">
                        <label className="tk-field">
                          <span>{t.taskPriority}</span>
                          <select
                            className="tk-select"
                            value={draft.priority}
                            onChange={(e) => setDraft((d) => ({ ...d, priority: e.target.value }))}
                          >
                            <option value="low">{t.prioLow}</option>
                            <option value="medium">{t.prioMedium}</option>
                            <option value="high">{t.prioHigh}</option>
                            <option value="urgent">{t.prioUrgent}</option>
                          </select>
                        </label>
                        <label className="tk-field">
                          <span>{t.remindLead}</span>
                          <select
                            className="tk-select"
                            value={draft.remindLeadMinutes}
                            onChange={(e) => setDraft((d) => ({ ...d, remindLeadMinutes: e.target.value }))}
                          >
                            <option value="30">{t.lead30}</option>
                            <option value="60">{t.lead60}</option>
                            <option value="1440">{t.lead1440}</option>
                            <option value="0">{t.leadNone}</option>
                          </select>
                        </label>
                        <label className="tk-field">
                          <span>{t.taskAssignee}</span>
                          <select
                            className="tk-select"
                            value={draft.assigneeId}
                            disabled={!canManage}
                            onChange={(e) => setDraft((d) => ({ ...d, assigneeId: e.target.value }))}
                          >
                            <option value="">{canManage ? t.me : me?.name ?? t.me}</option>
                            {(board?.staff ?? []).map((member) => (
                              <option key={member.id} value={member.id}>
                                {member.name}
                              </option>
                            ))}
                          </select>
                        </label>
                      </div>
                      <button
                        type="button"
                        className="iq-btn iq-btn-gold"
                        disabled={creating || !canWrite || !draft.title.trim()}
                        onClick={() => void createTask()}
                      >
                        {creating ? t.adding : `+ ${t.add}`}
                      </button>
                      {!canWrite && <div className="tk-banner is-info">{t.readOnly}</div>}
                    </div>
                  </div>
                </div>

                <div className="iq-panel">
                  <div className="iq-panel-inner">
                    <div className="iq-panel-hd">
                      <span className="iq-panel-ic">🧠</span>
                      <span className="iq-panel-title">{t.capture}</span>
                    </div>
                    <div className="iq-panel-bd">
                      <div className="tk-evidence">{t.captureHint}</div>
                      <textarea
                        className="tk-textarea"
                        value={noteText}
                        placeholder={t.capturePlaceholder}
                        onChange={(e) => { setNoteText(e.target.value); setCaptureRan(false); }}
                      />
                      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                        <button
                          type="button"
                          className="iq-btn iq-btn-ghost"
                          disabled={capturing || !noteText.trim()}
                          onClick={() => void analyzeNote()}
                        >
                          {capturing ? t.analyzing : t.analyze}
                        </button>
                        {proposals.length > 0 && (
                          <button type="button" className="iq-btn iq-btn-green" disabled={capturing} onClick={() => void addSelectedProposals()}>
                            + {t.addSelected}
                          </button>
                        )}
                      </div>

                      {captureRan && proposals.length === 0 && (
                        <div className="tk-banner is-info">{t.noProposals}</div>
                      )}

                      {proposals.length > 0 && (
                        <div className="tk-proposals">
                          {proposals.map((proposal, index) => (
                            <div className={`tk-proposal ${proposal.selected ? '' : 'is-off'}`} key={proposal.key}>
                              <div className="tk-proposal-hd">
                                <input
                                  type="checkbox"
                                  checked={proposal.selected}
                                  onChange={(e) =>
                                    setProposals((list) =>
                                      list.map((item, i) => (i === index ? { ...item, selected: e.target.checked } : item)),
                                    )
                                  }
                                />
                                <span className="iq-chip">{t[TYPE_LABEL_KEY[proposal.type] ?? 'typeOther']}</span>
                                <span className={`iq-chip ${proposal.confidence >= 0.8 ? 'ok' : proposal.confidence >= 0.5 ? 'warn' : 'bad'}`}>
                                  {t.confidence} {Math.round(proposal.confidence * 100)}%
                                </span>
                              </div>
                              <input
                                className="tk-input"
                                value={proposal.title}
                                onChange={(e) =>
                                  setProposals((list) =>
                                    list.map((item, i) => (i === index ? { ...item, title: e.target.value } : item)),
                                  )
                                }
                              />
                              <div className="tk-row-2">
                                <label className="tk-field">
                                  <span>{t.taskDate}</span>
                                  <input
                                    type="date"
                                    className="tk-input"
                                    value={proposal.date}
                                    onChange={(e) =>
                                      setProposals((list) =>
                                        list.map((item, i) => (i === index ? { ...item, date: e.target.value } : item)),
                                      )
                                    }
                                  />
                                </label>
                                <label className="tk-field">
                                  <span>{t.taskTime}</span>
                                  <input
                                    type="time"
                                    className="tk-input"
                                    value={proposal.time}
                                    onChange={(e) =>
                                      setProposals((list) =>
                                        list.map((item, i) => (i === index ? { ...item, time: e.target.value } : item)),
                                      )
                                    }
                                  />
                                </label>
                              </div>
                              {proposal.evidence.length > 0 && (
                                <div className="tk-evidence">
                                  {t.evidence}: <b>{proposal.evidence.join(' · ')}</b>
                                </div>
                              )}
                              {proposal.assumptions.length > 0 && (
                                <div className="tk-assume">
                                  {t.assumptions}: {proposal.assumptions.join(' · ')}
                                </div>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                </div>

                <div className="iq-panel">
                  <div className="iq-panel-inner">
                    <div className="iq-panel-hd">
                      <span className="iq-panel-ic">👥</span>
                      <span className="iq-panel-title">{t.team}</span>
                      <span className="iq-panel-meta">{t.teamHint}</span>
                    </div>
                    <div className="iq-panel-bd">
                      {canManage && <div className="tk-evidence" style={{ marginBottom: 8 }}>{t.linkSelfHint}</div>}
                      {(board?.teamLoad ?? board?.staff ?? []).map((member) => {
                        // The most urgent open task for this person, which is the
                        // one a chase would be about.
                        const mine = sortedTasks
                          .filter((task) => task.assigneeId === member.id && !['completed', 'cancelled'].includes(task.status))
                          .sort((a, b) => {
                            const at = a.dueAt ? new Date(a.dueAt).getTime() : Number.MAX_SAFE_INTEGER;
                            const bt = b.dueAt ? new Date(b.dueAt).getTime() : Number.MAX_SAFE_INTEGER;
                            return at - bt;
                          });
                        const next = mine[0] ?? null;
                        return (
                          <div className="tk-staff-row" key={member.id} style={{ flexWrap: 'wrap', gap: 6 }}>
                            <span className="tk-staff-name">{member.name}</span>
                            <span className="tk-staff-role">{member.role}</span>
                            <span className="iq-chip">{fmtCount(member.open ?? member.openTasks)} {t.openCount}</span>
                            {(member.overdue ?? 0) > 0 && (
                              <span className="iq-chip bad">{fmtCount(member.overdue ?? 0)} {t.colOverdue}</span>
                            )}
                            {(member.dueToday ?? 0) > 0 && (
                              <span className="iq-chip warn">{fmtCount(member.dueToday ?? 0)} {t.colToday}</span>
                            )}
                            {member.nextDueAt && (
                              <span className="iq-chip">{t.colNext}: {formatCairo(new Date(member.nextDueAt), lang, true)}</span>
                            )}
                            <span
                              className={`iq-chip ${member.reachable ? 'ok' : member.laneOnly ? 'gold' : 'warn'}`}
                              title={member.channelReason ?? ''}
                            >
                              🔔 {member.reachable ? t.chProfile : member.laneOnly ? t.chLane : t.chNone}
                            </span>
                            {canManage && member.reachable && (
                              <button
                                type="button"
                                className="iq-btn iq-btn-ghost iq-btn-sm"
                                disabled={linkBusy === member.id}
                                onClick={() => void saveTelegramChat(member.id, null)}
                              >
                                {t.linkClear}
                              </button>
                            )}
                            {canManage && !member.reachable && (
                              <span style={{ display: 'inline-flex', gap: 4, alignItems: 'center' }}>
                                <input
                                  className="tk-input"
                                  style={{ maxWidth: 132 }}
                                  inputMode="numeric"
                                  placeholder={t.linkPlaceholder}
                                  aria-label={`${t.linkTelegram} — ${member.name}`}
                                  value={linkDrafts[member.id] ?? ''}
                                  onChange={(e) =>
                                    setLinkDrafts((drafts) => ({ ...drafts, [member.id]: e.target.value }))
                                  }
                                />
                                <button
                                  type="button"
                                  className="iq-btn iq-btn-sm"
                                  disabled={linkBusy === member.id || !(linkDrafts[member.id] ?? '').trim()}
                                  onClick={() =>
                                    void saveTelegramChat(member.id, (linkDrafts[member.id] ?? '').trim())
                                  }
                                >
                                  {t.linkTelegram}
                                </button>
                              </span>
                            )}
                            {next && (
                              <button
                                type="button"
                                className="iq-btn iq-btn-ghost iq-btn-sm"
                                onClick={() => void openPreview(next.id)}
                              >
                                {t.previewReminder}
                              </button>
                            )}
                          </div>
                        );
                      })}
                      {(board?.staff ?? []).length === 0 && <div className="tk-empty">{t.loading}</div>}
                    </div>
                  </div>
                </div>
              </div>
            </section>
          </div>
        </div>
      </div>

      {preview && (
        <div className="tk-preview" role="dialog" aria-label={t.previewTitle}>
          <div className="tk-preview-hd">
            <b>{t.previewTitle}</b>
            {preview.data?.assignee && <span className="tk-staff-role">{preview.data.assignee.name}</span>}
            <button
              type="button"
              className="iq-btn iq-btn-ghost iq-btn-sm"
              onClick={() => setPreview(null)}
              style={{ marginInlineStart: 'auto' }}
            >
              {t.previewClose}
            </button>
          </div>
          <div className="tk-preview-bd">
            {preview.loading && <div className="tk-evidence">{t.previewLoading}</div>}
            {!preview.loading && !preview.data && <div className="tk-banner is-bad">{t.previewErr}</div>}
            {preview.data && (
              <>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 8 }}>
                  <span className={`iq-chip ${preview.data.channel.reachable ? (preview.data.channel.source === 'profile' ? 'ok' : 'gold') : 'warn'}`} title={preview.data.channel.reason}>
                    🔔 {preview.data.channel.reachable
                      ? preview.data.channel.source === 'profile'
                        ? `${t.chProfile} ${preview.data.channel.chatIdMasked ?? ''}`.trim()
                        : t.chLane
                      : t.chNone}
                  </span>
                  {preview.data.state.alreadySent && <span className="iq-chip ok">{t.previewAlreadySent}</span>}
                  {preview.data.state.closed && <span className="iq-chip">{t.previewClosed}</span>}
                  {!preview.data.state.hasDueDate && <span className="iq-chip warn">{t.previewNoDate}</span>}
                  {preview.data.state.hasDueDate && !preview.data.state.closed && !preview.data.state.alreadySent && (
                    <span className={`iq-chip ${preview.data.state.dueForReminder ? 'bad' : ''}`}>
                      {preview.data.state.dueForReminder ? t.previewDue : t.previewNotYet}
                    </span>
                  )}
                </div>
                {/* The message exactly as it would be sent; Telegram markup shown as text. */}
                <pre className="tk-preview-msg">
                  {preview.data.message.replace(/<[^>]+>/g, '')}
                </pre>
                <div className="tk-evidence">
                  {preview.data.sendingEnabled ? t.previewSendingOn : t.previewSendingOff}
                </div>
                {canManage &&
                  preview.data.channel.reachable &&
                  preview.data.sendingEnabled &&
                  !preview.data.state.closed &&
                  !preview.data.state.alreadySent && (
                    <div style={{ marginTop: 8 }}>
                      <button
                        type="button"
                        className="iq-btn iq-btn-sm"
                        disabled={sendBusy === preview?.data?.task.id}
                        onClick={() => void sendReminderNow(preview?.data?.task.id ?? '')}
                      >
                        {sendBusy === preview?.data?.task.id ? t.sendNowBusy : t.sendNow}
                      </button>
                    </div>
                  )}
              </>
            )}
          </div>
        </div>
      )}

      {toast && <div className={`tk-toast is-${toast.kind}`}>{toast.message}</div>}
    </div>
  );
}
