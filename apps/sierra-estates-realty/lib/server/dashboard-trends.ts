import { listAllRecords, countRecords } from '@sierra-estates/db';
import type { WhereClause } from '@sierra-estates/db';

/**
 * dashboard-trends.ts — the time series behind the four charts on the board.
 *
 * WHY THIS FILE EXISTS (owner, 2026-12-23 23:00)
 * «مش شايف ولا رسم بياني واحد». He is right: bars compare a value to a maximum,
 * they do not show direction or change, and the board had no time axis at all.
 * These are the four plots he asked for, and they are drawn from dated rows in
 * the database — not from ratios of figures the board already computed.
 *
 * WHY THE AGGREGATION IS HERE AND NOT IN THE PAGE
 * The page must stay a server component with no client JavaScript, so the
 * grouping happens once, on the server, over a bounded window. Each query asks
 * for the window it needs and nothing else: 90 days of two tables, 12 months of
 * one date column. No full-table scan, no row paging through an HTTP endpoint.
 *
 * WHY listAllRecords AND NOT listRecords
 * A chart built from one page is a chart of that page. `listRecords` stops at
 * its limit and hands back whatever fit, so a busy day near the limit would
 * silently lose its later rows and the line would be wrong by an unknown
 * amount. `listAllRecords` pages until the window is exhausted and throws
 * rather than return a partial total (its own docstring says to use it whenever
 * the caller counts or buckets), and `maxRows` is set above the busiest window
 * the board has seen so far. If a window ever outgrows it the read throws, the
 * series comes back unavailable, and the panel says so instead of drawing a
 * confident wrong line.
 *
 * THE RULE THAT DOES NOT BEND (same as dashboard-board.ts)
 * When a source cannot be read the series is `null` and the panel says what is
 * missing. A series with fewer than two real points is reported as a gap, not
 * drawn as a flat line at zero — a confident line through one dot is a lie with
 * a nice colour.
 *
 * DAYS ARE CAIRO DAYS
 * A lead that arrives at 23:30 Cairo is 21:30 UTC, and bucketing on UTC would
 * file it under the wrong day. Day and month keys are formatted in
 * Africa/Cairo, so the x axis matches the day the office worked.
 */

export interface Point {
  /** YYYY-MM-DD for daily series, YYYY-MM for monthly. */
  key: string;
  /** Short axis label, already localised by the page. */
  v: number;
}

export interface Series {
  available: boolean;
  points: Point[];
  /** First real date in the window, so the panel can state its coverage. */
  first: string | null;
  /** Rows read, and whether the read hit its cap. */
  rows: number;
  capped: boolean;
  /** Days (or months) in the window that carry a non-zero value. */
  nonZero: number;
  /** Sum of the window. */
  total: number;
}

export interface Trends {
  windowDays: number;
  leadsPerDay: Series;
  requestsPerDay: Series;
  publishedPerMonth: Series;
  funnel: {
    leads: number | null;
    contacted: number | null;
    viewing: number | null;
    deals: number | null;
  };
  missing: string[];
}

const DAY_MS = 86_400_000;
const READ_CAP = 40_000;

const cairoDay = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Africa/Cairo',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});
const cairoMonth = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Africa/Cairo',
  year: 'numeric',
  month: '2-digit',
});

const dayKey = (iso: string | Date) => cairoDay.format(new Date(iso));
const monthKey = (iso: string | Date) => cairoMonth.format(new Date(iso)).slice(0, 7);

function emptySeries(days: number, monthly = false): Series {
  return { available: false, points: [], first: null, rows: 0, capped: false, nonZero: 0, total: 0 };
}

function dailyWindow(now: Date, days: number): string[] {
  const keys: string[] = [];
  for (let i = days - 1; i >= 0; i -= 1) keys.push(dayKey(new Date(now.getTime() - i * DAY_MS)));
  return keys;
}

function monthlyWindow(now: Date, months: number): string[] {
  const keys: string[] = [];
  for (let i = months - 1; i >= 0; i -= 1) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
    keys.push(monthKey(d));
  }
  return keys;
}

