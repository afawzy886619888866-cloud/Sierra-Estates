'use strict';
/**
 * layla-academy.js — pure scheduling/selection logic for the Layla Bilingual
 * Academy (ليلى — الأكاديمية ثنائية اللغة). NO I/O in this module: every
 * function is deterministic and unit-testable without network or Supabase.
 * ────────────────────────────────────────────────────────────────────────────
 * Program shape:
 *   · 8 bilingual (EN/AR) lessons seeded in public.layla_academy_lessons
 *     (migration 20261122_057, source config/layla-academy.seed.json).
 *   · One lesson per contact per day, delivered by ENQUEUEING into
 *     public.whatsapp_queue (purpose 'layla-academy') with scheduled_for —
 *     the workflow-10 dispatcher performs the send inside the Cairo 10-20
 *     window and re-checks the STRICT opt-out guard. This module never
 *     opens a new send path.
 * Safety gates mirrored here (defense in depth before enqueue):
 *   · status must be 'active' and current_lesson_no below the active curriculum.
 *   · next_send_at must be due.
 *   · contact must NOT be in the merged opt-out set (canonical digits).
 *   · recent inbound reply (pause-on-reply window) defers the next lesson —
 *     a live Layla conversation always outranks the drip track.
 */

const TASHKEEL_RE = /[\u064B-\u0652\u0670\u0640]/g;

// THE phone rule (workflows/lib/phone-utils.js), used twice below and nowhere
// else: the loose form for MATCHING an enrollment against the opt-out and
// reply sets, the strict form for the recipient of a lesson.
const { normalizePhone, normalizePhoneLoose, digitsOnly } = require('./phone-utils');
const EMOJI_RE = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}\u{2B00}-\u{2BFF}\u{1F1E6}-\u{1F1FF}]/u;

const DEFAULTS = Object.freeze({
  DAILY_HOUR_CAIRO: 12,   // target Cairo hour for each day's lesson (inside 10-20 window)
  MIN_GAP_HOURS: 0,       // optional extra spacing (default 0: cadence is "never two lessons in one Cairo day")
  PAUSE_ON_REPLY_HOURS: 24, // inbound reply within this window defers the drip
  MAX_LESSON_CHARS: 1200, // WhatsApp-friendly single-message budget
});

/** Cairo wall-clock hour (Africa/Cairo) for a Date. */
function cairoHour(date) {
  return parseInt(
    new Intl.DateTimeFormat('en-US', { timeZone: 'Africa/Cairo', hour: 'numeric', hour12: false }).format(date),
    10,
  );
}

/**
 * The matching key for an enrollment (name kept: 23-layla-academy and the
 * tests import it). A MATCHER: the rule's permissive form, plus bare digits for
 * a legacy row the loose form refuses, because an enrollment that stops
 * matching the opt-out set is a lesson sent to someone who unsubscribed.
 * Never a send decision — queueJobFor() uses the strict rule for that.
 */
function normalizePhoneCanonical(raw) {
  const loose = normalizePhoneLoose(raw);
  if (loose) return loose;
  return digitsOnly(raw) || null;
}

/**
 * First whole-hour instant STRICTLY after `now` whose Cairo hour equals the
 * target — i.e. the next daily slot. Daily-cadence doctrine: never two
 * lessons in one Cairo day (a 20:00 decision → tomorrow noon; a 12:00:03
 * advance → tomorrow noon). Walking the whole-hour UTC grid keeps the chosen
 * instant exactly on the target hour and is robust to any future Cairo DST
 * change. An explicit minGapHours widens the spacing when a caller wants it.
 */
function nextSendAt(now, opts = {}) {
  const hour = Number.isInteger(opts.hour) ? opts.hour : DEFAULTS.DAILY_HOUR_CAIRO;
  const minGapMs = (opts.minGapHours != null ? opts.minGapHours : 0) * 3600 * 1000;
  const startWholeHour = Math.ceil((now.getTime() + minGapMs) / 3600000) * 3600000;
  for (let t = startWholeHour; t <= startWholeHour + 96 * 3600 * 1000; t += 3600000) {
    if (t <= now.getTime()) continue; // strictly after now
    const candidate = new Date(t);
    if (cairoHour(candidate) === hour) return candidate;
  }
  // Unreachable in practice (96h always contains the target hour); last resort.
  return new Date(startWholeHour + 24 * 3600 * 1000);
}

/** Language for an enrollment — explicit field wins; Egyptian audience default 'ar'. */
function pickLanguage(enrollment) {
  const lang = String((enrollment && enrollment.language) || '').toLowerCase();
  return lang === 'en' ? 'en' : 'ar';
}

