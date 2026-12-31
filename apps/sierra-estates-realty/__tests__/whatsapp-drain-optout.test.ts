const mockListRecords = jest.fn();
const mockGetRecord = jest.fn();
const mockUpdateRecord = jest.fn();
const mockGateOutbound = jest.fn();
const mockGetOutreachConfig = jest.fn();
const mockSendWhatsApp = jest.fn();
const mockClaimEligibleNumber = jest.fn();
const mockGetConfiguredWhatsAppProvider = jest.fn();

jest.mock('@sierra-estates/db', () => ({
  listRecords: (...args: unknown[]) => mockListRecords(...args),
  getRecord: (...args: unknown[]) => mockGetRecord(...args),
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
  claimEligibleNumber: (...args: unknown[]) => mockClaimEligibleNumber(...args),
}));

jest.mock('@/lib/server/twilio-client', () => ({
  sendWhatsApp: (...args: unknown[]) => mockSendWhatsApp(...args),
  sendViaOpenwaGateway: jest.fn(),
  sendMediaViaOpenwaGateway: jest.fn(),
  getConfiguredWhatsAppProvider: (...args: unknown[]) => mockGetConfiguredWhatsAppProvider(...args),
  getTwilioStatusCallbackUrl: () => undefined,
}));

jest.mock('@/lib/server/client-line-guard', () => ({
  chooseSessions: () => ({ sessions: ['client-line'] }),
  isClientPurpose: () => false,
}));

jest.mock('@/lib/server/cairo-plaza-notice', () => ({
  CAIRO_PLAZA_DISCLAIMER_AR: '',
  mentionsCairoPlaza: () => false,
  withCairoPlazaNotice: (body: string) => body,
}));

jest.mock('@/lib/logger', () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}));

import { drainWhatsAppQueue } from '../lib/server/whatsapp-drain';
import {
  buildWhatsAppApprovalSnapshot,
  fingerprintWhatsAppApproval,
} from '../lib/server/whatsapp-approval';

function makeQueuedJob() {
  return {
    id: 'job-1',
    direction: 'outbound',
    recipientPhone: '+201001234567',
    purpose: 'general-outreach',
    messageBody: 'Test message',
    messageType: 'text',
    attempts: 0,
    metadata: {},
  };
}

let queuedJob = makeQueuedJob();

beforeEach(() => {
  jest.clearAllMocks();
  queuedJob = makeQueuedJob();
  mockListRecords.mockImplementation(async (_table: string, options?: {
    where?: Array<{ column: string; value: unknown }>;
  }) => {
    const status = options?.where?.find((condition) => condition.column === 'status')?.value;
    return status === 'queued' ? [queuedJob] : [];
  });
  mockGetRecord.mockResolvedValue(null);
  mockUpdateRecord.mockResolvedValue({});
  mockGateOutbound.mockResolvedValue({
    allowed: true,
    phoneNormalized: '201001234567',
  });
  mockGetOutreachConfig.mockResolvedValue({
    operatingHourStart: 0,
    operatingHourEnd: 24,
    timezone: 'UTC',
    batchSizePerNumber: 20,
    windowMinutes: 60,
    dailyCapPerNumber: 100,
    dailyCapTotal: 400,
  });
  mockSendWhatsApp.mockResolvedValue({ sid: 'message-1', provider: 'openwa' });
  mockClaimEligibleNumber.mockResolvedValue({ id: 'sender-1', e164Phone: '+201099999999' });
  mockGetConfiguredWhatsAppProvider.mockReturnValue('twilio');
});

