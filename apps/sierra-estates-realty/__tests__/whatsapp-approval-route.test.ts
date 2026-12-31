import { NextRequest } from 'next/server';
import { POST } from '../app/(en)/api/admin/whatsapp/outbox/route';
import {
  buildWhatsAppApprovalSnapshot,
  fingerprintWhatsAppApproval,
} from '../lib/server/whatsapp-approval';

const mockGetRecord = jest.fn();
const mockInsertRecord = jest.fn();
const mockListRecords = jest.fn();
const mockUpdateRecord = jest.fn();
const mockDrainWhatsAppQueue = jest.fn();
const mockEnforceOutreachNotice = jest.fn((_purpose: unknown, body: string) => body);
const mockVerifyAdminRequest = jest.fn();

jest.mock('@sierra-estates/db', () => ({
  getRecord: (...args: unknown[]) => mockGetRecord(...args),
  insertRecord: (...args: unknown[]) => mockInsertRecord(...args),
  listRecords: (...args: unknown[]) => mockListRecords(...args),
  updateRecord: (...args: unknown[]) => mockUpdateRecord(...args),
}));

jest.mock('@/lib/server/whatsapp-drain', () => ({
  drainWhatsAppQueue: (...args: unknown[]) => mockDrainWhatsAppQueue(...args),
  enforceOutreachNotice: (...args: unknown[]) => mockEnforceOutreachNotice(...args),
}));

jest.mock('@/lib/server/auth-guard', () => ({
  verifyAdminRequest: (...args: unknown[]) => mockVerifyAdminRequest(...args),
  unauthorizedResponse: () => new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401 }),
}));

jest.mock('@/lib/logger', () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));

import type { WhatsAppApprovalJob } from '../lib/server/whatsapp-approval';

const staff = {
  authenticated: true,
  uid: 'staff-42',
  email: 'staff@sierra-estates.net',
  method: 'session-cookie',
} as const;

const textJob: WhatsAppApprovalJob & Record<string, unknown> = {
  id: 'queue-1',
  direction: 'outbound',
  status: 'pending',
  recipientPhone: '+201001234567',
  recipientName: 'Buyer',
  messageType: 'text',
  messageBody: 'Your requested viewing is confirmed.',
  purpose: 'viewing-confirmation',
  templateName: null,
  templateParams: {},
  scheduledFor: null,
};

function request(payload: unknown): NextRequest {
  return new NextRequest('https://sierra-estates.net/api/admin/whatsapp/outbox', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

function approvalInput(job: WhatsAppApprovalJob) {
  const snapshot = buildWhatsAppApprovalSnapshot(job, String(job.messageBody));
  if (!snapshot) throw new Error('test fixture must be an approvable text message');
  return {
    action: 'approve',
    ids: [String(job.id)],
    expectedFingerprints: {
      [String(job.id)]: fingerprintWhatsAppApproval(snapshot),
    },
  };
}

describe('admin WhatsApp message approval', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockVerifyAdminRequest.mockResolvedValue(staff);
    mockGetRecord.mockResolvedValue({ ...textJob });
    mockInsertRecord.mockResolvedValue({ id: 'audit-1' });
    mockUpdateRecord.mockResolvedValue({ ...textJob });
  });

  it('requires an authenticated staff identity before writing approval', async () => {
    mockVerifyAdminRequest.mockResolvedValue({ authenticated: false, method: 'none' });

    const response = await POST(request(approvalInput(textJob)));

    expect(response.status).toBe(401);
    expect(mockInsertRecord).not.toHaveBeenCalled();
    expect(mockUpdateRecord).not.toHaveBeenCalled();
  });

  it('refuses approval if the authenticated request has no auditable staff identity', async () => {
    mockVerifyAdminRequest.mockResolvedValue({ authenticated: true, method: 'session-cookie' });

    const response = await POST(request(approvalInput(textJob)));

    expect(response.status).toBe(403);
    expect(mockInsertRecord).not.toHaveBeenCalled();
    expect(mockUpdateRecord).not.toHaveBeenCalled();
  });

  it('stores the exact approved payload, staff identity, timestamp, and fingerprint', async () => {
    const response = await POST(request(approvalInput(textJob)));

    expect(response.status).toBe(200);
    expect(mockInsertRecord).toHaveBeenCalledWith(
      'whatsapp_queue_approval_audit',
      expect.objectContaining({
        queueId: 'queue-1',
        recipientPhone: '+201001234567',
        messageBody: textJob.messageBody,
        approvedBy: 'staff-42',
        approvedByEmail: 'staff@sierra-estates.net',
        payloadFingerprint: approvalInput(textJob).expectedFingerprints['queue-1'],
      }),
    );
    expect(mockUpdateRecord).toHaveBeenCalledWith(
      'whatsapp_queue',
      'queue-1',
      expect.objectContaining({
        status: 'queued',
        approvedBy: 'staff-42',
        approvalAuditId: 'audit-1',
        approvalFingerprint: approvalInput(textJob).expectedFingerprints['queue-1'],
      }),
    );
  });

  it('does not release the message or return success if audit persistence fails', async () => {
    mockInsertRecord.mockRejectedValue(new Error('approval audit write failed'));

    const response = await POST(request(approvalInput(textJob)));
    const result = await response.json();

    expect(response.status).toBe(500);
    expect(result).toEqual({ success: false, error: 'approval audit write failed' });
    expect(mockUpdateRecord).not.toHaveBeenCalled();
  });

  it('reports failure if the audit persists but the queue release does not', async () => {
    mockUpdateRecord.mockResolvedValue(null);

    const response = await POST(request(approvalInput(textJob)));
    const result = await response.json();

    expect(response.status).toBe(409);
    expect(result).toEqual({
      success: false,
      error: 'Approval audit saved but message queue-1 changed before release',
    });
    expect(mockInsertRecord).toHaveBeenCalledTimes(1);
  });

  it('rejects a stale review fingerprint without recording approval', async () => {
    const payload = approvalInput(textJob);
    payload.expectedFingerprints['queue-1'] = '0'.repeat(64);

    const response = await POST(request(payload));

    expect(response.status).toBe(409);
    expect(mockInsertRecord).not.toHaveBeenCalled();
    expect(mockUpdateRecord).not.toHaveBeenCalled();
  });

  it('refuses media messages until the review UI can show immutable media content', async () => {
    mockGetRecord.mockResolvedValue({
      ...textJob,
      messageType: 'image',
      mediaUrl: 'https://storage.example/image.jpg',
    });

    const response = await POST(request(approvalInput(textJob)));

    expect(response.status).toBe(422);
    expect(mockInsertRecord).not.toHaveBeenCalled();
    expect(mockUpdateRecord).not.toHaveBeenCalled();
  });
});
