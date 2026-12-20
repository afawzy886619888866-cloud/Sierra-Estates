/**
 * Request guards for /api/admin/keys/*.
 *
 * One place decides who may touch the Keys screen, so the three routes cannot
 * drift apart: unauthenticated -> 401, authenticated-but-not-superadmin -> 403
 * (admin, staff and partner all land here), superadmin without a fresh
 * re-authentication -> 401 with reauthRequired: true.
 */
import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { getRecord } from '@sierra-estates/db';
import { parseCookies } from '@/lib/auth';
import { verifyRequest } from '@/lib/server/auth-guard';
import {
  REAUTH_COOKIE,
  verifyReauth,
  canOpenKeys,
  type KeysCaller,
  type ReauthClaims,
} from '@/lib/server/keys-vault';

const NO_STORE = {
  'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
  Pragma: 'no-cache',
  Expires: '0',
};

export function keysJson(body: unknown, status = 200): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE });
}

export type GuardResult =
  | { ok: true; caller: KeysCaller }
  | { ok: false; response: NextResponse };

/**
 * Resolve the caller and require the superadmin role.
 *
 * A session cookie already carries a role minted at sign-in; a Supabase bearer
 * token does not, so the profile is read for it. Status is checked in both
 * paths, so a suspended superadmin is not a superadmin.
 */
export async function requireKeysSuperadmin(req: NextRequest): Promise<GuardResult> {
  const auth = await verifyRequest(req);
  if (!auth.authenticated || !auth.uid || !auth.email) {
    return { ok: false, response: keysJson({ error: 'Unauthorized' }, 401) };
  }

  let role = auth.role;
  if (!role || auth.method === 'supabase') {
    try {
      const profile = await getRecord<{ role?: string; status?: string | null }>('profiles', auth.uid);
      const status = (profile?.status ?? '').toString().toLowerCase();
      if (status === 'suspended' || status === 'deleted' || status === 'pending') {
        return { ok: false, response: keysJson({ error: 'Forbidden' }, 403) };
      }
      role = profile?.role ?? role;
    } catch {
      return { ok: false, response: keysJson({ error: 'Forbidden' }, 403) };
    }
  }

  if (!canOpenKeys(role, auth.email)) {
    // admin / manager / staff / partner / viewer all stop here.
    return { ok: false, response: keysJson({ error: 'Forbidden' }, 403) };
  }

  return { ok: true, caller: { uid: auth.uid, email: auth.email, role: 'superadmin' } };
}

/** The re-authentication gate. Returns the claims, or a 401 that asks for the password. */
export function requireFreshReauth(
  req: NextRequest,
  caller: KeysCaller
): { ok: true; claims: ReauthClaims } | { ok: false; response: NextResponse } {
  const cookies = parseCookies(req.headers.get('cookie'));
  const claims = verifyReauth(cookies[REAUTH_COOKIE], caller.uid);
  if (!claims) {
    return {
      ok: false,
      response: keysJson({ error: 'Re-authentication required', reauthRequired: true }, 401),
    };
  }
  return { ok: true, claims };
}
