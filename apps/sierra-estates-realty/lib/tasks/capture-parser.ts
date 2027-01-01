/**
 * Note → task proposal parser (Arabic first, English tolerated).
 *
 * Owner instruction 2026-12-14: "when someone writes that there is a viewing
 * with a client on a given day and time, the system should log it as a task
 * without anyone typing it into a form" — but also "start conservative:
 * propose, do not silently create".
 *
 * So this module is PURE: it reads text and returns proposals. Nothing here
 * writes to the database. The admin page shows each proposal with the phrases
 * it matched and the assumptions it made (e.g. "الساعة ٥" with no ص/م is read
 * as 5 PM), and a person confirms before a row exists. capture_text on the
 * saved row keeps the original note so a wrong parse is always traceable.
 *
 * Time rules, in order of what people actually type in Cairo:
 *   يوم الأحد · بكرة · بعد بكرة · النهاردة · الأسبوع الجاي · 15/12
 *   الساعة ٥ · ٥:٣٠ · ٥ ونص · ٥ إلا ربع · ٥ مساءً · بالليل · الصبح · 17:00
 *
 * Matching runs against a MASKED copy of the note: once a date, a weekday or a
 * clock has been consumed its characters are blanked out, so "15/12" can never
 * be read again as a time of 15:00 and "الساعة ١١ إلا ربع" cannot lose its
 * "إلا ربع" to an earlier, shorter match.
 */

import { cairoParts, cairoWallClockToUtc } from './cairo-time';

export type TaskType = 'call' | 'whatsapp' | 'email' | 'meeting' | 'viewing' | 'other';
export type TaskPriority = 'low' | 'medium' | 'high' | 'urgent';

export interface TaskProposal {
  title: string;
  type: TaskType;
  priority: TaskPriority;
  /** ISO-8601 UTC instant, or null when the note carries no date or time. */
  dueAt: string | null;
  /** False when only a day was given and the 10:00 default had to be assumed. */
  hasTime: boolean;
  /** 0..1 — shown in the UI so a weak parse is visibly weak. */
  confidence: number;
  /** Phrases the parser actually matched, verbatim from the note. */
  evidence: string[];
  /** Readings the parser had to choose (hour period, nearest weekday, ...). */
  assumptions: string[];
  sourceText: string;
}

const ARABIC_INDIC: Record<string, string> = {
  '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4', '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9',
  '۰': '0', '۱': '1', '۲': '2', '۳': '3', '۴': '4', '۵': '5', '۶': '6', '۷': '7', '۸': '8', '۹': '9',
};

export function normalizeDigits(text: string): string {
  return text.replace(/[٠-٩۰-۹]/g, (d) => ARABIC_INDIC[d] ?? d);
}

/** Case- and diacritic-insensitive copy used only for classification. */
function fold(text: string): string {
  return text
    .replace(/[\u064B-\u0652\u0670\u0640]/g, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .toLowerCase();
}

interface Span {
  start: number;
  end: number;
}

const WEEKDAYS: Array<{ dow: number; re: RegExp; label: string }> = [
  { dow: 6, re: /(?:يوم\s+)?السبت/, label: 'السبت' },
  { dow: 0, re: /(?:يوم\s+)?ال[اأإآ]?حد/, label: 'الأحد' },
  { dow: 1, re: /(?:يوم\s+)?ال[اأإآ]?ثنين|(?:يوم\s+)?ال[اأإآ]تنين/, label: 'الاثنين' },
  { dow: 2, re: /(?:يوم\s+)?الثلاثاء|(?:يوم\s+)?التلات/, label: 'الثلاثاء' },
  { dow: 3, re: /(?:يوم\s+)?ال[اأإآ]ربعاء|(?:يوم\s+)?ال[اأإآ]ربع(?!اء)/, label: 'الأربعاء' },
  { dow: 4, re: /(?:يوم\s+)?الخميس/, label: 'الخميس' },
  { dow: 5, re: /(?:يوم\s+)?الجمعه/, label: 'الجمعة' },
];

const WEEKDAY_NAMES = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];

