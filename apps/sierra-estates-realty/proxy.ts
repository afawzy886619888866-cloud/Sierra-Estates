import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { corsHeaders } from '@/lib/server/cors';
import { verifySession, SESSION_COOKIE, safeEqual, parseCookies } from '@/lib/auth';
import { isAdminPortalRole } from '@/lib/types';
import { createClient as createSupabaseMiddlewareClient } from '@/utils/supabase/middleware';

function getCookieValue(request: NextRequest, name: string): string | undefined {
  return request.cookies.get(name)?.value ?? parseCookies(request.headers.get('cookie') ?? '')[name];
}

function withPathname(
  request: NextRequest,
  targetPath: string,
  isRewritten: boolean,
): NextResponse {
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set('x-pathname', targetPath);
  const res = isRewritten
    ? NextResponse.rewrite(new URL(targetPath, request.url), {
        request: { headers: requestHeaders },
      })
    : NextResponse.next({
        request: { headers: requestHeaders },
      });
  res.headers.set('x-pathname', targetPath);
  return res;
}

/**
 * Edge proxy (proxy.ts).
 * Next.js 16 file convention update.
 * Concerns:
 * 0. Supabase SSR session refresh (fail-soft; skipped when env is missing).
 * 1. Host split & RBAC Session Protection for /admin routes.
 * 2. CORS for /api routes.
 * 3. Shared-secret gate for internal automation routes (/api/orchestrate).
 */
export async function proxy(request: NextRequest) {
  // Supabase SSR session refresh: when the public env vars are configured,
  // refresh the auth session cookies and forward them onto the final
  // response. Any failure here is logged and skipped — it must never break
  // the CORS/security-gating logic below.
  let supabaseSessionResponse: NextResponse | null = null;
  if (
    process.env.NEXT_PUBLIC_SUPABASE_URL &&
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
  ) {
    try {
      supabaseSessionResponse = await createSupabaseMiddlewareClient(request);
    } catch (err) {
      console.warn(
        '[Proxy] Supabase session refresh skipped:',
        err instanceof Error ? err.message : err,
      );
    }
  }

  const response = await handleProxy(request);

  if (supabaseSessionResponse) {
    supabaseSessionResponse.headers
      .getSetCookie()
      .forEach((cookie) => response.headers.append('set-cookie', cookie));
  }

  return response;
}

