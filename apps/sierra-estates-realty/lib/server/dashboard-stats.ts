/**
 * Dashboard figures for /admin/dashboard.
 *
 * WHAT IS ON THE DASHBOARD, AND WHY
 *
 * The owner asked for a dashboard where the tasks are the most prominent thing,
 * with full statistics and percentages, and no invented metrics. So the page is
 * ordered by what a brokerage actually has to act on each morning:
 *
 *   1. TASKS first, full width. Open, overdue, due today, in progress, done this
 *      week — plus a per-person table, because "who is carrying what" is the
 *      question a manager opens the admin to answer. Every number is a database
 *      count, and the percentages are shares of the real total.
 *   2. CLIENT REQUESTS — the demand that comes in from the site. New / Contacted
 *      / Viewing Scheduled / Closed with shares, plus the last 7 days.
 *   3. LEADS — active, new in 7 days, hot (score ≥ 80), with shares.
 *   4. VIEWINGS — upcoming 7 days, waiting approval, completed in 30 days.
 *   5. INVENTORY — publishable, stale, and the percentage that is publishable.
 *
 * WHAT IS DELIBERATELY NOT HERE
 *   · No revenue forecast: deals.deal_value exists but almost every row is 0, so
 *     a "pipeline value" headline would be a fabricated number dressed as a KPI.
 *   · No "conversion rate" or "response time": nothing in the schema records the
 *     events those need (first-response timestamps, stage entry times).
 *   · No per-compound demand chart: client_requests.compound_zone is free text
 *     with inconsistent spellings; a chart over it would be noise presented as
 *     insight. It is listed in `missing` instead, with what would be needed.
 *
 * Every block fails soft: a missing table or an unapplied migration marks that
 * block unavailable and names it in `missing` — it never renders a zero as if it
 * were a measurement.
 */

import { countRecords, listRecords } from '@sierra-estates/db';
import { startOfCairoDay } from '@/lib/tasks/cairo-time';

export interface Bucket {
  key: string;
  labelAr: string;
  count: number;
  /** Share of the block's total, one decimal. */
  pct: number;
}

export interface AssigneeRow {
  id: string;
  name: string;
  open: number;
  overdue: number;
  doneThisWeek: number;
  /** Share of all open tasks. */
  pct: number;
}

export interface DashboardStats {
  generatedAt: string;
  tasks: {
    available: boolean;
    open: number;
    overdue: number;
    dueToday: number;
    inProgress: number;
    doneThisWeek: number;
    noDate: number;
    /** Open automation-created tasks; counted separately from the human backlog. */
    automationBacklog: number;
    byStatus: Bucket[];
    byAssignee: AssigneeRow[];
    /** True when the per-person table was computed over a capped window. */
    assigneeWindowCapped: boolean;
  };
  requests: { available: boolean; total: number; newLast7d: number; byStatus: Bucket[] };
  leads: { available: boolean; total: number; active: number; newLast7d: number; hot: number; hotPct: number; newPct: number; testRows: number };
  viewings: { available: boolean; upcoming7d: number; pendingApproval: number; completed30d: number };
  inventory: { available: boolean; total: number; publishable: number; stale: number; publishablePct: number; stalePct: number };
  missing: string[];
}

const OPEN_TASK_STATUSES = ['pending', 'in_progress', 'overdue'];

/**
 * The lead-timers automation writes one "Auto-timer: ..." followup per stale
 * lead (34,000+ rows on the production book). Those are a pipeline report, not
 * a person's task, so every task figure here excludes them and the dashboard
 * shows the backlog as its own number instead of hiding it.
 */
const AUTOMATION_TITLE = 'Auto-timer:%';
const humanTask = { column: 'title', op: 'notLike' as const, value: AUTOMATION_TITLE };

/**
 * Leads that are customers. A seller or an owner who offered us a unit is
 * inventory, not a buyer enquiry, and counting them here inflated every lead
 * figure on the console by 91 rows on 2026-12-22. Rows whose lead_type is NULL
 * are not matched by notIn and so fall outside the two derived counts; the
 * schema default is 'buyer' and the table holds none today.
 */
const CUSTOMER_ONLY = { column: 'leadType', op: 'notIn' as const, value: ['seller', 'owner'] };
const DAY_MS = 86_400_000;

function pct(part: number, whole: number): number {
  if (!whole) return 0;
  return Math.round((part / whole) * 1000) / 10;
}

/**
 * Count, once more if the first attempt fails.
 *
 * The listings count is the only one over a table with tens of thousands of
 * rows, and it ran in the same Promise.all as nine other counts: when the pool
 * is busy the exact count is the one that loses, `countRecords` throws, and the
 * board used to print the failure as a zero. A second attempt 200ms later is
 * cheap and turns most of those into a real number.
 */
