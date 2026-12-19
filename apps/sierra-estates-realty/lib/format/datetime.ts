/**
 * ONE DATE RULE PER LANGUAGE
 *
 * The console had four at once: ar-EG on some screens, always en-GB on others,
 * a fixed en-GB in the inventory drawer, and a bare toLocaleString() in the
 * WhatsApp import that followed whatever locale the browser happened to have.
 * Two screens could show the same event differently, and one could change with
 * the machine.
 *
 * Owner direction 2026-12-18: one rule per language, not one rule for the whole
 * console. Western digits and the same field order everywhere; Arabic month
 * names when the interface is Arabic, English month names when it is English.
 * The digit rule is the same as money: 18, not ١٨.
 *
 * So: "18 Dec 2026, 11:32" in English, "18 ديسمبر 2026, 11:32" in Arabic.
 * Import from here instead of calling toLocaleString in a component.
 */

const TZ = 'Africa/Cairo';
const EN = 'en-GB';
// nu-latn: Western digits. ca-gregory: the Gregorian calendar, not the
// Hijri default some Arabic locales use for dates.
const AR = 'ar-EG-u-nu-latn-ca-gregory';

export type Lang = 'ar' | 'en';
export type DateInput = string | number | Date | null | undefined;

const dateFmt = (lang: Lang) =>
  new Intl.DateTimeFormat(lang === 'ar' ? AR : EN, {
    timeZone: TZ,
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });

const dateTimeFmt = (lang: Lang) =>
  new Intl.DateTimeFormat(lang === 'ar' ? AR : EN, {
    timeZone: TZ,
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });

const timeFmt = (lang: Lang) =>
  new Intl.DateTimeFormat(lang === 'ar' ? AR : EN, {
    timeZone: TZ,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });

const DATE = { ar: dateFmt('ar'), en: dateFmt('en') };
const DATE_TIME = { ar: dateTimeFmt('ar'), en: dateTimeFmt('en') };
const TIME = { ar: timeFmt('ar'), en: timeFmt('en') };

function toDate(value: DateInput): Date | null {
  if (value === null || value === undefined || value === '') return null;
  const d = value instanceof Date ? value : new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** "18 Dec 2026" / "18 ديسمبر 2026" — or "—" when there is no date. */
export function fmtDate(value: DateInput, lang: Lang = 'en'): string {
  const d = toDate(value);
  return d ? DATE[lang].format(d) : '—';
}

/** "18 Dec 2026, 11:32" / "18 ديسمبر 2026, 11:32" — or "—". */
export function fmtDateTime(value: DateInput, lang: Lang = 'en'): string {
  const d = toDate(value);
  return d ? DATE_TIME[lang].format(d) : '—';
}

/** "11:32" — or "—". */
export function fmtTime(value: DateInput, lang: Lang = 'en'): string {
  const d = toDate(value);
  return d ? TIME[lang].format(d) : '—';
}