async function handleProxy(request: NextRequest) {
  try {
    const { pathname } = request.nextUrl;
    const adminHost = process.env.ADMIN_HOST;
    const requestHost = request.headers.get('host') ?? request.nextUrl.hostname;

    // Identify admin host by its configured hostname or an admin-prefixed hostname.
    const onAdminHost =
      (Boolean(adminHost) && requestHost === adminHost) ||
      requestHost.startsWith('admin') ||
      requestHost.startsWith('sierra-admin');

    let targetPath = pathname;
    let isRewritten = false;

    // 0a) On the admin host, the console IS the site: root target is /admin, login is /admin/login
    if (onAdminHost && pathname === '/') {
      targetPath = '/admin';
      isRewritten = true;
    } else if (onAdminHost && (pathname === '/login' || pathname === '/signin')) {
      targetPath = '/admin/login';
      isRewritten = true;
    }

    // 0b) Host split: if on dedicated admin host root, rewrite to /admin
    // /admin is directly accessible across all domains without host redirect

    // 0c) Direct Admin Portal and Login access — SERVER GATED (FIX 4)
    if (targetPath.startsWith('/admin')) {
      const isAdminLoginPath = targetPath === '/admin/login' || targetPath.startsWith('/admin/login/');

      // Always allow /admin/login without gating
      if (isAdminLoginPath) {
        return withPathname(request, targetPath, isRewritten);
      }

      const sessionToken = getCookieValue(request, SESSION_COOKIE);
      let isAuthorized = false;
      if (sessionToken) {
        try {
          const sess = await verifySession(sessionToken);
          if (sess && isAdminPortalRole(sess.role)) {
            isAuthorized = true;
          }
        } catch {
          isAuthorized = false;
        }
      }

      if (!isAuthorized) {
        const loginUrl = new URL('/admin/login', request.url);
        loginUrl.searchParams.set('redirect', targetPath);
        return NextResponse.redirect(loginUrl);
      }

      return withPathname(request, targetPath, isRewritten);
    }

    // 1) CORS Preflight Handling for API routes
    if (pathname.startsWith('/api/')) {
      const origin = request.headers.get('origin');
      const headers = corsHeaders(origin);

      // Handle OPTIONS Preflight
      if (request.method === 'OPTIONS') {
        return new NextResponse(null, {
          status: 204,
          headers,
        });
      }

      // 2) Internal Security Gate
      // Internal endpoints may be called by an authenticated admin session or by
      // trusted services carrying the shared secret. In production, an unset
      // secret must fail closed instead of exposing simulated operational data.
      if (pathname.startsWith('/api/internal/')) {
        const secretHeader = request.headers.get('x-sbr-secret-key');
        const expectedSecret = process.env.SBR_SECRET_KEY;
        const sessionToken = getCookieValue(request, SESSION_COOKIE);
        let hasAdminSession = false;

        try {
          // verifySession only validates HMAC + expiry — it does not inspect the
          // role. ADMIN_PORTAL_ROLES includes owner and agent, so this gate,
          // despite its name, used to admit any staff session to /api/internal/*
          // (internal/memory, internal/run-harness, internal/agents/status — none
          // of which carry their own guard).
          const internalSession = await verifySession(sessionToken);
          hasAdminSession =
            internalSession?.role === 'admin' || internalSession?.role === 'superadmin';
        } catch {
          hasAdminSession = false;
        }

        if (!hasAdminSession) {
          if (!expectedSecret && process.env.NODE_ENV === 'production') {
            return new NextResponse(
              JSON.stringify({ error: 'Internal services are not configured' }),
              {
                status: 503,
                headers: { 'Content-Type': 'application/json', ...headers },
              },
            );
          }

          if (expectedSecret && !safeEqual(secretHeader || '', expectedSecret)) {
            return new NextResponse(
              JSON.stringify({ error: 'Unauthorized internal request' }),
              {
                status: 401,
                headers: { 'Content-Type': 'application/json', ...headers },
              },
            );
          }
        }
      }

      // 3) Shared-secret gate for the orchestration endpoint.
      if (pathname.startsWith('/api/orchestrate')) {
        const secretHeader = request.headers.get('x-sbr-secret-key');
        const expectedSecret = process.env.SBR_SECRET_KEY;

        // In production the secret is mandatory: a missing/misconfigured
        // SBR_SECRET_KEY must never leave orchestration open. Outside
        // production an unset secret keeps the route usable for local dev.
        if (!expectedSecret && process.env.NODE_ENV === 'production') {
          return new NextResponse(
            JSON.stringify({ error: 'Orchestration is not configured' }),
            {
              status: 503,
              headers: {
                'Content-Type': 'application/json',
                ...headers,
              },
            }
          );
        }

        // Fail-closed if secret is configured but header is missing or mismatched
        if (expectedSecret && !safeEqual(secretHeader || '', expectedSecret)) {
          return new NextResponse(
            JSON.stringify({ error: 'Unauthorized system orchestration request' }),
            {
              status: 401,
              headers: {
                'Content-Type': 'application/json',
                ...headers,
              },
            }
          );
        }
      }

      // Standard API response — attach CORS headers
      const response = NextResponse.next();
      Object.entries(headers).forEach(([key, value]) => {
        response.headers.set(key, value);
      });

      return response;
    }

    return NextResponse.next();
  } catch (error) {
    console.error('[Proxy Boundary Exception]:', error);
    // A path this proxy gates must not pass because the gate crashed. Not
    // being able to check a request is not the same as finding it allowed
    // (RULES.md R71). Until 2027-01-02 this catch answered `next()` for every
    // request, so one throw anywhere above opened the console, /api/internal
    // and /api/orchestrate together. Paths the proxy only decorates with CORS
    // headers keep going, so a fault in a header cannot take the public site
    // down with it. A path that cannot even be read is refused: which gate
    // applies to it is unknown.
    let failedPath: string | null = null;
    try {
      failedPath = request.nextUrl.pathname;
    } catch {
      failedPath = null;
    }
    const isGated =
      failedPath === null ||
      failedPath.startsWith('/admin') ||
      failedPath.startsWith('/api/internal/') ||
      failedPath.startsWith('/api/orchestrate');
    if (isGated) {
      return new NextResponse(JSON.stringify({ error: 'Request could not be checked' }), {
        status: 503,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return NextResponse.next();
  }
}

export const config = {
  matcher: ['/', '/api/:path*', '/admin/:path*'],
};

export { proxy as middleware };
