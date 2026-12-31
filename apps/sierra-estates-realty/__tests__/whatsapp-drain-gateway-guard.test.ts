/**
 * Tests: the drain refuses to run against a dead gateway (2026-12-18).
 *
 * Context. The queue had 9,823 rows waiting, the gateway had been answering
 * HTTP 403 for two weeks, and the operating window was opened to 9–21 Cairo.
 * Tracing the send path showed why that was dangerous: the gateway call fails,
 * Twilio is not configured, and `sendWhatsApp` then returns a *simulated*
 * success with a `SIMULATED_…` sid — which the drain recorded as
 * `status: 'sent'`. Opening the window would have marked up to 20 messages an
 * hour as delivered that never left, and poisoned the "who was contacted"
 * record.
 *
 * What must hold:
 *   1. Gateway unreachable → no row is read, claimed or written; the summary
 *      says `skipped: 'gateway-unreachable'`.
 *   2. Gateway reachable but with zero connected lines → same refusal. A
 *      gateway that answers but has no paired line cannot send either.
 *   3. If a simulated send ever slips through mid-pass, the row goes back to
 *      'queued' and the pass stops — it is never recorded as sent.
 */
const mockListRecords = jest.fn();
const mockUpdateRecord = jest.fn();
const mockGateOutbound = jest.fn();
const mockGetOutreachConfig = jest.fn();
const mockSendWhatsApp = jest.fn();
const mockGetConfiguredWhatsAppProvider = jest.fn();
const mockProbeWhatsAppGateway = jest.fn();

jest.mock('@sierra-estates/db', () => ({
  listRecords: (...args: unknown[]) => mockListRecords(...args),
  getRecord: jest.fn(),
  updateRecord: (...args: unknown[]) => mockUpdateRecord(...args),
}));

jest.mock('@/lib/whatsapp/opt-out', () => ({
  gateOutbound: (...args: unknown[]) => mockGateOutbound(...args),
}));

// The drain lease is a database row in production; these tests are about what the
// drain does with a row once it has one, so the lease is granted here.
jest.mock('@/lib/server/whatsapp-drain-lock', () => ({
  DRAIN_LOCK_TTL_SECONDS: 180,
  drainHolderName: () => 'test:jest',
  acquireDrainLock: async () => ({ lock: { token: 'test-token', holder: 'test:jest', expiresAt: '' }, refusal: null }),
  releaseDrainLock: async () => true,
  readDrainLockState: async () => ({ holder: 'test:jest', live: true }),
}));

jest.mock('@/lib/server/whatsapp-queue', () => ({
  getOutreachConfig: (...args: unknown[]) => mockGetOutreachConfig(...args),
  isWithinOperatingHours: () => true,
  ensureNumbersSeeded: jest.fn(),
  claimEligibleNumber: jest.fn(),
}));

jest.mock('@/lib/server/twilio-client', () => ({
  sendWhatsApp: (...args: unknown[]) => mockSendWhatsApp(...args),
  sendViaOpenwaGateway: jest.fn(),
  sendMediaViaOpenwaGateway: jest.fn(),
  getConfiguredWhatsAppProvider: (...args: unknown[]) => mockGetConfiguredWhatsAppProvider(...args),
  getTwilioStatusCallbackUrl: () => undefined,
}));

jest.mock('@/lib/server/client-line-guard', () => ({
  chooseSessions: () => ({ sessions: ['line-1'] }),
  isClientPurpose: () => false,
}));

jest.mock('@/lib/server/cairo-plaza-notice', () => ({
  CAIRO_PLAZA_DISCLAIMER_AR: '',
  mentionsCairoPlaza: () => false,
  withCairoPlazaNotice: (body: string) => body,
}));

jest.mock('@/lib/server/whatsapp-gateway-probe', () => ({
  probeWhatsAppGateway: (...args: unknown[]) => mockProbeWhatsAppGateway(...args),
}));

jest.mock('@/lib/server/activity-journal', () => ({
  recordActivity: jest.fn(),
}));

// The approval gate is a separate concern with its own tests; here it is open,
// so the pass actually reaches the send call we are guarding.
jest.mock('@/lib/server/whatsapp-approval', () => ({
  buildWhatsAppApprovalSnapshot: () => ({ fingerprint: 'fp' }),
  hasCurrentWhatsAppApproval: async () => true,
}));

