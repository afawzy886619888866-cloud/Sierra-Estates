import { NextRequest, NextResponse } from 'next/server';
import { SESSION_COOKIE, verifySession } from './lib/auth';
import { isAdminPortalRole } from './lib/types';

export const config = {
  matcher: ['/', '/api/:path*', '/admin/:path*'],
};

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-SBR-SECRET-KEY, X-Admin-Secret',
};

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;

  // 1. CORS preflight for /api routes
  if (request.method === 'OPTIONS' && pathname.startsWith('/api')) {
    return new NextResponse(null, { status: 204, headers: CORS_HEADERS });
  }

  // 2. Shared-secret gate on /api/orchestrate & /api/internal
  if (pathname.startsWith('/api/orchestrate') || pathname.startsWith('/api/internal')) {
    const secret = process.env.SBR_SECRET_KEY;
    if (!secret) {
      if (process.env.NODE_ENV === 'production') {
        return NextResponse.json(
          { error: 'Shared secret SBR_SECRET_KEY is not configured.' },
          { status: 503 },
        );
      }
    } else {
      const provided = request.headers.get('x-sbr-secret-key') || '';
      if (provided !== secret) {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
      }
    }
  }

  // 3. Admin host rewrite + Fail-closed RBAC session gate
  const host = (request.headers.get('host') || request.nextUrl.host || '')
    .split(':')[0]
    .toLowerCase();
  const adminHost = (process.env.ADMIN_HOST || '').trim().toLowerCase();
  const isAdminHost = Boolean(adminHost && host === adminHost);

  const isAdminLogin =
    pathname === '/admin/login' || pathname.startsWith('/admin/login/');
  const isAdminPath = pathname === '/admin' || pathname.startsWith('/admin/');
  const needsAdminGate = (isAdminPath && !isAdminLogin) || (isAdminHost && pathname === '/');

  if (needsAdminGate) {
    const token = request.cookies.get(SESSION_COOKIE)?.value;
    const session = token ? await verifySession(token) : null;
    if (!session || !isAdminPortalRole(session.role)) {
      const loginUrl = new URL('/admin/login', request.url);
      const targetPath = isAdminHost && pathname === '/' ? '/admin' : pathname;
      if (targetPath && !targetPath.startsWith('/admin/login')) {
        loginUrl.searchParams.set('redirect', targetPath);
      }
      return NextResponse.redirect(loginUrl, 307);
    }
  }

  const effectivePath = isAdminHost && pathname === '/' ? '/admin' : pathname;
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set('x-pathname', effectivePath);

  if (isAdminHost && pathname === '/') {
    const rewriteUrl = new URL('/admin', request.url);
    const res = NextResponse.rewrite(rewriteUrl, {
      request: { headers: requestHeaders },
    });
    res.headers.set('x-pathname', effectivePath);
    return res;
  }

  const res = NextResponse.next({
    request: { headers: requestHeaders },
  });
  res.headers.set('x-pathname', effectivePath);
  return res;
}
