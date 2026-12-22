import { NextRequest, NextResponse } from 'next/server';
import { safeEqual } from '@/lib/auth';
import { insertRecord, updateRecord } from '@sierra-estates/db';
import { isOptOutText } from '@/lib/whatsapp/opt-out';
import {
  MigrationMissingError,
  TABLES,
  findPlan,
  readDay,
  readSendable,
} from '@/lib/server/client-followup/build';
import { FOLLOWUP_RULES, dayKey } from '@/lib/server/client-followup/plan';
import { logger } from '@/lib/logger';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * HERMES CLIENT FOLLOW-UP — the one door the daily job on his machine uses.
 *
 * Owner order 2026-12-20 (Telegram anchor 197036565): the follow-up runs on
 * Hermes, not inside this repo, so Hermes needs exactly two things from here —
 * a read of what to send, and a way to write back what happened.
 *
 *   GET  ?mode=preview   what today's plan is, whether or not it is approved
 *                        (sendable:false — for a dry run and for the admin)
 *   GET  ?mode=send      ONLY approved, unsent messages, in scheduled order,
 *                        capped at the batch size. This is the send list.
 *   POST { action }      sent | reply | skipped | failed | needs_human
 *
 * AUTH: `Authorization: Bearer $HERMES_FOLLOWUP_TOKEN` (or `x-hermes-token`).
 * With the token unset the route refuses everything with 503 — fail closed,
 * never open.
 *
 * WHAT IT REFUSES, ON PURPOSE
 *   - a send whose fingerprint does not match the approved words (409);
 *   - a send for a plan a person has not approved (409);
 *   - a second 'sent' event for the same plan (idempotent, 200 with the first);
 *   - any write at all when the schema migration is not applied (503).
 */
const ACTIONS = ['sent', 'reply', 'skipped', 'failed', 'needs_human'] as const;
type Action = (typeof ACTIONS)[number];

function authorised(req: NextRequest): { ok: true } | { ok: false; response: NextResponse } {
  const expected = String(process.env.HERMES_FOLLOWUP_TOKEN ?? '').trim();
  if (!expected) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: 'not_configured', detail: 'HERMES_FOLLOWUP_TOKEN is not set on the server; nothing is served.' },
        { status: 503 },
      ),
    };
  }
  const header = req.headers.get('authorization') ?? '';
  const bearer = header.toLowerCase().startsWith('bearer ') ? header.slice(7).trim() : '';
  const supplied = bearer || String(req.headers.get('x-hermes-token') ?? '').trim();
  if (!supplied || !safeEqual(supplied, expected)) {
    return { ok: false, response: NextResponse.json({ error: 'unauthorized' }, { status: 401 }) };
  }
  return { ok: true };
}

const mask = (phone: string) => `…${String(phone).slice(-4)}`;

