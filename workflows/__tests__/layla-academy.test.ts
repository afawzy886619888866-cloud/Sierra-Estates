import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
import * as fs from 'node:fs';
import * as path from 'node:path';

const require = createRequire(import.meta.url);
const academy = require('../lib/layla-academy');
const optOutGuard = require('../lib/opt-out-guard');

const SEED_PATH = path.resolve(__dirname, '..', '..', 'config', 'layla-academy.seed.json');
const seed = JSON.parse(fs.readFileSync(SEED_PATH, 'utf8'));

// Africa/Cairo is UTC+2 in Nov 2026 — fixed instants for deterministic tests.
const NOON_CAIRO_NOV22 = new Date('2026-11-22T10:00:00.000Z'); // 12:00 Cairo
const EIGHT_PM_CAIRO_NOV22 = new Date('2026-11-22T18:00:00.000Z'); // 20:00 Cairo
const ELEVEN_THIRTY_AM_CAIRO_NOV22 = new Date('2026-11-22T09:30:00.000Z'); // 11:30 Cairo

describe('layla-academy curriculum seed — config/layla-academy.seed.json', () => {
  it('contains exactly 8 sequential bilingual lessons', () => {
    expect(Array.isArray(seed.lessons)).toBe(true);
    expect(seed.lessons.length).toBe(8);
    seed.lessons.forEach((l, i) => expect(Number(l.no)).toBe(i + 1));
  });

  it('passes the program content validator (no emojis, no placeholders, opt-out words preserved)', () => {
    const check = academy.validateCurriculumSeed(seed);
    expect(check.errors).toEqual([]);
    expect(check.ok).toBe(true);
  });

  it('lesson 1 keeps the exact opt-out words — إلغاء (AR) and stop (EN)', () => {
    const l1 = seed.lessons[0];
    expect(l1.body_ar.includes('إلغاء')).toBe(true);
    expect(/\bstop\b/i.test(l1.body_en)).toBe(true);
  });

  it('lesson 1 covers renting — EN "renting" + AR "الإيجار" (2026-11-22 directive)', () => {
    const l1 = seed.lessons[0];
    expect(/\brenting\b/.test(l1.body_en)).toBe(true);
    expect(l1.body_ar.includes('الإيجار')).toBe(true);
  });

  it('teaches qualitatively: no {placeholders} and no emoji glyphs in any body', () => {
    for (const l of seed.lessons) {
      expect(/\{[^}]+\}/.test(l.body_en)).toBe(false);
      expect(/\{[^}]+\}/.test(l.body_ar)).toBe(false);
      expect(academy.EMOJI_RE.test(l.body_en)).toBe(false);
      expect(academy.EMOJI_RE.test(l.body_ar)).toBe(false);
    }
  });

  it('keeps every lesson body within the WhatsApp budget', () => {
    for (const l of seed.lessons) {
      expect(l.body_en.length).toBeLessThanOrEqual(academy.DEFAULTS.MAX_LESSON_CHARS);
      expect(l.body_ar.length).toBeLessThanOrEqual(academy.DEFAULTS.MAX_LESSON_CHARS);
    }
  });
});