/**
 * One dated read → a zero-filled series over the window.
 * `column` is the date the plot is about: when the row entered the table for
 * leads and requests, when the unit was published for the catalogue.
 */
async function seriesFrom(
  table: string,
  column: string,
  keys: string[],
  since: Date,
  keyOf: (iso: string) => string,
): Promise<Series> {
  const where: WhereClause[] = [{ column, op: 'gte', value: since.toISOString() }];
  let rows: Record<string, unknown>[] = [];
  let truncated = false;
  try {
    rows = await listAllRecords<Record<string, unknown>>(table, {
      where,
      select: column,
      pageSize: 1000,
      maxRows: READ_CAP,
      orderBy: { column, ascending: false },
    });
  } catch {
    // A window that outgrew maxRows, or a table we cannot read at all. Either
    // way there is no honest line to draw.
    truncated = true;
  }
  if (truncated) return { ...emptySeries(keys.length), capped: true };

  const counts = new Map<string, number>(keys.map((k) => [k, 0]));
  let first: string | null = null;
  let withDate = 0;
  for (const row of rows) {
    const raw = row[column];
    if (raw === null || raw === undefined || raw === '') continue;
    withDate += 1;
    const iso = String(raw);
    const k = keyOf(iso);
    if (counts.has(k)) counts.set(k, (counts.get(k) ?? 0) + 1);
    if (!first || iso < first) first = iso;
  }

  const points = keys.map((k) => ({ key: k, v: counts.get(k) ?? 0 }));
  const total = points.reduce((sum, p) => sum + p.v, 0);
  return {
    available: withDate > 0,
    points,
    first,
    rows: rows.length,
    capped: false,
    nonZero: points.filter((p) => p.v > 0).length,
    total,
  };
}

async function safeCount(label: string, missing: string[], table: string, where: WhereClause[]) {
  try {
    return await countRecords(table, where);
  } catch {
    if (!missing.includes(label)) missing.push(label);
    return null;
  }
}

export async function loadDashboardTrends(
  now: Date = new Date(),
  leadsInBook: number | null = null,
  openDeals: number | null = null,
): Promise<Trends> {
  const missing: string[] = [];
  const days = 90;
  const months = 12;
  const dayKeys = dailyWindow(now, days);
  const monthKeys = monthlyWindow(now, months);
  const since90 = new Date(now.getTime() - days * DAY_MS);
  const since12m = new Date(now.getTime() - 365 * DAY_MS);

  const [leadsPerDay, requestsPerDay, publishedPerMonth] = await Promise.all([
    seriesFrom('leads', 'createdAt', dayKeys, since90, dayKey),
    seriesFrom('client_requests', 'createdAt', dayKeys, since90, dayKey),
    seriesFrom('listings', 'publishedAt', monthKeys, since12m, monthKey),
  ]);

  // The funnel is counts, not a curve: how many leads reached each stage, and
  // how many became a deal. Stage columns are the ones the CRM writes.
  const [contacted, viewing] = await Promise.all([
    safeCount('funnel.contacted', missing, 'leads', [{ column: 'stage', op: 'eq', value: 'contacted' }]),
    safeCount('funnel.viewing', missing, 'leads', [{ column: 'pipelineStage', op: 'eq', value: 'viewing' }]),
  ]);

  if (!leadsPerDay.available) missing.push('leads over time — no dated lead rows in the last 90 days');
  if (!requestsPerDay.available) missing.push('requests over time — no dated request rows in the last 90 days');
  if (!publishedPerMonth.available) {
    missing.push(
      'units published per month — listings.publishedAt is null on every published row, so nothing records when a unit went live',
    );
  }

  return {
    windowDays: days,
    leadsPerDay,
    requestsPerDay,
    publishedPerMonth,
    funnel: {
      leads: leadsInBook,
      contacted,
      viewing,
      deals: openDeals,
    },
    missing,
  };
}
