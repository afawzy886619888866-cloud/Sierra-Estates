/**
 * THE KEYS SCREEN: server-side access rules.
 *
 * Three separate gates, in the order the request hits them:
 *
 *   1. ROLE. Only a superadmin profile reaches this code at all. The check is
 *      the same vocabulary the rest of the console uses (profiles.role), and
 *      it runs on the server, so a partner or staff session gets a 403 even if
 *      the menu link is visible to them.
 *
 *   2. RE-AUTHENTICATION. A signed-in superadmin still has to type the password
 *      again before any value comes back. That is the whole point of the
 *      screen: a walk-up browser that is already logged in must not be able to
 *      read the owner's keys. The proof is a short-lived HMAC cookie bound to
 *      the uid: five minutes, one identity, no reuse after sign-out.
 *
 *   3. THE DATABASE. public.admin_secret_reveal() re-checks the actor against
 *      profiles itself and writes the audit row in the same statement, so the
 *      value cannot leave the database unrecorded even if this file were
 *      bypassed.
 *
 * No value is ever returned by the list endpoint; only reveal returns one, and
 * only with all three gates passed.
 */
import { createHmac } from 'node:crypto';
import { signingKey, safeEqual, isAdminEmail } from '@/lib/auth';
import { isOwnerCeoEmail } from '@/lib/inventory-agent-access';

export const REAUTH_COOKIE = 'keys_reauth';
/** Five minutes. Long enough to read three keys, short enough to be worthless on a stolen laptop. */
export const REAUTH_TTL_MS = 5 * 60 * 1000;

export const KEYS_CAPABILITY = 'keys:read';

export interface ReauthClaims {
  uid: string;
  email: string;
  /** epoch ms */
  exp: number;
}

export interface KeysCaller {
  uid: string;
  email: string;
  role: string;
}

function keyMaterial(): string {
  // Derived, not the raw session key: a token minted for one purpose must never
  // verify for the other.
  return `sierra-keys-reauth-v1|${signingKey()}`;
}

function b64url(input: Buffer | string): string {
  return Buffer.from(input).toString('base64url');
}

function sign(body: string): string {
  return createHmac('sha256', keyMaterial()).update(body).digest('base64url');
}

export function signReauth(claims: Omit<ReauthClaims, 'exp'> & { exp?: number }, now = Date.now()): string {
  const payload: ReauthClaims = {
    uid: claims.uid,
    email: claims.email.trim().toLowerCase(),
    exp: typeof claims.exp === 'number' ? claims.exp : now + REAUTH_TTL_MS,
  };
  const body = b64url(JSON.stringify(payload));
  return `${body}.${sign(body)}`;
}

/**
 * Verify a re-auth cookie for a specific uid. A token minted for another
 * account never verifies, and an expired token is treated as absent.
 */
export function verifyReauth(
  token: string | null | undefined,
  uid: string,
  now = Date.now()
): ReauthClaims | null {
  if (!token || !uid) return null;
  const [body, sig] = token.split('.');
  if (!body || !sig) return null;
  const expected = sign(body);
  if (!safeEqual(sig, expected)) return null;
  try {
    const claims = JSON.parse(Buffer.from(body, 'base64url').toString('utf-8')) as ReauthClaims;
    if (!claims || typeof claims.exp !== 'number' || claims.exp < now) return null;
    if (claims.uid !== uid) return null;
    return claims;
  } catch {
    return null;
  }
}

/** The console's canonical superadmin role string. */
export function isSuperadminRole(role: unknown): boolean {
  return typeof role === 'string' && role.trim().toLowerCase() === 'superadmin';
}

/**
 * May this identity open the key drawer?
 *
 * Two answers, and they are the same two the database uses (is_superadmin()
 * or is_owner_account()): a superadmin profile, or the owner's own address.
 * The owner's profiles row is 'admin', and the console has treated that
 * address as the top level since it was written (OWNER_CEO_EMAIL), so this is
 * the console's existing rule, not a new one.
 */
export function canOpenKeys(role: unknown, email: unknown): boolean {
  if (isSuperadminRole(role)) return true;
  return typeof email === 'string' && isOwnerCeoEmail(email);
}

/**
 * Does this password belong to this account?
 *
 * Two paths, because the console has two ways in:
 *   - a real Supabase account  → the password grant against Supabase Auth is
 *     the authority. It returns a session token we throw away; we only care
 *     whether it succeeded.
 *   - the operator bootstrap account (ADMIN_BOOTSTRAP_PASSWORD) → compared
 *     against the configured value in constant time, and only for an admin
 *     email, exactly like tryDemoLogin does at sign-in.
 *
 * Anything else, including "no password configured", is a refusal.
 */
export async function verifyAccountPassword(email: string, password: string): Promise<boolean> {
  const cleanEmail = (email || '').trim().toLowerCase();
  const cleanPass = password || '';
  if (!cleanEmail || !cleanPass) return false;

  const bootstrapPass =
    process.env.ADMIN_BOOTSTRAP_PASSWORD ||
    process.env.ADMIN_PASSWORD ||
    process.env.ADMIN_SECRET;
  if (bootstrapPass && isAdminEmail(cleanEmail) && safeEqual(cleanPass, bootstrapPass)) {
    return true;
  }

  const url = (process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL || '').replace(/\/+$/, '');
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY || '';
  if (!url || !anonKey) return false;

  try {
    const res = await fetch(`${url}/auth/v1/token?grant_type=password`, {
      method: 'POST',
      headers: { apikey: anonKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: cleanEmail, password: cleanPass }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

/** Where the screen sorts and labels statuses. Kept here so UI and API agree. */
export const KEY_STATUSES = ['stored', 'known_to_exist', 'revoked'] as const;
export type KeyStatus = (typeof KEY_STATUSES)[number];

export function isKeyStatus(value: unknown): value is KeyStatus {
  return typeof value === 'string' && (KEY_STATUSES as readonly string[]).includes(value);
}
