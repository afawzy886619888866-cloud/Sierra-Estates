'use server';

/**
 * SIERRA ESTATES — CAREER APPLICATION SERVER ACTION (Module 3)
 *
 * React 19 `useActionState` action behind the /careers application form.
 * Zod validation, optional CV upload to Supabase Storage
 * (`career-applications` bucket), dual write to Supabase
 * (public.career_applications) + Google Sheets `Careers_Applicants` tab
 * (Sheets API v4, tab + scorecard header auto-created), and an instant
 * Telegram HR alert per applicant.
 *
 * The form became lean on 22 Dec 2026 (owner order): full name, WhatsApp
 * number, area of residence, preferred work mode, target role, prior sales /
 * real estate experience, whether they own a car, a two-line note and an
 * optional CV. Everything the form no longer asks is optional here, and the
 * questions that have no database column are written, labelled, into
 * stage_notes / message so nothing an applicant typed is dropped.
 *
 * The database columns are unchanged — no migration is touched. Work mode is
 * mapped to the values the existing work_mode check accepts
 * (Online | In-Office | Hybrid | Flexible).
 */

import { z } from 'zod';
import { insertRecord, updateRecord } from '@sierra-estates/db';
import { normalizeEgyptianPhone } from '@/lib/utils/phone';
import {
  SHEET_TABS,
  SHEET_HEADERS,
  appendToManagedTab,
} from '@/lib/services/GoogleSheetsV4Service';
import {
  sendTelegramNotification,
  formatCareerApplicantMessage,
} from '@/lib/services/TelegramNotifier';
import { logger } from '@/lib/logger';
import type { CareerFormState } from './career-form-state';

const AREA_LABELS: Record<string, string> = {
  'new-cairo': 'New Cairo',
  'nasr-city': 'Nasr City',
  heliopolis: 'Heliopolis',
  abbasiya: 'Abbasiya',
  other: 'Other',
};

const EXPERIENCE_LABELS: Record<string, string> = {
  none: 'No experience yet',
  under1: 'Under a year',
  '1to3': '1 to 3 years',
  '3to5': '3 to 5 years',
  over5: 'More than 5 years',
};

/** The work_mode check constraint accepts exactly these values. */
const WORK_MODE_TO_DB: Record<string, 'Online' | 'In-Office' | 'Hybrid'> = {
  Office: 'In-Office',
  Hybrid: 'Hybrid',
  Remote: 'Online',
};

/** Midpoint of each band, for the numeric experience_years column. */
const EXPERIENCE_TO_YEARS: Record<string, number> = {
  none: 0,
  under1: 0.5,
  '1to3': 2,
  '3to5': 4,
  over5: 6,
};

const applicationSchema = z.object({
  fullName: z.string().trim().min(2, 'Please enter your full name.').max(120),
  phone: z
    .string()
    .trim()
    .min(8, 'WhatsApp number is required.')
    .max(20)
    .refine((v) => normalizeEgyptianPhone(v) !== null, {
      message: 'Enter a valid Egyptian mobile (e.g. 01xxxxxxxxx).',
    }),
  role: z.string().trim().min(2, 'Select the role you are applying for.').max(160),
  area: z.enum(['new-cairo', 'nasr-city', 'heliopolis', 'abbasiya', 'other'], {
    message: 'Tell us where you live.',
  }),
  workMode: z.enum(['Office', 'Hybrid', 'Remote']).optional(),
  experience: z.enum(['none', 'under1', '1to3', '3to5', 'over5'], {
    message: 'Tell us your prior sales or real estate experience.',
  }),
  hasVehicle: z
    .union([z.boolean(), z.enum(['yes', 'no', 'true', 'false'])])
    .transform((v) => v === true || v === 'yes' || v === 'true'),
  note: z.string().trim().max(400).optional(),

  /* ── Legacy fields, kept optional so an older cached client still validates.
        They are no longer asked by the form. ─────────────────────────────── */
  age: z.coerce.number().min(16).max(70).optional(),
  email: z.union([z.string().trim().email().max(200), z.literal('')]).optional(),
  experienceYears: z.coerce.number().min(0).max(50).optional(),
  excelLevel: z.enum(['basics', 'intermediate', 'advanced', 'expert']).optional(),
  strengths: z.string().trim().max(1200).optional(),
  problems: z.string().trim().max(1200).optional(),
  trainingNeeded: z.string().trim().max(1200).optional(),
  aiExperience: z.string().trim().max(1200).optional(),
  skills: z.string().trim().max(2000).optional(),
  brokerage: z.string().trim().max(160).optional(),
  cvUrl: z
    .union([z.string().trim().url('CV link must start with http:// or https://').max(500), z.literal('')])
    .optional(),
  pitch: z.string().trim().max(2000).optional(),
});

