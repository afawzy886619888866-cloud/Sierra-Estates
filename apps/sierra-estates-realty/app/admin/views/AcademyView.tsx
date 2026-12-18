'use client';
import { fmtDateTime, fmtDate } from '@/lib/format/datetime';

/**
 * ═══════════════════════════════════════════════════════════════════════════
 * Sierra Estates — Layla Bilingual Academy (الأكاديمية ثنائية اللغة) · Admin
 * ───────────────────────────────────────────────────────────────────────────
 * The progressive bilingual (EN/AR) WhatsApp education track for buyer leads:
 * 8 lessons, one per Cairo day, delivered by workflow 23 THROUGH the
 * whatsapp_queue dispatcher (workflow 10) with the strict opt-out guard.
 *
 * Panels:
 *   • Funnel    — active / paused / completed / opted-out / cancelled chips.
 *   • Enroll    — phone + language; hard-refuses numbers on the opt-out
 *                 registry (409) — the Academy never contacts them.
 *   • Enrollments — progress (lesson X of 8), next send, pause / resume /
 *                 cancel actions.
 *   • Curriculum — the 8 bilingual lessons (Supabase-first, seed fallback).
 * No emojis and no placeholders in any lesson body — enforced by the seed
 * validator and mirrored in migrations/20261122_057.
 * ═══════════════════════════════════════════════════════════════════════════
 */

import React, { useCallback, useEffect, useState } from 'react';

interface Lesson {
  lesson_no: number;
  slug: string;
  title_en: string;
  title_ar: string;
  body_en: string;
  body_ar: string;
  is_active?: boolean;
}

interface Enrollment {
  id: string;
  phone_normalized: string;
  phone_e164: string | null;
  language: 'ar' | 'en';
  status: 'active' | 'paused' | 'completed' | 'opted_out' | 'cancelled';
  current_lesson_no: number;
  next_send_at: string;
  completed_at: string | null;
  source: string;
  notes: string | null;
}

interface Summary {
  total: number;
  active: number;
  paused: number;
  completed: number;
  opted_out: number;
  cancelled: number;
  curriculumTotal: number;
  lessonsDelivered: number;
}

const STATUS_STYLES: Record<string, string> = {
  active: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
  paused: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
  completed: 'bg-gold-500/15 text-gold-300 border-gold-500/30',
  opted_out: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
  cancelled: 'bg-zinc-500/15 text-zinc-300 border-zinc-500/30',
};

