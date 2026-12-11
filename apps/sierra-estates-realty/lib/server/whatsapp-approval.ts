import 'server-only';
import { createHash } from 'node:crypto';
import { getRecord } from '@sierra-estates/db';

export interface WhatsAppApprovalJob {
  id?: unknown;
  queueId?: unknown;
  recipientPhone?: unknown;
  recipientName?: unknown;
  messageType?: unknown;
  messageBody?: unknown;
  mediaUrl?: unknown;
  purpose?: unknown;
  templateName?: unknown;
  templateParams?: unknown;
  scheduledFor?: unknown;
  approvedBy?: unknown;
  approvedByEmail?: unknown;
  approvedAt?: unknown;
  approvalFingerprint?: unknown;
  approvalAuditId?: unknown;
}

export interface WhatsAppApprovalSnapshot {
  queueId: string;
  recipientPhone: string;
  recipientName: string | null;
  messageType: 'text';
  messageBody: string;
  purpose: string | null;
  templateName: string | null;
  templateParams: Record<string, unknown>;
  scheduledFor: string | null;
}

export interface WhatsAppApprovalAuditRecord extends WhatsAppApprovalSnapshot {
  id: string;
  approvedBy: string;
  approvedByEmail: string | null;
  approvedAt: string;
  payloadFingerprint: string;
}

function stableJson(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stableJson);
  if (value && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype) {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0)
        .map(([key, item]) => [key, stableJson(item)]),
    );
  }
  if (value === undefined) return null;
  if (typeof value === 'number' && !Number.isFinite(value)) return null;
  return value;
}

function normalizeSchedule(value: unknown): { valid: boolean; value: string | null } {
  if (value == null || value === '') return { valid: true, value: null };
  let date: Date;
  if (value instanceof Date) {
    date = value;
  } else if (typeof value === 'object' && value && 'toMillis' in value &&
    typeof (value as { toMillis?: unknown }).toMillis === 'function') {
    date = new Date((value as { toMillis: () => number }).toMillis());
  } else if (typeof value === 'string' || typeof value === 'number') {
    date = new Date(value);
  } else {
    return { valid: false, value: null };
  }
  return Number.isNaN(date.getTime())
    ? { valid: false, value: null }
    : { valid: true, value: date.toISOString() };
}

export function buildWhatsAppApprovalSnapshot(
  job: WhatsAppApprovalJob,
  exactOutboundBody: string,
): WhatsAppApprovalSnapshot | null {
  const queueId = job.queueId ?? job.id;
  const messageType = job.messageType == null ? 'text' : String(job.messageType);
  const recipientPhone = typeof job.recipientPhone === 'string' ? job.recipientPhone : '';
  const messageBody = String(exactOutboundBody ?? '');
  const templateParams = job.templateParams == null ? {} : job.templateParams;
  const schedule = normalizeSchedule(job.scheduledFor);

  if (
    !queueId ||
    !recipientPhone.trim() ||
    !messageBody.trim() ||
    messageType !== 'text' ||
    (job.mediaUrl != null && String(job.mediaUrl).length > 0) ||
    !schedule.valid ||
    !templateParams ||
    typeof templateParams !== 'object' ||
    Array.isArray(templateParams)
  ) {
    return null;
  }

  return {
    queueId: String(queueId),
    recipientPhone,
    recipientName: job.recipientName == null ? null : String(job.recipientName),
    messageType: 'text',
    messageBody,
    purpose: job.purpose == null ? null : String(job.purpose),
    templateName: job.templateName == null ? null : String(job.templateName),
    templateParams: stableJson(templateParams) as Record<string, unknown>,
    scheduledFor: schedule.value,
  };
}

export function fingerprintWhatsAppApproval(snapshot: WhatsAppApprovalSnapshot): string {
  return createHash('sha256').update(JSON.stringify(snapshot)).digest('hex');
}

function sameInstant(left: unknown, right: unknown): boolean {
  if (typeof left !== 'string' || typeof right !== 'string') return false;
  const leftMs = Date.parse(left);
  const rightMs = Date.parse(right);
  return Number.isFinite(leftMs) && leftMs === rightMs;
}

export async function hasCurrentWhatsAppApproval(
  job: WhatsAppApprovalJob,
  currentSnapshot: WhatsAppApprovalSnapshot | null,
): Promise<boolean> {
  const auditId = typeof job.approvalAuditId === 'string' ? job.approvalAuditId : '';
  const approvedBy = typeof job.approvedBy === 'string' ? job.approvedBy : '';
  const approvedByEmail = typeof job.approvedByEmail === 'string' ? job.approvedByEmail : null;
  const approvedAt = typeof job.approvedAt === 'string' ? job.approvedAt : '';
  const storedFingerprint = typeof job.approvalFingerprint === 'string' ? job.approvalFingerprint : '';

  if (
    !currentSnapshot ||
    !auditId ||
    !approvedBy.trim() ||
    !approvedAt ||
    !/^[a-f0-9]{64}$/.test(storedFingerprint) ||
    storedFingerprint !== fingerprintWhatsAppApproval(currentSnapshot)
  ) {
    return false;
  }

  const audit = await getRecord<WhatsAppApprovalAuditRecord>(
    'whatsapp_queue_approval_audit',
    auditId,
  );
  if (!audit) return false;

  const auditSnapshot = buildWhatsAppApprovalSnapshot(audit, audit.messageBody);
  const auditFingerprint = auditSnapshot ? fingerprintWhatsAppApproval(auditSnapshot) : '';

  return Boolean(
    audit.id === auditId &&
    audit.queueId === currentSnapshot.queueId &&
    audit.approvedBy === approvedBy &&
    audit.approvedByEmail === approvedByEmail &&
    sameInstant(audit.approvedAt, approvedAt) &&
    audit.payloadFingerprint === storedFingerprint &&
    auditFingerprint === storedFingerprint,
  );
}