const TYPE_RULES: Array<{ type: TaskType; re: RegExp }> = [
  { type: 'viewing', re: /معاين[هة]|زيار[هة]|viewing|يعاين/ },
  { type: 'meeting', re: /اجتماع|ميتنج|meeting/ },
  { type: 'call', re: /اتصال|اتصل|مكالم[هة]|يكلم|كلم|call\b|فون/ },
  { type: 'whatsapp', re: /واتس|whatsapp/ },
  { type: 'email', re: /ايميل|بريد|email/ },
];

const TYPE_LABEL: Record<TaskType, string> = {
  viewing: 'معاينة مع العميل',
  meeting: 'اجتماع',
  call: 'مكالمة متابعة',
  whatsapp: 'رسالة واتساب',
  email: 'إيميل متابعة',
  other: 'مهمة متابعة',
};

const PRIORITY_RULES: Array<{ priority: TaskPriority; re: RegExp }> = [
  { priority: 'urgent', re: /عاجل|ضروري|فور[ايً]|urgent|asap|بسرع[هة]/ },
  { priority: 'high', re: /مهم(?!\s*مش)|high\s+priority|أولوي[هة]/ },
  { priority: 'low', re: /مش\s+مستعجل|لما\s+يفضى|low\s+priority/ },
];

/** Filler that should never survive into a task title. */
const TITLE_FILLER =
  /^(?:و|ثم|كمان|عندنا|عندي|فيه|في|لازم|تذكير|افتكر|فاكر|موعد|ميعاد|معاد|يوم|الساع[هة])\s+/;

interface WhenResult {
  dayOffset: number | null;
  explicitDate: { year: number; month: number; day: number } | null;
  hour: number | null;
  minute: number;
  relativeMinutes: number | null;
  weekdayTarget: number | null;
}

/**
 * Pull every recognisable date/time expression out of one note segment.
 * Consumed text is masked so later patterns cannot re-read it.
 */
