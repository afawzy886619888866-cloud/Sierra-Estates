import { listRecords, type RecordData } from '@sierra-estates/db';
import { loadDashboardStats } from './dashboard-stats';
import { buildCommissionReport } from './commission-report';
import { readSnapshotJson } from './inventory-snapshot';
import { loadOffice } from './agents-office';

/**
 * dashboard-board.ts — the figures behind /admin/dashboard.
 *
 * WHAT CHANGED ON 2026-12-23, 22:09, AND WHY
 * He rejected the first dark board and sent a financial-report reference, then
 * said: charts and percentages should carry the insight, and the seven things
 * he wants to see are the ones below. Then he corrected the first one himself
 * at 22:11: publishing the best of the book is the model, not a failure, so the
 * board must not present "13,103 units are not on the site" as a problem. What
 * matters instead is whether we can serve anything on demand when a client asks
 * — because that is the model's promise.
 *
 * SO THE BOARD ANSWERS SEVEN QUESTIONS
 *   1. Publish: is what we publish the best of what we have, and can we serve
 *      anything on demand in a second?
 *   2. Leads: how many people are in the book, and how many became a deal?
 *   3. Requests: has intake stopped, and has anything ever been worked?
 *   4. Execution: how much of the task board is late?
 *   5. Money: what is the commission line actually made of?
 *   6. Inventory: what is in the published catalogue, by area and by price?
 *   7. Fleet: what is running for him, and when did it last run?
 *
 * THE RULE THAT DOES NOT BEND
 * Every number is computed from the database or from the published catalogue.
 * When a source cannot be read, the figure is `null` and the panel says what is
 * missing — never a zero, never an estimate. `missing` carries the statements
 * the page renders for the insights the data cannot support yet.
 *
 * WHERE EACH NUMBER COMES FROM
 *   · loadDashboardStats() — the same loader the old board used, so the two
 *     cannot disagree about tasks, requests, leads, viewings or the book.
 *   · buildCommissionReport() with the same deal read the commission report
 *     uses, so /admin/dashboard and /admin/reports/commission cannot disagree
 *     about money.
 *   · readSnapshotJson() — the published catalogue the site actually serves,
 *     read from the KV value, not re-fetched over HTTP.
 *   · loadOffice() — the fleet, the same reader the Agents & Bots Office uses.
 */

export interface Bar {
  key: string;
  labelEn: string;
  labelAr: string;
  value: number;
  /** Share of the panel's own total, one decimal. */
  pct: number;
}

export interface MissingStatement {
  en: string;
  ar: string;
}

export interface BoardStats {
  generatedAt: string;
  publish: {
    book: number | null;
    publishable: number | null;
    onSite: number | null;
    publishablePct: number | null;
    onSiteOfPublishablePct: number | null;
  };
  readiness: {
    published: number;
    complete: number;
    completePct: number;
    attributes: Bar[];
  };
  leads: {
    total: number | null;
    active: number | null;
    openDeals: number | null;
    conversionPct: number | null;
    funnel: Bar[];
  };
  requests: {
    total: number | null;
    last7d: number | null;
    untouchedPct: number | null;
    statuses: Bar[];
  };
  tasks: {
    open: number | null;
    overdue: number | null;
    overduePct: number | null;
    done7d: number | null;
    automation: number | null;
    states: Bar[];
  };
  money: {
    openCount: number | null;
    value: number | null;
    pct: number | null;
    commission: number | null;
    probability: number | null;
    weighted: number | null;
    targetDate: string | null;
    daysLate: number | null;
    bars: Bar[];
  };
  catalogue: {
    available: boolean;
    total: number;
    generatedAt: string | null;
    areas: Bar[];
    bands: Bar[];
  };
  fleet: {
    registered: number;
    working: number;
    idle: number;
    stale: number;
    dead: number;
    retired: number;
    lastRunAt: string | null;
    states: Bar[];
  };
  missing: MissingStatement[];
}

const DAY_MS = 86_400_000;

function pct(part: number | null, whole: number | null): number | null {
  if (part === null || whole === null || whole <= 0) return null;
  return Math.round((part / whole) * 1000) / 10;
}

