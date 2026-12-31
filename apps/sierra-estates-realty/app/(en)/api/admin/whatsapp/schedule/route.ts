import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { listRecords } from '@sierra-estates/db';
import { COLLECTIONS, type WhatsAppMessagePurpose } from '@/lib/models/schema';
import { enqueueWhatsAppJob, startOrContinueOwnerNegotiation } from '@/lib/server/whatsapp-queue';
import { gateOutbound } from '@/lib/whatsapp/opt-out';
import { logger } from '@/lib/logger';
import { verifyAdminRequest } from '@/lib/server/auth-guard';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const scheduleMessageSchema = z.object({
  recipients: z.array(
    z.object({
      phone: z.string().min(6, 'Valid phone number required'),
      name: z.string().optional(),
      compound: z.string().optional(),
      code: z.string().optional(),
      leadId: z.string().optional(),
      unitId: z.string().optional(),
      ownerNegotiationId: z.string().optional(),
    })
  ).min(1, 'At least one recipient is required'),
  body: z.string().min(1, 'Message body is required').max(4000),
  sessionIds: z.array(z.string().min(1)).optional(),
  limit: z.number().int().positive().max(500).optional(),
  scheduledFor: z.string().datetime({ offset: true }).or(z.string().datetime()).optional().nullable(),
  purpose: z.enum([
    'lead-qualification',
    'viewing-confirmation',
    'property-recommendation',
    'owner-negotiation',
    'closer-handshake',
    'campaign-broadcast',
    'custom-outreach',
  ] as const).default('custom-outreach'),
  templateName: z.string().optional(),
  templateParams: z.record(z.string(), z.string()).optional(),
  campaignName: z.string().max(100).optional(),
});

/**
 * POST /api/admin/whatsapp/schedule
 * Enqueues single or bulk WhatsApp outreach messages with optional future scheduling date.
 */
