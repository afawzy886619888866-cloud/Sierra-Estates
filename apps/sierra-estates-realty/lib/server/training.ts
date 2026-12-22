import 'server-only';
import { getSupabaseAdmin } from '@sierra-estates/db';

/**
 * THE TRAINING & RECRUITMENT CYCLE — server library.
 * ────────────────────────────────────────────────────────────────────────────
 * Ahmed, 18 Dec: a new employee moves through training inside the admin, and
 * recruitment feeds it. This library is the only writer of the three training
 * tables (migration 20261222_101):
 *
 *   training_modules   the ordered curriculum (seq), each with the carrier that
 *                      actually carries it and, where none exists, the gap
 *   training_trainees  one row per person in training, tied to the
 *                      career_applications row that produced them
 *   training_progress  one row per (trainee, module), seeded by trigger
 *
 * Column names below are the real ones from the migration, not a model's guess.
 */

export type TrainingCarrierKind = 'video' | 'document' | 'checklist' | 'none';
export type TrainingProgressStatus = 'not_started' | 'in_progress' | 'done' | 'failed';
export type TraineeStatus = 'in_training' | 'completed' | 'paused' | 'withdrawn';

export interface TrainingModule {
  id: string;
  seq: number;
  code: string;
  title_ar: string;
  title_en: string;
  teaches_ar: string;
  teaches_en: string;
  carrier_kind: TrainingCarrierKind;
  carrier_title_ar: string | null;
  carrier_title_en: string | null;
  carrier_url: string | null;
  carrier_drive_id: string | null;
  minutes: number | null;
  prerequisite_codes: string[] | null;
  gap_note: string | null;
  is_active: boolean;
}

export interface TrainingTrainee {
  id: string;
  applicant_id: string | null;
  full_name: string;
  phone: string | null;
  role: string | null;
  team_lead: string | null;
  status: TraineeStatus;
  started_at: string;
  completed_at: string | null;
  created_at: string;
  /** The practical test — the thing the hiring pack promises before a client. */
  test_score?: number | null;
  test_passed?: boolean | null;
  test_taken_at?: string | null;
  /** Who signed them off to speak to a client. Empty means not cleared. */
  cleared_by?: string | null;
  cleared_at?: string | null;
}

export interface TrainingProgressRow {
  id: string;
  trainee_id: string;
  module_id: string;
  status: TrainingProgressStatus;
  score: number | null;
  verified_by: string | null;
  notes: string | null;
  completed_at: string | null;
  /** True when this module was ticked before its prerequisites were done. */
  out_of_order?: boolean;
}

export interface TrainingBoard {
  modules: TrainingModule[];
  trainees: TrainingTrainee[];
  progress: TrainingProgressRow[];
  summary: {
    modules: number;
    carriersMissing: number;
    trainees: number;
    inTraining: number;
    completed: number;
    modulesDone: number;
  };
}

function sb() {
  return getSupabaseAdmin();
}

/** The whole board in one read: curriculum, people, and the progress matrix. */
export async function loadTrainingBoard(): Promise<TrainingBoard> {
  const client = sb();

  const [modulesRes, traineesRes, progressRes] = await Promise.all([
    client.from('training_modules').select('*').eq('is_active', true).order('seq', { ascending: true }),
    client.from('training_trainees').select('*').order('started_at', { ascending: false }).limit(500),
    client.from('training_progress').select('*').limit(5000),
  ]);

  if (modulesRes.error) throw new Error(`training_modules: ${modulesRes.error.message}`);
  if (traineesRes.error) throw new Error(`training_trainees: ${traineesRes.error.message}`);
  if (progressRes.error) throw new Error(`training_progress: ${progressRes.error.message}`);

  const modules = (modulesRes.data ?? []) as TrainingModule[];
  const trainees = (traineesRes.data ?? []) as TrainingTrainee[];
  const progress = (progressRes.data ?? []) as TrainingProgressRow[];

  return {
    modules,
    trainees,
    progress,
    summary: {
      modules: modules.length,
      carriersMissing: modules.filter((m) => m.carrier_kind === 'none').length,
      trainees: trainees.length,
      inTraining: trainees.filter((t) => t.status === 'in_training').length,
      completed: trainees.filter((t) => t.status === 'completed').length,
      modulesDone: progress.filter((p) => p.status === 'done').length,
    },
  };
}

/**
 * Put a hired applicant into training. Idempotent on applicant_id: onboarding
 * the same person twice returns the row that already exists rather than
 * creating a second trainee. The progress matrix is seeded by trigger.
 */
