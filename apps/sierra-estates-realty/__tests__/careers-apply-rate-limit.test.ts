/**
 * THE JOB APPLICATION FORM IS RATE LIMITED (2027-01-02)
 * ─────────────────────────────────────────────────────
 * POST /api/careers/apply is public and each submission writes a row, a
 * Sheets line, a Telegram message and an email. It had a size cap and
 * validation, and no limit on how often one address could submit, so one
 * caller could fill the applicants table and the team's chat. It now uses the
 * limiter the public photo request already uses.
 */
const insert = jest.fn();
const limited = jest.fn();

jest.mock('@sierra-estates/db', () => ({
  insertRecord: (...a: unknown[]) => insert(...a),
  updateRecord: jest.fn(),
}));
jest.mock('@/lib/services/CareerSheetSyncService', () => ({
  syncCareerToSheet: jest.fn(() => Promise.resolve({ ok: true })),
}));
jest.mock('@/lib/services/TelegramNotifier', () => ({
  sendTelegramNotification: jest.fn(() => Promise.resolve({ ok: true })),
  formatCareerApplicantMessage: () => 'applicant message',
}));
jest.mock('@/lib/services/EmailNotifier', () => ({
  sendCareersAlertEmail: jest.fn(() => Promise.resolve({ ok: true })),
}));
jest.mock('@/lib/server/activity-journal', () => ({ recordActivity: jest.fn(() => Promise.resolve({ ok: true })) }));
jest.mock('@/lib/logger', () => ({ logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() } }));
jest.mock('@/lib/server/rate-limit', () => ({
  publicEndpointLimiter: (...a: unknown[]) => limited(...(a as [])),
}));

import { POST } from '../app/(en)/api/careers/apply/route';
import { NextResponse } from 'next/server';

function request() {
  return new Request('https://sierra-estates.net/api/careers/apply', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      fullName: 'Test Applicant',
      phone: '01012345678',
      email: 'applicant@example.com',
      role: 'Real Estate Sales Consultant',
      workMode: 'In-Office',
      experienceYears: 2,
      pitch: 'A mocked application only.',
    }),
  });
}

describe('POST /api/careers/apply — rate limited', () => {
  it('answers the limiter’s refusal and writes nothing', async () => {
    limited.mockResolvedValueOnce(NextResponse.json({ error: 'Too many requests' }, { status: 429 }));

    const res = await POST(request());

    expect(res.status).toBe(429);
    expect(insert).not.toHaveBeenCalled();
  });

  it('goes on to the application when the limiter allows the call', async () => {
    limited.mockResolvedValueOnce(null);
    insert.mockResolvedValueOnce({ id: 'app-1' });

    const res = await POST(request());

    expect(res.status).not.toBe(429);
    expect(insert).toHaveBeenCalled();
  });
});