export async function POST(req: NextRequest) {
  try {
    // Was `verifyRequest` gated on NODE_ENV === 'production'. Two problems:
    // verifyRequest accepts ANY valid Firebase ID token in the project with no
    // users/{uid}.role check, so any self-registered account could enqueue bulk
    // outreach from the company number; and the guard was skipped entirely on
    // preview deployments. The sibling app/(en)/api/admin/whatsapp/send/route.ts was
    // hardened to verifyAdminRequest for exactly this reason — match it.
    const auth = await verifyAdminRequest(req);
    if (!auth.authenticated) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const body = await req.json().catch(() => ({}));
    const parseResult = scheduleMessageSchema.safeParse(body);

    if (!parseResult.success) {
      return NextResponse.json(
        { success: false, error: 'Validation failed', details: parseResult.error.flatten() },
        { status: 400 }
      );
    }

    const {
      recipients: rawRecipients,
      body: msgBody,
      scheduledFor,
      purpose,
      templateName,
      templateParams,
      campaignName,
      sessionIds: rawSessionIds,
      limit,
    } = parseResult.data;

    const recipients = typeof limit === 'number' ? rawRecipients.slice(0, limit) : rawRecipients;
    const targetLines = Array.isArray(rawSessionIds)
      ? Array.from(new Set(rawSessionIds.map((s) => s.trim()).filter((s) => s && s !== 'auto')))
      : [];

    let targetDate: Date | null = null;
    if (scheduledFor) {
      targetDate = new Date(scheduledFor);
      if (isNaN(targetDate.getTime())) {
        return NextResponse.json({ success: false, error: 'Invalid scheduledFor date format' }, { status: 400 });
      }
    }

    const jobIds: string[] = [];
    let skippedOptOut = 0;
    const eligibleRecipients: typeof recipients = [];
    for (const recipient of recipients) {
      const gate = await gateOutbound(recipient.phone);
      if (!gate.allowed) {
        if (gate.reason === 'blocked_opt_out') {
          skippedOptOut++;
          continue;
        }
        return NextResponse.json(
          { success: false, error: gate.reason || 'outbound_gate_unavailable' },
          { status: gate.reason === 'opt_out_check_unavailable' ? 503 : 400 },
        );
      }
      eligibleRecipients.push(recipient);
    }

    const bySession: Record<string, number> = {};
    for (let i = 0; i < eligibleRecipients.length; i++) {
      const recipient = eligibleRecipients[i];
      // Personalize message body if recipient fields are provided and placeholders exist
      let personalizedBody = msgBody;
      if (recipient.name) {
        personalizedBody = personalizedBody.replace(/\{\{name\}\}/gi, recipient.name);
      }
      if (recipient.compound) {
        personalizedBody = personalizedBody.replace(/\{\{compound\}\}/gi, recipient.compound);
      }
      if (recipient.code) {
        personalizedBody = personalizedBody.replace(/\{\{code\}\}/gi, recipient.code);
      }

      const preferredSession =
        targetLines.length > 0 ? targetLines[i % targetLines.length] : undefined;
      if (preferredSession) {
        bySession[preferredSession] = (bySession[preferredSession] || 0) + 1;
      }

      let jobId: string;
      if (purpose === 'owner-negotiation' && !recipient.ownerNegotiationId) {
        const neg = await startOrContinueOwnerNegotiation({
          ownerPhone: recipient.phone,
          ownerName: recipient.name,
          unitId: recipient.unitId,
          body: personalizedBody,
          scheduledFor: targetDate,
        });
        jobId = neg.jobId;
      } else {
        jobId = await enqueueWhatsAppJob({
          purpose: purpose as WhatsAppMessagePurpose,
          toPhone: recipient.phone,
          toName: recipient.name,
          body: personalizedBody,
          leadId: recipient.leadId,
          unitId: recipient.unitId,
          ownerNegotiationId: recipient.ownerNegotiationId,
          templateName,
          templateParams: {
            ...templateParams,
            ...(campaignName ? { campaignName } : {}),
            ...(preferredSession ? { preferredSession } : {}),
          },
          scheduledFor: targetDate,
        });
      }

      jobIds.push(jobId);
    }

    logger.info(`[WHATSAPP_SCHEDULE] Queued ${jobIds.length} messages. Scheduled for: ${targetDate ? targetDate.toISOString() : 'Immediate dispatch'}`);

    return NextResponse.json({
      success: true,
      count: jobIds.length,
      skippedOptOut,
      jobIds,
      bySession,
      scheduledFor: targetDate ? targetDate.toISOString() : null,
      message: targetDate
        ? `Successfully scheduled ${jobIds.length} WhatsApp message(s) for ${targetDate.toLocaleString()}`
        : `Successfully queued ${jobIds.length} WhatsApp message(s) for immediate dispatch`,
    });
  } catch (error: any) {
    logger.error('[WHATSAPP_SCHEDULE] Error:', error);
    return NextResponse.json(
      { success: false, error: error?.message || 'Failed to schedule WhatsApp messages' },
      { status: 500 }
    );
  }
}

/**
 * GET /api/admin/whatsapp/schedule
 * Lists scheduled and recent WhatsApp queue jobs.
 */
export async function GET(req: NextRequest) {
  try {
    const auth = await verifyAdminRequest(req);
    if (!auth.authenticated) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const { searchParams } = new URL(req.url);
    const limit = Math.min(Number(searchParams.get('limit') || 50), 100);
    const status = searchParams.get('status') || 'queued';

    const rows = await listRecords<{
      id: string;
      toPhone?: string;
      purpose?: string;
      body?: string;
      status?: string;
      scheduledFor?: string | null;
      createdAt?: string | null;
      sentAt?: string | null;
      attempts?: number;
      errorMessage?: string;
    }>(COLLECTIONS.whatsappMessageQueue, {
      where: [{ column: 'status', value: status }],
      limit,
    });

    // The timestamp columns come back as ISO strings already, so the Firestore
    // .toDate().toISOString() hops are gone; the response shape is unchanged.
    const jobs = rows.map((data) => ({
      id: data.id,
      toPhone: data.toPhone,
      purpose: data.purpose,
      body: data.body,
      status: data.status,
      scheduledFor: data.scheduledFor ?? null,
      createdAt: data.createdAt ?? null,
      sentAt: data.sentAt ?? null,
      attempts: data.attempts || 0,
      errorMessage: data.errorMessage,
    }));

    return NextResponse.json({
      success: true,
      status,
      count: jobs.length,
      jobs,
    });
  } catch (error: any) {
    logger.error('[WHATSAPP_SCHEDULE_GET] Error:', error);
    return NextResponse.json(
      { success: false, error: error?.message || 'Failed to fetch scheduled WhatsApp messages' },
      { status: 500 }
    );
  }
}
