/**
 * /api/admin/whatsapp/dispatch — the admin door to the outbound dispatcher.
 *
 * POST body: { action, ... }
 *   preview_unit     { unitCode, clientPhone, clientName?, line? }
 *   preview_campaign { source: 'crm'|'sheet', month?, status?, spreadsheetId?, sheetRange?, line? }
 *   confirm          { jobId }          ← the only action that sends
 *   status           { jobId }
 *   stop             { jobId }
 *
 * Admin-only: an authenticated /admin session, or a sender number listed in
 * ADMIN_WHATSAPP_NUMBERS. Everything else is refused before the body is read.
 * The line comes from DISPATCH_WHATSAPP_LINE (default line-3) and a line-2
 * request throws — Leila's inbound sales line is never a dispatch line.
 */

import { NextRequest, NextResponse } from 'next/server';
import { verifyAdminRequest } from '@/lib/server/auth-guard';
import { sendViaOpenwaGateway } from '@/lib/server/twilio-client';
import { logger } from '@/lib/logger';
import { authorizeDispatcherCaller } from '@/lib/whatsapp/dispatch/authorize';
import { InMemoryDispatchJobStore } from '@/lib/whatsapp/dispatch/job-store';
import { ForbiddenDispatchLineError } from '@/lib/whatsapp/dispatch/line-guard';
import { OwnerPrivacyLeakError } from '@/lib/whatsapp/dispatch/privacy-firewall';
import { PhotoGateError } from '@/lib/whatsapp/dispatch/photo-gate';
import { loadCrmCampaign, loadSheetRange } from '@/lib/whatsapp/dispatch/sources';
import { DispatchJobError, WhatsappDispatcher } from '@/lib/whatsapp/dispatch/service';
import type { DispatchSender } from '@/lib/whatsapp/dispatch/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** One process-wide job store: a preview and its confirm land on the same process. */
const jobStore = new InMemoryDispatchJobStore();

/** The gateway sender. Line is fixed per job; the guard already refused line-2. */
const sendViaGateway: DispatchSender = async (line, phone, text) => {
  const result = await sendViaOpenwaGateway(phone, text, [line]);
  return { ok: result.ok, messageId: result.sid, error: result.error };
};

function makeDispatcher() {
  return new WhatsappDispatcher({
    store: jobStore,
    send: sendViaGateway,
    loadUnit: async (unitCode) => {
      const rows = await loadCrmCampaign({
        filter: { source: 'crm' },
        table: 'units',
      }).catch(() => []);
      const match = rows.find((row) => row.unit.unitCode === unitCode);
      return match?.unit ?? null;
    },
    loadCampaign: async (filter) => {
      if (filter.source === 'sheet') {
        if (!filter.spreadsheetId || !filter.sheetRange) {
          throw new DispatchJobError('invalid_request', 'spreadsheetId and sheetRange are required for a sheet batch');
        }
        return loadSheetRange({ spreadsheetId: filter.spreadsheetId, range: filter.sheetRange });
      }
      return loadCrmCampaign({ filter });
    },
  });
}

function fail(error: unknown) {
  if (error instanceof ForbiddenDispatchLineError) {
    return NextResponse.json({ ok: false, error: 'forbidden_line', message: error.message }, { status: 400 });
  }
  if (error instanceof OwnerPrivacyLeakError) {
    return NextResponse.json({ ok: false, error: 'owner_privacy_leak', message: error.message }, { status: 422 });
  }
  if (error instanceof PhotoGateError) {
    return NextResponse.json({ ok: false, error: 'photo_gate', message: error.message }, { status: 422 });
  }
  if (error instanceof DispatchJobError) {
    const status =
      error.code === 'unknown_job'
        ? 404
        : error.code === 'expired_job' || error.code === 'expired_preview'
          ? 410
          : 400;
    return NextResponse.json({ ok: false, error: error.code, message: error.message }, { status });
  }
  const message = error instanceof Error ? error.message : 'dispatch failed';
  logger.error('[WHATSAPP_DISPATCH]', message);
  return NextResponse.json({ ok: false, error: 'dispatch_failed', message }, { status: 500 });
}

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({} as Record<string, unknown>));
  const senderNumber = typeof body.senderNumber === 'string' ? body.senderNumber : null;

  const auth = await authorizeDispatcherCaller({
    senderNumber,
    verifyAdminSession: async () => {
      const session = await verifyAdminRequest(req);
      return { authenticated: session.authenticated, email: session.email, uid: session.uid };
    },
  });
  if (!auth.ok) {
    return NextResponse.json({ ok: false, error: auth.error }, { status: auth.status });
  }

  const dispatcher = makeDispatcher();
  const action = String(body.action ?? '').trim();

  try {
    switch (action) {
      case 'preview_unit': {
        const preview = await dispatcher.previewSingleUnit({
          unitCode: String(body.unitCode ?? '').trim(),
          client: {
            phone: String(body.clientPhone ?? '').trim(),
            name: typeof body.clientName === 'string' ? body.clientName : null,
          },
          line: typeof body.line === 'string' ? body.line : null,
          requestedBy: auth.context.identity,
        });
        return NextResponse.json({ ok: true, action, preview, sent: 0 });
      }
      case 'preview_campaign': {
        const preview = await dispatcher.previewCampaign({
          filter: {
            source: body.source === 'sheet' ? 'sheet' : 'crm',
            month: typeof body.month === 'string' ? body.month : null,
            status: typeof body.status === 'string' ? body.status : null,
            spreadsheetId: typeof body.spreadsheetId === 'string' ? body.spreadsheetId : null,
            sheetRange: typeof body.sheetRange === 'string' ? body.sheetRange : null,
          },
          line: typeof body.line === 'string' ? body.line : null,
          requestedBy: auth.context.identity,
          clientPhones: Array.isArray(body.clientPhones)
            ? (body.clientPhones as unknown[]).map((phone) => String(phone ?? ''))
            : typeof body.clientPhones === 'string'
              ? body.clientPhones.split(/[\s,;]+/)
              : undefined,
        });
        return NextResponse.json({ ok: true, action, preview, sent: 0 });
      }
      case 'confirm': {
        const status = await dispatcher.confirm({
          jobId: String(body.jobId ?? '').trim(),
          confirmedBy: auth.context.identity,
        });
        return NextResponse.json({ ok: true, action, status });
      }
      case 'status': {
        const status = await dispatcher.status(String(body.jobId ?? '').trim());
        return NextResponse.json({ ok: true, action, status });
      }
      case 'stop': {
        const status = await dispatcher.stop(String(body.jobId ?? '').trim());
        return NextResponse.json({ ok: true, action, status });
      }
      default:
        return NextResponse.json({ ok: false, error: 'unknown_action' }, { status: 400 });
    }
  } catch (error) {
    return fail(error);
  }
}