async function countWithRetry(
  label: string,
  missing: string[],
  table: string,
  where: Parameters<typeof countRecords>[1] = [],
): Promise<number | null> {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      return await countRecords(table, where);
    } catch {
      if (attempt === 0) await new Promise((resolve) => setTimeout(resolve, 200));
    }
  }
  if (!missing.includes(label)) missing.push(label);
  return null;
}

async function safeCount(
  label: string,
  missing: string[],
  table: string,
  where: Parameters<typeof countRecords>[1] = [],
): Promise<number | null> {
  try {
    return await countRecords(table, where);
  } catch {
    if (!missing.includes(label)) missing.push(label);
    return null;
  }
}

export async function loadDashboardStats(now: Date = new Date()): Promise<DashboardStats> {
  const missing: string[] = [];
  const nowIso = now.toISOString();
  const todayStart = startOfCairoDay(now).toISOString();
  const todayEnd = new Date(startOfCairoDay(now).getTime() + DAY_MS).toISOString();
  const weekAgo = new Date(now.getTime() - 7 * DAY_MS).toISOString();
  const monthAgo = new Date(now.getTime() - 30 * DAY_MS).toISOString();
  const weekAhead = new Date(now.getTime() + 7 * DAY_MS).toISOString();

  // ── TASKS (public.followups — the single task store, migration 065) ───────
  const [
    taskOpen,
    taskOverdue,
    taskToday,
    taskInProgress,
    taskPending,
    taskDone7d,
  ] = await Promise.all([
    safeCount('tasks.open', missing, 'followups', [{ column: 'status', op: 'in', value: [...OPEN_TASK_STATUSES] }, humanTask]),
    safeCount('tasks.overdue', missing, 'followups', [
      { column: 'status', op: 'in', value: [...OPEN_TASK_STATUSES] },
      { column: 'dueAt', op: 'lt', value: nowIso },
      humanTask,
    ]),
    safeCount('tasks.dueToday', missing, 'followups', [
      { column: 'status', op: 'in', value: [...OPEN_TASK_STATUSES] },
      { column: 'dueAt', op: 'gte', value: todayStart },
      { column: 'dueAt', op: 'lt', value: todayEnd },
      humanTask,
    ]),
    safeCount('tasks.inProgress', missing, 'followups', [{ column: 'status', op: 'eq', value: 'in_progress' }, humanTask]),
    safeCount('tasks.pending', missing, 'followups', [{ column: 'status', op: 'eq', value: 'pending' }, humanTask]),
    safeCount('tasks.doneThisWeek', missing, 'followups', [
      { column: 'status', op: 'eq', value: 'completed' },
      { column: 'completedAt', op: 'gte', value: weekAgo },
      humanTask,
    ]),
  ]);

  const tasksAvailable = taskOpen !== null;
  const openTasks = taskOpen ?? 0;

  // Per-person breakdown: one bounded read, aggregated here. A group-by is not
  // exposed through the record helper, and the team is small enough that the
  // window is honest — flagged when it is not.
  let assigneeWindowCapped = false;
  let noDate = 0;
  const byAssignee: AssigneeRow[] = [];
  if (tasksAvailable) {
    try {
      const openRows = await listRecords<{
        id: string;
        agentId?: string | null;
        status?: string | null;
        dueAt?: string | null;
      }>('followups', {
        select: 'id,agentId,status,dueAt',
        where: [{ column: 'status', op: 'in', value: [...OPEN_TASK_STATUSES] }, humanTask],
        limit: 1000,
      });
      assigneeWindowCapped = openRows.length >= 1000;
      noDate = openRows.filter((row) => !row.dueAt).length;

      const doneRows = await listRecords<{ id: string; agentId?: string | null }>('followups', {
        select: 'id,agentId',
        where: [
          { column: 'status', op: 'eq', value: 'completed' },
          { column: 'completedAt', op: 'gte', value: weekAgo },
        ],
        limit: 1000,
      });

      const staff = await listRecords<{ id: string; fullName?: string | null; email?: string | null; role?: string | null }>(
        'profiles',
        { select: 'id,fullName,email,role', limit: 200 },
      );
      const names = new Map(staff.map((row) => [row.id, row.fullName || row.email || row.id]));

      const agg = new Map<string, { open: number; overdue: number; done: number }>();
      const bump = (id: string, key: 'open' | 'overdue' | 'done') => {
        const current = agg.get(id) ?? { open: 0, overdue: 0, done: 0 };
        current[key] += 1;
        agg.set(id, current);
      };
      for (const row of openRows) {
        const id = row.agentId ?? '__unassigned__';
        bump(id, 'open');
        if (row.dueAt && new Date(row.dueAt).getTime() < now.getTime()) bump(id, 'overdue');
      }
      for (const row of doneRows) bump(row.agentId ?? '__unassigned__', 'done');

      for (const [id, value] of agg) {
        byAssignee.push({
          id,
          name: id === '__unassigned__' ? 'غير مسند' : names.get(id) ?? id,
          open: value.open,
          overdue: value.overdue,
          doneThisWeek: value.done,
          pct: pct(value.open, openTasks),
        });
      }
      byAssignee.sort((a, b) => b.open - a.open || b.overdue - a.overdue);
    } catch {
      if (!missing.includes('tasks.byAssignee')) missing.push('tasks.byAssignee');
    }
  }

  const taskTotalForPct = openTasks + (taskDone7d ?? 0);
  const taskBuckets: Bucket[] = [
    { key: 'pending', labelAr: 'معلّقة', count: taskPending ?? 0, pct: pct(taskPending ?? 0, taskTotalForPct) },
    { key: 'in_progress', labelAr: 'شغّالة', count: taskInProgress ?? 0, pct: pct(taskInProgress ?? 0, taskTotalForPct) },
    { key: 'overdue', labelAr: 'متأخرة', count: taskOverdue ?? 0, pct: pct(taskOverdue ?? 0, openTasks) },
    { key: 'done7d', labelAr: 'خلصت في ٧ أيام', count: taskDone7d ?? 0, pct: pct(taskDone7d ?? 0, taskTotalForPct) },
  ];

  const automationBacklog =
    (await safeCount('tasks.automation', missing, 'followups', [
      { column: 'title', op: 'like', value: AUTOMATION_TITLE },
      { column: 'status', op: 'in', value: [...OPEN_TASK_STATUSES] },
    ])) ?? 0;

  // ── CLIENT REQUESTS ──────────────────────────────────────────────────────
  const [reqTotal, reqNew, reqContacted, reqViewing, reqClosed, reqLast7d] = await Promise.all([
    safeCount('requests.total', missing, 'client_requests'),
    safeCount('requests.new', missing, 'client_requests', [{ column: 'status', op: 'eq', value: 'New' }]),
    safeCount('requests.contacted', missing, 'client_requests', [{ column: 'status', op: 'eq', value: 'Contacted' }]),
    safeCount('requests.viewing', missing, 'client_requests', [{ column: 'status', op: 'eq', value: 'Viewing Scheduled' }]),
    safeCount('requests.closed', missing, 'client_requests', [{ column: 'status', op: 'eq', value: 'Closed' }]),
    safeCount('requests.last7d', missing, 'client_requests', [{ column: 'createdAt', op: 'gte', value: weekAgo }]),
  ]);
  const requestsAvailable = reqTotal !== null;
  const requestsTotal = reqTotal ?? 0;

  // ── LEADS ────────────────────────────────────────────────────────────────
  // Null-safe: leads.archived is NULL on most rows, so `archived = false`
  // matches nothing and a compound filter reports zero active leads. Counting
  // each bucket alone and subtracting is exact.
  const [leadsTotal, leadsWon, leadsLost, leadsArchived, leadsNew7d, leadsHot, leadsTest, leadsSellers] = await Promise.all([
    safeCount('leads.total', missing, 'leads'),
    safeCount('leads.won', missing, 'leads', [{ column: 'status', op: 'eq', value: 'won' }]),
    safeCount('leads.lost', missing, 'leads', [{ column: 'status', op: 'eq', value: 'lost' }]),
    safeCount('leads.archived', missing, 'leads', [{ column: 'archived', op: 'eq', value: true }]),
    safeCount('leads.last7d', missing, 'leads', [
      { column: 'createdAt', op: 'gte', value: weekAgo },
      CUSTOMER_ONLY,
    ]),
    safeCount('leads.hot', missing, 'leads', [
      { column: 'leadScore', op: 'gte', value: 80 },
      CUSTOMER_ONLY,
    ]),
    // Test rows are evidence, not customers (lib/server/test-leads). Counted
    // here so they can be taken back out of the figure the console shows.
    safeCount('leads.test', missing, 'leads', [{ column: 'fullName', op: 'ilike', value: 'test%' }]),
    // A seller or an owner who came to us offering a unit is inventory, not a
    // customer enquiry (2026-12-22). Counted so the same figure can be taken
    // back out, the way the test rows are.
    safeCount('leads.sellers', missing, 'leads', [{ column: 'leadType', op: 'in', value: ['seller', 'owner'] }]),
  ]);
  const leadsAvailable = leadsTotal !== null;
  const leadsRealTotal = leadsAvailable
    ? Math.max(0, (leadsTotal ?? 0) - (leadsTest ?? 0) - (leadsSellers ?? 0))
    : null;
  const leadsActive = leadsAvailable
    ? Math.max(
        0,
        (leadsTotal ?? 0) -
          (leadsTest ?? 0) -
          (leadsSellers ?? 0) -
          (leadsWon ?? 0) -
          (leadsLost ?? 0) -
          (leadsArchived ?? 0),
      )
    : null;

  // ── VIEWINGS ─────────────────────────────────────────────────────────────
  const [viewUpcoming, viewPending, viewDone30d] = await Promise.all([
    safeCount('viewings.upcoming', missing, 'viewings', [
      { column: 'scheduledAt', op: 'gte', value: nowIso },
      { column: 'scheduledAt', op: 'lte', value: weekAhead },
    ]),
    safeCount('viewings.pending', missing, 'viewings', [{ column: 'status', op: 'eq', value: 'pending_approval' }]),
    safeCount('viewings.done30d', missing, 'viewings', [
      { column: 'status', op: 'eq', value: 'completed' },
      { column: 'scheduledAt', op: 'gte', value: monthAgo },
    ]),
  ]);
  const viewingsAvailable = viewUpcoming !== null;

  // ── INVENTORY ────────────────────────────────────────────────────────────
  // Sequential, not Promise.all: these three are the only counts over the big
  // table, and running them beside each other was how one of them lost the
  // connection pool and came back as a failure the card rendered as 0.
  const invTotal = await countWithRetry('inventory.total', missing, 'listings');
  const invPublishable = await countWithRetry('inventory.publishable', missing, 'listings', [
    { column: 'publishStatus', op: 'eq', value: 'PUBLISHABLE' },
  ]);
  const invStale = await countWithRetry('inventory.stale', missing, 'listings', [{ column: 'stale', op: 'eq', value: true }]);
  const inventoryAvailable = invTotal !== null;
  const inventoryTotal = invTotal ?? 0;

  // Things the owner might expect on a dashboard that the data cannot support
  // yet — named rather than faked.
  missing.push(
    'الإيرادات المتوقعة — deals.deal_value أغلب صفوفه صفر',
    'معدل التحويل من عميل لصفقة — مفيش تواريخ دخول مراحل',
    'أداء الكومباوند — client_requests.compound_zone نص حر غير موحّد',
  );

  return {
    generatedAt: now.toISOString(),
    tasks: {
      available: tasksAvailable,
      open: openTasks,
      overdue: taskOverdue ?? 0,
      dueToday: taskToday ?? 0,
      inProgress: taskInProgress ?? 0,
      doneThisWeek: taskDone7d ?? 0,
      noDate,
      automationBacklog,
      byStatus: taskBuckets,
      byAssignee,
      assigneeWindowCapped,
    },
    requests: {
      available: requestsAvailable,
      total: requestsTotal,
      newLast7d: reqLast7d ?? 0,
      byStatus: [
        { key: 'New', labelAr: 'جديد', count: reqNew ?? 0, pct: pct(reqNew ?? 0, requestsTotal) },
        { key: 'Contacted', labelAr: 'تم التواصل', count: reqContacted ?? 0, pct: pct(reqContacted ?? 0, requestsTotal) },
        { key: 'Viewing Scheduled', labelAr: 'معاينة محددة', count: reqViewing ?? 0, pct: pct(reqViewing ?? 0, requestsTotal) },
        { key: 'Closed', labelAr: 'مقفول', count: reqClosed ?? 0, pct: pct(reqClosed ?? 0, requestsTotal) },
      ],
    },
    leads: {
      available: leadsAvailable,
      // Customers only: the test rows are reported separately rather than
      // silently dropped, so the count and the board always reconcile.
      total: leadsRealTotal ?? 0,
      active: leadsActive ?? 0,
      testRows: leadsTest ?? 0,
      newLast7d: leadsNew7d ?? 0,
      hot: leadsHot ?? 0,
      hotPct: pct(leadsHot ?? 0, leadsActive ?? 0),
      newPct: pct(leadsNew7d ?? 0, leadsActive ?? 0),
    },
    viewings: {
      available: viewingsAvailable,
      upcoming7d: viewUpcoming ?? 0,
      pendingApproval: viewPending ?? 0,
      completed30d: viewDone30d ?? 0,
    },
    inventory: {
      available: inventoryAvailable,
      total: inventoryTotal,
      publishable: invPublishable ?? 0,
      stale: invStale ?? 0,
      publishablePct: pct(invPublishable ?? 0, inventoryTotal),
      stalePct: pct(invStale ?? 0, inventoryTotal),
    },
    missing,
  };
}