/** Bilingual body for a lesson row/seed item. Falls back to the Arabic body. */
function lessonBodyFor(lesson, language) {
  if (!lesson) return null;
  return language === 'en' ? String(lesson.body_en || lesson.body_ar || '') : String(lesson.body_ar || lesson.body_en || '');
}

/** Active lessons ordered by lesson_no. */
function activeLessons(lessons) {
  return (Array.isArray(lessons) ? lessons : [])
    .filter((l) => l && Number.isFinite(Number(l.lesson_no)) && l.is_active !== false)
    .sort((a, b) => Number(a.lesson_no) - Number(b.lesson_no));
}

/** Total lessons an enrollment can still consume. */
function curriculumTotal(lessons) {
  return activeLessons(lessons).length;
}

/**
 * Classify enrollments against the curriculum + safety gates. Pure:
 * every input is a plain row/array.
 *
 * @returns {{due: Array, skippedOptOut: Array, pausedByReply: Array, notDue: Array, completed: Array}}
 */
function selectDueEnrollments(enrollments, lessons, context = {}) {
  const now = context.now instanceof Date ? context.now : new Date();
  const pauseWindowMs = (context.pauseOnReplyHours != null ? context.pauseOnReplyHours : DEFAULTS.PAUSE_ON_REPLY_HOURS) * 3600 * 1000;
  const optedOut = context.optedOutDigits instanceof Set ? context.optedOutDigits : new Set();
  const recentReplies = context.recentReplyDigits instanceof Set ? context.recentReplyDigits : new Set();
  const lessonsOrdered = activeLessons(lessons);

  const buckets = { due: [], skippedOptOut: [], pausedByReply: [], notDue: [], completed: [] };
  for (const enr of Array.isArray(enrollments) ? enrollments : []) {
    if (!enr || enr.status === 'completed' || enr.status === 'opted_out' || enr.status === 'cancelled') {
      buckets.completed.push(enr);
      continue;
    }
    if (enr.status === 'paused') {
      buckets.notDue.push(enr);
      continue;
    }
    const canonical = normalizePhoneCanonical(enr.phone_normalized || enr.phone);
    if (canonical && optedOut.has(canonical)) {
      buckets.skippedOptOut.push(enr);
      continue;
    }
    const nextNo = (Number(enr.current_lesson_no) || 0) + 1;
    const hasLesson = lessonsOrdered.some((l) => Number(l.lesson_no) === nextNo);
    if (!hasLesson) {
      buckets.completed.push(enr);
      continue;
    }
    const dueAt = enr.next_send_at ? new Date(enr.next_send_at) : null;
    if (!dueAt || isNaN(dueAt.getTime()) || dueAt.getTime() > now.getTime()) {
      buckets.notDue.push(enr);
      continue;
    }
    if (canonical && recentReplies.has(canonical)) {
      buckets.pausedByReply.push(enr);
      continue;
    }
    buckets.due.push(enr);
  }
  return buckets;
}

/**
 * The lesson row for an enrollment's next delivery (null when the track is
 * finished or the next lesson is inactive).
 */
function nextLessonFor(enrollment, lessons) {
  const ordered = activeLessons(lessons);
  const nextNo = (Number(enrollment && enrollment.current_lesson_no) || 0) + 1;
  return ordered.find((l) => Number(l.lesson_no) === nextNo) || null;
}

/**
 * Supabase PATCH payload advancing an enrollment after a lesson enqueue.
 * Finishing the curriculum flips status to 'completed' with completed_at.
 */
function advanceEnrollment(enrollment, lessons, context = {}) {
  const now = context.now instanceof Date ? context.now : new Date();
  const nextNo = (Number(enrollment.current_lesson_no) || 0) + 1;
  const total = curriculumTotal(lessons);
  const finished = nextNo >= total;
  const patch = {
    current_lesson_no: nextNo,
    next_send_at: finished
      ? new Date(now.getTime() + 365 * 24 * 3600 * 1000).toISOString()
      : nextSendAt(now, { hour: context.hour }).toISOString(),
    updated_at: now.toISOString(),
  };
  if (finished) {
    patch.status = 'completed';
    patch.completed_at = now.toISOString();
  }
  return patch;
}

