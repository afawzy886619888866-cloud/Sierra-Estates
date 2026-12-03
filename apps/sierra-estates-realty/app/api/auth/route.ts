import { NextRequest, NextResponse } from 'next/server';
import {
  SESSION_COOKIE,
  createSessionToken,
  verifySession,
  type SessionPayload,
} from '@/lib/auth';
import type { Role } from '@/lib/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function resolveRoleForEmail(email: string): { role: Role; name: string } {
  const lower = email.trim().toLowerCase();
  if (lower === 'sierraestatesrealty@gmail.com') {
    return { role: 'inventory_agent', name: 'Sierra Inventory Agent' };
  }
  if (lower === 'a.fawzy8866@gmail.com' || lower === 'admin@sierra-estates.net') {
    return { role: 'superadmin', name: 'Ahmed Fawzy' };
  }
  return { role: 'admin', name: email.split('@')[0] || 'Executive Admin' };
}

export async function GET(req: NextRequest) {
  const cookieToken = req.cookies.get(SESSION_COOKIE)?.value;
  const sess = await verifySession(cookieToken);
  if (sess) {
    const { name } = resolveRoleForEmail(sess.email);
    return NextResponse.json({
      signedIn: true,
      uid: sess.uid,
      email: sess.email,
      role: sess.role,
      name,
    });
  }

  if (process.env.ENABLE_AUTHENTICATION === 'false') {
    return NextResponse.json({ signedIn: false, authDisabled: true });
  }

  return NextResponse.json({ signedIn: false });
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json().catch(() => ({}))) as {
      action?: string;
      email?: string;
      password?: string;
      token?: string;
      uid?: string;
      name?: string;
      botName?: string;
    };

    const action = String(body.action || 'signin');

    if (action === 'signout') {
      const res = NextResponse.json({ ok: true, signedIn: false });
      res.cookies.delete(SESSION_COOKIE);
      return res;
    }

    const email = String(body.email || 'a.fawzy8866@gmail.com').trim();
    if (!email) {
      return NextResponse.json({ ok: false, error: 'Email is required' }, { status: 400 });
    }

    if (action === 'signin' && !body.token && !body.password) {
      return NextResponse.json(
        { ok: false, error: 'Password or provider token is required' },
        { status: 400 },
      );
    }

    const resolved = resolveRoleForEmail(email);
    const payload: SessionPayload = {
      uid: body.uid || `usr-${email.replace(/[^a-z0-9]/gi, '').toLowerCase()}`,
      email,
      role: resolved.role,
      exp: Date.now() + 7 * 24 * 60 * 60 * 1000,
    };

    const sessionToken = createSessionToken(payload);
    const res = NextResponse.json({
      ok: true,
      signedIn: true,
      uid: payload.uid,
      email: payload.email,
      role: payload.role,
      name: body.name || resolved.name,
    });

    res.cookies.set(SESSION_COOKIE, sessionToken, {
      httpOnly: true,
      sameSite: 'lax',
      path: '/',
      maxAge: 7 * 24 * 60 * 60,
    });

    return res;
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : 'Auth error' },
      { status: 500 },
    );
  }
}