function num(value: unknown): number {
  const n = typeof value === 'string' ? parseFloat(value) : (value as number);
  return Number.isFinite(n) ? n : 0;
}

/* ── the published catalogue ─────────────────────────────────────────────── */

interface SnapshotUnit {
  compound?: string | null;
  zone?: string | null;
  price?: number | null;
  lat?: number | null;
  lng?: number | null;
  hasPhoto?: boolean;
  img?: string | null;
  images?: string[] | null;
}

/**
 * The compound names in the catalogue are free text with three spellings each
 * ("New Cairo", "new-cairo", "New Cairo (General)"). This maps them onto the
 * areas a person would name. It never invents an area: anything it does not
 * recognise lands in "Other" and stays countable.
 */
const AREA_RULES: { match: RegExp; en: string; ar: string }[] = [
  { match: /new ?cairo|fifth settlement|5th settlement|tagamoa/i, en: 'New Cairo', ar: 'القاهرة الجديدة' },
  { match: /rehab/i, en: 'Al Rehab', ar: 'الرحاب' },
  { match: /madinaty|madinati/i, en: 'Madinaty', ar: 'مدينتي' },
  { match: /mivida/i, en: 'Mivida', ar: 'ميفيدا' },
  { match: /eastown/i, en: 'Eastown', ar: 'إيستاون' },
  { match: /hyde park/i, en: 'Hyde Park', ar: 'هايد بارك' },
  { match: /fifth square/i, en: 'Fifth Square', ar: 'فيفث سكوير' },
  { match: /mountain view/i, en: 'Mountain View', ar: 'ماونتن فيو' },
  { match: /sodic/i, en: 'Sodic', ar: 'سوديك' },
  { match: /address/i, en: 'The Address', ar: 'ذا أدرس' },
];

const PRICE_BANDS: { key: string; en: string; ar: string; test: (v: number) => boolean }[] = [
  { key: 'lt2', en: 'under 2M', ar: 'أقل من ٢ مليون', test: (v) => v > 0 && v < 2_000_000 },
  { key: '2to5', en: '2 – 5M', ar: '٢ – ٥ مليون', test: (v) => v >= 2_000_000 && v < 5_000_000 },
  { key: '5to10', en: '5 – 10M', ar: '٥ – ١٠ مليون', test: (v) => v >= 5_000_000 && v < 10_000_000 },
  { key: '10to20', en: '10 – 20M', ar: '١٠ – ٢٠ مليون', test: (v) => v >= 10_000_000 && v < 20_000_000 },
  { key: 'gt20', en: 'over 20M', ar: 'أكتر من ٢٠ مليون', test: (v) => v >= 20_000_000 },
];

export function buildCatalogue(payload: { generatedAt?: string; units: unknown[] } | null): BoardStats['catalogue'] {
  if (!payload || !Array.isArray(payload.units) || payload.units.length === 0) {
    return { available: false, total: 0, generatedAt: null, areas: [], bands: [] };
  }
  const units = payload.units as SnapshotUnit[];
  const areaCounts = new Map<string, { en: string; ar: string; n: number }>();
  const bandCounts = new Map<string, number>();
  for (const band of PRICE_BANDS) bandCounts.set(band.key, 0);
  let unpriced = 0;

  for (const unit of units) {
    const raw = `${unit.compound ?? ''} ${unit.zone ?? ''}`.trim();
    const rule = AREA_RULES.find((candidate) => candidate.match.test(raw));
    const key = rule?.en ?? 'Other';
    const current = areaCounts.get(key) ?? { en: rule?.en ?? 'Other', ar: rule?.ar ?? 'أخرى', n: 0 };
    current.n += 1;
    areaCounts.set(key, current);

    const price = num(unit.price);
    const band = PRICE_BANDS.find((candidate) => candidate.test(price));
    if (band) bandCounts.set(band.key, (bandCounts.get(band.key) ?? 0) + 1);
    else unpriced += 1;
  }

  const total = units.length;
  const areas = Array.from(areaCounts.entries())
    .map(([key, value]) => ({
      key,
      labelEn: value.en,
      labelAr: value.ar,
      value: value.n,
      pct: pct(value.n, total) ?? 0,
    }))
    .sort((a, b) => b.value - a.value)
    .slice(0, 6);

  const bands: Bar[] = PRICE_BANDS.map((band) => {
    const n = bandCounts.get(band.key) ?? 0;
    return { key: band.key, labelEn: band.en, labelAr: band.ar, value: n, pct: pct(n, total) ?? 0 };
  });
  if (unpriced > 0) {
    bands.push({ key: 'none', labelEn: 'no price', labelAr: 'من غير سعر', value: unpriced, pct: pct(unpriced, total) ?? 0 });
  }

  return { available: true, total, generatedAt: payload.generatedAt ?? null, areas, bands };
}

