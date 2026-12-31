'use strict';
/**
 * Workflow 23: Layla Bilingual Academy — daily bilingual (EN/AR) lesson drip.
 * ─────────────────────────────────────────────────────────────────────────────
 * Runs ONE decision pass per invocation (schedule it daily, e.g. 12:00 Cairo,
 * via a `public.workflows` row — activation is a deliberate admin action from
 * the Workflow Studio; the runner picks it up within one 60 s poll).
 *
 * For every active enrollment whose next lesson is due:
 *   1. STRICT opt-out gate (workflows/lib/opt-out-guard.js, merged local
 *      ledger + Supabase registry). If the contact opted out, the enrollment
 *      is flipped to status 'opted_out' so the drip never retries them.
 *   2. Pause-on-reply gate: an inbound WhatsApp reply inside the last
 *      WF_ACADEMY_PAUSE_REPLY_HOURS (default 24 h) defers the lesson — a live
 *      Layla conversation always outranks the drip track. Detection reads the
 *      tail of .state/inbox.jsonl (the gateway webhook audit inbox.js keeps).
 *   3. The bilingual lesson body (enrollment.language, fallback 'ar') is
 *      ENQUEUED into public.whatsapp_queue (purpose 'layla-academy',
 *      scheduled_for now) and a layla_academy_lesson_sends audit row is
 *      written. The workflow-10 dispatcher performs the actual send inside
 *      the Cairo 10-20 window and re-checks the opt-out guard before every
 *      send — this workflow NEVER opens a new send path.
 *   4. The enrollment advances (current_lesson_no + 1, next_send_at = next
 *      Cairo day at WF_ACADEMY_HOUR, default 12:00). Finishing the last
 *      lesson flips status to 'completed'.
 *
 * Env: SUPABASE_URL | NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY,
 *      WF_ACADEMY_HOUR (default 12), WF_ACADEMY_PAUSE_REPLY_HOURS (default 24),
 *      WF_ACADEMY_DRY_RUN=1 (log decisions, write nothing), WF_STATE_DIR.
 * Exit semantics: 0 ok · 2 unconfigured · 1 fatal (matches runner.js).
 */
const fs = require('fs');
const path = require('path');
const { loadWorkflowEnv } = require('../lib/google-sheets');
loadWorkflowEnv(path.join(__dirname, '..'));

const { getMergedOptOutDigits, enqueueGate } = require('../lib/opt-out-guard');
const academy = require('../lib/layla-academy');

const SB_URL = (process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || '').replace(/\/+$/, '');
const SB_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
const STATE_DIR = process.env.WF_STATE_DIR || path.join(__dirname, '..', '.state');
const INBOX_FILE = path.join(STATE_DIR, 'inbox.jsonl');
const INBOX_TAIL_BYTES = 256 * 1024;
const DRY_RUN = String(process.env.WF_ACADEMY_DRY_RUN || '') === '1';

function sbHeaders(extra = {}) {
  return {
    apikey: SB_KEY,
    Authorization: `Bearer ${SB_KEY}`,
    'Content-Type': 'application/json',
    ...extra,
  };
}

async function sbRequest(url, options) {
  const res = await fetch(url, { ...options, headers: sbHeaders(options && options.headers), signal: AbortSignal.timeout(15000) });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  return { ok: res.ok, status: res.status, data };
}

/**
 * Canonical digits of contacts that replied inside the pause window — read
 * from the inbox.jsonl tail (fail-open: unreadable file yields an empty set;
 * the drip is a courtesy, the opt-out guard is the hard gate).
 */
