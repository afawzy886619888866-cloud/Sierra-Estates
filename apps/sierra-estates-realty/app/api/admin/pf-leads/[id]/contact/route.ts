/**
 * /api/admin/pf-leads/:id/contact — the one action the page exists for.
 *
 * POST records that a person contacted this Property Finder lead: when, who,
 * on which channel and what was said. It writes the five columns migration 073
 * adds, appends a line to the activity journal, and — only when the lead is
 * still at 'new' — moves its status to 'contacted', so the existing CRM board
 * and the bots that read `status IN ('new','contacted')` see the same fact
 * without a second place to maintain.
 *
 * DELETE takes the record back off, because a wrong tap on a phone must not
 * leave a permanent lie in the book. It clears the contact columns; it never
 * touches the lead itself.
 *
 * Auth: verifyAdminRequest, like every other /api/admin/* write.
 */

import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getRecord, updateRecord } from '@sierra-estates/db';
import { verifyAdminRequest } from '@/lib/server/auth-guard';
import { recordActivity } from '@/lib/server/activity-journal';
import { logger } from '@/lib/logger';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const CHANNELS = ['whatsapp', 'call', 'meeting', 'email', 'other'] as const;

const contactSchema = z.object({
  channel: z.enum(CHANNELS).default('whatsapp'),
  note: z.string().trim().max(500).optional().nullable(),
});

interface LeadRow {
  id: string;
  fullName?: string | null;
  channel?: string | null;
  source?: string | null;
  pfLeadId?: string | null;
  status?: string | null;
  contactedAt?: string | null;
}

function isPfLead(lead: LeadRow): boolean {
  return (
    lead.channel === 'property_finder' ||
    lead.source === 'property-finder' ||
    Boolean(lead.pfLeadId && String(lead.pfLeadId).trim())
  );
}

async function callerName(uid: string | undefined, email: string | undefined): Promise<string> {
  if (uid) {
    try {
      const profile = await getRecord<{ fullName?: string | null; email?: string | null }>('profiles', uid);
      const name = profile?.fullName?.trim();
      if (name) return name;
      const profileEmail = profile?.email?.trim();
      if (profileEmail) return profileEmail;
    } catch {
      /* fall through to the session email */
    }
  }
  return email?.trim() || 'موظف';
}

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const auth = await verifyAdminRequest(req);
  if (!auth.authenticated) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { id } = await ctx.params;
  if (!id) return NextResponse.json({ error: 'Lead id required' }, { status: 400 });

  let body: unknown = {};
  try {
    body = await req.json();
  } catch {
    /* an empty body means "the defaults": WhatsApp, no note */
  }
  const parsed = contactSchema.safeParse(body ?? {});
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid contact payload', details: parsed.error.flatten() }, { status: 400 });
  }

  try {
    const lead = await getRecord<LeadRow>('leads', id);
    if (!lead) return NextResponse.json({ error: 'Lead not found' }, { status: 404 });
    if (!isPfLead(lead)) {
      return NextResponse.json({ error: 'Not a Property Finder lead' }, { status: 400 });
    }

    const now = new Date().toISOString();
    const name = await callerName(auth.uid, auth.email);

    const patch: Record<string, unknown> = {
      contactedAt: now,
      contactedBy: auth.uid || auth.email || 'admin',
      contactedByName: name,
      contactChannel: parsed.data.channel,
      contactNote: parsed.data.note?.trim() || null,
      updatedAt: now,
    };
    // Only the untouched status moves. A lead already qualified or negotiating
    // keeps the stage the team put it in.
    if ((lead.status ?? '').trim().toLowerCase() === 'new') {
      patch.status = 'contacted';
    }

    const updated = await updateRecord<LeadRow>('leads', id, patch);

    // Append-only record of what happened, best effort: a journal failure must
    // never fail the contact that was really made.
    void recordActivity({
      kind: 'system',
      summary: `PF lead contacted: ${lead.fullName || id} (${parsed.data.channel})`,
      entity: 'lead',
      entityId: id,
      actor: name,
      channel: parsed.data.channel,
      source: 'admin/pf-leads',
      details: { pfLeadId: lead.pfLeadId ?? null, note: parsed.data.note?.trim() || null },
    });

    return NextResponse.json({
      ok: true,
      lead: {
        id,
        contactedAt: updated?.contactedAt ?? now,
        contactedByName: name,
        contactChannel: parsed.data.channel,
        contactNote: parsed.data.note?.trim() || '',
        status: updated?.status ?? lead.status ?? null,
      },
    });
  } catch (err) {
    logger.error('[admin/pf-leads] contact write failed', err instanceof Error ? err.message : String(err));
    return NextResponse.json(
      { error: 'Failed to record the contact', details: err instanceof Error ? err.message : 'Unknown error' },
      { status: 500 },
    );
  }
}

export async function DELETE(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const auth = await verifyAdminRequest(req);
  if (!auth.authenticated) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { id } = await ctx.params;
  if (!id) return NextResponse.json({ error: 'Lead id required' }, { status: 400 });

  try {
    const lead = await getRecord<LeadRow>('leads', id);
    if (!lead) return NextResponse.json({ error: 'Lead not found' }, { status: 404 });
    if (!isPfLead(lead)) {
      return NextResponse.json({ error: 'Not a Property Finder lead' }, { status: 400 });
    }

    const now = new Date().toISOString();
    const name = await callerName(auth.uid, auth.email);

    await updateRecord('leads', id, {
      contactedAt: null,
      contactedBy: null,
      contactedByName: null,
      contactChannel: null,
      contactNote: null,
      updatedAt: now,
      // Give back the status the contact had moved forward.
      ...((lead.status ?? '').trim().toLowerCase() === 'contacted' ? { status: 'new' } : {}),
    });

    void recordActivity({
      kind: 'system',
      summary: `PF lead contact record cleared: ${lead.fullName || id}`,
      entity: 'lead',
      entityId: id,
      actor: name,
      source: 'admin/pf-leads',
      details: { pfLeadId: lead.pfLeadId ?? null },
    });

    return NextResponse.json({ ok: true, lead: { id, contactedAt: null } });
  } catch (err) {
    logger.error('[admin/pf-leads] contact clear failed', err instanceof Error ? err.message : String(err));
    return NextResponse.json(
      { error: 'Failed to clear the contact record', details: err instanceof Error ? err.message : 'Unknown error' },
      { status: 500 },
    );
  }
}
