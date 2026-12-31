import { NextRequest, NextResponse } from 'next/server';
import { verifyAdminRequest, unauthorizedResponse } from '@/lib/server/auth-guard';
import {
  loadAcademyCurriculum,
  listAcademyEnrollments,
  enrollAcademyContact,
  setAcademyEnrollmentStatus,
  type LaylaAcademyEnrollmentStatus,
} from '@/lib/whatsapp/academy';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * GET — the Layla Bilingual Academy dashboard payload: the bilingual
 * curriculum (Supabase-first, versioned seed fallback), the enrollments and
 * a funnel summary. Powers apps/sierra-estates-realty/app/(en)/admin/views/AcademyView.tsx.
 */
export async function GET(req: NextRequest) {
  const auth = await verifyAdminRequest(req);
  if (!auth.authenticated) return unauthorizedResponse('Authorized personnel only');

  try {
    const { lessons, source } = await loadAcademyCurriculum();
    const enrollments = await listAcademyEnrollments();

    const summary = {
      total: enrollments.length,
      active: 0,
      paused: 0,
      completed: 0,
      opted_out: 0,
      cancelled: 0,
      curriculumTotal: lessons.filter((l) => l.is_active !== false).length,
      lessonsDelivered: 0,
    };
    for (const enr of enrollments) {
      const status = String(enr.status || 'active') as LaylaAcademyEnrollmentStatus;
      if (summary[status] != null) summary[status]++;
      if (status !== 'opted_out' && status !== 'cancelled') {
        summary.lessonsDelivered += Number(enr.current_lesson_no) || 0;
      }
    }

    return NextResponse.json({ success: true, source, lessons, enrollments, summary });
  } catch (err) {
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : 'Failed to load academy data' },
      { status: 500 },
    );
  }
}

/**
 * POST — enrollment mutations:
 *   { action: 'enroll',  phone, language?: 'ar'|'en', notes? }
 *   { action: 'pause',   id }
 *   { action: 'resume',  id }
 *   { action: 'cancel',  id }
 * Enroll hard-refuses contacts on the strict opt-out registry (409).
 */
export async function POST(req: NextRequest) {
  const auth = await verifyAdminRequest(req);
  if (!auth.authenticated) return unauthorizedResponse('Authorized personnel only');

  try {
    const body = (await req.json().catch(() => ({}))) as {
      action?: string;
      id?: string;
      phone?: string;
      language?: string;
      notes?: string;
    };

    if (body.action === 'enroll') {
      const phone = String(body.phone ?? '').trim();
      if (!phone) {
        return NextResponse.json({ success: false, error: 'Phone number is required' }, { status: 400 });
      }
      const language = body.language === 'en' ? 'en' : 'ar';
      const result = await enrollAcademyContact({
        phone,
        language,
        notes: body.notes,
        source: 'admin',
      });
      if (!result.ok) {
        const refused = /opt-out registry/.test(String(result.error));
        return NextResponse.json(
          { success: false, error: result.error },
          { status: refused ? 409 : 500 },
        );
      }
      return NextResponse.json({ success: true, message: 'Contact enrolled — lesson 1 goes out on the next daily pass' });
    }

    const id = String(body.id ?? '').trim();
    if (!id) {
      return NextResponse.json({ success: false, error: 'Enrollment id is required' }, { status: 400 });
    }

    if (body.action === 'pause') {
      const result = await setAcademyEnrollmentStatus(id, 'paused');
      if (!result.ok) return NextResponse.json({ success: false, error: result.error }, { status: 500 });
      return NextResponse.json({ success: true, message: 'Enrollment paused — the drip stops until resumed' });
    }

    if (body.action === 'resume') {
      const result = await setAcademyEnrollmentStatus(id, 'active');
      if (!result.ok) return NextResponse.json({ success: false, error: result.error }, { status: 500 });
      return NextResponse.json({ success: true, message: 'Enrollment resumed — next lesson goes out on the next daily pass' });
    }

    if (body.action === 'cancel') {
      const result = await setAcademyEnrollmentStatus(id, 'cancelled');
      if (!result.ok) return NextResponse.json({ success: false, error: result.error }, { status: 500 });
      return NextResponse.json({ success: true, message: 'Enrollment cancelled' });
    }

    return NextResponse.json({ success: false, error: 'Unrecognized action' }, { status: 400 });
  } catch (err) {
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : 'Action failed' },
      { status: 500 },
    );
  }
}
