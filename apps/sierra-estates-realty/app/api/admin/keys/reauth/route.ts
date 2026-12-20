/**
 * POST /api/admin/keys/reauth   { password }
 *
 * The second lock on the Keys screen. A signed-in superadmin types the account
 * password again; on success we mint a five-minute HMAC cookie bound to that
 * uid and nothing else. The password itself is verified by Supabase Auth (or,
 * for the operator bootstrap account, against the configured password) and is
 * never stored, logged or echoed.
 *
 * Failures are counted per uid so the screen cannot be used as a password
 * oracle: eight wrong passwords in fifteen minutes and the caller waits.
 */
import type { NextRequest } from 'next/server';
import { logger } from '@/lib/logger';
import { applyRateLimit, createRateLimiter } from '@/lib/server/rate-limit';
import { keysJson, requireKeysSuperadmin } from '@/lib/server/keys-guard';
import {
  REAUTH_COOKIE,
  REAUTH_TTL_MS,
  verifyAccountPassword,
  signReauth,
} from '@/lib/server/keys-vault';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const reauthLimiter = createRateLimiter({
  name: 'admin-keys-reauth',
  windowMs: 15 * 60 * 1000,
  maxRequests: 8,
});

export async function POST(req: NextRequest) {
  const guard = await requireKeysSuperadmin(req);
  if (!guard.ok) return guard.response;

  const limited = await applyRateLimit(req, reauthLimiter);
  if (limited) return limited;

  let password = '';
  try {
    const body = (await req.json()) as { password?: unknown };
    password = typeof body.password === 'string' ? body.password : '';
  } catch {
    return keysJson({ error: 'Invalid JSON body' }, 400);
  }
  if (!password) return keysJson({ error: 'Password required' }, 400);

  let ok = false;
  try {
    ok = await verifyAccountPassword(guard.caller.email, password);
  } catch (err) {
    logger.error('[admin/keys] re-auth check failed', err);
    return keysJson({ error: 'Could not verify the password right now' }, 503);
  }

  if (!ok) {
    return keysJson({ error: 'Wrong password' }, 401);
  }

  const token = signReauth({ uid: guard.caller.uid, email: guard.caller.email });
  const res = keysJson({
    ok: true,
    expires_at: new Date(Date.now() + REAUTH_TTL_MS).toISOString(),
    ttl_seconds: Math.round(REAUTH_TTL_MS / 1000),
  });
  res.cookies.set(REAUTH_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: Math.round(REAUTH_TTL_MS / 1000),
  });
  return res;
}