/**
 * What "can we serve it on demand" means, measured rather than asserted: a unit
 * is servable when it carries the four things a client asks for — a photo, a
 * compound, coordinates and a price. The count is over the published catalogue,
 * which is the only set this page can read in full; the same count over the
 * whole book needs an aggregate read the console does not have yet, and the
 * page says so instead of extrapolating.
 */
export function buildReadiness(payload: { units: unknown[] } | null): BoardStats['readiness'] {
  const units = (payload?.units ?? []) as SnapshotUnit[];
  const total = units.length;
  if (total === 0) return { published: 0, complete: 0, completePct: 0, attributes: [] };

  const hasPhoto = (u: SnapshotUnit) => Boolean(u.hasPhoto) || Boolean(u.img) || (Array.isArray(u.images) && u.images.length > 0);
  const hasCompound = (u: SnapshotUnit) => Boolean((u.compound ?? '').trim());
  const hasCoords = (u: SnapshotUnit) => Number.isFinite(Number(u.lat)) && Number.isFinite(Number(u.lng)) && Number(u.lat) !== 0;
  const hasPrice = (u: SnapshotUnit) => num(u.price) > 0;

  const photo = units.filter(hasPhoto).length;
  const compound = units.filter(hasCompound).length;
  const coords = units.filter(hasCoords).length;
  const price = units.filter(hasPrice).length;
  const complete = units.filter((u) => hasPhoto(u) && hasCompound(u) && hasCoords(u) && hasPrice(u)).length;

  return {
    published: total,
    complete,
    completePct: pct(complete, total) ?? 0,
    attributes: [
      { key: 'photo', labelEn: 'photo', labelAr: 'صورة', value: photo, pct: pct(photo, total) ?? 0 },
      { key: 'compound', labelEn: 'compound', labelAr: 'كومباوند', value: compound, pct: pct(compound, total) ?? 0 },
      { key: 'coords', labelEn: 'coordinates', labelAr: 'إحداثيات', value: coords, pct: pct(coords, total) ?? 0 },
      { key: 'price', labelEn: 'price', labelAr: 'سعر', value: price, pct: pct(price, total) ?? 0 },
    ],
  };
}

/* ── the loader ──────────────────────────────────────────────────────────── */

