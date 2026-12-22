/**
 * Which commit is serving these bytes (RULES.md R30).
 *
 * The value is inlined by Next at build time from NEXT_PUBLIC_BUILD_SHA, which
 * the deploy workflow sets to the commit it set out to ship. That is the whole
 * point: the answer comes from inside the artifact, so a deploy can be asked
 * what it actually shipped instead of being asked what it meant to ship.
 *
 * If the name is absent the route says `unknown` rather than guessing. The
 * verify step treats `unknown` as a failure to prove, never as a pass.
 */
import { NextResponse } from 'next/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  return NextResponse.json(
    {
      commit: process.env.NEXT_PUBLIC_BUILD_SHA || 'unknown',
      builtAt: process.env.NEXT_PUBLIC_BUILD_TIME || 'unknown',
    },
    { headers: { 'cache-control': 'no-store' } }
  );
}
