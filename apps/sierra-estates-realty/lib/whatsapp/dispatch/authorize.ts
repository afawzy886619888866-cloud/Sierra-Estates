/**
 * Who may dispatch: an authenticated /admin session, or a number the owner
 * listed in ADMIN_WHATSAPP_NUMBERS. Everyone else is refused.
 *
 * WHY an explicit allowlist as well as the session: the commands also arrive as
 * WhatsApp messages from the owner's phone, where there is no cookie. The phone
 * number is then the credential, so it is matched exactly (after normalization)
 * against the configured list and nothing else counts.
 */

export const ADMIN_WHATSAPP_NUMBERS_ENV = 'ADMIN_WHATSAPP_NUMBERS';

export class DispatcherUnauthorizedError extends Error {
  readonly code = 'dispatcher_unauthorized';
  constructor(message = 'Only an admin session or an allowlisted admin WhatsApp number may dispatch') {
    super(message);
    this.name = 'DispatcherUnauthorizedError';
  }
}

/** Numbers are compared as bare digits with the Egyptian country code applied. */
export function normalizeAdminNumber(raw: string): string {
  let digits = String(raw ?? '').replace(/\D/g, '');
  while (digits.startsWith('00')) digits = digits.slice(2);
  if (/^01[0125]\d{8}$/.test(digits)) return `20${digits.slice(1)}`;
  if (/^1[0125]\d{8}$/.test(digits)) return `20${digits}`;
  return digits;
}

export function parseAdminWhatsappNumbers(
  env: Record<string, string | undefined> = process.env,
): string[] {
  // Numbers are comma/semicolon/newline separated. A space is not a separator:
  // '+20 113 389 2192' is one number, and splitting on spaces would shred it.
  return String(env[ADMIN_WHATSAPP_NUMBERS_ENV] ?? '')
    .split(/[,;\n|]+/)
    .map((value) => normalizeAdminNumber(value))
    .filter((value) => value.length >= 8);
}

export function isAdminWhatsappNumber(
  raw: string | null | undefined,
  env: Record<string, string | undefined> = process.env,
): boolean {
  const candidate = normalizeAdminNumber(String(raw ?? ''));
  if (candidate.length < 8) return false;
  return parseAdminWhatsappNumbers(env).includes(candidate);
}

export interface DispatcherAuthContext {
  method: 'admin_session' | 'admin_whatsapp';
  identity: string;
}

export type AdminSessionVerifier = () => Promise<{
  authenticated: boolean;
  email?: string | null;
  uid?: string | null;
}>;

export type DispatcherAuthResult =
  | { ok: true; context: DispatcherAuthContext }
  | { ok: false; status: 401 | 403; error: string };

/**
 * Both doors, checked in that order. A non-admin session does not fall through
 * to the number door: it is refused, because a signed-in non-admin is a known
 * caller who is not allowed.
 */
export async function authorizeDispatcherCaller(params: {
  senderNumber?: string | null;
  verifyAdminSession?: AdminSessionVerifier;
  env?: Record<string, string | undefined>;
}): Promise<DispatcherAuthResult> {
  const env = params.env ?? process.env;

  if (params.verifyAdminSession) {
    const session = await params.verifyAdminSession().catch(
      (): { authenticated: boolean; email?: string | null; uid?: string | null } => ({ authenticated: false }),
    );
    if (session.authenticated) {
      return {
        ok: true,
        context: { method: 'admin_session', identity: session.email || session.uid || 'admin' },
      };
    }
    if (String(params.senderNumber ?? '').trim()) {
      // A session was presented and rejected; do not retry it as a phone caller.
      return { ok: false, status: 403, error: 'admin_session_required' };
    }
  }

  if (isAdminWhatsappNumber(params.senderNumber, env)) {
    return {
      ok: true,
      context: {
        method: 'admin_whatsapp',
        identity: normalizeAdminNumber(String(params.senderNumber)),
      },
    };
  }

  return { ok: false, status: 403, error: 'admin_only' };
}