function recentReplyDigits(now, pauseHours) {
  const digits = new Set();
  const windowMs = pauseHours * 3600 * 1000;
  try {
    const stat = fs.statSync(INBOX_FILE);
    const start = Math.max(0, stat.size - INBOX_TAIL_BYTES);
    const tail = fs.readFileSync(INBOX_FILE, 'utf8').slice(start > 0 ? start : 0);
    for (const line of tail.split('\n')) {
      if (!line.trim()) continue;
      let rec;
      try { rec = JSON.parse(line); } catch { continue; }
      const at = new Date(rec.receivedAt || rec.at || rec.timestamp || 0);
      if (isNaN(at.getTime()) || now.getTime() - at.getTime() > windowMs) continue;
      // Canonicalize each digit-run SEPARATELY (never the whole serialized
      // line — timestamp digits must not glue onto the phone digits).
      const lineStr = JSON.stringify(rec);
      for (const run of lineStr.match(/\d{9,15}/g) || []) {
        const canonical = academy.normalizePhoneCanonical(run);
        if (canonical && canonical.length >= 10) digits.add(canonical);
      }
    }
  } catch {
    // inbox tail unavailable (fresh host / rotated file) — proceed without pausing
  }
  return digits;
}

async function run() {
  const now = new Date();
  const summary = {
    candidates: 0,
    enqueued: 0,
    completedTrack: 0,
    skippedOptOut: 0,
    pausedByReply: 0,
    notDue: 0,
    failed: 0,
    dryRun: DRY_RUN,
  };

  console.log(`[layla-academy] Starting pass at ${now.toISOString()}${DRY_RUN ? ' (DRY RUN)' : ''}`);

  if (!SB_URL || !SB_KEY) {
    console.error('[layla-academy] Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY');
    process.exit(2);
  }

  const pauseHours = parseInt(process.env.WF_ACADEMY_PAUSE_REPLY_HOURS || String(academy.DEFAULTS.PAUSE_ON_REPLY_HOURS), 10);
  const hourOpts = {
    hour: process.env.WF_ACADEMY_HOUR != null ? parseInt(process.env.WF_ACADEMY_HOUR, 10) : undefined,
    minGapHours: academy.DEFAULTS.MIN_GAP_HOURS,
  };

  // ── Curriculum + due enrollments ──────────────────────────────────────────
  const nowIso = now.toISOString();
  const [lessonsRes, enrollmentsRes] = await Promise.all([
    sbRequest(`${SB_URL}/rest/v1/layla_academy_lessons?is_active=eq.true&order=lesson_no.asc&limit=100`, {}),
    sbRequest(`${SB_URL}/rest/v1/layla_academy_enrollments?status=eq.active&next_send_at=lte.${encodeURIComponent(nowIso)}&order=next_send_at.asc&limit=200`, {}),
  ]);
  if (!lessonsRes.ok || !enrollmentsRes.ok) {
    console.error(`[layla-academy] Fetch failed: lessons HTTP ${lessonsRes.status}, enrollments HTTP ${enrollmentsRes.status}`);
    process.exit(1);
  }
  const lessons = Array.isArray(lessonsRes.data) ? lessonsRes.data : [];
  const candidates = Array.isArray(enrollmentsRes.data) ? enrollmentsRes.data : [];
  summary.candidates = candidates.length;
  if (!candidates.length) {
    console.log('[layla-academy] No due enrollments. Exiting.');
    console.log(`SUMMARY ${JSON.stringify(summary)}`);
    process.exit(0);
  }

  // ── Safety sets: opt-out (strict) + recent replies (pause) ────────────────
  const optedOut = await getMergedOptOutDigits();
  const recentReplies = recentReplyDigits(now, pauseHours);

  const buckets = academy.selectDueEnrollments(candidates, lessons, {
    now,
    optedOutDigits: optedOut,
    recentReplyDigits: recentReplies,
    pauseOnReplyHours: pauseHours,
  });
  summary.skippedOptOut = buckets.skippedOptOut.length;
  summary.pausedByReply = buckets.pausedByReply.length;
  summary.notDue = buckets.notDue.length;

  // Contacts that opted out anywhere must never be retried by the drip.
  for (const enr of buckets.skippedOptOut) {
    console.warn(`[layla-academy] Opt-out registry hit for ${enr.phone_normalized || enr.phone} — enrollment flipped to opted_out`);
    if (!DRY_RUN) {
      await sbRequest(`${SB_URL}/rest/v1/layla_academy_enrollments?id=eq.${enr.id}`, {
        method: 'PATCH',
        body: { status: 'opted_out', notes: 'auto: present in strict opt-out registry', updated_at: now.toISOString() },
      }).catch(() => null);
    }
  }

  for (const enr of buckets.due) {
    const language = academy.pickLanguage(enr);
    const lesson = academy.nextLessonFor(enr, lessons);
    try {
      if (!lesson) {
        summary.failed++;
        console.error(`[layla-academy] No active lesson found for enrollment ${enr.id} — skipped`);
        continue;
      }
      const job = academy.queueJobFor(enr, lesson, language, { now });
      if (!job) {
        // queueJobFor returns null when the rule refuses the number: never queue it.
        summary.failed++;
        console.warn(`[layla-academy] enrollment ${enr.id} has no sendable Egyptian mobile — skipped`);
        continue;
      }
      if (DRY_RUN) {
        console.log(`[layla-academy] DRY: would enqueue lesson ${lesson.lesson_no} (${language}) for ${job.recipient_phone}`);
        summary.enqueued++;
        continue;
      }

      const gate = await enqueueGate(job.recipient_phone);
      if (!gate.ok) {
        console.warn(`[layla-academy] enqueue refused for enrollment ${enr.id}: ${gate.reason} (${gate.digits})`);
        summary.suppressedEnqueues = (summary.suppressedEnqueues || 0) + 1;
        continue;
      }

      // Enqueue through the proven dispatcher path (workflow 10 drains this
      // queue with its own strict opt-out + Cairo-hours + safety guards).
      const queueRes = await sbRequest(`${SB_URL}/rest/v1/whatsapp_queue`, {
        method: 'POST',
        headers: { Prefer: 'return=representation' },
        body: job,
      });
      if (!queueRes.ok) throw new Error(`whatsapp_queue insert HTTP ${queueRes.status}`);
      const queueJobId = Array.isArray(queueRes.data) && queueRes.data[0] ? queueRes.data[0].id : null;

      const sendRes = await sbRequest(`${SB_URL}/rest/v1/layla_academy_lesson_sends`, {
        method: 'POST',
        headers: { Prefer: 'return=minimal' },
        body: academy.lessonSendRow(enr, lesson, language, queueJobId, { now }),
      });
      if (!sendRes.ok) console.warn(`[layla-academy] lesson_sends audit insert failed: HTTP ${sendRes.status} (enqueue kept)`);

      const patch = academy.advanceEnrollment(enr, lessons, { now, ...hourOpts });
      const advRes = await sbRequest(`${SB_URL}/rest/v1/layla_academy_enrollments?id=eq.${enr.id}`, {
        method: 'PATCH',
        body: patch,
      });
      if (!advRes.ok) throw new Error(`enrollment advance HTTP ${advRes.status}`);

      summary.enqueued++;
      if (patch.status === 'completed') summary.completedTrack++;
      console.log(`[layla-academy] Enqueued lesson ${lesson.lesson_no} (${language}) for ${job.recipient_phone}${patch.status === 'completed' ? ' — track completed' : ''}`);
    } catch (err) {
      summary.failed++;
      console.error(`[layla-academy] Failed for enrollment ${enr.id}: ${err.message}`);
    }
  }

  console.log(
    `[layla-academy] Finished. Enqueued: ${summary.enqueued}, Completed tracks: ${summary.completedTrack}, ` +
    `OptedOut: ${summary.skippedOptOut}, PausedByReply: ${summary.pausedByReply}, NotDue: ${summary.notDue}, Failed: ${summary.failed}`,
  );
  console.log(`SUMMARY ${JSON.stringify(summary)}`);
  process.exit(0);
}

module.exports = { run, recentReplyDigits };

// Guarded main — tests require this module without side effects (same
// pattern as workflows/09-owner-outreach/outreach.js).
if (require.main === module) {
  run().catch((err) => {
    console.error('[layla-academy] Fatal error:', err);
    process.exit(1);
  });
}