describe('layla-academy scheduling — nextSendAt / cairoHour', () => {
  it('reads the Cairo wall-clock hour', () => {
    expect(academy.cairoHour(NOON_CAIRO_NOV22)).toBe(12);
    expect(academy.cairoHour(EIGHT_PM_CAIRO_NOV22)).toBe(20);
  });

  it('schedules the very next daily slot after an evening decision (20:00 Cairo → noon next day)', () => {
    const next = academy.nextSendAt(EIGHT_PM_CAIRO_NOV22);
    expect(next.toISOString()).toBe('2026-11-23T10:00:00.000Z'); // 12:00 Cairo, Nov 23
    expect(academy.cairoHour(next)).toBe(12);
  });

  it('keeps the daily cadence: an 11:30 Cairo decision may take the same-day noon slot (strictly after now)', () => {
    const next = academy.nextSendAt(ELEVEN_THIRTY_AM_CAIRO_NOV22);
    expect(next.toISOString()).toBe('2026-11-22T10:00:00.000Z'); // 12:00 Cairo, same day
  });

  it('never schedules two lessons in one Cairo day: an advance at exactly noon goes to tomorrow noon', () => {
    const next = academy.nextSendAt(NOON_CAIRO_NOV22); // strictly after now
    expect(next.toISOString()).toBe('2026-11-23T10:00:00.000Z');
  });

  it('lands exactly on the target hour, never mid-hour', () => {
    const next = academy.nextSendAt(new Date('2026-11-22T07:07:09.000Z'));
    expect(new Date(next).getUTCMinutes()).toBe(0);
    expect(new Date(next).getUTCSeconds()).toBe(0);
    expect(academy.cairoHour(next)).toBe(12);
  });

  it('respects an overridden hour and min gap', () => {
    const next = academy.nextSendAt(NOON_CAIRO_NOV22, { hour: 17, minGapHours: 0 });
    expect(next.toISOString()).toBe('2026-11-22T15:00:00.000Z'); // 17:00 Cairo same day
  });
});

describe('layla-academy safety gates — selectDueEnrollments', () => {
  const lessons = seed.lessons.map((l) => ({ ...l, lesson_no: l.no, is_active: true }));
  const mkEnr = (over = {}) => ({
    id: 'e1',
    phone_normalized: '201012345678',
    phone_e164: '+201012345678',
    language: 'ar',
    status: 'active',
    current_lesson_no: 2,
    next_send_at: '2026-11-21T10:00:00.000Z', // due (past)
    ...over,
  });
  const now = NOON_CAIRO_NOV22;
  const optedOut = new Set(['201099988877']);
  const recentReplies = new Set(['201012344455']);

  it('admits only active + due + safe enrollments', () => {
    const enrollments = [
      mkEnr({ id: 'a', current_lesson_no: 2 }),                                     // due
      mkEnr({ id: 'b', phone_normalized: '201099988877', phone_e164: '+201099988877' }), // opted out
      mkEnr({ id: 'c', phone_normalized: '201012344455', phone_e164: '+201012344455' }), // replied recently
      mkEnr({ id: 'd', next_send_at: '2026-11-30T10:00:00.000Z' }),                 // not due yet
      mkEnr({ id: 'e', status: 'paused' }),                                         // paused
      mkEnr({ id: 'f', status: 'completed' }),                                      // finished
    ];
    const buckets = academy.selectDueEnrollments(enrollments, lessons, { now, optedOutDigits: optedOut, recentReplyDigits: recentReplies });
    expect(buckets.due.map((e) => e.id)).toEqual(['a']);
    expect(buckets.skippedOptOut.map((e) => e.id)).toEqual(['b']);
    expect(buckets.pausedByReply.map((e) => e.id)).toEqual(['c']);
    expect(buckets.notDue.map((e) => e.id)).toEqual(['d', 'e']);
    expect(buckets.completed.map((e) => e.id)).toEqual(['f']);
  });

  it('treats enrollments past the curriculum as completed even if status is stale-active', () => {
    const buckets = academy.selectDueEnrollments([mkEnr({ current_lesson_no: 8 })], lessons, { now });
    expect(buckets.completed.length).toBe(1);
    expect(buckets.due.length).toBe(0);
  });
});

