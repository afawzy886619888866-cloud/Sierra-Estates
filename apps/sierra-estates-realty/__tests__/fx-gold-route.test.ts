/**
 * /api/fx-gold must not succeed with fiction (2026-12-31).
 *
 * It used to return DEFAULT_FX_RATES - a hardcoded constant - with
 * `timestamp: new Date()`, so a fixed number read as a rate checked that
 * minute. A constant is honest about being a constant; a timestamp on a
 * constant is a lie with a clock on it. The endpoint now says it has no feed.
 */
import { GET } from '../app/(en)/api/fx-gold/route';

describe('/api/fx-gold', () => {
  it('refuses to look like a live rate', async () => {
    const res = await GET();
    expect(res.status).toBe(503);
    const body = await res.json();
    expect(body.success).toBe(false);
    expect(body.error).toBe('no_live_rate_configured');
  });

  it('carries no fresh timestamp that would make a constant look observed', async () => {
    const body = await (await GET()).json();
    expect(body).not.toHaveProperty('timestamp');
    expect(body).not.toHaveProperty('valuation');
  });

  it('marks the numbers it does show as unverified reference, not a quote', async () => {
    const body = await (await GET()).json();
    expect(body.reference?.verified).toBe(false);
    expect(body.reference?.source).toContain('DEFAULT_FX_RATES');
  });
});
