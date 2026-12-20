/**
 * POST /api/admin/keys/reveal   { key_name }
 *
 * Returns ONE value, and only after all three gates:
 *   1. superadmin profile (requireKeysSuperadmin),
 *   2. fresh password re-authentication (requireFreshReauth),
 *   3. admin_secret_reveal() in the database, which re-checks the actor and
 *      writes the audit row in the same transaction.
 *
 * The response is no-store so a value cannot sit in a browser or proxy cache.
 */
import type { NextRequest } from 'next/server';
import { getSupabaseAdmin } from '@sierra-estates/db';
import { logger } from '@/lib/logger';
import { keysJson, requireFreshReauth, requireKeysSuperadmin } from '@/lib/server/keys-guard';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  const guard = await requireKeysSuperadmin(req);
  if (!guard.ok) return guard.response;

  const reauth = requireFreshReauth(req, guard.caller);
  if (!reauth.ok) return reauth.response;

  let keyName = '';
  try {
    const body = (await req.json()) as { key_name?: unknown };
    keyName = typeof body.key_name === 'string' ? body.key_name.trim().toLowerCase() : '';
  } catch {
    return keysJson({ error: 'Invalid JSON body' }, 400);
  }
  if (!keyName) return keysJson({ error: 'key_name is required' }, 400);

  const { data, error } = await getSupabaseAdmin().rpc('admin_secret_reveal', {
    p_key_name: keyName,
    p_actor_email: guard.caller.email,
  });

  if (error) {
    const message = error.message || '';
    if (message.includes('not an active superadmin')) {
      return keysJson({ error: 'Forbidden' }, 403);
    }
    if (message.includes('unknown key') || message.includes('has no stored value')) {
      return keysJson({ error: 'This key has no stored value' }, 404);
    }
    logger.error('[admin/keys] reveal failed', error);
    return keysJson({ error: 'Could not read the key' }, 500);
  }

  const payload = (data ?? {}) as { key_name?: string; value?: string; last_rotated_at?: string };
  if (!payload.value) {
    return keysJson({ error: 'This key has no stored value' }, 404);
  }

  return keysJson({
    key_name: payload.key_name ?? keyName,
    value: payload.value,
    last_rotated_at: payload.last_rotated_at ?? null,
  });
}
