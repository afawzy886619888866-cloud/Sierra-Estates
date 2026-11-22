import { NextRequest, NextResponse } from 'next/server';
import { getSupabaseAdmin, isSupabaseAdminConfigured } from '@sierra-estates/db';
import { verifyAdminRequest, unauthorizedResponse } from '@/lib/server/auth-guard';
import { cancelPendingFollowUps, recordOptOut, unblockOptOut } from '@/lib/whatsapp/opt-out';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function safeSupabase() {
  if (typeof isSupabaseAdminConfigured === 'function' && !isSupabaseAdminConfigured()) return null;
  const sb = getSupabaseAdmin();
  return sb && typeof sb.from === 'function' ? sb : null;
}

export async function GET(req: NextRequest) {
  const auth = await verifyAdminRequest(req);
  if (!auth.authenticated) return unauthorizedResponse('Authorized personnel only');

  const sb = safeSupabase();
  if (!sb) {
    return NextResponse.json({ success: true, records: [] });
  }

  try {
    const { searchParams } = new URL(req.url);
    const search = (searchParams.get('search') || '').trim();
    const limit = Math.min(500, Math.max(1, parseInt(searchParams.get('limit') || '200', 10) || 200));

    let query = sb
      .from('opt_out')
      .select('id, phone_normalized, raw_phone, trigger_message, source_line, created_at')
      .order('created_at', { ascending: false })
      .limit(limit);

    if (search) {
      const escaped = search.replace(/[%_]/g, '');
      query = query.or(`phone_normalized.ilike.%${escaped}%,trigger_message.ilike.%${escaped}%`);
    }

    const { data, error } = await query;
    if (error) {
      return NextResponse.json({ success: false, error: error.message, records: [] }, { status: 500 });
    }
    return NextResponse.json({ success: true, records: Array.isArray(data) ? data : [] });
  } catch (err) {
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : 'Failed to load opt-out registry', records: [] },
      { status: 500 },
    );
  }
}

export async function POST(req: NextRequest) {
  const auth = await verifyAdminRequest(req);
  if (!auth.authenticated) return unauthorizedResponse('Authorized personnel only');

  try {
    const body = (await req.json().catch(() => ({}))) as {
      phone?: string;
      trigger_message?: string;
      source_line?: string;
    };
    const phone = String(body.phone ?? '').trim();
    if (!phone) {
      return NextResponse.json({ success: false, error: 'Phone number is required' }, { status: 400 });
    }

    const recorded = await recordOptOut({
      phone,
      rawPhone: phone,
      triggerMessage: body.trigger_message ?? 'manual_admin_block',
      sourceLine: body.source_line ?? 'admin',
    });

    if (!recorded.ok) {
      return NextResponse.json({ success: false, error: recorded.error || 'Failed to block number' }, { status: 400 });
    }

    const { cancelled } = await cancelPendingFollowUps(phone);
    return NextResponse.json({
      success: true,
      phoneNormalized: recorded.phoneNormalized,
      cancelledFollowUps: cancelled,
      message: `Blocked +${recorded.phoneNormalized} (${cancelled} queued follow-up(s) cancelled)`,
    });
  } catch (err) {
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : 'Failed to block phone' },
      { status: 500 },
    );
  }
}

export async function DELETE(req: NextRequest) {
  const auth = await verifyAdminRequest(req);
  if (!auth.authenticated) return unauthorizedResponse('Authorized personnel only');

  const { searchParams } = new URL(req.url);
  const idOrPhone = (searchParams.get('id') || searchParams.get('phone') || '').trim();
  if (!idOrPhone) {
    return NextResponse.json({ success: false, error: 'id or phone query parameter is required' }, { status: 400 });
  }

  const res = await unblockOptOut(idOrPhone);
  if (!res.ok) {
    return NextResponse.json({ success: false, error: res.error || 'Failed to unblock number' }, { status: 400 });
  }
  return NextResponse.json({ success: true, message: 'Removed from opt-out registry' });
}
