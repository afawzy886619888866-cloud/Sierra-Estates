/**
 * /api/admin/pf-leads/bulk — hand a selected group of Property Finder leads to
 * a staff member.
 *
 * Why (owner instruction 2026-12-18, 3:36pm): the 858 PF leads were all
 * unowned, so nobody's queue contained them. He asked to be able to select
 * leads on the page and give them to someone. The page already lists them
 * (`/api/admin/pf-leads`) and records a contact per lead
 * (`/api/admin/pf-leads/:id/contact`); what it could not do was move ownership
 * in one action.
 *
 * POST { action: 'assign', ids: string[], assignedTo: string }
 *   → { ok, requested, updated, missing, assignedTo: { id, name, email } }
 *
 * Deliberate limits:
 *   · one statement, not one call per row: a partial failure would leave the
 *     book half-assigned with no record of where it stopped;
 *   · the target must be an existing active profile with an assignable role,
 *     so a typo cannot write a dangling owner or hand leads to a bot;
 *   · it never deletes, never dedupes and never touches a lead's contact
 *     record. Assigning is reversible: assign again, or pass the same ids back
 *     with the previous owner.
 */

import { NextRequest, NextResponse } from 'next/server';
import { verifyAdminRequest, unauthorizedResponse } from '@/lib/server/auth-guard';
import { getRecord, getSupabaseAdmin } from '@sierra-estates/db';
import { logger } from '@/lib/logger';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** One screen's worth of selection. The whole PF book is 858; this is a guard
 *  against a runaway request, not a product limit. */
const MAX_IDS = 1000;

/** Roles that can own a lead. `broker` is in because brokers hand units over
 *  and the team endpoint lists them; bots and other service rows are not. */
const ASSIGNABLE_ROLES = new Set(['admin', 'agent', 'broker']);

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface AssignableProfile {
  id?: string;
  fullName?: string | null;
  name?: string | null;
  email?: string | null;
  role?: string | null;
  status?: string | null;
}

export async function POST(req: NextRequest) {
  const auth = await verifyAdminRequest(req);
  if (!auth.authenticated) return unauthorizedResponse('Authorized personnel only');

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: 'Body must be JSON' }, { status: 400 });
  }

  const action = String(body.action ?? '');
  if (action !== 'assign') {
    return NextResponse.json({ error: 'action must be "assign"' }, { status: 400 });
  }

  const rawIds = Array.isArray(body.ids) ? body.ids : [];
  const ids = [...new Set(rawIds.map((id) => String(id ?? '').trim()).filter(Boolean))];
  if (ids.length === 0) {
    return NextResponse.json({ error: 'ids must be a non-empty array' }, { status: 400 });
  }
  if (ids.length > MAX_IDS) {
    return NextResponse.json(
      { error: `Too many leads in one request (${ids.length}); the limit is ${MAX_IDS}` },
      { status: 413 },
    );
  }
  const badId = ids.find((id) => !UUID_RE.test(id));
  if (badId) {
    return NextResponse.json({ error: `Not a lead id: ${badId}` }, { status: 400 });
  }

  const assignedTo = String(body.assignedTo ?? '').trim();
  if (!UUID_RE.test(assignedTo)) {
    return NextResponse.json({ error: 'assignedTo must be a profile id' }, { status: 400 });
  }

  try {
    const profile = await getRecord<AssignableProfile>('profiles', assignedTo);
    if (!profile?.id) {
      return NextResponse.json({ error: 'That staff member does not exist' }, { status: 400 });
    }
    const role = String(profile.role ?? '').toLowerCase();
    if (!ASSIGNABLE_ROLES.has(role)) {
      return NextResponse.json(
        { error: `A ${role || 'profile'} cannot own a lead`, reason: 'role_not_assignable' },
        { status: 400 },
      );
    }
    if (String(profile.status ?? 'active').toLowerCase() !== 'active') {
      return NextResponse.json(
        { error: 'That staff member is not active', reason: 'profile_not_active' },
        { status: 400 },
      );
    }

    // One statement over every selected lead. PostgREST returns the rows it
    // touched, which is how the caller learns whether all ids were real.
    const { data, error } = await getSupabaseAdmin()
      .from('leads')
      .update({ assigned_agent_id: assignedTo, updated_at: new Date().toISOString() })
      .in('id', ids)
      .select('id');

    if (error) throw new Error(error.message);

    const updated = Array.isArray(data) ? data.length : 0;
    return NextResponse.json({
      ok: true,
      requested: ids.length,
      updated,
      missing: Math.max(0, ids.length - updated),
      assignedTo: {
        id: profile.id,
        name: String(profile.fullName ?? profile.name ?? ''),
        email: String(profile.email ?? ''),
      },
    });
  } catch (err) {
    logger.error(
      '[admin/pf-leads/bulk] assign failed',
      err instanceof Error ? err.message : String(err),
    );
    return NextResponse.json(
      { error: 'Could not assign these leads', details: err instanceof Error ? err.message : 'Unknown error' },
      { status: 500 },
    );
  }
}