export type CareerApplicationData = z.infer<typeof applicationSchema>;

/* ------------------------------------------------------------------ */
/*  CV UPLOAD (Supabase Storage)                                       */
/* ------------------------------------------------------------------ */

const CV_MAX_BYTES = 4 * 1024 * 1024; // 4 MB
const CV_ALLOWED_TYPES = new Set([
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
]);

async function uploadCvToStorage(
  applicantName: string,
  file: File,
): Promise<{ ok: true; path: string; publicUrl: string } | { ok: false; error: string }> {
  if (file.size > CV_MAX_BYTES) return { ok: false, error: 'CV file must be 4 MB or smaller.' };
  if (file.type && !CV_ALLOWED_TYPES.has(file.type)) {
    return { ok: false, error: 'CV must be a PDF or Word document.' };
  }

  try {
    const { getSupabaseAdmin } = await import('@sierra-estates/db');
    const supabase = getSupabaseAdmin();
    const safeName = applicantName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/(^-|-$)/g, '')
      .slice(0, 40) || 'applicant';
    const ext = (file.name.split('.').pop() ?? 'pdf').toLowerCase().replace(/[^a-z0-9]/g, '');
    const path = `cv/${safeName}-${Date.now()}.${ext}`;

    const buffer = Buffer.from(await file.arrayBuffer());
    const { error } = await supabase.storage
      .from('career-applications')
      .upload(path, buffer, { contentType: file.type || 'application/pdf', upsert: false });
    if (error) {
      logger.error(`[careers/apply] CV upload failed: ${error.message}`);
      return { ok: false, error: 'CV upload failed — please try again or paste a CV link instead.' };
    }
    const { data } = supabase.storage.from('career-applications').getPublicUrl(path);
    return { ok: true, path, publicUrl: data.publicUrl };
  } catch (err) {
    logger.error(`[careers/apply] CV upload error: ${err instanceof Error ? err.message : err}`);
    return { ok: false, error: 'CV upload failed — please try again or paste a CV link instead.' };
  }
}

const PHOTO_MAX_BYTES = 5 * 1024 * 1024; // 5 MB
const PHOTO_ALLOWED_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);

/** Optional personal photo, same bucket as the CV, under its own prefix. */
async function uploadPhotoToStorage(
  applicantName: string,
  file: File,
): Promise<{ ok: true; path: string; publicUrl: string } | { ok: false; error: string }> {
  if (file.size > PHOTO_MAX_BYTES) return { ok: false, error: 'Photo must be 5 MB or smaller.' };
  if (file.type && !PHOTO_ALLOWED_TYPES.has(file.type)) {
    return { ok: false, error: 'Photo must be a JPG, PNG or WebP image.' };
  }

  try {
    const { getSupabaseAdmin } = await import('@sierra-estates/db');
    const supabase = getSupabaseAdmin();
    const safeName = applicantName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/(^-|-$)/g, '')
      .slice(0, 40) || 'applicant';
    const ext = (file.name.split('.').pop() ?? 'jpg').toLowerCase().replace(/[^a-z0-9]/g, '');
    const path = `photo/${safeName}-${Date.now()}.${ext}`;

    const buffer = Buffer.from(await file.arrayBuffer());
    const { error } = await supabase.storage
      .from('career-applications')
      .upload(path, buffer, { contentType: file.type || 'image/jpeg', upsert: false });
    if (error) {
      logger.error(`[careers/apply] Photo upload failed: ${error.message}`);
      return { ok: false, error: 'Photo upload failed — please try again or send it on WhatsApp.' };
    }
    const { data } = supabase.storage.from('career-applications').getPublicUrl(path);
    return { ok: true, path, publicUrl: data.publicUrl };
  } catch (err) {
    logger.error(`[careers/apply] Photo upload error: ${err instanceof Error ? err.message : err}`);
    return { ok: false, error: 'Photo upload failed — please try again or send it on WhatsApp.' };
  }
}

/* ------------------------------------------------------------------ */
/*  MAIN ACTION                                                        */
/* ------------------------------------------------------------------ */

