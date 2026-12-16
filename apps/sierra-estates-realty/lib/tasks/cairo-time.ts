/**
 * Cairo wall-clock helpers for the task module.
 *
 * Every due date a person types ("يوم الأحد الساعة ٥") is a CAIRO wall-clock
 * time, not UTC and not the server's timezone. The admin runs on Cloudflare
 * Workers (UTC), so converting through a fixed +02:00 would be wrong for half
 * the year: Egypt reinstated daylight saving in 2023. These helpers ask the
 * runtime's own timezone database (Intl with timeZone: 'Africa/Cairo') instead
 * of hard-coding an offset, and they resolve a wall-clock time to the UTC
 * instant that really shows that time in Cairo, including across a DST edge.
 */

export const CAIRO_TZ = 'Africa/Cairo';

export interface CairoParts {
  year: number;
  month: number; // 1-12
  day: number; // 1-31
  hour: number; // 0-23
  minute: number;
  second: number;
  /** 0 = Sunday … 6 = Saturday, in Cairo local time. */
  weekday: number;
}

const WEEKDAY_INDEX: Record<string, number> = {
  Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6,
};

const partsFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: CAIRO_TZ,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  weekday: 'short',
  hour12: false,
});

/** Break an instant into the wall-clock fields a person in Cairo would read. */
export function cairoParts(at: Date): CairoParts {
  const parts = partsFormatter.formatToParts(at);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  const hour = parseInt(get('hour'), 10);
  return {
    year: parseInt(get('year'), 10),
    month: parseInt(get('month'), 10),
    day: parseInt(get('day'), 10),
    // Some ICU builds render midnight as 24 with hour12:false.
    hour: Number.isFinite(hour) ? hour % 24 : 0,
    minute: parseInt(get('minute'), 10) || 0,
    second: parseInt(get('second'), 10) || 0,
    weekday: WEEKDAY_INDEX[get('weekday')] ?? 0,
  };
}

/**
 * Resolve a Cairo wall-clock time to the UTC instant that displays it.
 * Iterates because the offset itself depends on the instant (DST edges).
 */
export function cairoWallClockToUtc(
  year: number,
  month: number,
  day: number,
  hour = 0,
  minute = 0,
): Date {
  // The wall clock we want, written as if it were UTC.
  const target = Date.UTC(year, month - 1, day, hour, minute, 0, 0);
  let instant = target;
  for (let i = 0; i < 4; i += 1) {
    const p = cairoParts(new Date(instant));
    // How far ahead of UTC Cairo is at this instant (DST-aware).
    const offsetMs = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - instant;
    const corrected = target - offsetMs;
    if (corrected === instant) break;
    instant = corrected;
  }
  return new Date(instant);
}

/** 'YYYY-MM-DD' as seen in Cairo — the key used for "today" comparisons. */
export function cairoDateKey(at: Date): string {
  const p = cairoParts(at);
  return `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
}

/** Add whole days in Cairo local time (DST-safe: keeps the same wall clock). */
export function addCairoDays(at: Date, days: number): Date {
  const p = cairoParts(at);
  const shifted = new Date(Date.UTC(p.year, p.month - 1, p.day + days));
  return cairoWallClockToUtc(
    shifted.getUTCFullYear(),
    shifted.getUTCMonth() + 1,
    shifted.getUTCDate(),
    p.hour,
    p.minute,
  );
}

/** Cairo midnight of the day that contains `at`. */
export function startOfCairoDay(at: Date): Date {
  const p = cairoParts(at);
  return cairoWallClockToUtc(p.year, p.month, p.day, 0, 0);
}

/** Cairo weekday (0 = Sunday) of a calendar date. */
export function cairoWeekdayOf(year: number, month: number, day: number): number {
  return cairoParts(cairoWallClockToUtc(year, month, day, 12, 0)).weekday;
}

const AR_DATE = new Intl.DateTimeFormat('ar-EG-u-nu-latn', {
  timeZone: CAIRO_TZ,
  weekday: 'long',
  day: 'numeric',
  month: 'long',
});
const AR_DATE_TIME = new Intl.DateTimeFormat('ar-EG-u-nu-latn', {
  timeZone: CAIRO_TZ,
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  hour: 'numeric',
  minute: '2-digit',
  hour12: true,
});
const EN_DATE_TIME = new Intl.DateTimeFormat('en-GB', {
  timeZone: CAIRO_TZ,
  weekday: 'short',
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

/** Human date (+ time when asked) in the reader's language, always Cairo time. */
export function formatCairo(at: Date, lang: 'ar' | 'en' = 'ar', withTime = true): string {
  if (lang === 'ar') return (withTime ? AR_DATE_TIME : AR_DATE).format(at);
  return EN_DATE_TIME.format(at);
}

/**
 * Short Arabic relative label used on task cards: "متأخرة ٣ ساعات",
 * "بعد ٤٠ دقيقة". Returns the absolute date beyond a week so a stale task
 * never reads as "soon".
 */
export function relativeCairoLabel(due: Date, now: Date, lang: 'ar' | 'en' = 'ar'): string {
  const diffMs = due.getTime() - now.getTime();
  const absMinutes = Math.round(Math.abs(diffMs) / 60000);
  const overdue = diffMs < 0;
  const ar = lang === 'ar';

  const unit = (value: number, one: string, two: string, many: string) =>
    value === 1 ? one : value === 2 ? two : value <= 10 ? `${value} ${many}` : `${value} ${one}`;

  if (absMinutes < 60) {
    const label = unit(absMinutes, ar ? 'دقيقة' : 'minute', ar ? 'دقيقتين' : 'minutes', ar ? 'دقائق' : 'minutes');
    return ar ? (overdue ? `متأخرة ${label}` : `بعد ${label}`) : overdue ? `${label} late` : `in ${label}`;
  }
  if (absMinutes < 60 * 24) {
    const hours = Math.round(absMinutes / 60);
    const label = unit(hours, ar ? 'ساعة' : 'hour', ar ? 'ساعتين' : 'hours', ar ? 'ساعات' : 'hours');
    return ar ? (overdue ? `متأخرة ${label}` : `بعد ${label}`) : overdue ? `${label} late` : `in ${label}`;
  }
  if (Math.abs(diffMs) < 1000 * 60 * 60 * 24 * 7) {
    const days = Math.round(absMinutes / (60 * 24));
    const label = unit(days, ar ? 'يوم' : 'day', ar ? 'يومين' : 'days', ar ? 'أيام' : 'days');
    return ar ? (overdue ? `متأخرة ${label}` : `بعد ${label}`) : overdue ? `${label} late` : `in ${label}`;
  }
  return formatCairo(due, lang, true);
}