export default function AcademyView({ lang = 'en' }: { lang?: string }) {
  const isAr = lang === 'ar';

  const [lessons, setLessons] = useState<Lesson[]>([]);
  const [source, setSource] = useState<'supabase' | 'seed'>('seed');
  const [enrollments, setEnrollments] = useState<Enrollment[]>([]);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [toast, setToast] = useState<{ ok: boolean; message: string } | null>(null);
  const [openLesson, setOpenLesson] = useState<number | null>(null);
  const [newPhone, setNewPhone] = useState('');
  const [newLang, setNewLang] = useState<'ar' | 'en'>('ar');
  const [enrolling, setEnrolling] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/admin/academy/progress', { cache: 'no-store' });
      const json = (await res.json()) as {
        success?: boolean;
        lessons?: Lesson[];
        enrollments?: Enrollment[];
        summary?: Summary;
        source?: 'supabase' | 'seed';
        error?: string;
      };
      setLessons(Array.isArray(json.lessons) ? json.lessons : []);
      setEnrollments(Array.isArray(json.enrollments) ? json.enrollments : []);
      setSummary(json.summary ?? null);
      setSource(json.source ?? 'seed');
      if (json.error) setToast({ ok: false, message: json.error });
    } catch (err) {
      setToast({ ok: false, message: err instanceof Error ? err.message : 'Failed to load academy data' });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const act = useCallback(
    async (payload: Record<string, unknown>, busyKey: string) => {
      setBusyId(busyKey);
      try {
        const res = await fetch('/api/admin/academy/progress', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        const json = (await res.json()) as { success?: boolean; message?: string; error?: string };
        setToast({ ok: Boolean(json.success), message: json.message || json.error || 'Unknown result' });
        if (json.success) await load();
      } catch (err) {
        setToast({ ok: false, message: err instanceof Error ? err.message : 'Action failed' });
      } finally {
        setBusyId(null);
      }
    },
    [load],
  );

  const enroll = useCallback(async () => {
    if (!newPhone.trim()) {
      setToast({ ok: false, message: isAr ? 'رقم الهاتف مطلوب' : 'Phone number is required' });
      return;
    }
    setEnrolling(true);
    await act({ action: 'enroll', phone: newPhone.trim(), language: newLang }, 'enroll');
    setEnrolling(false);
    setNewPhone('');
  }, [act, isAr, newLang, newPhone]);

  const t = (en: string, ar: string) => (isAr ? ar : en);

  const chips: Array<[string, number]> = summary
    ? [
        [t('Active', 'نشِط'), summary.active],
        [t('Paused', 'موقوف'), summary.paused],
        [t('Completed', 'أكمل المسار'), summary.completed],
        [t('Opted out', 'ملغي الاستلام'), summary.opted_out],
        [t('Cancelled', 'ملغي إدارياً'), summary.cancelled],
      ]
    : [];

  return (
    <div className="space-y-6 text-zinc-100">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold">{t('Layla Bilingual Academy', 'أكاديمية ليلى ثنائية اللغة')}</h2>
          <p className="mt-1 text-sm text-zinc-400">
            {t(
              'One bilingual lesson per Cairo day per lead — delivered through the whatsapp_queue dispatcher under the strict opt-out guard.',
              'درس ثنائي اللغة واحد كل يوم قاهري لكل عميل — يُرسل عبر ناقل الإرسال المُدار مع حارس الإلغاء الصارم.',
            )}
          </p>
        </div>
        <span className="rounded-full border border-zinc-700 bg-zinc-800/60 px-3 py-1 text-xs text-zinc-400">
          {source === 'supabase'
            ? t('Curriculum source: Supabase', 'مصدر المنهج: قاعدة البيانات')
            : t('Curriculum source: versioned seed', 'مصدر المنهج: النسخة الإصدارية')}
        </span>
      </header>

      {toast && (
        <div
          className={`rounded-lg border px-4 py-2 text-sm ${
            toast.ok ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200' : 'border-rose-500/40 bg-rose-500/10 text-rose-200'
          }`}
        >
          {toast.message}
        </div>
      )}

      {loading ? (
        <p className="text-sm text-zinc-400">{t('Loading academy data...', 'جارِ تحميل بيانات الأكاديمية...')}</p>
      ) : (
        <>
          {/* Funnel chips */}
          <div className="flex flex-wrap gap-2">
            {chips.map(([label, count]) => (
              <span key={label} className="rounded-lg border border-zinc-700 bg-zinc-800/60 px-3 py-1.5 text-sm">
                <span className="text-zinc-400">{label}: </span>
                <span className="font-semibold">{count}</span>
              </span>
            ))}
            {summary && (
              <span className="rounded-lg border border-zinc-700 bg-zinc-800/60 px-3 py-1.5 text-sm">
                <span className="text-zinc-400">{t('Lessons delivered', 'دروس مُرسلة')}: </span>
                <span className="font-semibold">{summary.lessonsDelivered}</span>
              </span>
            )}
          </div>

          {/* Enroll */}
          <section className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-4">
            <h3 className="mb-3 text-sm font-semibold text-zinc-300">{t('Enroll a contact', 'تسجيل عميل في المسار')}</h3>
            <div className="flex flex-wrap items-center gap-2">
              <input
                value={newPhone}
                onChange={(e) => setNewPhone(e.target.value)}
                placeholder={t('+20 10XXXXXXXX / 010XXXXXXXX', '+20 10XXXXXXXX / 010XXXXXXXX')}
                className="min-w-[220px] flex-1 rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-sm outline-none focus:border-amber-500/60"
                dir="ltr"
              />
              <select
                value={newLang}
                onChange={(e) => setNewLang(e.target.value === 'en' ? 'en' : 'ar')}
                className="rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-sm outline-none focus:border-amber-500/60"
              >
                <option value="ar">{t('Arabic lessons', 'دروس عربية')}</option>
                <option value="en">{t('English lessons', 'دروس إنجليزية')}</option>
              </select>
              <button
                onClick={enroll}
                disabled={enrolling}
                className="rounded-lg bg-amber-500/90 px-4 py-2 text-sm font-medium text-zinc-950 hover:bg-amber-400 disabled:opacity-50"
              >
                {enrolling ? t('Enrolling...', 'جارِ التسجيل...') : t('Enroll', 'تسجيل')}
              </button>
            </div>
            <p className="mt-2 text-xs text-zinc-500">
              {t(
                'Numbers on the strict opt-out registry are refused — the Academy never contacts them.',
                'الأرقام المسجلة في سجل الإلغاء الصارم تُرفض — الأكاديمية لا تتواصل معها أبداً.',
              )}
            </p>
          </section>

          {/* Enrollments */}
          <section className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-4">
            <h3 className="mb-3 text-sm font-semibold text-zinc-300">{t('Enrollments', 'العملاء المسجلون')}</h3>
            {enrollments.length === 0 ? (
              <p className="text-sm text-zinc-500">{t('No enrollments yet.', 'لا يوجد عملاء مسجلون بعد.')}</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[640px] text-left text-sm">
                  <thead>
                    <tr className="border-b border-zinc-800 text-xs text-zinc-500">
                      <th className="py-2 pr-3">{t('Phone', 'الهاتف')}</th>
                      <th className="py-2 pr-3">{t('Language', 'اللغة')}</th>
                      <th className="py-2 pr-3">{t('Status', 'الحالة')}</th>
                      <th className="py-2 pr-3">{t('Progress', 'التقدم')}</th>
                      <th className="py-2 pr-3">{t('Next send', 'الإرسال القادم')}</th>
                      <th className="py-2 pr-3">{t('Actions', 'إجراءات')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {enrollments.map((enr) => (
                      <tr key={enr.id} className="border-b border-zinc-800/60">
                        <td className="py-2 pr-3 font-mono text-xs" dir="ltr">
                          {enr.phone_e164 || enr.phone_normalized}
                        </td>
                        <td className="py-2 pr-3">{enr.language === 'en' ? 'EN' : 'AR'}</td>
                        <td className="py-2 pr-3">
                          <span className={`rounded-full border px-2 py-0.5 text-xs ${STATUS_STYLES[enr.status] || STATUS_STYLES.cancelled}`}>
                            {enr.status}
                          </span>
                        </td>
                        <td className="py-2 pr-3">
                          {enr.current_lesson_no}/{summary?.curriculumTotal ?? 8}
                        </td>
                        <td className="py-2 pr-3 text-xs text-zinc-400" dir="ltr">
                          {enr.status === 'completed'
                            ? t('done', 'مكتمل')
                            : fmtDateTime(enr.next_send_at, isAr ? 'ar' : 'en')}
                        </td>
                        <td className="py-2 pr-3">
                          <div className="flex gap-2">
                            {enr.status === 'active' && (
                              <button
                                onClick={() => act({ action: 'pause', id: enr.id }, enr.id)}
                                disabled={busyId === enr.id}
                                className="rounded-md border border-amber-500/40 px-2 py-1 text-xs text-amber-300 hover:bg-amber-500/10 disabled:opacity-40"
                              >
                                {t('Pause', 'إيقاف')}
                              </button>
                            )}
                            {enr.status === 'paused' && (
                              <button
                                onClick={() => act({ action: 'resume', id: enr.id }, enr.id)}
                                disabled={busyId === enr.id}
                                className="rounded-md border border-emerald-500/40 px-2 py-1 text-xs text-emerald-300 hover:bg-emerald-500/10 disabled:opacity-40"
                              >
                                {t('Resume', 'استئناف')}
                              </button>
                            )}
                            {(enr.status === 'active' || enr.status === 'paused') && (
                              <button
                                onClick={() => act({ action: 'cancel', id: enr.id }, enr.id)}
                                disabled={busyId === enr.id}
                                className="rounded-md border border-rose-500/40 px-2 py-1 text-xs text-rose-300 hover:bg-rose-500/10 disabled:opacity-40"
                              >
                                {t('Cancel', 'إلغاء')}
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {/* Curriculum */}
          <section className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-4">
            <h3 className="mb-3 text-sm font-semibold text-zinc-300">
              {t('Curriculum — 8 bilingual lessons', 'المنهج — ٨ دروس ثنائية اللغة')}
            </h3>
            <div className="space-y-2">
              {lessons.map((lesson) => (
                <div key={lesson.slug} className="rounded-lg border border-zinc-800">
                  <button
                    onClick={() => setOpenLesson(openLesson === lesson.lesson_no ? null : lesson.lesson_no)}
                    className="flex w-full items-center justify-between px-3 py-2 text-left text-sm hover:bg-zinc-800/40"
                  >
                    <span>
                      <span className="mr-2 text-zinc-500">#{lesson.lesson_no}</span>
                      {isAr ? lesson.title_ar : lesson.title_en}
                    </span>
                    <span className="text-xs text-zinc-500">{openLesson === lesson.lesson_no ? '−' : '+'}</span>
                  </button>
                  {openLesson === lesson.lesson_no && (
                    <div className="space-y-3 border-t border-zinc-800 px-3 py-3 text-sm">
                      <p className="leading-relaxed text-zinc-200" dir="ltr">
                        <span className="mr-2 text-xs font-semibold text-zinc-500">EN</span>
                        {lesson.body_en}
                      </p>
                      <p className="leading-relaxed text-right text-zinc-200" dir="rtl">
                        <span className="ml-2 text-xs font-semibold text-zinc-500">AR</span>
                        {lesson.body_ar}
                      </p>
                    </div>
                  )}
                </div>
              ))}
            </div>
          </section>
        </>
      )}
    </div>
  );
}