export async function enrollTrainee(input: {
  applicantId?: string | null;
  fullName: string;
  phone?: string | null;
  role?: string | null;
  teamLead?: string | null;
}): Promise<{ trainee: TrainingTrainee; created: boolean }> {
  const client = sb();
  const fullName = input.fullName.trim();
  if (!fullName) throw new Error('A trainee needs a name.');

  if (input.applicantId) {
    const existing = await client
      .from('training_trainees')
      .select('*')
      .eq('applicant_id', input.applicantId)
      .maybeSingle();
    if (existing.error) throw new Error(`training_trainees read: ${existing.error.message}`);
    if (existing.data) return { trainee: existing.data as TrainingTrainee, created: false };
  }

  const inserted = await client
    .from('training_trainees')
    .insert({
      applicant_id: input.applicantId ?? null,
      full_name: fullName,
      phone: input.phone ?? null,
      role: input.role ?? null,
      team_lead: input.teamLead ?? null,
      status: 'in_training',
    })
    .select('*')
    .single();

  if (inserted.error) throw new Error(`training_trainees insert: ${inserted.error.message}`);
  return { trainee: inserted.data as TrainingTrainee, created: true };
}

/** Move one module for one trainee. `done` stamps completed_at and a score. */
export async function setModuleProgress(input: {
  traineeId: string;
  moduleId: string;
  status: TrainingProgressStatus;
  score?: number | null;
  verifiedBy?: string | null;
  notes?: string | null;
}): Promise<TrainingProgressRow> {
  const client = sb();

  // Order is guidance, not a gate (decided 2026-12-22): a returning hire may
  // skip ahead, and the file records that it happened rather than pretending
  // the order was followed.
  let outOfOrder = false;
  if (input.status === 'done') {
    const mod = await client
      .from('training_modules')
      .select('code,prerequisite_codes')
      .eq('id', input.moduleId)
      .single();
    const prereqs = ((mod.data?.prerequisite_codes ?? []) as string[]).filter(Boolean);
    if (prereqs.length > 0) {
      const doneRows = await client
        .from('training_progress')
        .select('module_id')
        .eq('trainee_id', input.traineeId)
        .eq('status', 'done');
      const doneIds = (doneRows.data ?? []).map((r) => String((r as { module_id: string }).module_id));
      if (doneIds.length === 0) {
        outOfOrder = true;
      } else {
        const doneMods = await client.from('training_modules').select('code').in('id', doneIds);
        const doneCodes = new Set(((doneMods.data ?? []) as { code: string }[]).map((m) => m.code));
        outOfOrder = prereqs.some((code) => !doneCodes.has(code));
      }
    }
  }

  const patch: Record<string, unknown> = {
    status: input.status,
    score: input.score ?? null,
    verified_by: input.verifiedBy ?? null,
    notes: input.notes ?? null,
    completed_at: input.status === 'done' ? new Date().toISOString() : null,
    out_of_order: input.status === 'done' ? outOfOrder : false,
    updated_at: new Date().toISOString(),
  };

  const res = await client
    .from('training_progress')
    .update(patch)
    .eq('trainee_id', input.traineeId)
    .eq('module_id', input.moduleId)
    .select('*')
    .single();

  if (res.error) throw new Error(`training_progress update: ${res.error.message}`);
  return res.data as TrainingProgressRow;
}

/** Pause, resume, withdraw or force-complete a trainee. */export async function setTraineeStatus(
  traineeId: string,
  status: TraineeStatus,
): Promise<TrainingTrainee> {
  const client = sb();
  const res = await client
    .from('training_trainees')
    .update({
      status,
      completed_at: status === 'completed' ? new Date().toISOString() : null,
      updated_at: new Date().toISOString(),
    })
    .eq('id', traineeId)
    .select('*')
    .single();
  if (res.error) throw new Error(`training_trainees update: ${res.error.message}`);
  return res.data as TrainingTrainee;
}

/**
 * Record the practical test and, when it is passed, who signed the trainee off
 * to speak to a client. The hiring pack promises «اختبار قبل أول عميل»; this is
 * where that promise is kept, so the two are written together and never apart:
 * a pass without a named signer leaves the trainee uncleared.
 */
export async function recordTest(input: {
  traineeId: string;
  score: number;
  passed: boolean;
  signedBy: string;
}): Promise<TrainingTrainee> {
  const client = sb();
  const signedBy = input.signedBy.trim();
  if (!signedBy) throw new Error('A sign-off needs a name.');

  const now = new Date().toISOString();
  const patch: Record<string, unknown> = {
    test_score: input.score,
    test_passed: input.passed,
    test_taken_at: now,
    updated_at: now,
    ...(input.passed ? { cleared_by: signedBy, cleared_at: now } : {}),
  };

  const res = await client
    .from('training_trainees')
    .update(patch)
    .eq('id', input.traineeId)
    .select('*')
    .single();
  if (res.error) throw new Error(`training_trainees test: ${res.error.message}`);
  return res.data as TrainingTrainee;
}