export async function GET(req: NextRequest) {
  const auth = authorised(req);
  if (!auth.ok) return auth.response;

  const mode = (req.nextUrl.searchParams.get('mode') ?? 'preview').toLowerCase();
  try {
    if (mode === 'send') {
      const messages = await readSendable(FOLLOWUP_RULES.batchSize);
      return NextResponse.json({
        agent: FOLLOWUP_RULES.agent,
        generated_at: new Date().toISOString(),
        mode: 'send',
        sendable: true,
        rules: FOLLOWUP_RULES,
        send_rules: {
          batch_size: FOLLOWUP_RULES.batchSize,
          gap_minutes: [FOLLOWUP_RULES.gapMinutesMin, FOLLOWUP_RULES.gapMinutesMax],
          window: `${FOLLOWUP_RULES.windowStartHour}:00–${FOLLOWUP_RULES.windowEndHour}:00 ${FOLLOWUP_RULES.timezone}`,
          one_per_client_per_week: true,
          on_fingerprint_mismatch: 'stop_this_message_and_report',
          on_gateway_down: 'stop_the_whole_run_and_report',
        },
        messages: messages.map((message) => ({
          plan_id: message.planId,
          client_ref: message.clientRef,
          client_name: message.clientName,
          phone: message.phone,
          language: message.language,
          unit: message.unitCode
            ? { code: message.unitCode, url: message.unitUrl, photo: message.unitPhoto, price_text: message.unitPriceText }
            : null,
          body: message.body,
          fingerprint: message.fingerprint,
          scheduled_for: message.scheduledFor,
        })),
      });
    }

    const day = dayKey(new Date());
    const [plans, sendable] = await Promise.all([readDay(day), readSendable(50)]);
    return NextResponse.json({
      agent: FOLLOWUP_RULES.agent,
      generated_at: new Date().toISOString(),
      mode: 'preview',
      sendable: false,
      day,
      rules: FOLLOWUP_RULES,
      counts: {
        planned_today: plans.length,
        approved: plans.filter((p) => p.status === 'approved').length,
        sent: plans.filter((p) => p.status === 'sent').length,
        rejected: plans.filter((p) => p.status === 'rejected').length,
        approved_waiting: sendable.length,
      },
      messages: plans.map((message) => ({
        plan_id: message.planId,
        client_ref: message.clientRef,
        client_name: message.clientName,
        phone: mask(message.phone),
        language: message.language,
        unit: message.unitCode
          ? { code: message.unitCode, url: message.unitUrl, photo: message.unitPhoto, price_text: message.unitPriceText }
          : null,
        body: message.body,
        fingerprint: message.fingerprint,
        scheduled_for: message.scheduledFor,
        status: message.status,
      })),
    });
  } catch (error) {
    if (error instanceof MigrationMissingError) {
      logger.error(`[hermes/client-followup] ${error.message}`);
      return NextResponse.json({ error: 'migration_not_applied', detail: error.message }, { status: 503 });
    }
    const message = error instanceof Error ? error.message : String(error);
    logger.error(`[hermes/client-followup] GET ${message}`);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const auth = authorised(req);
  if (!auth.ok) return auth.response;

  let payload: Record<string, unknown>;
  try {
    payload = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: 'invalid_json' }, { status: 400 });
  }

  const action = String(payload.action ?? '') as Action;
  const planId = String(payload.plan_id ?? '').trim();
  if (!ACTIONS.includes(action)) {
    return NextResponse.json({ error: 'unknown_action', allowed: ACTIONS }, { status: 400 });
  }
  if (!planId) return NextResponse.json({ error: 'plan_id_required' }, { status: 400 });

  try {
    const plan = await findPlan(planId);
    if (!plan) return NextResponse.json({ error: 'plan_not_found' }, { status: 404 });

    const status = String(plan.status ?? '');
    const approvedBy = plan.approvedBy ?? plan.approved_by ?? null;
    const phone = String(plan.phoneNormalized ?? plan.phone_normalized ?? '');
    const clientRef = String(plan.clientRef ?? plan.client_ref ?? '');
    const now = new Date().toISOString();

    if (action === 'sent') {
      if (!approvedBy) {
        return NextResponse.json(
          { error: 'not_approved', detail: 'A person has not approved this message; it was not sent.' },
          { status: 409 },
        );
      }
      if (status === 'sent') {
        return NextResponse.json({ ok: true, plan_id: planId, status: 'sent', idempotent: true });
      }
      const supplied = String(payload.fingerprint ?? '');
      const stored = String(plan.bodyFingerprint ?? plan.body_fingerprint ?? '');
      if (!supplied || !stored || !safeEqual(supplied, stored)) {
        return NextResponse.json(
          {
            error: 'fingerprint_mismatch',
            detail: 'The words changed after approval. Do not send this message; report it instead.',
          },
          { status: 409 },
        );
      }
      await updateRecord(TABLES.plans, planId, {
        status: 'sent',
        sentAt: String(payload.sent_at ?? now),
        sendChannel: String(payload.channel ?? 'whatsapp'),
        sendMessageId: payload.message_id ? String(payload.message_id) : null,
        updatedAt: now,
      });
      await insertRecord(TABLES.events, {
        planId,
        clientRef,
        phoneNormalized: phone,
        kind: 'sent',
        actor: 'hermes',
        eventKey: `sent:${planId}`,
        payload: { sent_at: payload.sent_at ?? now, channel: payload.channel ?? 'whatsapp', message_id: payload.message_id ?? null },
      });
      return NextResponse.json({ ok: true, plan_id: planId, status: 'sent' });
    }

    if (action === 'reply') {
      const body = String(payload.body ?? '').slice(0, 4000);
      const optOut = isOptOutText(body);
      await updateRecord(TABLES.plans, planId, {
        replyAt: String(payload.received_at ?? now),
        replyBody: body,
        needsHuman: true,
        needsHumanReason: optOut ? 'opt_out_text' : 'reply',
        updatedAt: now,
      });
      await insertRecord(TABLES.events, {
        planId,
        clientRef,
        phoneNormalized: phone,
        kind: 'reply',
        actor: 'hermes',
        eventKey: `reply:${planId}:${String(payload.received_at ?? now)}`,
        payload: { body, opt_out: optOut },
      });
      return NextResponse.json({
        ok: true,
        plan_id: planId,
        needs_human: true,
        opt_out: optOut,
        next: optOut ? 'stop_all_messages_to_this_client' : 'a_person_replies',
      });
    }

    if (action === 'needs_human') {
      const note = String(payload.note ?? '').slice(0, 2000);
      await updateRecord(TABLES.plans, planId, {
        needsHuman: true,
        needsHumanReason: note || 'flagged_by_hermes',
        updatedAt: now,
      });
      await insertRecord(TABLES.events, {
        planId,
        clientRef,
        phoneNormalized: phone,
        kind: 'needs_human',
        actor: 'hermes',
        eventKey: `needs_human:${planId}:${now}`,
        payload: { note },
      });
      return NextResponse.json({ ok: true, plan_id: planId, needs_human: true });
    }

    // skipped | failed
    const reason = String(payload.reason ?? payload.error ?? '').slice(0, 1000);
    await updateRecord(TABLES.plans, planId, {
      status: action === 'failed' ? 'failed' : 'skipped',
      needsHuman: action === 'failed',
      needsHumanReason: action === 'failed' ? reason || 'send_failed' : null,
      updatedAt: now,
    });
    await insertRecord(TABLES.events, {
      planId,
      clientRef,
      phoneNormalized: phone,
      kind: action,
      actor: 'hermes',
      eventKey: `${action}:${planId}`,
      payload: { reason },
    });
    return NextResponse.json({ ok: true, plan_id: planId, status: action === 'failed' ? 'failed' : 'skipped' });
  } catch (error) {
    if (error instanceof MigrationMissingError) {
      logger.error(`[hermes/client-followup] ${error.message}`);
      return NextResponse.json({ error: 'migration_not_applied', detail: error.message }, { status: 503 });
    }
    const message = error instanceof Error ? error.message : String(error);
    logger.error(`[hermes/client-followup] POST ${message}`);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