export async function submitCareerApplication(
  _prev: CareerFormState,
  formData: FormData,
): Promise<CareerFormState> {
  const file = formData.get('cvFile');
  const hasFile = file instanceof File && file.size > 0;
  const photo = formData.get('photoFile');
  const hasPhoto = photo instanceof File && photo.size > 0;

  const raw = {
    fullName: String(formData.get('fullName') ?? ''),
    phone: String(formData.get('phone') ?? ''),
    role: String(formData.get('role') ?? ''),
    area: String(formData.get('area') ?? ''),
    workMode: String(formData.get('workMode') ?? '') || undefined,
    experience: String(formData.get('experience') ?? ''),
    hasVehicle: String(formData.get('hasVehicle') ?? ''),
    note: String(formData.get('note') ?? '') || undefined,

    // Legacy, only present if an older cached form posts them.
    age: String(formData.get('age') ?? '') || undefined,
    email: String(formData.get('email') ?? '') || undefined,
    experienceYears: String(formData.get('experienceYears') ?? '') || undefined,
    excelLevel: String(formData.get('excelLevel') ?? '') || undefined,
    strengths: String(formData.get('strengths') ?? '') || undefined,
    problems: String(formData.get('problems') ?? '') || undefined,
    trainingNeeded: String(formData.get('trainingNeeded') ?? '') || undefined,
    aiExperience: String(formData.get('aiExperience') ?? '') || undefined,
    skills: String(formData.get('skills') ?? '') || undefined,
    brokerage: String(formData.get('brokerage') ?? '') || undefined,
    cvUrl: String(formData.get('cvUrl') ?? '') || undefined,
    pitch: String(formData.get('pitch') ?? '') || undefined,
  };

  const parsed = applicationSchema.safeParse(raw);
  if (!parsed.success) {
    const fieldErrors: Record<string, string> = {};
    for (const issue of parsed.error.issues) {
      const key = String(issue.path[0] ?? 'form');
      if (!fieldErrors[key]) fieldErrors[key] = issue.message;
    }
    return { status: 'error', message: 'Please review the highlighted fields.', fieldErrors };
  }

  const data = parsed.data;
  const phoneNormalized = normalizeEgyptianPhone(data.phone)!;
  // Roles are advertised in lib/site/career-roles.ts; an older cached client
  // may still post a previous title, so the title itself is not rejected.
  const workModeLabel = data.workMode ?? 'Hybrid';
  const workModeDb = WORK_MODE_TO_DB[workModeLabel] ?? 'Hybrid';
  const experienceYears = data.experienceYears ?? EXPERIENCE_TO_YEARS[data.experience] ?? 0;
  const experienceLabel = EXPERIENCE_LABELS[data.experience] ?? data.experience;

  // Optional personal photo. Either the CV or the photo is enough to submit:
  // neither one is required, and neither one blocks the other.
  let photoLink = '';
  if (hasPhoto) {
    const uploaded = await uploadPhotoToStorage(data.fullName, photo as File);
    if (!uploaded.ok) {
      return { status: 'error', message: uploaded.error, fieldErrors: { photoFile: uploaded.error } };
    }
    photoLink = uploaded.publicUrl;
  }

  // Every answer the applicant gave, labelled, in one block. The table keeps
  // its existing columns; the answers that have no column live here so nothing
  // is dropped on the way to the database, the sheet or the HR alert.
  const answerBlock = [
    `Area of residence: ${AREA_LABELS[data.area] ?? data.area}`,
    `Preferred work mode: ${workModeLabel}`,
    `Prior sales / real estate experience: ${experienceLabel}`,
    `Owns a car: ${data.hasVehicle ? 'yes' : 'no'}`,
    data.note ? `Background / goal: ${data.note}` : '',
    photoLink ? `Personal photo: ${photoLink}` : '',
    // Legacy answers, if an older client sent them.
    data.age != null ? `Age: ${data.age}` : '',
    data.excelLevel ? `Excel level: ${data.excelLevel}` : '',
    data.strengths ? `Genuinely good at: ${data.strengths}` : '',
    data.problems ? `Problems to solve with us: ${data.problems}` : '',
    data.trainingNeeded ? `Training needed: ${data.trainingNeeded}` : '',
    data.aiExperience ? `AI beyond images/chat: ${data.aiExperience}` : '',
    data.skills ? `Skills: ${data.skills}` : '',
    data.pitch ? `Extra note: ${data.pitch}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  // Optional CV file upload → Supabase Storage (career-applications bucket).
  let cvLink = data.cvUrl?.trim() || '';
  let cvFilePath = '';
  if (hasFile) {
    const uploaded = await uploadCvToStorage(data.fullName, file as File);
    if (!uploaded.ok) {
      return { status: 'error', message: uploaded.error, fieldErrors: { cvFile: uploaded.error } };
    }
    cvLink = uploaded.publicUrl;
    cvFilePath = uploaded.path;
  }

  // 1. Supabase — system of record.
  let appId = '';
  try {
    const inserted = await insertRecord<{ id: string }>('career_applications', {
      name: data.fullName,
      phone: phoneNormalized,
      email: data.email?.trim() || null,
      position: data.role,
      roleApplied: data.role,
      workMode: workModeDb,
      experienceYears,
      experience: experienceLabel,
      brokerage: data.brokerage || null,
      hasVehicle: data.hasVehicle,
      biggestAchievements: data.note || '',
      realEstateKnowledge: null,
      availability: null,
      cvUrl: cvLink || null,
      // The photo has its own column now (migration 111) so /admin/applicants
      // can show it; the answer block keeps the link for the sheet and the
      // HR alert, which read text.
      photoUrl: photoLink || null,
      cvFilePath: cvFilePath || null,
      stage: 'New',
      status: 'new',
      stageNotes: answerBlock,
      message: answerBlock,
      source: 'careers_page',
      createdAt: new Date().toISOString(),
    });
    appId = inserted.id;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    logger.error(`[careers/apply] Supabase write failed: ${message}`);
    return {
      status: 'error',
      message: 'We could not submit your application right now. Please try again shortly.',
    };
  }

  // 2. Google Sheets `Careers_Applicants` (scorecard columns, tab
  //    auto-created). App_ID is the sheet key.
  const appCode = `APP-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${appId.slice(0, 8).toUpperCase()}`;
  let sheetSync: { ok: boolean } = { ok: false };
  try {
    sheetSync = await appendToManagedTab({
      tab: SHEET_TABS.careersApplicants,
      headers: SHEET_HEADERS.careersApplicants,
      values: [
        appCode,
        new Date().toISOString(),
        data.fullName,
        phoneNormalized,
        data.email ?? '',
        data.role,
        workModeLabel,
        experienceYears,
        data.brokerage ?? '',
        cvLink,
        '', // Scorecard_Rating — filled by HR during screening
        'New',
        answerBlock.slice(0, 1000),
      ],
    });
  } catch {
    logger.warn('[careers/apply] Sheet delivery failed after application saved.');
  }
  if (sheetSync.ok) {
    try {
      await updateRecord('career_applications', appId, {
        sheetSyncedAt: new Date().toISOString(),
      });
    } catch {
      /* informational stamp only */
    }
  }

  // 3. Instant Telegram HR alert.
  let telegram: { ok: boolean; error?: string } = { ok: false };
  try {
    telegram = await sendTelegramNotification(
      formatCareerApplicantMessage({
        appId: appCode,
        fullName: data.fullName,
        phone: phoneNormalized,
        email: data.email ?? '',
        role: data.role,
        workMode: workModeLabel,
        experienceYears,
        brokerage: data.brokerage || null,
        cvLink: cvLink || null,
        pitch: answerBlock,
      }),
      { role: 'hr' },
    );
  } catch {
    logger.warn('[careers/apply] HR alert failed after application saved.');
  }
  if (!telegram.ok) {
    // Non-fatal for the applicant — the application is already persisted.
    logger.warn(`[careers/apply] Telegram HR alert skipped: ${telegram.error}`);
  }

  let statusRecorded = true;
  const deliveryNote = `[Delivery] Sheet: ${sheetSync.ok ? 'delivered' : 'pending'}; HR alert: ${telegram.ok ? 'delivered' : 'pending'}.`;
  try {
    const recorded = await updateRecord('career_applications', appId, {
      stageNotes: `${answerBlock}\n\n${deliveryNote}`,
    });
    if (!recorded) throw new Error('Application status row was not updated.');
  } catch {
    statusRecorded = false;
    logger.error(`[careers/apply] Delivery status could not be recorded for application ${appId}`);
  }
  return {
    status: 'success', // application is saved, never invite a duplicate submission
    appId: appCode,
    delivery: { sheet: sheetSync.ok, telegram: telegram.ok, statusRecorded },
    message: `Application saved. Your reference is ${appCode}. Do not submit it again.`,
  };
}
