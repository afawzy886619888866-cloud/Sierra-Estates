/**
 * GET /api/admin/pc/[id] — one job, whole: stdout, stderr, exit code, times.
 *
 * The console polls this while a job runs, so the answer says exactly where the
 * job is: queued (the PC has not picked it up), claimed (it is running now),
 * done, or failed with the sentence that says why.
 *
 * Same two guards as /api/admin/pc — staff session, and owner/admin only.
 */
import { NextRequest, NextResponse } from 'next/server';
import { getSupabaseAdmin } from '@sierra-estates/db';
import { verifyAdminRequest } from '@/lib/server/auth-guard';
import { isPcConsoleRole } from '@/lib/server/pc-jobs';
import { logger } from '@/lib/logger';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const NO_STORE = { 'Cache-Control': 'no-store, no-cache, must-revalidate' };

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await verifyAdminRequest(req);
  if (!auth.authenticated) {
    return NextResponse.json({ success: false, error: 'Authorized personnel only' }, { status: 401, headers: NO_STORE });
  }
  if (!isPcConsoleRole(auth.role)) {
    return NextResponse.json(
      { success: false, error: 'This console is for the owner and admin accounts only' },
      { status: 403, headers: NO_STORE },
    );
  }

  const { id } = await params;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id || '')) {
    return NextResponse.json({ success: false, error: 'not a job id' }, { status: 400, headers: NO_STORE });
  }

  try {
    const db = getSupabaseAdmin();
    const { data, error } = await db
      .from('work_queue')
      .select(
        'id,title,title_ar,command,requested_by,status,stop_note,exit_code,duration_ms,claimed_at,finished_at,created_at,stdout,stderr,output_truncated,attempts',
      )
      .eq('id', id)
      .eq('source', 'pc-console')
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!data) return NextResponse.json({ success: false, error: 'no such job' }, { status: 404, headers: NO_STORE });
    return NextResponse.json({ success: true, job: data }, { headers: NO_STORE });
  } catch (err) {
    logger.error('[pc-console] job read failed', err);
    return NextResponse.json({ success: false, error: 'could not read the job' }, { status: 500, headers: NO_STORE });
  }
}
