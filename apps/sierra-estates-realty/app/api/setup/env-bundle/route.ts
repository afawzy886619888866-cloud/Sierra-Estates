import { NextRequest, NextResponse } from 'next/server';
import { createHash } from 'node:crypto';
import { buildSetupScript } from '@/lib/server/setup-script';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * GET /api/setup/env-bundle?t=<one-time token> — the machine setup, one paste.
 *
 * Owner order 2026-12-21 (02:00 EET, relayed by main): he will not work through
 * a list of steps, and the machine needs the project's values in six files plus
 * the tunnel service. This route answers a caller holding a one-time token with
 * a PowerShell script that writes those files and installs the tunnel.
 *
 * THE RULES IT KEEPS, AND WHY EACH ONE IS CODE
 *   - single use: the token row is consumed by an atomic conditional update, so
 *     the second request finds nothing to consume and gets 410 with no body;
 *   - 15 minutes: the same update only matches a row minted inside the window,
 *     so an old token is refused even if nobody used it;
 *   - the token is stored hashed (sha256) and is never logged: this file writes
 *     no log line containing the query string;
 *   - the response is the script and nothing else: no listing, no debug mode,
 *     no echo of the request, and the refusal bodies are empty.
 *
 * This route is temporary by design: once the machine is set up it is removed
 * in a follow-up pull request, because a route that can emit the service role
 * key should not exist a minute longer than it is needed.
 */

const WINDOW_MINUTES = 15;
const MIN_TOKEN_LENGTH = 32;

/** A refusal carries no body: nothing to learn from it. */
function refuse(status: number): NextResponse {
  return new NextResponse(null, { status, headers: { 'cache-control': 'no-store' } });
}

interface BundleTokenRow {
  id: string;
}

/**
 * Consume the token. Atomic: the filter requires an unused row minted inside
 * the window, and the update marks it used in the same statement. Two requests
 * racing cannot both win — the second matches no row.
 */
async function consumeToken(tokenHash: string): Promise<boolean> {
  const url = (process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || '').replace(/\/+$/, '');
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
  if (!url || !key) return false;

  const cutoff = new Date(Date.now() - WINDOW_MINUTES * 60_000).toISOString();
  const query = [
    `token_hash=eq.${encodeURIComponent(tokenHash)}`,
    'used_at=is.null',
    `minted_at=gte.${encodeURIComponent(cutoff)}`,
    'select=id',
  ].join('&');

  const res = await fetch(`${url}/rest/v1/setup_bundle_tokens?${query}`, {
    method: 'PATCH',
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
      Prefer: 'return=representation',
    },
    body: JSON.stringify({ used_at: new Date().toISOString() }),
    signal: AbortSignal.timeout(5000),
  });
  if (!res.ok) return false;
  const rows = (await res.json()) as BundleTokenRow[];
  return Array.isArray(rows) && rows.length === 1;
}

export async function GET(req: NextRequest) {
  const token = (req.nextUrl.searchParams.get('t') ?? '').trim();
  // A short or absent token is refused exactly like a spent one: no body, and
  // no hint about which of the two it was.
  if (token.length < MIN_TOKEN_LENGTH) return refuse(410);

  const tokenHash = createHash('sha256').update(token).digest('hex');
  let consumed = false;
  try {
    consumed = await consumeToken(tokenHash);
  } catch {
    return refuse(503);
  }
  if (!consumed) return refuse(410);

  try {
    return new NextResponse(buildSetupScript(), {
      status: 200,
      headers: {
        'content-type': 'text/plain; charset=utf-8',
        'cache-control': 'no-store',
        'x-robots-tag': 'noindex, nofollow',
      },
    });
  } catch {
    return refuse(500);
  }
}
