import { NextResponse } from 'next/server';
import { z } from 'zod';
import { insertRecord, updateRecord } from '@sierra-estates/db';
import { normalizeEgyptianPhone } from '@/lib/utils/phone';
import { syncCareerToSheet } from '@/lib/services/CareerSheetSyncService';
import {
  sendTelegramNotification,
  formatCareerApplicantMessage,
} from '@/lib/services/TelegramNotifier';
import { sendCareersAlertEmail } from '@/lib/services/EmailNotifier';
import { recordActivity } from '@/lib/server/activity-journal';
import { publicEndpointLimiter } from '@/lib/server/rate-limit';
import { logger } from '@/lib/logger';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * POST /api/careers/apply — public careers intake.
 *
 * Dual write: Supabase public.career_applications (system of record) +
 * Google Sheets `Careers_Applicants` tab with candidate-evaluation scorecard
 * columns (Sheets API v4 — tab + header auto-created when missing), plus an
 * instant Telegram HR alert. The /careers questionnaire submits to this route. The legacy Server Action
 * remains separate and is not used by the public questionnaire.
 */

const applicationSchema = z.object({
  fullName: z.string().trim().min(2).max(120),
  phone: z
    .string()
    .trim()
    .min(7)
    .max(40)
    .refine((v) => normalizeEgyptianPhone(v) !== null, {
      message: 'Enter a valid Egyptian mobile number (11 digits starting 01).',
    }),
  email: z.string().trim().email().max(200),
  role: z.string().trim().min(2).max(160),
  workMode: z.enum(['Online', 'In-Office']).optional(),
  questionnaire: z.object({ workedInRealEstate: z.enum(['yes', 'no']), educationStatus: z.enum(['studying', 'graduated']), previousJobs: z.string().trim().min(1).max(2000), workPreference: z.string().trim().min(1).max(600) }).optional(),
  experienceYears: z.coerce.number().min(0).max(50).optional(),
  brokerage: z.string().trim().max(160).optional(),
  cvUrl: z.union([z.string().trim().url().max(500), z.literal('')]).optional(),
  photoUrl: z.union([z.string().trim().url().max(500), z.literal('')]).optional(),
  pitch: z.string().trim().max(2000).optional(),
  // Legacy ApplicantForm fields (kept so the old form keeps working).
  position: z.string().trim().max(160).optional(),
  experience: z.string().trim().max(80).optional(),
  hasVehicle: z.boolean().optional(),
  biggestAchievements: z.string().trim().max(2000).optional(),
  expectedSalary: z.string().trim().max(80).optional(),
  realEstateKnowledge: z.string().trim().max(120).optional(),
  availability: z.string().trim().max(80).optional(),
  notes: z.string().trim().max(4000).optional(),
});

function escapeHtml(value: string) {
  return value.replace(/[&<>'"]/g, (character) => {
    const entities: Record<string, string> = {
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      "'": '&#39;',
      '"': '&quot;',
    };
    return entities[character];
  });
}

