'use server';

/**
 * SIERRA ESTATES — CAREER APPLICATION SERVER ACTION (Module 3)
 *
 * React 19 `useActionState` action behind the /careers interactive
 * application form. Zod validation, optional CV upload to Supabase Storage
 * (`career-applications` bucket), dual write to Supabase
 * (public.career_applications) + Google Sheets `Careers_Applicants` tab
 * (Sheets API v4, tab + scorecard header auto-created), and an instant
 * Telegram HR alert per applicant.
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
import { CAREER_ROLES } from '@/lib/site/career-roles';

export interface CareerFormState {
  status: 'idle' | 'success' | 'error';
  message: string;
  fieldErrors?: Record<string, string>;
  appId?: string;
  delivery?: { sheet: boolean; telegram: boolean; statusRecorded: boolean };
}

export const initialCareerFormState: CareerFormState = { status: 'idle', message: '' };

const applicationSchema = z.object({
  fullName: z.string().trim().min(2, 'Please enter your full name.').max(120),
  age: z.coerce
    .number({ message: 'Enter your age.' })
    .min(16, 'Age must be 16 or above.')
    .max(70, 'Please enter a realistic age.'),
  phone: z
    .string()
    .trim()
    .min(8, 'Phone number is required.')
    .max(20)
    .refine((v) => normalizeEgyptianPhone(v) !== null, {
      message: 'Enter a valid Egyptian mobile (e.g. 01012345678).',
    }),
  email: z.string().trim().email('Enter a valid email address.').max(200),
  role: z.string().trim().min(2, 'Select the role you are applying for.').max(160),
  experienceYears: z.coerce
    .number({ message: 'Enter your years of real estate experience.' })
    .min(0, 'Experience cannot be negative.')
    .max(50, 'Please enter a realistic number of years.'),
  hasVehicle: z
    .union([z.boolean(), z.enum(['yes', 'no', 'true', 'false'])])
    .transform((v) => v === true || v === 'yes' || v === 'true'),
  excelLevel: z.enum(['basics', 'intermediate', 'advanced', 'expert'], {
    message: 'Tell us how strong you are in Excel.',
  }),
  strengths: z.string().trim().min(5, 'Tell us what you are genuinely good at.').max(1200),
  problems: z.string().trim().min(5, 'Tell us which problems you would like us to solve with you.').max(1200),
  trainingNeeded: z.string().trim().min(3, 'Tell us which training you feel you need.').max(1200),
  aiExperience: z.string().trim().min(3, 'Tell us what you can do with AI beyond images and chatting.').max(1200),
  skills: z.string().trim().max(2000).optional(),
  brokerage: z.string().trim().max(160).optional(),
  cvUrl: z.union([z.string().trim().url('CV link must start with http:// or https://').max(500), z.literal('')]).optional(),
  pitch: z.string().trim().max(2000).optional(),
  // Legacy field kept so an older cached client still validates.
  workMode: z.enum(['Online', 'In-Office', 'Hybrid']).optional(),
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

/* ------------------------------------------------------------------ */
/*  MAIN ACTION                                                        */
/* ------------------------------------------------------------------ */

export async function submitCareerApplication(
  _prev: CareerFormState,
  formData: FormData,
): Promise<CareerFormState> {
  const file = formData.get('cvFile');
  const hasFile = file instanceof File && file.size > 0;

  const raw = {
    fullName: String(formData.get('fullName') ?? ''),
    age: String(formData.get('age') ?? ''),
    phone: String(formData.get('phone') ?? ''),
    email: String(formData.get('email') ?? ''),
    role: String(formData.get('role') ?? ''),
    experienceYears: String(formData.get('experienceYears') ?? ''),
    hasVehicle: String(formData.get('hasVehicle') ?? ''),
    excelLevel: String(formData.get('excelLevel') ?? ''),
    strengths: String(formData.get('strengths') ?? ''),
    problems: String(formData.get('problems') ?? ''),
    trainingNeeded: String(formData.get('trainingNeeded') ?? ''),
    aiExperience: String(formData.get('aiExperience') ?? ''),
    skills: String(formData.get('skills') ?? ''),
    brokerage: String(formData.get('brokerage') ?? ''),
    cvUrl: String(formData.get('cvUrl') ?? ''),
    pitch: String(formData.get('pitch') ?? ''),
    workMode: String(formData.get('workMode') ?? '') || undefined,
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
  const roleRecord = CAREER_ROLES.find((r) => r.title === data.role);
  const workMode = data.workMode ?? roleRecord?.workMode ?? 'In-Office';

  // Every answer the applicant gave, labelled, in one block. The table keeps
  // its existing columns; the answers that have no column live here so nothing
  // is dropped on the way to the database, the sheet or the HR alert.
  const answerBlock = [
    `Age: ${data.age}`,
    `Has car: ${data.hasVehicle ? 'yes' : 'no'}`,
    `Excel level: ${data.excelLevel}`,
    `Genuinely good at: ${data.strengths}`,
    `Problems to solve with us: ${data.problems}`,
    `Training needed: ${data.trainingNeeded}`,
    `AI beyond images/chat: ${data.aiExperience}`,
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
      email: data.email,
      position: data.role,
      roleApplied: data.role,
      workMode,
      experienceYears: data.experienceYears,
      experience: `${data.experienceYears} yrs real estate`,
      brokerage: data.brokerage || null,
      hasVehicle: data.hasVehicle,
      biggestAchievements: data.strengths,
      realEstateKnowledge: data.aiExperience,
      availability: data.trainingNeeded,
      cvUrl: cvLink || null,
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
  try { sheetSync = await appendToManagedTab({
    tab: SHEET_TABS.careersApplicants,
    headers: SHEET_HEADERS.careersApplicants,
    values: [
      appCode,
      new Date().toISOString(),
      data.fullName,
      phoneNormalized,
      data.email,
      data.role,
      workMode,
      data.experienceYears,
      data.brokerage ?? '',
      cvLink,
      '', // Scorecard_Rating — filled by HR during screening
      'New',
      answerBlock.slice(0, 1000),
    ],
  }); } catch { logger.warn('[careers/apply] Sheet delivery failed after application saved.'); }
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
  try { telegram = await sendTelegramNotification(
    formatCareerApplicantMessage({
      appId: appCode,
      fullName: data.fullName,
      phone: phoneNormalized,
      email: data.email,
      role: data.role,
      workMode,
      experienceYears: data.experienceYears,
      brokerage: data.brokerage || null,
      cvLink: cvLink || null,
      pitch: answerBlock,
    }),
    { role: 'hr' },
  ); } catch { logger.warn('[careers/apply] HR alert failed after application saved.'); }
  if (!telegram.ok) {
    // Non-fatal for the applicant — the application is already persisted.
    logger.warn(`[careers/apply] Telegram HR alert skipped: ${telegram.error}`);
  }

  let statusRecorded = true;
  const deliveryNote = `[Delivery] Sheet: ${sheetSync.ok ? 'delivered' : 'pending'}; HR alert: ${telegram.ok ? 'delivered' : 'pending'}.`;
  try {
    const recorded = await updateRecord('career_applications', appId, { stageNotes: `${answerBlock}\n\n${deliveryNote}` });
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
