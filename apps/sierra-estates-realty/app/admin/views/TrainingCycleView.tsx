'use client';

/**
 * SIERRA ESTATES — TRAINING & RECRUITMENT CYCLE (/admin/training)
 *
 * Ahmed, 18 Dec: a new employee should be able to move through training inside
 * the admin, and recruitment should feed it. This view is that cycle:
 *
 *   • the curriculum, in order — what each module teaches, the video or
 *     document that carries it, and a visible gap where no carrier exists
 *   • the people in training, each with their progress across those modules
 *   • enrollment straight from the hired applicants, so the funnel and the
 *     training are one motion rather than two lists
 *
 * Data: /api/admin/training (GET board, POST enroll | progress | status) over
 * migration 20261222_101. Bilingual labels; the console's own language key
 * decides which title/teaches column is read.
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  BookOpen,
  CheckCircle2,
  Circle,
  GraduationCap,
  Loader2,
  PlayCircle,
  UserPlus,
} from 'lucide-react';
import { CcButton, CcCard, CcEmpty, CcError, CcKpi, CcPageShell, CcPill, CcSpinner } from '@/components/admin/command-center/ui';

type CarrierKind = 'video' | 'document' | 'checklist' | 'none';
type ProgressStatus = 'not_started' | 'in_progress' | 'done' | 'failed';

interface Module {
  id: string;
  seq: number;
  code: string;
  title_ar: string;
  title_en: string;
  teaches_ar: string;
  teaches_en: string;
  carrier_kind: CarrierKind;
  carrier_title_ar: string | null;
  carrier_title_en: string | null;
  carrier_url: string | null;
  carrier_drive_id: string | null;
  minutes: number | null;
  prerequisite_codes: string[] | null;
  gap_note: string | null;
}

interface Trainee {
  id: string;
  applicant_id: string | null;
  full_name: string;
  phone: string | null;
  role: string | null;
  team_lead: string | null;
  status: 'in_training' | 'completed' | 'paused' | 'withdrawn';
  started_at: string;
  completed_at: string | null;
  test_score?: number | null;
  test_passed?: boolean | null;
  test_taken_at?: string | null;
  cleared_by?: string | null;
  cleared_at?: string | null;
}

interface Progress {
  id: string;
  trainee_id: string;
  module_id: string;
  status: ProgressStatus;
  score: number | null;
  completed_at: string | null;
  out_of_order?: boolean;
}

interface Board {
  success: boolean;
  modules: Module[];
  trainees: Trainee[];
  progress: Progress[];
  summary: {
    modules: number;
    carriersMissing: number;
    trainees: number;
    inTraining: number;
    completed: number;
    modulesDone: number;
  };
}

interface HiredApplicant {
  id: string;
  name: string;
  phone: string | null;
  position: string | null;
}

/**
 * The pill used to print the raw enum with its underscore replaced, so an
 * Arabic console showed "in training" in the middle of an Arabic card. The
 * label follows the console language like everything else on the page, and
 * every status the database can hold has a word in both languages.
 */
const STATUS_LABEL: Record<Trainee['status'], { en: string; ar: string }> = {
  in_training: { en: 'In training', ar: 'في التدريب' },
  completed: { en: 'Completed', ar: 'خلّص' },
  paused: { en: 'Paused', ar: 'موقوف' },
  withdrawn: { en: 'Withdrawn', ar: 'انسحب' },
};

const NEXT_STATUS: Record<ProgressStatus, ProgressStatus> = {
  not_started: 'in_progress',
  in_progress: 'done',
  done: 'not_started',
  failed: 'in_progress',
};

/**
 * The console language lives in localStorage (`admin_lang`), which is what
 * AdminThemeSync mirrors onto <html dir>. This view was written to take a
 * `lang` prop and nothing ever passed one, so it rendered English inside an
 * Arabic console — the exact mixing the owner ruled out on 22 Dec: a page comes
 * in one language and whoever is using it gets theirs. Reading the same stored
 * key the theme switcher writes keeps the two in step without threading a prop
 * through a server component that cannot see localStorage.
 */
