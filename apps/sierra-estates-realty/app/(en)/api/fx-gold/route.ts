import { NextResponse } from 'next/server';
import { DEFAULT_FX_RATES } from '@sierra-estates/agents-core/src/fx-gold-engine';

/**
 * /api/fx-gold — NOT a live rate. Read this before wiring anything to it.
 *
 * WHAT IT USED TO DO (until 2026-12-31). It returned
 * `{ success: true, rates: DEFAULT_FX_RATES, valuation, timestamp: new Date() }`.
 * DEFAULT_FX_RATES is a hardcoded constant in
 * packages/agents-core/src/fx-gold-engine.ts — USD 48.65, AED 13.25, 21K gold
 * 3,450 EGP per gram — and the timestamp was the moment the request arrived.
 * There is no FX or gold provider anywhere in this repo: no fetch, no API key,
 * no scheduled refresh. So the endpoint took a constant and stamped it with the
 * current time, which reads as "checked today" to anyone who trusts it. A
 * constant is honest about being a constant; a timestamp on a constant is a lie
 * with a clock on it.
 *
 * WHAT IT DOES NOW. It says so. No rates, no valuation, no fresh timestamp,
 * and a 503 so a caller cannot mistake a stub for a feed: a stub that fails
 * loudly is better than one that succeeds with fiction.
 *
 * WHAT IT IS FOR. Nothing yet, deliberately kept rather than deleted: when a
 * real feed exists it belongs here, behind this route, and every caller that
 * should use it can be pointed at it. The engine
 * (FxGoldValuationEngine.calculateParity) still works and is still tested; it
 * simply has no verified rate to work from in production.
 */

export async function GET() {
  return NextResponse.json(
    {
      success: false,
      error: 'no_live_rate_configured',
      message:
        'This endpoint has no live FX or gold feed behind it. It used to return a hardcoded constant with a fresh timestamp; it no longer does. Wire a real feed before using it.',
      // Named so a reader can see exactly what was in the box, and verify it is
      // not a quote: these are the engine defaults, not a market observation.
      reference: {
        source: 'packages/agents-core/src/fx-gold-engine.ts DEFAULT_FX_RATES',
        verified: false,
        rates: DEFAULT_FX_RATES,
      },
    },
    { status: 503, headers: { 'Cache-Control': 'no-store' } },
  );
}