describe('layla-academy delivery — queueJobFor / advanceEnrollment / lessonSendRow', () => {
  const lessons = seed.lessons.map((l) => ({ ...l, lesson_no: l.no, is_active: true }));
  const enr = { id: 'e1', phone_normalized: '201012345678', phone_e164: '+201012345678', language: 'en', status: 'active', current_lesson_no: 3 };

  it('builds a dispatcher-contract queue job (purpose layla-academy, E.164, bilingual body, metadata)', () => {
    const lesson = academy.nextLessonFor(enr, lessons);
    const job = academy.queueJobFor(enr, lesson, 'en');
    expect(job.purpose).toBe('layla-academy');
    expect(job.recipient_phone).toBe('+201012345678');
    expect(job.status).toBe('queued');
    expect(job.message_body).toBe(lesson.body_en);
    expect(job.metadata).toMatchObject({ kind: 'layla-academy-lesson', lesson_no: 4, language: 'en', enrollment_id: 'e1' });
  });

  it('falls back to Arabic body/language for an enrollment without a language', () => {
    const lesson = academy.nextLessonFor(enr, lessons);
    expect(academy.pickLanguage({ ...enr, language: undefined })).toBe('ar');
    expect(academy.lessonBodyFor(lesson, 'ar')).toBe(lesson.body_ar);
  });

  it('advances mid-track enrollments and completes the track at lesson 8', () => {
    const mid = academy.advanceEnrollment(enr, lessons, { now: NOON_CAIRO_NOV22 });
    expect(mid.current_lesson_no).toBe(4);
    expect(mid.status).toBeUndefined();
    expect(mid.next_send_at).toBe('2026-11-23T10:00:00.000Z'); // next-day noon — daily cadence

    const last = academy.advanceEnrollment({ ...enr, current_lesson_no: 7 }, lessons, { now: NOON_CAIRO_NOV22 });
    expect(last.current_lesson_no).toBe(8);
    expect(last.status).toBe('completed');
    expect(last.completed_at).toBe(NOON_CAIRO_NOV22.toISOString());
  });

  it('writes a lesson_sends audit row bound to the queue job', () => {
    const lesson = academy.nextLessonFor(enr, lessons);
    const row = academy.lessonSendRow(enr, lesson, 'en', 'job-42', { now: NOON_CAIRO_NOV22 });
    expect(row).toMatchObject({ enrollment_id: 'e1', lesson_no: 4, language: 'en', queue_job_id: 'job-42', status: 'queued', sent_via: 'whatsapp_queue' });
  });
});

describe('layla-academy phone canonicalization — agrees with the strict opt-out guard', () => {
  const cases = [
    ['201012345678', '201012345678'],
    ['01012345678', '201012345678'],
    ['+20 101 234 5678', '201012345678'],
    ['201012345678@c.us', '201012345678'],
    ['٠١٠١٢٣٤٥٦٧٨', '201012345678'],
    [null, null],
  ];
  for (const [input, expected] of cases) {
    it(`normalizes ${String(input)} → ${String(expected)}`, () => {
      expect(academy.normalizePhoneCanonical(input)).toBe(expected);
      expect(optOutGuard.normalizePhoneCanonical(input)).toBe(expected); // both implementations agree
    });
  }
});

describe('layla-academy admin funnel — summarizeProgress', () => {
  it('counts statuses and the per-lesson funnel', () => {
    const lessons = seed.lessons.map((l) => ({ ...l, lesson_no: l.no, is_active: true }));
    const rows = [
      { status: 'active', current_lesson_no: 3 },
      { status: 'active', current_lesson_no: 1 },
      { status: 'completed', current_lesson_no: 8 },
      { status: 'paused', current_lesson_no: 2 },
      { status: 'opted_out', current_lesson_no: 0 },
    ];
    const s = academy.summarizeProgress(rows, lessons);
    expect(s.total).toBe(5);
    expect(s.active).toBe(2);
    expect(s.completed).toBe(1);
    expect(s.paused).toBe(1);
    expect(s.opted_out).toBe(1);
    expect(s.curriculumTotal).toBe(8);
    expect(s.byLesson[1]).toBe(4); // reached by the 4 non-exited enrollments (3, 1, 8, 2)
    expect(s.byLesson[2]).toBe(3);
    expect(s.byLesson[3]).toBe(2);
    expect(s.byLesson[8]).toBe(1);
  });
});
