/**
 * GET  /api/admin/keys          (superadmin + fresh re-auth) -> metadata only
 * POST /api/admin/keys          (superadmin + fresh re-auth) -> store/rotate/register
 *
 * The list never contains a value. A key that holds one says so with
 * `has_value: true`; reading it is a separate, audited POST to /reveal.
 *
 * POST body:
 *   { key_name, service, purpose, used_by?: string[], environment?, status?,
 *     value?: string, last_rotated_at?: string }
 *   - value present            -> stored in Supabase Vault, last_rotated_at = now
 *   - status 'known_to_exist'  -> registered with no value (a key that exists
 *                                 somewhere we cannot read, e.g. GitHub secrets)
 */
import type { NextRequest } from 'next/server';
import { getSupabaseAdmin } from '@sierra-estates/db';
import { logger } from '@/lib/logger';
import { keysJson, requireFreshReauth, requireKeysSuperadmin } from '@/lib/server/keys-guard';
import { isKeyStatus, REAUTH_TTL_MS } from '@/lib/server/keys-vault';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const KEY_NAME_RE = /^[a-z0-9_]{3,64}$/;

export async function GET(req: NextRequest) {
  const guard = await requireKeysSuperadmin(req);
  if (!guard.ok) return guard.response;

  const reauth = requireFreshReauth(req, guard.caller);
  if (!reauth.ok) return reauth.response;

  const admin = getSupabaseAdmin();

  const { data: keys, error } = await admin
    .from('admin_secrets')
    .select('key_name,service,purpose,used_by,environment,status,last_rotated_at,updated_at,vault_secret_id')
    .order('service', { ascending: true })
    .order('key_name', { ascending: true });

  if (error) {
    logger.error('[admin/keys] list failed', error);
    return keysJson({ error: 'Could not read the key list' }, 500);
  }

  const { data: audit } = await admin
    .from('admin_secret_audit')
    .select('key_name,actor_email,action,created_at')
    .order('created_at', { ascending: false })
    .limit(25);

  return keysJson({
    keys: (keys ?? []).map((row) => ({
      key_name: row.key_name,
      service: row.service,
      purpose: row.purpose,
      used_by: row.used_by ?? [],
      environment: row.environment,
      status: row.status,
      has_value: Boolean(row.vault_secret_id) && row.status === 'stored',
      last_rotated_at: row.last_rotated_at,
      updated_at: row.updated_at,
    })),
    audit: audit ?? [],
    reauth_expires_at: new Date(reauth.claims.exp).toISOString(),
    reauth_ttl_seconds: Math.round(REAUTH_TTL_MS / 1000),
  });
}

export async function POST(req: NextRequest) {
  const guard = await requireKeysSuperadmin(req);
  if (!guard.ok) return guard.response;

  const reauth = requireFreshReauth(req, guard.caller);
  if (!reauth.ok) return reauth.response;

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return keysJson({ error: 'Invalid JSON body' }, 400);
  }

  const keyName = String(body.key_name ?? '').trim().toLowerCase();
  const service = String(body.service ?? '').trim();
  const purpose = String(body.purpose ?? '').trim();
  const environment = String(body.environment ?? 'production').trim() || 'production';
  const rawStatus = String(body.status ?? (body.value ? 'stored' : 'known_to_exist')).trim();
  const value = typeof body.value === 'string' && body.value.length > 0 ? body.value : null;
  const usedBy = Array.isArray(body.used_by)
    ? body.used_by.map((entry) => String(entry).trim()).filter(Boolean)
    : [];

  if (!KEY_NAME_RE.test(keyName)) {
    return keysJson({ error: 'key_name must be 3-64 chars of a-z, 0-9 and _' }, 400);
  }
  if (!service || !purpose) {
    return keysJson({ error: 'service and purpose are required' }, 400);
  }
  if (!isKeyStatus(rawStatus)) {
    return keysJson({ error: 'status must be stored, known_to_exist or revoked' }, 400);
  }
  if (rawStatus === 'stored' && !value) {
    return keysJson({ error: 'A stored key needs a value' }, 400);
  }

  const { data, error } = await getSupabaseAdmin().rpc('admin_secret_register', {
    p_key_name: keyName,
    p_service: service,
    p_purpose: purpose,
    p_used_by: usedBy,
    p_environment: environment,
    p_status: rawStatus,
    p_value: value,
    p_actor_email: guard.caller.email,
    p_last_rotated_at: typeof body.last_rotated_at === 'string' ? body.last_rotated_at : null,
  });

  if (error) {
    logger.error('[admin/keys] register failed', error);
    return keysJson({ error: 'Could not save the key' }, 500);
  }

  // The response says what happened; it never echoes the value back.
  return keysJson({ ok: true, result: data });
}