export async function POST(request: Request) {
  // PUBLIC AND LIMITED (2027-01-02). This form is open to anyone and each
  // submission writes a row, a Sheets line, a Telegram message and an email.
  // It had a size cap and validation but no limit on how often one address
  // may submit, so one caller could fill the applicants table and the
  // team's chat. The limiter is the one the public photo request already uses.
  const rateLimitResponse = await publicEndpointLimiter(request);
  if (rateLimitResponse) {
    return rateLimitResponse;
  }

  if (request.headers.get('content-length') && Number(request.headers.get('content-length')) > 32_000) {
    return NextResponse.json({ success: false, error: 'Request is too large.' }, { status: 413 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ success: false, error: 'Invalid JSON request.' }, { status: 400 });
  }

  const parsed = applicationSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { success: false, error: parsed.error.issues[0]?.message ?? 'Please complete all required application fields correctly.' },
      { status: 400 }
    );
  }

  const application = parsed.data;
  const phoneNormalized = normalizeEgyptianPhone(application.phone)!;
  const position = application.role || application.position || 'General careers enquiry';
  const questionnaireNotes = application.questionnaire ? [
    `Worked in real estate: ${application.questionnaire.workedInRealEstate}`,
    `Education: ${application.questionnaire.educationStatus}`,
    `Previous jobs: ${application.questionnaire.previousJobs}`,
    `Work preference: ${application.questionnaire.workPreference}`,
    `Has car: ${application.hasVehicle === true ? 'yes' : application.hasVehicle === false ? 'no' : 'not supplied'}`,
  ].join('\n') : '';
  const applicationNotes = [questionnaireNotes, application.pitch || application.notes].filter(Boolean).join('\n\n');
  const workMode = application.workMode || application.questionnaire?.workPreference || 'Not supplied';

  // 1. Supabase — system of record (legacy + Module-3 columns).
  let applicationId = '';
  try {
    const created = await insertRecord<{ id: string }>('career_applications', {
      name: application.fullName,
      phone: phoneNormalized,
      email: application.email,
      position,
      roleApplied: application.role || null,
      workMode: application.workMode || null,
      experienceYears: application.experienceYears ?? null,
      experience:
        application.experience ??
        (application.experienceYears != null ? `${application.experienceYears} yrs real estate` : null),
      brokerage: application.brokerage || null,
      hasVehicle: application.hasVehicle ?? false,
      biggestAchievements: application.biggestAchievements ?? '',
      expectedSalary: application.expectedSalary ?? '',
      realEstateKnowledge: application.realEstateKnowledge ?? null,
      availability: application.availability ?? null,
      cvUrl: application.cvUrl || null,
      photoUrl: application.photoUrl || null,
      stage: 'New',
      status: 'pending_review',
      stageNotes: applicationNotes || null,
      message: applicationNotes || null,
      source: 'careers_page',
      createdAt: new Date().toISOString(),
    });
    applicationId = created.id;
  } catch (error) {
    console.error('[careers/apply] Supabase write failed:', error);
    // NO fake-success fallback: an unpersisted application is reported as
    // failed (the old `local-<uuid>` id masked the loss in dev).
    return NextResponse.json(
      { success: false, error: 'The application service is temporarily unavailable. Please try again shortly.' },
      { status: 503 }
    );
  }

  // 2. Google Sheets `Careers_Applicants` — scorecard columns.
  //
  // 2026-12-21: this used to call appendToManagedTab directly, which needs a
  // service account, and the Worker has no GOOGLE_SERVICE_ACCOUNT_KEY. The
  // write therefore returned "not configured", the route logged a warning and
  // answered success, and nothing recorded the miss: the applicant row sat in
  // Supabase while the sheet said nothing had happened.
  //
  // syncCareerToSheet is the provider-aware writer the rest of the app already
  // uses: Sheets v4 when a service account is configured, the Apps Script
  // bridge when it is not, and one activity_journal row per attempt either way,
  // so a broken sheet is visible instead of silent.
  const appCode = `APP-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${applicationId.slice(0, 8).toUpperCase()}`;
  const sheetSync = await syncCareerToSheet(
    {
      id: appCode,
      role: 'sales',
      fullName: application.fullName,
      phone: phoneNormalized,
      email: application.email,
      position,
      experience:
        application.experience ??
        (application.experienceYears != null ? `${application.experienceYears}` : '0'),
      hasVehicle: application.hasVehicle ?? false,
      biggestAchievements: application.biggestAchievements ?? '',
      expectedSalary: application.expectedSalary ?? '',
      realEstateKnowledge: application.realEstateKnowledge ?? '',
      availability: application.availability ?? 'Immediately',
      cvUrl: application.cvUrl || '',
      notes: applicationNotes.slice(0, 4000),
      status: 'pending_review',
      createdAt: new Date().toISOString(),
      source: 'careers_page',
    },
    20_000,
  ).catch((error: unknown) => ({
    ok: false as const,
    provider: 'disabled' as const,
    tab: 'Careers_Applicants',
    error: `sheet writer threw: ${error instanceof Error ? error.message : String(error)}`,
  }));
  if (sheetSync.ok) {
    try {
      await updateRecord('career_applications', applicationId, {
        sheetSyncedAt: new Date().toISOString(),
      });
    } catch {
      /* informational stamp only */
    }
  } else {
    logger.warn(`[careers/apply] Careers_Applicants sheet sync failed: ${sheetSync.error ?? 'unknown'}`);
  }

  // 3. Instant HR alert. Telegram first, because that is where the team reads
  //    it. The HR lane is env-only (TELEGRAM_HR_CHAT_ID) and that variable is
  //    not set in the Worker, so this lane fails with "no chat id resolved" and
  //    the candidate is never mentioned to anyone. The email lane is the
  //    fallback that does exist: Cloudflare's EMAIL binding, then Resend, then
  //    the Apps Script relay, to the HR inbox or the owner's.
  const telegram = await sendTelegramNotification(
    formatCareerApplicantMessage({
      appId: appCode,
      fullName: application.fullName,
      phone: phoneNormalized,
      email: application.email,
      role: position,
      workMode,
      experienceYears: application.experienceYears ?? null,
      brokerage: application.brokerage || null,
      cvLink: application.cvUrl || null,
      pitch: applicationNotes || null,
    }),
    { role: 'hr' },
  ).catch(() => ({ ok: false as const, error: 'HR notification unavailable after save' }));

  let notificationSent = telegram.ok;
  let alertTransport = telegram.ok ? 'telegram' : '';
  let alertError = telegram.ok ? '' : telegram.error ?? 'telegram_failed';

  if (!telegram.ok) {
    const emailed = await sendCareersAlertEmail({
      appCode,
      fullName: application.fullName,
      phone: phoneNormalized,
      email: application.email,
      role: position,
      workMode,
      experienceYears: application.experienceYears ?? null,
      brokerage: application.brokerage || null,
      cvUrl: application.cvUrl || null,
      notes: applicationNotes || null,
    }).catch(() => ({ ok: false as const, to: '', error: 'careers alert email threw' }));
    if (emailed.ok) {
      notificationSent = true;
      alertTransport = emailed.transport ?? 'email';
    } else {
      alertError = `${alertError} | ${emailed.error ?? 'email_failed'}`;
    }
  }

  if (!notificationSent) {
    logger.warn(`[careers/apply] HR alert not delivered for ${appCode}: ${alertError}`);
  }

  // The alert is the only thing between a saved application and a person nobody
  // contacts, so its outcome is journalled next to the sheet's.
  await recordActivity({
    kind: 'send',
    summary: notificationSent
      ? `Careers alert sent for ${appCode} via ${alertTransport}`
      : `Careers alert FAILED for ${appCode} (${alertError})`,
    channel: 'careers',
    entity: 'career_applications',
    entityId: applicationId,
    details: {
      appCode,
      delivered: notificationSent,
      transport: alertTransport || null,
      error: alertError || null,
      sheetProvider: sheetSync.provider,
      sheetOk: sheetSync.ok,
    },
    source: 'api/careers/apply',
  }).catch(() => false);

  return NextResponse.json({
    success: true,
    applicationId,
    appCode,
    persisted: true,
    notificationSent,
    sheetSynced: sheetSync.ok,
    alertDelivered: notificationSent,
    whatsappInviteUrl: 'https://chat.whatsapp.com/BTjxkLJFO6m7lgaS4dzh1F',
    message: 'Application saved. Keep your reference; you do not need to apply again.',
  });
}
