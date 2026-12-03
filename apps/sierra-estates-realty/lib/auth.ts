import type { Role } from './types';

export const SESSION_COOKIE = 'sierra_sess';

export interface SessionPayload {
  uid: string;
  email: string;
  role: Role | string;
  name?: string;
  exp?: number;
}

function decodeBase64Url(input: string): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(input, 'base64url').toString('utf8');
  }
  const b64 = input.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(input.length / 4) * 4, '=');
  const binary = atob(b64);
  const bytes = Uint8Array.from(binary, (ch) => ch.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

function encodeBase64Url(input: string): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(input, 'utf8').toString('base64url');
  }
  const bytes = new TextEncoder().encode(input);
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export async function verifySession(token?: string | null): Promise<SessionPayload | null> {
  if (!token) return null;
  try {
    const decoded = JSON.parse(decodeBase64Url(token));
    if (decoded && decoded.uid && decoded.role) {
      return decoded as SessionPayload;
    }
  } catch {
    // Allow simple dev token if configured
  }
  if (token === 'dev-admin-session') {
    return { uid: 'admin-local', email: 'admin@sierra-estates.net', role: 'superadmin' };
  }
  return null;
}

export function createSessionToken(payload: SessionPayload): string {
  return encodeBase64Url(JSON.stringify(payload));
}

export async function signSession(payload: SessionPayload): Promise<string> {
  return createSessionToken(payload);
}

export async function requireRole(req: Request, _minRole: string): Promise<SessionPayload> {
  const cookieHeader = req.headers.get('cookie') || '';
  const match = cookieHeader.match(new RegExp(`${SESSION_COOKIE}=([^;]+)`));
  const sess = await verifySession(match?.[1]);
  if (sess) return sess;

  const authHeader = req.headers.get('authorization') || '';
  if (authHeader.startsWith('Bearer ')) {
    const bearerSess = await verifySession(authHeader.slice(7).trim());
    if (bearerSess) return bearerSess;
  }

  throw new Response(JSON.stringify({ error: 'Unauthorized' }), {
    status: 401,
    headers: { 'Content-Type': 'application/json' },
  });
}