/** WhatsApp queue job body for one lesson delivery (dispatcher contract). */
function queueJobFor(enrollment, lesson, language, context = {}) {
  const nowIso = (context.now instanceof Date ? context.now : new Date()).toISOString();
  // A SEND: the strict rule decides, not the stored column and not phone_e164
  // (a stale +971… in that column is exactly what the rule refuses). Null means
  // the enrollment has no sendable number; the caller must skip it, never queue it.
  const canonical = normalizePhone(enrollment.phone_e164 || enrollment.phone_normalized || enrollment.phone);
  if (!canonical) return null;
  const e164 = `+${canonical}`;
  return {
    recipient_phone: e164,
    message_body: lessonBodyFor(lesson, language),
    purpose: 'layla-academy',
    status: 'queued',
    metadata: {
      kind: 'layla-academy-lesson',
      lesson_no: Number(lesson.lesson_no),
      lesson_slug: String(lesson.slug || ''),
      language,
      enrollment_id: String(enrollment.id || ''),
    },
    created_at: nowIso,
    updated_at: nowIso,
  };
}

/** Audit row for layla_academy_lesson_sends. */
function lessonSendRow(enrollment, lesson, language, queueJobId, context = {}) {
  return {
    enrollment_id: String(enrollment.id || ''),
    lesson_no: Number(lesson.lesson_no),
    language,
    ...(queueJobId ? { queue_job_id: String(queueJobId) } : {}),
    sent_via: 'whatsapp_queue',
    status: 'queued',
    created_at: (context.now instanceof Date ? context.now : new Date()).toISOString(),
  };
}

/** Funnel summary for the admin Academy view. */
function summarizeProgress(enrollments, lessons) {
  const summary = {
    total: 0,
    active: 0,
    paused: 0,
    completed: 0,
    opted_out: 0,
    cancelled: 0,
    byLesson: {},
    curriculumTotal: curriculumTotal(lessons),
  };
  for (const enr of Array.isArray(enrollments) ? enrollments : []) {
    summary.total++;
    const status = String(enr.status || 'active');
    if (summary[status] != null) summary[status]++;
    const reached = Number(enr.current_lesson_no) || 0;
    if (status !== 'opted_out' && status !== 'cancelled') {
      for (let i = 1; i <= reached; i++) summary.byLesson[i] = (summary.byLesson[i] || 0) + 1;
    }
  }
  return summary;
}

/**
 * Validate the versioned seed (config/layla-academy.seed.json shape).
 * Enforces the program content rules so a bad seed fails loudly, not in a
 * lead's WhatsApp thread: sequential nos, unique slugs, non-empty bilingual
 * bodies, NO emojis, NO {placeholders}, lesson 1 carries the opt-out words
 * (إلغاء AR / stop EN), bodies within the WhatsApp budget.
 */
function validateCurriculumSeed(seed, opts = {}) {
  const maxChars = opts.maxChars || DEFAULTS.MAX_LESSON_CHARS;
  const errors = [];
  const lessons = seed && Array.isArray(seed.lessons) ? seed.lessons : null;
  if (!lessons || lessons.length === 0) return { ok: false, errors: ['seed must contain a non-empty lessons array'] };

  const seenSlug = new Set();
  let expectedNo = 1;
  for (const l of lessons) {
    const label = `lesson ${l && l.no != null ? l.no : '?'}`;
    if (Number(l.no) !== expectedNo) errors.push(`${label}: lesson numbers must be sequential starting at 1 (expected ${expectedNo})`);
    expectedNo++;
    const slug = String(l.slug || '');
    if (!slug) errors.push(`${label}: missing slug`);
    else if (seenSlug.has(slug)) errors.push(`${label}: duplicate slug "${slug}"`);
    else seenSlug.add(slug);
    for (const field of ['title_en', 'title_ar', 'body_en', 'body_ar']) {
      const value = String(l[field] || '').trim();
      if (!value) errors.push(`${label}: missing ${field}`);
      else if (EMOJI_RE.test(value)) errors.push(`${label}: emojis are strictly forbidden in ${field}`);
      else if (/\{[^}]+\}/.test(value)) errors.push(`${label}: dynamic placeholders ({...}) are forbidden in ${field}`);
      else if (field.startsWith('body') && value.length > maxChars) errors.push(`${label}: ${field} exceeds ${maxChars} chars (${value.length})`);
    }
    if (Number(l.no) === 1) {
      if (!String(l.body_ar || '').includes('إلغاء')) errors.push('lesson 1: body_ar must keep the exact Arabic opt-out word إلغاء');
      if (!/\bstop\b/i.test(String(l.body_en || ''))) errors.push('lesson 1: body_en must keep the opt-out word stop');
    }
  }
  return { ok: errors.length === 0, errors };
}

module.exports = {
  DEFAULTS,
  EMOJI_RE,
  cairoHour,
  normalizePhoneCanonical,
  nextSendAt,
  pickLanguage,
  lessonBodyFor,
  activeLessons,
  curriculumTotal,
  selectDueEnrollments,
  nextLessonFor,
  advanceEnrollment,
  queueJobFor,
  lessonSendRow,
  summarizeProgress,
  validateCurriculumSeed,
};
