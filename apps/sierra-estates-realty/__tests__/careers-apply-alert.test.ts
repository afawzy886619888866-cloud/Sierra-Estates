/**
 * Tests: /api/careers/apply — what happens to an application AFTER the insert.
 *
 * Why this file exists (2026-12-21). A real application (APP-20261220-0152AB48)
 * saved to Supabase and then reached nobody: the sheet write called a
 * service-account writer the Worker has no credentials for, the HR alert asked
 * for a Telegram chat id that is not configured, and both failures were logged
 * and swallowed. The route answered success, which is exactly what a working
 * application looks like.
 *
 * What must hold now: the sheet goes through the provider-aware writer that
 * journals every attempt, and the alert falls back to a transport that exists
 * before it is allowed to be called "not sent".
 */
const insert = jest.fn();
const update = jest.fn();
const syncCareer = jest.fn();
const notify = jest.fn();
const alertEmail = jest.fn();
const recordActivity = jest.fn();

jest.mock('@sierra-estates/db', () => ({
  insertRecord: (...a: unknown[]) => insert(...a),
  updateRecord: (...a: unknown[]) => update(...a),
}));
jest.mock('@/lib/services/CareerSheetSyncService', () => ({
  syncCareerToSheet: (...a: unknown[]) => syncCareer(...a),
}));
jest.mock('@/lib/services/TelegramNotifier', () => ({
  sendTelegramNotification: (...a: unknown[]) => notify(...a),
  formatCareerApplicantMessage: () => 'applicant message',
}));
jest.mock('@/lib/services/EmailNotifier', () => ({
  sendCareersAlertEmail: (...a: unknown[]) => alertEmail(...a),
}));
jest.mock('@/lib/server/activity-journal', () => ({
  recordActivity: (...a: unknown[]) => recordActivity(...a),
}));
jest.mock('@/lib/logger', () => ({ logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() } }));

import { POST } from '../app/(en)/api/careers/apply/route';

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

beforeEach(() => {
  jest.clearAllMocks();
  insert.mockResolvedValue({ id: '0152ab48-28ca-4d50-b781-63718a8a7e53' });
  update.mockResolvedValue({});
  syncCareer.mockResolvedValue({ ok: true, provider: 'apps_script', tab: 'Careers_Applicants' });
  notify.mockResolvedValue({ ok: true, chatId: 'hr-chat', messageId: 7 });
  alertEmail.mockResolvedValue({ ok: true, transport: 'cloudflare_email', to: 'hr@example.com' });
  recordActivity.mockResolvedValue(true);
});

it('writes the sheet through the provider-aware writer, not a raw service-account call', async () => {
  await POST(request());
  expect(syncCareer).toHaveBeenCalledTimes(1);
  const [row] = syncCareer.mock.calls[0] as [Record<string, unknown>];
  // The sheet row carries the same code the admin shows, so the two can be
  // matched without guessing.
  expect(String(row.id)).toMatch(/^APP-\d{8}-0152AB48$/);
  // Normalised on the way in, so the sheet and Supabase carry the same number.
  expect(row.phone).toBe('+201012345678');
  expect(update).toHaveBeenCalledWith('career_applications', '0152ab48-28ca-4d50-b781-63718a8a7e53', expect.objectContaining({ sheetSyncedAt: expect.any(String) }));
});

it('sends the alert on Telegram when the HR lane resolves', async () => {
  const res = await POST(request());
  const body = await res.json();
  expect(body.alertDelivered).toBe(true);
  expect(alertEmail).not.toHaveBeenCalled();
  expect(recordActivity).toHaveBeenCalledWith(expect.objectContaining({
    kind: 'send',
    summary: expect.stringContaining('via telegram'),
  }));
});

it('falls back to email when no HR chat id is configured, instead of calling the alert unsent', async () => {
  // The Worker has no TELEGRAM_HR_CHAT_ID: this is the exact failure that made
  // the real application reach nobody.
  notify.mockResolvedValue({ ok: false, error: 'telegram_not_configured (no chat id resolved)' });
  const res = await POST(request());
  const body = await res.json();
  expect(alertEmail).toHaveBeenCalledTimes(1);
  expect(body.alertDelivered).toBe(true);
  expect(recordActivity).toHaveBeenCalledWith(expect.objectContaining({
    summary: expect.stringContaining('via cloudflare_email'),
  }));
});

it('records a failed alert as failed, and still keeps the saved application', async () => {
  notify.mockResolvedValue({ ok: false, error: 'telegram_not_configured (no chat id resolved)' });
  alertEmail.mockResolvedValue({ ok: false, error: 'careers_alert_recipient_not_configured' });
  const res = await POST(request());
  const body = await res.json();
  expect(res.status).toBe(200);
  expect(body.success).toBe(true);
  expect(body.alertDelivered).toBe(false);
  expect(recordActivity).toHaveBeenCalledWith(expect.objectContaining({
    summary: expect.stringContaining('Careers alert FAILED'),
    details: expect.objectContaining({ delivered: false }),
  }));
  // The application is saved once, and the route does not retry the insert.
  expect(insert).toHaveBeenCalledTimes(1);
});

it('journals a failed sheet write instead of hiding it', async () => {
  syncCareer.mockResolvedValue({ ok: false, provider: 'disabled', tab: 'Careers_Applicants', error: 'Apps Script responded HTTP 403' });
  const res = await POST(request());
  const body = await res.json();
  expect(body.sheetSynced).toBe(false);
  expect(update).not.toHaveBeenCalledWith('career_applications', expect.anything(), expect.objectContaining({ sheetSyncedAt: expect.any(String) }));
  expect(recordActivity).toHaveBeenCalledWith(expect.objectContaining({
    details: expect.objectContaining({ sheetOk: false, sheetProvider: 'disabled' }),
  }));
});

describe('describeAppsScriptFailure', () => {
  // The distinction that matters: our own script answers a bad secret with
  // HTTP 200 and {"error":"Unauthorized"}, so a 403 is Google refusing the web
  // app itself. Reading the status as "the script said no" sent us looking for
  // a credential problem for two days.
  it('names a 403 as an access problem, not a payload problem', () => {
    // requireActual: the module is mocked above for the route tests.
    const { describeAppsScriptFailure } = jest.requireActual('../lib/services/CareerSheetSyncService');
    const text = describeAppsScriptFailure(403, '<html><body>You need access</body></html>');
    expect(text).toContain('deployment access or authorisation');
    expect(text).toContain('You need access');
    expect(text).not.toContain('<');
  });

  it('names a 404 as a missing deployment', () => {
    // requireActual: the module is mocked above for the route tests.
    const { describeAppsScriptFailure } = jest.requireActual('../lib/services/CareerSheetSyncService');
    expect(describeAppsScriptFailure(404, '')).toContain('no deployment at that URL');
  });
});