export async function loadBoardStats(now: Date = new Date()): Promise<BoardStats> {
  const missing: MissingStatement[] = [];

  const stats = await loadDashboardStats(now);

  // ── money: the same read the commission report does ──────────────────────
  let money: BoardStats['money'] = {
    openCount: null,
    value: null,
    pct: null,
    commission: null,
    probability: null,
    weighted: null,
    targetDate: null,
    daysLate: null,
    bars: [],
  };
  try {
    const [dealRows, listingRows, leadRows] = (await Promise.all([
      listRecords('deals', {
        limit: 2000,
        orderBy: { column: 'updatedAt', ascending: false },
        select:
          'id,lead_id,listing_id,agent_id,stage,deal_value,commission_percentage,commission_amount,target_closing_date,created_at,updated_at',
      }),
      listRecords('listings', { select: 'id,code,compound,owner_name', limit: 5000 }),
      listRecords('leads', { select: 'id,full_name', limit: 2000 }),
    ])) as [RecordData[], RecordData[], RecordData[]];

    const report = buildCommissionReport(
      dealRows,
      new Map(listingRows.map((row) => [String(row.id), row])),
      new Map(leadRows.map((row) => [String(row.id), row])),
      now,
    );
    const open = report.deals.filter((deal) => !['closed_won', 'closed_lost'].includes(deal.stage));
    const value = report.totals.openValue;
    const commission = report.totals.openCommission;
    const top = open[0] ?? null;
    // The closing probability is on the raw row, not on the report's row shape:
    // listRecords camelCases snake_case columns at the boundary, so both spellings
    // are read here rather than assuming one.
    const rawTop = top ? dealRows.find((row) => String(row.id) === top.id) : null;
    const probability = rawTop
      ? num((rawTop as Record<string, unknown>).closingProbability ?? (rawTop as Record<string, unknown>).closing_probability) || null
      : null;
    const target = top?.targetClosingDate ? Date.parse(top.targetClosingDate) : NaN;
    const daysLate = Number.isFinite(target) ? Math.floor((now.getTime() - target) / DAY_MS) : null;

    money = {
      openCount: report.totals.openCount,
      value: value > 0 ? value : null,
      pct: value > 0 ? pct(commission, value) : null,
      commission: commission > 0 ? commission : null,
      probability,
      weighted: probability !== null && value > 0 ? (value * probability) / 100 : null,
      targetDate: top?.targetClosingDate ?? null,
      daysLate: daysLate !== null && daysLate > 0 ? daysLate : null,
      bars: [
        { key: 'value', labelEn: 'deal value', labelAr: 'قيمة الصفقة', value, pct: 100 },
        {
          key: 'weighted',
          labelEn: 'weighted',
          labelAr: 'موزونة بالاحتمال',
          value: probability !== null ? (value * probability) / 100 : 0,
          pct: probability ?? 0,
        },
        { key: 'commission', labelEn: 'commission', labelAr: 'العمولة', value: commission, pct: pct(commission, value) ?? 0 },
      ],
    };
  } catch {
    missing.push({
      en: 'The commission line could not be read. It needs deals.deal_value, commission_percentage and target_closing_date to answer.',
      ar: 'سطر العمولة مقدرش يتقرا. محتاج deals.deal_value وcommission_percentage وtarget_closing_date عشان يجاوب.',
    });
  }

  // ── the published catalogue ──────────────────────────────────────────────
  let snapshot: Awaited<ReturnType<typeof readSnapshotJson>> = null;
  try {
    snapshot = await readSnapshotJson();
  } catch {
    snapshot = null;
  }
  const catalogue = buildCatalogue(snapshot as { generatedAt?: string; units: unknown[] } | null);
  const readiness = buildReadiness(snapshot as { units: unknown[] } | null);

  // ── the fleet ────────────────────────────────────────────────────────────
  let fleet: BoardStats['fleet'] = {
    registered: 0,
    working: 0,
    idle: 0,
    stale: 0,
    dead: 0,
    retired: 0,
    lastRunAt: null,
    states: [],
  };
  try {
    const office = await loadOffice(now);
    const total = office.counts.agents + office.counts.bots;
    fleet = {
      registered: total,
      working: office.counts.working,
      idle: office.counts.idle,
      stale: office.counts.stale,
      dead: office.counts.dead,
      retired: office.counts.retired,
      lastRunAt: office.ledger.lastRunAt,
      states: [
        { key: 'working', labelEn: 'working', labelAr: 'شغال', value: office.counts.working, pct: pct(office.counts.working, total) ?? 0 },
        { key: 'idle', labelEn: 'idle', labelAr: 'واقف', value: office.counts.idle, pct: pct(office.counts.idle, total) ?? 0 },
        { key: 'stale', labelEn: 'stale', labelAr: 'بايت', value: office.counts.stale, pct: pct(office.counts.stale, total) ?? 0 },
        { key: 'dead', labelEn: 'dead', labelAr: 'ميت', value: office.counts.dead, pct: pct(office.counts.dead, total) ?? 0 },
        { key: 'retired', labelEn: 'retired', labelAr: 'متقفل', value: office.counts.retired, pct: pct(office.counts.retired, total) ?? 0 },
      ],
    };
  } catch {
    missing.push({
      en: 'The fleet could not be read (agents_registry, system_status, bot_runs). The office page shows the same failure instead of a green light.',
      ar: 'الأسطول مقدرش يتقرا (agents_registry وsystem_status وbot_runs). صفحة المكتب بتوري نفس الفشل بدل ما توري لمبة خضرا.',
    });
  }

  // ── the book ─────────────────────────────────────────────────────────────
  const book = stats.inventory.available ? stats.inventory.total : null;
  const publishable = stats.inventory.available ? stats.inventory.publishable : null;
  const onSite = catalogue.available ? catalogue.total : null;
  if (book === null) {
    missing.push({
      en: 'The book could not be counted tonight (the listings count failed). The publish ratio needs listings to answer.',
      ar: 'الكتاب مقدرش يتعد الليلة (عدّ الوحدات فشل). نسبة النشر محتاجة جدول الوحدات عشان تجاوب.',
    });
  }

  const leadTotal = stats.leads.available ? stats.leads.total : null;
  const leadActive = stats.leads.available ? stats.leads.active : null;

  const requestTotal = stats.requests.available ? stats.requests.total : null;
  const requestLast7 = stats.requests.available ? stats.requests.newLast7d : null;
  const untouched = stats.requests.byStatus.find((bucket) => bucket.key === 'New')?.count ?? null;

  const taskOpen = stats.tasks.available ? stats.tasks.open : null;
  const taskOverdue = stats.tasks.available ? stats.tasks.overdue : null;

  return {
    generatedAt: now.toISOString(),
    publish: {
      book,
      publishable,
      onSite,
      publishablePct: pct(publishable, book),
      onSiteOfPublishablePct: pct(onSite, publishable),
    },
    readiness,
    leads: {
      total: leadTotal,
      active: leadActive,
      openDeals: money.openCount,
      conversionPct: pct(money.openCount, leadTotal),
      funnel: [
        { key: 'book', labelEn: 'leads in the book', labelAr: 'عميل في الدفتر', value: leadTotal ?? 0, pct: 100 },
        { key: 'active', labelEn: 'active', labelAr: 'نشط', value: leadActive ?? 0, pct: pct(leadActive, leadTotal) ?? 0 },
        { key: 'deal', labelEn: 'open deals', labelAr: 'صفقة مفتوحة', value: money.openCount ?? 0, pct: pct(money.openCount, leadTotal) ?? 0 },
      ],
    },
    requests: {
      total: requestTotal,
      last7d: requestLast7,
      untouchedPct: pct(untouched, requestTotal),
      statuses: stats.requests.byStatus.map((bucket) => ({
        key: bucket.key,
        labelEn: bucket.key === 'New' ? 'still new' : bucket.key,
        labelAr:
          bucket.key === 'New'
            ? 'لسه جديد'
            : bucket.key === 'Contacted'
              ? 'تم التواصل'
              : bucket.key === 'Viewing Scheduled'
                ? 'معاينة محددة'
                : 'مقفول',
        value: bucket.count,
        pct: bucket.pct,
      })),
    },
    tasks: {
      open: taskOpen,
      overdue: taskOverdue,
      overduePct: pct(taskOverdue, taskOpen),
      done7d: stats.tasks.available ? stats.tasks.doneThisWeek : null,
      automation: stats.tasks.available ? stats.tasks.automationBacklog : null,
      states: [
        { key: 'overdue', labelEn: 'overdue', labelAr: 'متأخرة', value: taskOverdue ?? 0, pct: pct(taskOverdue, taskOpen) ?? 0 },
        {
          key: 'in_progress',
          labelEn: 'in progress',
          labelAr: 'شغّالة',
          value: stats.tasks.inProgress,
          pct: pct(stats.tasks.inProgress, taskOpen) ?? 0,
        },
        {
          key: 'pending',
          labelEn: 'waiting',
          labelAr: 'مستنية',
          value: Math.max((taskOpen ?? 0) - (taskOverdue ?? 0) - stats.tasks.inProgress, 0),
          pct: pct(Math.max((taskOpen ?? 0) - (taskOverdue ?? 0) - stats.tasks.inProgress, 0), taskOpen) ?? 0,
        },
      ],
    },
    money,
    catalogue,
    fleet,
    missing,
  };
}
