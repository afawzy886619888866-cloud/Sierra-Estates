import { insertRecord } from '@sierra-estates/db';

export interface WhatsAppQueueJobInput {
  purpose: string;
  toPhone: string;
  toName?: string;
  body: string;
  metadata?: Record<string, unknown>;
}

export async function enqueueWhatsAppJob(job: WhatsAppQueueJobInput) {
  const record = await insertRecord('whatsapp_queue', {
    purpose: job.purpose,
    to_phone: job.toPhone,
    to_name: job.toName ?? null,
    body: job.body,
    metadata: job.metadata ?? {},
    status: 'queued',
    created_at: new Date().toISOString(),
  });
  return { ok: true, id: record.id };
}