function matchWhen(
  segment: string,
  out: { spans: Span[]; evidence: string[]; assumptions: string[] },
  now: Date,
): WhenResult {
  const text = normalizeDigits(segment);
  const chars = text.split('');
  const mask = (start: number, end: number) => {
    for (let i = start; i < end; i += 1) chars[i] = ' ';
  };
  const masked = () => chars.join('');
  const record = (re: RegExp): RegExpExecArray | null => {
    const m = re.exec(masked());
    if (!m) return null;
    mask(m.index, m.index + m[0].length);
    out.spans.push({ start: m.index, end: m.index + m[0].length });
    out.evidence.push(m[0].replace(/\s+/g, ' ').trim());
    return m;
  };

  let dayOffset: number | null = null;
  let weekdayTarget: number | null = null;
  let explicitDate: { year: number; month: number; day: number } | null = null;
  let hour: number | null = null;
  let minute = 0;
  let relativeMinutes: number | null = null;

  // ── priority words: recorded so they leave the title ─────────────────────
  for (const rule of PRIORITY_RULES) {
    const m = rule.re.exec(fold(text));
    if (m) {
      // fold() can shift indices, so re-find the phrase in the raw text.
      const phrase = m[0];
      const at = text.toLowerCase().indexOf(phrase.toLowerCase());
      if (at >= 0) {
        mask(at, at + phrase.length);
        out.spans.push({ start: at, end: at + phrase.length });
      }
      break;
    }
  }

  // ── explicit calendar date (2026-12-15 · 15/12 · 15-12-2026) ─────────────
  const iso = record(/(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (iso) {
    explicitDate = { year: +iso[1], month: +iso[2], day: +iso[3] };
  } else {
    const dmy = record(/(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?/);
    if (dmy) {
      // The reference the caller resolved relative words against, not the wall
      // clock: with `new Date()` here, "15/12" typed on 1 January resolved to
      // the year that had just started while every other phrase in the same
      // note resolved against the injected date, so the parser answered two
      // different years for one note and its own test went red at midnight.
      const year = dmy[3] ? (+dmy[3] < 100 ? 2000 + +dmy[3] : +dmy[3]) : cairoParts(now).year;
      explicitDate = { year, month: +dmy[2], day: +dmy[1] };
    }
  }

  // ── relative day words (longest first) ───────────────────────────────────
  if (record(/بعد\s+بك[ر]\s?[هة]|بعد\s+غد[ا]?/)) {
    dayOffset = 2;
  } else if (record(/بك[ر]\s?[هة]|غدا|غد\b|tomorrow/i)) {
    dayOffset = 1;
  } else if (record(/النهار[دذ][هة]|اليوم|today/i)) {
    dayOffset = 0;
  } else if (record(/ال[اأإآ]\s?سبوع\s+ال(?:جاي|قادم)|next\s+week/i)) {
    dayOffset = 7;
  }

  // ── named weekday (only when no explicit relative day was given) ─────────
  if (dayOffset === null && explicitDate === null) {
    const probe = masked();
    for (const wd of WEEKDAYS) {
      const m = wd.re.exec(probe);
      if (m) {
        weekdayTarget = wd.dow;
        mask(m.index, m.index + m[0].length);
        out.spans.push({ start: m.index, end: m.index + m[0].length });
        out.evidence.push(wd.label);
        break;
      }
    }
  }

  // ── relative offsets ("بعد ساعتين", "بعد ٣ أيام") ────────────────────────
  const relDays = record(/بعد\s+(\d+)\s*(?:يوم|ايام)/);
  const relHours = relDays ? null : record(/بعد\s+(\d+)\s*(?:ساع[هة]|ساعات)/);
  const relTwoHours = relDays || relHours ? null : record(/بعد\s+ساعتين/);
  const relHalf = relDays || relHours || relTwoHours ? null : record(/بعد\s+(?:نص|نصف)\s*ساع[هة]/);
  const relQuarter = relDays || relHours || relTwoHours || relHalf ? null : record(/بعد\s+ربع\s*ساع[هة]/);
  if (relDays) {
    dayOffset = (dayOffset ?? 0) + +relDays[1];
  } else if (relHours) {
    relativeMinutes = +relHours[1] * 60;
  } else if (relTwoHours) {
    relativeMinutes = 120;
  } else if (relHalf) {
    relativeMinutes = 30;
  } else if (relQuarter) {
    relativeMinutes = 15;
  }

  // ── day period (read first: it decides how the hour is interpreted) ─────
  const periodProbe = fold(masked());
  let period: 'am' | 'pm' | 'noon' | null = null;
  const periodWords: Array<{ re: RegExp; kind: 'am' | 'pm' | 'noon' }> = [
    { re: /\bam\b/, kind: 'am' },
    { re: /\bpm\b/, kind: 'pm' },
    { re: /الصبح|صباح/, kind: 'am' },
    { re: /بالليل|الليل/, kind: 'pm' },
    { re: /مساء/, kind: 'pm' },
    { re: /العصر/, kind: 'pm' },
    { re: /بعد\s+الضهر/, kind: 'pm' },
    { re: /الظهر|ظهرا/, kind: 'noon' },
  ];
  for (const p of periodWords) {
    if (p.re.test(periodProbe)) {
      period = p.kind;
      break;
    }
  }
  // ── clock time ───────────────────────────────────────────────────────────
  const applySuffix = (h: number, suffix: string | undefined): { hour: number; minute: number } => {
    const s = fold(suffix ?? '').replace(/\s+/g, ' ');
    if (s === 'ونص' || s === 'و نص') return { hour: h, minute: 30 };
    if (s === 'وربع' || s === 'و ربع') return { hour: h, minute: 15 };
    if (s === 'الا ربع' || s === 'إلا ربع') return { hour: h - 1, minute: 45 };
    if (s === 'الا نص' || s === 'إلا نص') return { hour: h - 1, minute: 30 };
    return { hour: h, minute: 0 };
  };

  const periodFirst = record(
    /(?:الصبح|صباح[ا]?|بالليل|الليل|مساء[ا]?|العصر|بعد\s+الضهر|الظهر|ظهرا)\s*(?:الساع[هة]\s*)?(\d{1,2})(?::(\d{1,2}))?/,
  );
  if (periodFirst) {
    hour = +periodFirst[1];
    minute = periodFirst[2] ? +periodFirst[2] : 0;
  }

  const withSuffix = hour !== null ? null : record(
    /الساع[هة]\s*(\d{1,2})(?::(\d{1,2}))?\s*(ونص|و\s*نص|وربع|و\s*ربع|الا\s*ربع|إلا\s*ربع|الا\s*نص|إلا\s*نص)?/,
  );
  if (withSuffix) {
    const applied = applySuffix(+withSuffix[1], withSuffix[3]);
    hour = applied.hour;
    minute = withSuffix[2] ? +withSuffix[2] : applied.minute;
  } else {
    const colon = record(/(\d{1,2}):(\d{1,2})\s*(am|pm)?/i);
    if (colon) {
      hour = +colon[1];
      minute = +colon[2];
      if (colon[3]) period = colon[3].toLowerCase() === 'pm' ? 'pm' : 'am';
    } else {
      const ampm = record(/(\d{1,2})\s*(am|pm)\b/i);
      if (ampm) {
        hour = +ampm[1];
        minute = 0;
        period = ampm[2].toLowerCase() === 'pm' ? 'pm' : 'am';
      } else {
        const arabicPeriod = record(/(\d{1,2})\s*(ص|م)(?=$|[\s.،,])/);
        if (arabicPeriod) {
          hour = +arabicPeriod[1];
          minute = 0;
          period = arabicPeriod[2] === 'م' ? 'pm' : 'am';
        } else {
          const halfPast = record(/(\d{1,2})\s*و\s*نص/);
          if (halfPast) {
            hour = +halfPast[1];
            minute = 30;
          } else {
            const quarterPast = record(/(\d{1,2})\s*و\s*ربع/);
            if (quarterPast) {
              hour = +quarterPast[1];
              minute = 15;
            }
          }
        }
      }
    }
  }

  // Period words the clock patterns did not already consume are masked now so
  // they leave the title ("معاينة بالليل" -> "معاينة").
  for (const p of [/الصبح/, /صباح[ا]?/, /بالليل/, /الليل/, /مساء[ا]?/, /العصر/, /بعد\s+الضهر/, /الظهر/, /ظهرا/, /\b(?:am|pm)\b/i]) {
    const m = p.exec(masked());
    if (m) {
      mask(m.index, m.index + m[0].length);
      out.spans.push({ start: m.index, end: m.index + m[0].length });
    }
  }

  if (hour !== null) {
    if (period === 'pm' && hour < 12) hour += 12;
    else if (period === 'am' && hour === 12) hour = 0;
    else if (period === 'noon' && hour <= 6) hour += 12;
    else if (period === null && hour >= 1 && hour <= 7) {
      // "الساعة ٥" in a brokerage office means 17:00, not 05:00. This is the
      // assumption people will most often want to correct, so it is always
      // surfaced in `assumptions` instead of being silently applied.
      hour += 12;
      out.assumptions.push('الساعة من غير صباح/مساء — افترضنا بعد الظهر');
    }
    if (hour === 24) hour = 0;
  }

  return { dayOffset, explicitDate, hour, minute, relativeMinutes, weekdayTarget };
}

/** Strip every recorded span plus filler words, keeping the note's own words. */
function buildTitle(segment: string, spans: Span[]): string {
  const removed = [...spans].sort((a, b) => b.start - a.start);
  let text = segment;
  for (const span of removed) {
    text = text.slice(0, span.start) + ' ' + text.slice(span.end);
  }
  text = text
    .replace(/[\u060C,،.;؛:!?]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  for (let i = 0; i < 4; i += 1) {
    const next = text.replace(TITLE_FILLER, '');
    if (next === text) break;
    text = next;
  }
  text = text.replace(/^[\s\-–—]+|[\s\-–—]+$/g, '').trim();
  if (text.length > 90) {
    const cut = text.slice(0, 90);
    const space = cut.lastIndexOf(' ');
    text = `${cut.slice(0, space > 40 ? space : 90)}…`;
  }
  return text;
}

function detectType(segment: string): TaskType | null {
  const folded = fold(normalizeDigits(segment));
  for (const rule of TYPE_RULES) {
    if (rule.re.test(folded)) return rule.type;
  }
  return null;
}

function detectPriority(segment: string): TaskPriority {
  const folded = fold(normalizeDigits(segment));
  for (const rule of PRIORITY_RULES) {
    if (rule.re.test(folded)) return rule.priority;
  }
  return 'medium';
}

function resolveDueAt(
  now: Date,
  when: WhenResult,
  assumptions: string[],
): { dueAt: Date | null; hasTime: boolean } {
  const nowParts = cairoParts(now);

  // Pure relative offsets ("بعد ساعتين") need no calendar reasoning.
  if (when.relativeMinutes !== null) {
    return { dueAt: new Date(now.getTime() + when.relativeMinutes * 60000), hasTime: true };
  }

  let year = nowParts.year;
  let month = nowParts.month;
  let day = nowParts.day;

  if (when.explicitDate) {
    ({ year, month, day } = when.explicitDate);
  } else if (when.weekdayTarget !== null) {
    let delta = (when.weekdayTarget - nowParts.weekday + 7) % 7;
    if (delta === 0) delta = 7;
    const shifted = new Date(Date.UTC(year, month - 1, day + delta));
    year = shifted.getUTCFullYear();
    month = shifted.getUTCMonth() + 1;
    day = shifted.getUTCDate();
    assumptions.push(`أقرب ${WEEKDAY_NAMES[when.weekdayTarget]} جاي`);
  } else if (when.dayOffset !== null) {
    const shifted = new Date(Date.UTC(year, month - 1, day + when.dayOffset));
    year = shifted.getUTCFullYear();
    month = shifted.getUTCMonth() + 1;
    day = shifted.getUTCDate();
  } else if (when.hour === null) {
    return { dueAt: null, hasTime: false };
  }

  let hour = when.hour;
  let minute = when.minute;
  let hasTime = hour !== null;
  if (hour === null) {
    // Day known, no clock given: 10:00 is the office default, and the card says so.
    hour = 10;
    minute = 0;
    hasTime = false;
    assumptions.push('مفيش وقت محدد — حطينا ١٠ الصبح');
  }

  return { dueAt: cairoWallClockToUtc(year, month, day, hour, minute), hasTime };
}

/** Split a note into the segments that each deserve their own task. */
function splitSegments(raw: string): string[] {
  return raw
    .split(/\n+|(?<=[.؛;])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 1)
    .slice(0, 5);
}

/**
 * Read a short note and propose up to five tasks. Never writes anything.
 */
export function parseTaskNotes(raw: string, now: Date = new Date()): TaskProposal[] {
  const text = String(raw ?? '').trim();
  if (!text) return [];

  const proposals: TaskProposal[] = [];

  for (const segment of splitSegments(text)) {
    const collected = { spans: [] as Span[], evidence: [] as string[], assumptions: [] as string[] };
    const when = matchWhen(segment, collected, now);
    const { dueAt, hasTime } = resolveDueAt(now, when, collected.assumptions);

    const type = detectType(segment) ?? 'other';
    const priority = detectPriority(segment);
    let title = buildTitle(segment, collected.spans);
    if (title.length < 3) title = TYPE_LABEL[type];

    let confidence = 0.25;
    if (dueAt) confidence += 0.35;
    if (hasTime) confidence += 0.3;
    if (type !== 'other') confidence += 0.05;
    if (title.length < 4) confidence -= 0.1;

    proposals.push({
      title,
      type,
      priority,
      dueAt: dueAt ? dueAt.toISOString() : null,
      hasTime,
      confidence: Math.max(0.05, Math.min(0.95, Number(confidence.toFixed(2)))),
      evidence: Array.from(new Set(collected.evidence)),
      assumptions: Array.from(new Set(collected.assumptions)),
      sourceText: segment,
    });
  }

  return proposals;
}