function useConsoleLang(): 'ar' | 'en' {
  const [lang, setLang] = useState<'ar' | 'en'>('en');
  useEffect(() => {
    const read = () => {
      try {
        setLang(window.localStorage.getItem('admin_lang') === 'ar' ? 'ar' : 'en');
      } catch {
        /* storage blocked: stay on the default rather than throw */
      }
    };
    read();
    window.addEventListener('storage', read);
    // The switcher writes localStorage and flips <html dir> in the same tab,
    // where no storage event fires. Watching the attribute catches that.
    const observer = new MutationObserver(read);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['dir', 'lang'] });
    return () => {
      window.removeEventListener('storage', read);
      observer.disconnect();
    };
  }, []);
  return lang;
}

export default function TrainingCycleView({ lang }: { lang?: string }) {
  const consoleLang = useConsoleLang();
  const isAr = (lang ?? consoleLang) === 'ar';
  const [board, setBoard] = useState<Board | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [hired, setHired] = useState<HiredApplicant[]>([]);
  const [picked, setPicked] = useState<string>('');
  const [teamLead, setTeamLead] = useState<string>('');
  const [manualName, setManualName] = useState<string>('');
  const [manualRole, setManualRole] = useState<string>('');
  const [scores, setScores] = useState<Record<string, string>>({});
  const [signers, setSigners] = useState<Record<string, string>>({});
  const [passes, setPasses] = useState<Record<string, boolean>>({});
  const [video, setVideo] = useState<{ id: string; title: string } | null>(null);

  const t = useMemo(
    () => ({
      title: isAr ? 'دورة التدريب والتوظيف' : 'Training & Recruitment Cycle',
      subtitle: isAr
        ? 'المرشح بيتوظف، بيدخل التدريب، وبيمشي على الوحدات الأربعتاشر بالترتيب — كل ده جوه الإدارة.'
        : 'A candidate is hired, enters training, and moves through the fourteen modules in order — all inside the admin.',
      curriculum: isAr ? 'المنهج بالترتيب' : 'The curriculum, in order',
      people: isAr ? 'الناس في التدريب' : 'People in training',
      enroll: isAr ? 'ابدأ تدريب' : 'Start training',
      carrier: isAr ? 'اللي بيشرحها' : 'Carried by',
      gap: isAr ? 'ناقص' : 'Gap',
      minutes: isAr ? 'دقيقة' : 'min',
      prereq: isAr ? 'بعد' : 'after',
      done: isAr ? 'خلصت' : 'Done',
      progress: isAr ? 'التقدم' : 'Progress',
      modules: isAr ? 'وحدات' : 'Modules',
      missing: isAr ? 'وحدات من غير فيديو أو مستند' : 'Modules with no carrier',
      inTraining: isAr ? 'في التدريب' : 'In training',
      completed: isAr ? 'خلّصوا' : 'Completed',
      noTrainees: isAr ? 'مفيش حد في التدريب لسه' : 'Nobody in training yet',
      noTraineesHint: isAr
        ? 'اختار حد من اللي اتوظفوا تحت، والمنهج كله بيتفتح له مرة واحدة.'
        : 'Pick one of the hired applicants below — the whole module matrix opens for them at once.',
    }),
    [isAr],
  );

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/admin/training', { cache: 'no-store' });
      const json = (await res.json()) as Board & { error?: string };
      if (!res.ok || !json.success) throw new Error(json.error ?? `HTTP ${res.status}`);
      setBoard(json);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load training.');
    }
  }, []);

  useEffect(() => {
    void load();
    void (async () => {
      try {
        const res = await fetch('/api/admin/applicants?status=hired&limit=50', { cache: 'no-store' });
        if (!res.ok) return;
        // /api/admin/applicants answers { rows, counts, total }.
        const json = (await res.json()) as {
          rows?: HiredApplicant[];
          applicants?: HiredApplicant[];
          data?: HiredApplicant[];
        };
        setHired(json.rows ?? json.applicants ?? json.data ?? []);
      } catch {
        /* the picker is an aid, not a requirement */
      }
    })();
  }, [load]);

  const act = useCallback(
    async (body: Record<string, unknown>, key: string) => {
      setBusy(key);
      try {
        const res = await fetch('/api/admin/training', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });
        const json = (await res.json()) as { success?: boolean; error?: string };
        if (!res.ok || !json.success) throw new Error(json.error ?? `HTTP ${res.status}`);
        await load();
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Action failed.');
      } finally {
        setBusy(null);
      }
    },
    [load],
  );

  const byTrainee = useMemo(() => {
    const map = new Map<string, Map<string, Progress>>();
    for (const row of board?.progress ?? []) {
      if (!map.has(row.trainee_id)) map.set(row.trainee_id, new Map());
      map.get(row.trainee_id)!.set(row.module_id, row);
    }
    return map;
  }, [board]);

  if (error && !board) {
    return (
      <CcPageShell eyebrow="People" title={t.title}>
        <CcError message={error} onRetry={() => void load()} />
      </CcPageShell>
    );
  }

  if (!board) {
    return (
      <CcPageShell eyebrow="People" title={t.title}>
        <CcSpinner label={isAr ? 'بيحمّل' : 'Loading'} />
      </CcPageShell>
    );
  }

  const { modules, trainees, summary } = board;

  return (
    <CcPageShell eyebrow={isAr ? 'الناس' : 'People'} title={t.title} subtitle={t.subtitle}>
      {error && <CcError message={error} onRetry={() => void load()} />}

      <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
        <CcKpi label={t.modules} value={String(summary.modules)} sub={`${summary.modulesDone} ${t.done}`} icon={<BookOpen className="h-5 w-5" />} />
        <CcKpi label={t.missing} value={String(summary.carriersMissing)} tone="neutral" icon={<Circle className="h-5 w-5" />} />
        <CcKpi label={t.inTraining} value={String(summary.inTraining)} tone="azure" icon={<GraduationCap className="h-5 w-5" />} />
        <CcKpi label={t.completed} value={String(summary.completed)} tone="green" icon={<CheckCircle2 className="h-5 w-5" />} />
      </div>

      {/* ── the curriculum, in order ─────────────────────────────────────── */}
      <CcCard className="mt-5 overflow-hidden">
        <div className="flex items-center justify-between gap-3 border-b border-white/10 px-5 py-4">
          <h2 className="text-sm font-semibold uppercase tracking-[0.18em] text-[#f5f3ec]/60">{t.curriculum}</h2>
          <span className="text-xs text-[#f5f3ec]/40">{modules.length}</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[820px] text-sm" dir={isAr ? 'rtl' : 'ltr'}>
            <thead>
              <tr className="text-[0.66rem] uppercase tracking-[0.18em] text-[#f5f3ec]/40">
                <th className="px-4 py-3 text-start">#</th>
                <th className="px-4 py-3 text-start">{isAr ? 'الوحدة' : 'Module'}</th>
                <th className="px-4 py-3 text-start">{isAr ? 'بتعلّم إيه' : 'What it teaches'}</th>
                <th className="px-4 py-3 text-start">{t.carrier}</th>
                <th className="px-4 py-3 text-start">{t.minutes}</th>
              </tr>
            </thead>
            <tbody>
              {modules.map((m) => (
                <tr key={m.id} className="border-t border-white/[0.06] align-top">
                  <td className="px-4 py-3 text-[#f5f3ec]/40">{m.seq}</td>
                  <td className="px-4 py-3">
                    <div className="font-medium text-[#f8f8f8]">{isAr ? m.title_ar : m.title_en}</div>
                    <div className="text-xs text-[#f5f3ec]/35">{m.code}</div>
                  </td>
                  <td className="px-4 py-3 text-[#f5f3ec]/65">{isAr ? m.teaches_ar : m.teaches_en}</td>
                  <td className="px-4 py-3">
                    {m.carrier_kind === 'none' ? (
                      <div>
                        <CcPill tone="amber">{t.gap}</CcPill>
                        {m.gap_note && <p className="mt-1 max-w-xs text-xs text-[#f5f3ec]/40">{m.gap_note}</p>}
                      </div>
                    ) : m.carrier_kind === 'video' && m.carrier_drive_id ? (
                      <button
                        type="button"
                        onClick={() => setVideo({ id: m.carrier_drive_id as string, title: (isAr ? m.carrier_title_ar : m.carrier_title_en) ?? m.code })}
                        className="inline-flex items-center gap-1.5 text-gold-400 hover:underline"
                      >
                        <PlayCircle className="h-4 w-4" />
                        {isAr ? m.carrier_title_ar : m.carrier_title_en}
                      </button>
                    ) : (
                      <a
                        href={m.carrier_url ?? '#'}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1.5 text-gold-400 hover:underline"
                      >
                        <BookOpen className="h-4 w-4" />
                        {isAr ? m.carrier_title_ar : m.carrier_title_en}
                      </a>
                    )}
                  </td>
                  <td className="px-4 py-3 text-[#f5f3ec]/50">{m.minutes ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </CcCard>

      {/* ── enrollment: recruitment feeds training ───────────────────────── */}
      <CcCard className="mt-5 p-5">
        <h2 className="text-sm font-semibold uppercase tracking-[0.18em] text-[#f5f3ec]/60">{t.enroll}</h2>
        <div className="mt-4 flex flex-wrap items-end gap-3">
          <label className="flex min-w-[260px] flex-1 flex-col gap-1 text-xs text-[#f5f3ec]/50">
            {isAr ? 'من المتوظفين' : 'From hired applicants'}
            <select
              value={picked}
              onChange={(e) => setPicked(e.target.value)}
              className="rounded-lg border border-white/10 bg-white/[0.04] px-3 py-2 text-sm text-[#f8f8f8]"
            >
              <option value="">{isAr ? '— اختار —' : '— pick —'}</option>
              {hired.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name} · {a.position ?? '—'}
                </option>
              ))}
            </select>
          </label>
          <label className="flex min-w-[180px] flex-col gap-1 text-xs text-[#f5f3ec]/50">
            {isAr ? 'قائد الفريق' : 'Team lead'}
            <input
              value={teamLead}
              onChange={(e) => setTeamLead(e.target.value)}
              className="rounded-lg border border-white/10 bg-white/[0.04] px-3 py-2 text-sm text-[#f8f8f8]"
              placeholder={isAr ? 'اسم قائد الفريق' : 'Team lead name'}
            />
          </label>
          <label className="flex min-w-[220px] flex-col gap-1 text-xs text-[#f5f3ec]/50">
            {isAr ? 'أو اكتب الاسم' : 'Or type a name'}
            <input
              value={manualName}
              onChange={(e) => setManualName(e.target.value)}
              className="rounded-lg border border-white/10 bg-white/[0.04] px-3 py-2 text-sm text-[#f8f8f8]"
              placeholder={isAr ? 'اسم الموظف الجديد' : 'New employee name'}
            />
          </label>
          <label className="flex min-w-[180px] flex-col gap-1 text-xs text-[#f5f3ec]/50">
            {isAr ? 'الدور' : 'Role'}
            <input
              value={manualRole}
              onChange={(e) => setManualRole(e.target.value)}
              className="rounded-lg border border-white/10 bg-white/[0.04] px-3 py-2 text-sm text-[#f8f8f8]"
              placeholder={isAr ? 'الدور' : 'Role'}
            />
          </label>
          <CcButton
            variant="gold"
            loading={busy === 'enroll'}
            disabled={!picked && !manualName.trim()}
            onClick={() => {
              const applicant = hired.find((a) => a.id === picked);
              void act(
                {
                  action: 'enroll',
                  applicantId: applicant?.id ?? null,
                  fullName: applicant?.name ?? manualName.trim(),
                  phone: applicant?.phone ?? null,
                  role: applicant?.position ?? (manualRole.trim() || null),
                  teamLead: teamLead || null,
                },
                'enroll',
              );
            }}
          >
            <UserPlus className="h-4 w-4" /> {t.enroll}
          </CcButton>
        </div>
      </CcCard>

      {/* ── the people, and their matrix ─────────────────────────────────── */}
      <div className="mt-5 space-y-4">
        {trainees.length === 0 && <CcEmpty title={t.noTrainees} hint={t.noTraineesHint} />}
        {trainees.map((tr) => {
          const rows = byTrainee.get(tr.id);
          const doneCount = modules.filter((m) => rows?.get(m.id)?.status === 'done').length;
          const outOfOrder = modules.filter((m) => {
            const r = rows?.get(m.id);
            return r?.status === 'done' && r.out_of_order;
          }).length;
          const pct = modules.length ? Math.round((doneCount / modules.length) * 100) : 0;
          return (
            <CcCard key={tr.id} className="p-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-medium text-[#f8f8f8]">{tr.full_name}</span>
                    <CcPill tone={tr.status === 'completed' ? 'green' : tr.status === 'in_training' ? 'azure' : 'neutral'}>
                      {isAr ? STATUS_LABEL[tr.status].ar : STATUS_LABEL[tr.status].en}
                    </CcPill>
                    {/* This pill records a sign-off; it does not enforce one.
                        On 2026-12-22 a repo-wide search found test_passed and
                        cleared_by read only here, in lib/server/training.ts, in
                        the training route and in the migrations. Nothing in the
                        CRM, the leads board or the pipeline consults it, so no
                        screen or action actually stops an uncleared person from
                        taking a client. Saying "cleared for clients" made a
                        record look like a lock, which is worse than no badge: a
                        manager reads it as a control. It now says what it is
                        until something real gates on it. */}
                    {tr.test_passed && tr.cleared_by ? (
                      <CcPill tone="gold">
                        {isAr ? 'الاختبار عدّى · اعتمده' : 'Test passed · signed off by'} {tr.cleared_by}
                      </CcPill>
                    ) : (
                      <CcPill tone="amber">{isAr ? 'مفيش اختبار عملي على الملف' : 'No practical test on file'}</CcPill>
                    )}
                  </div>
                  <div className="mt-1 text-xs text-[#f5f3ec]/40">
                    {[tr.role, tr.team_lead].filter(Boolean).join(' · ') || '—'}
                  </div>
                </div>
                <div className="flex items-center gap-3">
                  <span className="text-xs text-[#f5f3ec]/50">
                    {doneCount}/{modules.length} · {pct}%
                    {outOfOrder > 0 && (
                      <span className="text-amber-400">
                        {' '}
                        · {outOfOrder} {isAr ? 'بره الترتيب' : 'out of order'}
                      </span>
                    )}
                  </span>
                  <CcButton
                    variant="ghost"
                    loading={busy === `status-${tr.id}`}
                    onClick={() =>
                      void act(
                        { action: 'status', traineeId: tr.id, status: tr.status === 'paused' ? 'in_training' : 'paused' },
                        `status-${tr.id}`,
                      )
                    }
                  >
                    {tr.status === 'paused' ? (isAr ? 'كمّل' : 'Resume') : isAr ? 'وقّف' : 'Pause'}
                  </CcButton>
                </div>
              </div>

              <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-white/[0.06]">
                <div className="h-full rounded-full bg-gold-500" style={{ width: `${pct}%` }} />
              </div>

              {/* The test the hiring pack promises: a score, a pass, and the name
                  of whoever signs the trainee off to speak to a client. */}
              <div className="mt-3 flex flex-wrap items-end gap-2 rounded-lg border border-white/[0.07] bg-white/[0.02] px-3 py-2">
                <span className="text-xs text-[#f5f3ec]/50">
                  {isAr ? 'الاختبار العملي' : 'Practical test'}
                  {tr.test_score != null && ` · ${tr.test_score}/100`}
                  {tr.test_passed === false && (isAr ? ' · راسب' : ' · failed')}
                </span>
                <input
                  type="number"
                  min={0}
                  max={100}
                  value={scores[tr.id] ?? ''}
                  onChange={(e) => setScores((s) => ({ ...s, [tr.id]: e.target.value }))}
                  placeholder="0-100"
                  className="w-20 rounded-md border border-white/10 bg-white/[0.04] px-2 py-1 text-xs text-[#f8f8f8]"
                />
                <input
                  value={signers[tr.id] ?? ''}
                  onChange={(e) => setSigners((s) => ({ ...s, [tr.id]: e.target.value }))}
                  placeholder={isAr ? 'اسم اللي بيعتمد' : 'Signed off by'}
                  className="w-40 rounded-md border border-white/10 bg-white/[0.04] px-2 py-1 text-xs text-[#f8f8f8]"
                />
                <label className="flex items-center gap-1 text-xs text-[#f5f3ec]/60">
                  <input
                    type="checkbox"
                    checked={passes[tr.id] ?? false}
                    onChange={(e) => setPasses((p) => ({ ...p, [tr.id]: e.target.checked }))}
                  />
                  {isAr ? 'ناجح' : 'Passed'}
                </label>
                <CcButton
                  variant="ghost"
                  loading={busy === `test-${tr.id}`}
                  disabled={!scores[tr.id] || !(signers[tr.id] ?? '').trim()}
                  onClick={() =>
                    void act(
                      {
                        action: 'test',
                        traineeId: tr.id,
                        score: Number(scores[tr.id]),
                        passed: passes[tr.id] ?? false,
                        signedBy: (signers[tr.id] ?? '').trim(),
                      },
                      `test-${tr.id}`,
                    )
                  }
                >
                  {isAr ? 'سجّل الاختبار' : 'Record test'}
                </CcButton>
              </div>

              <div className="mt-4 grid gap-1.5 sm:grid-cols-2 lg:grid-cols-3">
                {modules.map((m) => {
                  const row = rows?.get(m.id);
                  const status: ProgressStatus = row?.status ?? 'not_started';
                  const key = `p-${tr.id}-${m.id}`;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      disabled={busy === key}
                      onClick={() =>
                        void act(
                          { action: 'progress', traineeId: tr.id, moduleId: m.id, status: NEXT_STATUS[status] },
                          key,
                        )
                      }
                      className="flex items-center gap-2 rounded-lg border border-white/[0.07] bg-white/[0.02] px-3 py-2 text-start text-xs text-[#f5f3ec]/70 hover:border-gold-500/40"
                      title={isAr ? m.title_ar : m.title_en}
                    >
                      {busy === key ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin text-gold-500" />
                      ) : status === 'done' ? (
                        <CheckCircle2 className={`h-3.5 w-3.5 ${row?.out_of_order ? 'text-amber-400' : 'text-emerald-soft'}`} />
                      ) : status === 'in_progress' ? (
                        <Circle className="h-3.5 w-3.5 text-gold-500" />
                      ) : (
                        <Circle className="h-3.5 w-3.5 opacity-30" />
                      )}
                      <span className="truncate">
                        {m.seq}. {isAr ? m.title_ar : m.title_en}
                      </span>
                    </button>
                  );
                })}
              </div>
            </CcCard>
          );
        })}
      </div>

      {video && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4" role="dialog">
          <div className="w-full max-w-4xl">
            <div className="mb-2 flex items-center justify-between gap-3">
              <span className="text-sm text-[#f8f8f8]">{video.title}</span>
              <CcButton variant="ghost" onClick={() => setVideo(null)}>
                {isAr ? 'إغلاق' : 'Close'}
              </CcButton>
            </div>
            <div className="aspect-video w-full overflow-hidden rounded-xl border border-white/10 bg-black">
              <iframe
                src={`https://drive.google.com/file/d/${video.id}/preview`}
                title={video.title}
                allow="autoplay; fullscreen"
                className="h-full w-full"
              />
            </div>
          </div>
        </div>
      )}
    </CcPageShell>
  );
}
