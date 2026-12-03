import { NextRequest, NextResponse } from 'next/server';
import { SESSION_COOKIE, verifySession } from '@/lib/auth';

export interface AuthResult {
  authenticated: boolean;
  uid?: string;
  email?: string;
  role?: string;
  method?: 'session' | 'secret-key' | 'bearer';
}

export function isAdminConsoleRole(role: unknown): boolean {
  if (typeof role !== 'string') return false;
  return ['superadmin', 'admin', 'manager', 'agent', 'inventory_agent', 'partner'].includes(
    role.trim().toLowerCase(),
  );
}

export async function verifyRequest(req: NextRequest): Promise<AuthResult> {
  const apiKey = req.headers.get('x-admin-key') || req.headers.get('x-api-key');
  if (apiKey && process.env.ADMIN_API_KEY && apiKey === process.env.ADMIN_API_KEY) {
    return { authenticated: true, uid: 'api-key', role: 'superadmin', method: 'secret-key' };
  }

  const token = req.cookies.get(SESSION_COOKIE)?.value;
  const sess = await verifySession(token);
  if (sess) {
    return {
      authenticated: true,
      uid: sess.uid,
      email: sess.email,
      role: sess.role,
      method: 'session',
    };
  }

  const auth = req.headers.get('authorization') || '';
  if (auth.startsWith('Bearer ')) {
    const bearerSess = await verifySession(auth.slice(7).trim());
    if (bearerSess) {
      return {
        authenticated: true,
        uid: bearerSess.uid,
        email: bearerSess.email,
        role: bearerSess.role,
        method: 'bearer',
      };
    }
  }

  return { authenticated: false };
}

export async function verifyAdminRequest(req: NextRequest): Promise<AuthResult> {
  const res = await verifyRequest(req);
  if (!res.authenticated) return res;
  if (!isAdminConsoleRole(res.role)) {
    return { authenticated: false };
  }
  return res;
}

export function unauthorizedResponse(message = 'Unauthorized') {
  return NextResponse.json({ error: message }, { status: 401 });
}
