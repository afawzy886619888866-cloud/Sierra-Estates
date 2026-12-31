/**
 * /api/admin/training — THE TRAINING & RECRUITMENT CYCLE
 *
 * GET  — the whole board: the ordered curriculum, the people in training and
 *        the progress matrix, plus a summary. Powers
 *        apps/sierra-estates-realty/app/(en)/admin/views/TrainingCycleView.tsx.
 *
 * POST — the three moves the console makes:
 *   { action: 'enroll',   applicantId?, fullName, phone?, role?, teamLead? }
 *   { action: 'progress', traineeId, moduleId, status, score?, verifiedBy?, notes? }
 *   { action: 'status',   traineeId, status }
 *
 * Tables: migration 20261222_101 (training_modules, training_trainees,
 * training_progress). Column names come from that migration.
 */
import { NextRequest, NextResponse } from 'next/server';
import { verifyAdminRequest, unauthorizedResponse } from '@/lib/server/auth-guard';
import { logger } from '@/lib/logger';
import {
  loadTrainingBoard,
  enrollTrainee,
  setModuleProgress,
  setTraineeStatus,
  recordTest,
  type TrainingProgressStatus,
  type TraineeStatus,
} from '@/lib/server/training';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const PROGRESS_STATUSES: TrainingProgressStatus[] = ['not_started', 'in_progress', 'done', 'failed'];
const TRAINEE_STATUSES: TraineeStatus[] = ['in_training', 'completed', 'paused', 'withdrawn'];

export async function GET(req: NextRequest) {
  const auth = await verifyAdminRequest(req);
  if (!auth.authenticated) return unauthorizedResponse('Authorized personnel only');

  try {
    const board = await loadTrainingBoard();
    return NextResponse.json({ success: true, ...board });
  } catch (err) {
    logger.error('[ADMIN_TRAINING_GET]', err);
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : 'Failed to load training.' },
      { status: 500 },
    );
  }
}

export async function POST(req: NextRequest) {
  const auth = await verifyAdminRequest(req);
  if (!auth.authenticated) return unauthorizedResponse('Authorized personnel only');

  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const action = String(body.action ?? '');

  try {
    if (action === 'enroll') {
      const fullName = String(body.fullName ?? '').trim();
      if (!fullName) {
        return NextResponse.json({ success: false, error: 'A trainee needs a name.' }, { status: 400 });
      }
      const result = await enrollTrainee({
        applicantId: body.applicantId ? String(body.applicantId) : null,
        fullName,
        phone: body.phone ? String(body.phone) : null,
        role: body.role ? String(body.role) : null,
        teamLead: body.teamLead ? String(body.teamLead) : null,
      });
      return NextResponse.json({
        success: true,
        trainee: result.trainee,
        created: result.created,
        message: result.created
          ? `${fullName} is in training — the full module matrix is seeded.`
          : `${fullName} was already in training; the existing record is open.`,
      });
    }

    if (action === 'progress') {
      const traineeId = String(body.traineeId ?? '');
      const moduleId = String(body.moduleId ?? '');
      const status = String(body.status ?? '') as TrainingProgressStatus;
      if (!traineeId || !moduleId) {
        return NextResponse.json(
          { success: false, error: 'traineeId and moduleId are required.' },
          { status: 400 },
        );
      }
      if (!PROGRESS_STATUSES.includes(status)) {
        return NextResponse.json({ success: false, error: 'Unknown progress status.' }, { status: 400 });
      }
      const score = body.score === null || body.score === undefined ? null : Number(body.score);
      if (score !== null && (!Number.isFinite(score) || score < 0 || score > 100)) {
        return NextResponse.json({ success: false, error: 'Score must be 0–100.' }, { status: 400 });
      }
      const row = await setModuleProgress({
        traineeId,
        moduleId,
        status,
        score,
        verifiedBy: body.verifiedBy ? String(body.verifiedBy) : null,
        notes: body.notes ? String(body.notes).slice(0, 2000) : null,
      });
      return NextResponse.json({ success: true, progress: row });
    }

    if (action === 'status') {
      const traineeId = String(body.traineeId ?? '');
      const status = String(body.status ?? '') as TraineeStatus;
      if (!traineeId) {
        return NextResponse.json({ success: false, error: 'traineeId is required.' }, { status: 400 });
      }
      if (!TRAINEE_STATUSES.includes(status)) {
        return NextResponse.json({ success: false, error: 'Unknown trainee status.' }, { status: 400 });
      }
      const trainee = await setTraineeStatus(traineeId, status);
      return NextResponse.json({ success: true, trainee });
    }

    if (action === 'test') {
      const traineeId = String(body.traineeId ?? '');
      const score = Number(body.score);
      const signedBy = String(body.signedBy ?? '').trim();
      if (!traineeId) {
        return NextResponse.json({ success: false, error: 'traineeId is required.' }, { status: 400 });
      }
      if (!Number.isFinite(score) || score < 0 || score > 100) {
        return NextResponse.json({ success: false, error: 'Score must be 0–100.' }, { status: 400 });
      }
      if (!signedBy) {
        return NextResponse.json(
          { success: false, error: 'A sign-off needs the name of the person signing.' },
          { status: 400 },
        );
      }
      const trainee = await recordTest({
        traineeId,
        score,
        passed: body.passed === true,
        signedBy,
      });
      return NextResponse.json({ success: true, trainee });
    }

    return NextResponse.json({ success: false, error: 'Unrecognized action.' }, { status: 400 });
  } catch (err) {
    logger.error('[ADMIN_TRAINING_POST]', err);
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : 'Training action failed.' },
      { status: 500 },
    );
  }
}