jest.mock('@/lib/logger', () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}));

import { drainWhatsAppQueue } from '../lib/server/whatsapp-drain';

const CONFIG = {
  timezone: 'Africa/Cairo',
  operatingHourStart: 9,
  operatingHourEnd: 21,
  dailyCapTotal: 400,
  dailyCapPerNumber: 100,
  batchSizePerNumber: 25,
};

beforeEach(() => {
  jest.clearAllMocks();
  mockGetOutreachConfig.mockResolvedValue(CONFIG);
  mockGetConfiguredWhatsAppProvider.mockReturnValue('openwa');
  mockListRecords.mockResolvedValue([]);
  mockUpdateRecord.mockResolvedValue(undefined);
});

describe('a dead gateway stops the drain before it touches anything', () => {
  it('skips with the gateway’s own error when it answers 403', async () => {
    mockProbeWhatsAppGateway.mockResolvedValue({
      configured: true,
      gateway: 'unreachable',
      lines: null,
      error: 'HTTP 403',
    });

    const summary = await drainWhatsAppQueue();

    expect(summary.skipped).toBe('gateway-unreachable');
    expect(summary.processed).toBe(0);
    expect(summary.sent).toBe(0);
    expect(summary.failed).toBe(0);
    // Nothing claimed and nothing written. The only read is the stale-claim
    // sweep that runs before the guard; no queued row is ever listed.
    const queuedReads = mockListRecords.mock.calls.filter(
      (call) => (call[1] as { where?: Array<{ value?: string }> })?.where?.some((w) => w.value === 'queued'),
    );
    expect(queuedReads).toHaveLength(0);
    expect(mockUpdateRecord).not.toHaveBeenCalled();
    expect(mockSendWhatsApp).not.toHaveBeenCalled();
  });

  it('refuses when the gateway answers but has no connected line', async () => {
    mockProbeWhatsAppGateway.mockResolvedValue({
      configured: true,
      gateway: 'reachable',
      lines: 0,
      sessions: 8,
    });

    const summary = await drainWhatsAppQueue();

    expect(summary.skipped).toBe('gateway-unreachable');
    expect(mockUpdateRecord).not.toHaveBeenCalled();
  });

  it('refuses when no gateway is configured at all', async () => {
    mockProbeWhatsAppGateway.mockResolvedValue({
      configured: false,
      gateway: 'not_configured',
      lines: null,
    });

    const summary = await drainWhatsAppQueue();

    expect(summary.skipped).toBe('gateway-unreachable');
    expect(mockUpdateRecord).not.toHaveBeenCalled();
  });
});

describe('a simulated send is never recorded as sent', () => {
  it('returns the row to queued and stops the pass', async () => {
    mockProbeWhatsAppGateway.mockResolvedValue({
      configured: true,
      gateway: 'reachable',
      lines: 1,
      sessions: 8,
    });
    mockGateOutbound.mockResolvedValue({ allowed: true });
    // The stale-claim sweep reads 'sending' rows first; only the queued read
    // returns our job.
    mockListRecords.mockImplementation(async (_table: string, opts?: { where?: Array<{ value?: string }> }) => {
      const status = opts?.where?.find((w) => w.column === 'status')?.value;
      return status === 'queued'
        ? [
            {
              id: 'job-1',
              direction: 'outbound',
              recipientPhone: '+201001234567',
              messageBody: 'hello',
              status: 'queued',
              attempts: 0,
              purpose: 'general-outreach',
              messageType: 'text',
            },
          ]
        : [];
    });
    // The degrade chain's last resort: a fake sid.
    mockSendWhatsApp.mockResolvedValue({
      sid: 'SIMULATED_1_2',
      simulated: true,
      provider: 'simulated',
    });

    const summary = await drainWhatsAppQueue();

    expect(summary.sent).toBe(0);
    expect(summary.aborted).toBe('gateway-simulated');
    // The one write is the row going back to queued, never to sent.
    const sentWrites = mockUpdateRecord.mock.calls.filter(
      (call) => (call[2] as { status?: string })?.status === 'sent',
    );
    expect(sentWrites).toHaveLength(0);
    const requeued = mockUpdateRecord.mock.calls.filter(
      (call) => (call[2] as { status?: string })?.status === 'queued',
    );
    expect(requeued).toHaveLength(1);
  });
});