describe('WhatsApp queue opt-out enforcement', () => {
  it('marks opted-out queue entries failed without claiming a sender or sending', async () => {
    mockGateOutbound.mockResolvedValue({
      allowed: false,
      reason: 'blocked_opt_out',
      phoneNormalized: '201001234567',
    });

    const summary = await drainWhatsAppQueue();

    expect(summary).toMatchObject({ sent: 0, failed: 0, skippedOptOut: 1 });
    expect(mockUpdateRecord).toHaveBeenCalledWith(
      'whatsapp_queue',
      'job-1',
      expect.objectContaining({ status: 'failed', errorMessage: 'blocked_opt_out' }),
    );
    expect(mockSendWhatsApp).not.toHaveBeenCalled();
    expect(mockClaimEligibleNumber).not.toHaveBeenCalled();
  });

  it('stops the drain when the opt-out registry cannot be checked', async () => {
    mockGateOutbound.mockResolvedValue({
      allowed: false,
      reason: 'opt_out_check_unavailable',
      phoneNormalized: '201001234567',
    });

    await expect(drainWhatsAppQueue()).rejects.toThrow('opt_out_check_unavailable');
    expect(mockUpdateRecord).not.toHaveBeenCalled();
    expect(mockSendWhatsApp).not.toHaveBeenCalled();
    expect(mockClaimEligibleNumber).not.toHaveBeenCalled();
  });

  it('keeps an unapproved queued message pending without claiming a sender or sending', async () => {
    mockGateOutbound.mockResolvedValue({
      allowed: true,
      phoneNormalized: '201001234567',
    });

    const summary = await drainWhatsAppQueue();

    expect(summary).toMatchObject({ sent: 0, failed: 0, skippedApproval: 1 });
    expect(mockUpdateRecord).toHaveBeenCalledWith(
      'whatsapp_queue',
      'job-1',
      expect.objectContaining({ status: 'pending', errorMessage: 'approval_required_or_payload_changed' }),
    );
    expect(mockClaimEligibleNumber).not.toHaveBeenCalled();
    expect(mockSendWhatsApp).not.toHaveBeenCalled();
  });

  it('requires a current approval audit matching the exact recipient and message', async () => {
    const approvedAt = '2026-12-04T06:00:00.000Z';
    const snapshot = buildWhatsAppApprovalSnapshot(queuedJob, queuedJob.messageBody);
    if (!snapshot) throw new Error('test fixture must be approvable');
    const fingerprint = fingerprintWhatsAppApproval(snapshot);
    queuedJob = {
      ...queuedJob,
      approvedBy: 'staff-1',
      approvedByEmail: 'staff@sierra-estates.net',
      approvedAt,
      approvalFingerprint: fingerprint,
      approvalAuditId: 'audit-1',
    };
    mockGetRecord.mockResolvedValue({
      id: 'audit-1',
      ...snapshot,
      approvedBy: 'staff-1',
      approvedByEmail: 'staff@sierra-estates.net',
      approvedAt,
      payloadFingerprint: fingerprint,
    });

    const summary = await drainWhatsAppQueue();

    expect(summary).toMatchObject({ sent: 1, failed: 0, skippedOptOut: 0, skippedApproval: 0 });
    expect(mockGateOutbound).toHaveBeenCalledWith('+201001234567');
    expect(mockClaimEligibleNumber).toHaveBeenCalledTimes(1);
    expect(mockSendWhatsApp).toHaveBeenCalledTimes(1);
  });

  it('fails closed if the approval audit is missing', async () => {
    const snapshot = buildWhatsAppApprovalSnapshot(queuedJob, queuedJob.messageBody);
    if (!snapshot) throw new Error('test fixture must be approvable');
    queuedJob = {
      ...queuedJob,
      approvedBy: 'staff-1',
      approvedAt: '2026-12-04T06:00:00.000Z',
      approvalFingerprint: fingerprintWhatsAppApproval(snapshot),
      approvalAuditId: 'missing-audit',
    };

    const summary = await drainWhatsAppQueue();

    expect(summary).toMatchObject({ sent: 0, failed: 0, skippedApproval: 1 });
    expect(mockClaimEligibleNumber).not.toHaveBeenCalled();
    expect(mockSendWhatsApp).not.toHaveBeenCalled();
  });

  it('fails closed when the approval audit cannot be verified', async () => {
    const snapshot = buildWhatsAppApprovalSnapshot(queuedJob, queuedJob.messageBody);
    if (!snapshot) throw new Error('test fixture must be approvable');
    queuedJob = {
      ...queuedJob,
      approvedBy: 'staff-1',
      approvedAt: '2026-12-04T06:00:00.000Z',
      approvalFingerprint: fingerprintWhatsAppApproval(snapshot),
      approvalAuditId: 'audit-1',
    };
    mockGetRecord.mockRejectedValue(new Error('approval audit unavailable'));

    await expect(drainWhatsAppQueue()).rejects.toThrow('approval audit unavailable');
    expect(mockClaimEligibleNumber).not.toHaveBeenCalled();
    expect(mockSendWhatsApp).not.toHaveBeenCalled();
  });

  it('does not send if the recipient or message changes after approval', async () => {
    const approvedAt = '2026-12-04T06:00:00.000Z';
    const snapshot = buildWhatsAppApprovalSnapshot(queuedJob, queuedJob.messageBody);
    if (!snapshot) throw new Error('test fixture must be approvable');
    const fingerprint = fingerprintWhatsAppApproval(snapshot);
    queuedJob = {
      ...queuedJob,
      recipientPhone: '+201009876543',
      messageBody: 'Changed message',
      approvedBy: 'staff-1',
      approvedAt,
      approvalFingerprint: fingerprint,
      approvalAuditId: 'audit-1',
    };

    const summary = await drainWhatsAppQueue();

    expect(summary).toMatchObject({ sent: 0, failed: 0, skippedApproval: 1 });
    expect(mockClaimEligibleNumber).not.toHaveBeenCalled();
    expect(mockSendWhatsApp).not.toHaveBeenCalled();
  });
});
