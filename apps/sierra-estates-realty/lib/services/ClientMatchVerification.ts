/**
 * ClientMatchVerification — the Phase-3 owner-verification loop.
 *
 * Unconfirmed note 2026-12-04 — a sentence recorded here in his name and in
 * quotation marks, with no message behind it: on 2026-12-22 he was asked for it
 * and there is none. Treat the quotation as that person's claim, not his words;
 * the loop below stands on its own merits. Migration 062 adds
 * `client_matches.verify_status` / `verify_session_id` / `verified_at`; this
 * module owns their lifecycle:
 *
 *   dispatchOwnerVerificationForPendingMatches()
 *     Bounded batch (default 25/run — rate limiting on TOP of the WhatsApp
 *     drain's own per-number caps + Cairo operating window). For every
 *     pending client_matches row whose listing has an owner phone on file it
 *     creates ONE BatchAvailabilitySession per client request (light
 *     AvailabilitySessionStore — no Gemini/snapshot imports, preserving the
 *     2026-11-20 cron cold-start doctrine), enqueues the owner inquiry
 *     through the whatsapp_queue (purpose 'owner-negotiation' — B2B, stays
 *     unwrapped per the disclaimer policy), and flips the row to
 *     'inquiry_sent'. Rows with no contact on file flip to 'no_contact'
 *     (§21: never text a fabricated number).
 *
 *   syncMatchVerificationFromSessions()
 *     After the SLA sweep, settles rows from their session units: owner
 *     confirmed → 'available' (+verified_at), owner said sold/rented or the
 *     1-hour SLA elapsed → 'unavailable'. Owner replies arrive on the
 *     EXISTING path (WhatsApp webhook → AvailabilityVerificationService
 *     .handleOwnerReply, 9-digit suffix match) which already notifies the
 *     client and syncs the listings table — zero new reply plumbing.
 *
 *   buildOwnerInquiryMessage()
 *     The owner-inquiry Arabic template, extracted byte-for-byte from
 *     AvailabilityVerificationService.createBatchRequest so both senders
 *     emit identical copy (pinned by client-match-verification.test.ts).
 */
import { logger } from '@/lib/logger';
import {
  getSessions,
  saveSessions,
  type BatchAvailabilitySession,
  type VerificationUnitItem,
} from './AvailabilitySessionStore';

export const VERIFY_STATUS_VALUES = [
  'pending',
  'inquiry_sent',
  'available',
  'unavailable',
  'no_contact',
] as const;
export type VerifyStatus = (typeof VERIFY_STATUS_VALUES)[number];

/** Mirrors AvailabilityVerificationService.SLA_TIMEOUT_MS (1 hour). */
export const VERIFY_SLA_MS = 60 * 60 * 1000;

/** Bounded dispatch batch — the WhatsApp drain applies its own caps on top. */
export const MAX_DISPATCH_PER_RUN = 25;

// ── owner inquiry template (shared, byte-identical) ────────────────────────

export interface OwnerInquiryParams {
  contactName: string;
  unitCode: string;
  compound: string;
  propertyType: string;
  operation: string;
  priceLabel: string;
}

/**
 * The exact owner-inquiry message (verbatim extraction from
 * AvailabilityVerificationService.createBatchRequest — do not reword: the
 * listing-net engine test and the approved-copy doctrine pin this text).
 */
export function buildOwnerInquiryMessage(params: OwnerInquiryParams): string {
  const { contactName, unitCode, compound, propertyType, operation, priceLabel } = params;
  const compoundPhrase = compound ? `في كمبوند *${compound}* ` : '';
  const typePhrase = propertyType ? `${propertyType} ` : '';
  return (
    `مرحباً ${contactName}،\n` +
    `مع حضرتك مستشار العمليات من سييرا العقارية (Sierra Estates).\n\n` +
    `نستفسر بخصوص الوحدة كود: *${unitCode}* ${compoundPhrase}(${typePhrase}معروضة لـ ${operation === 'rent' ? 'الإيجار' : 'البيع'} بسعر ${priceLabel}).\n\n` +
    `🎯 لدينا عميل مباشر يرغب في الحجز والمعاينة.\n` +
    `برجاء التكرم بالتأكيد:\n` +
    `1. هل الوحدة ما زالت متاحة حالياً؟\n` +
    `2. برجاء إرسال أحدث صور وفيديو للوحدة إن وجد.\n\n` +
    `⏱️ نرجو الرد خلال ساعة لتأكيد الحجز للعميل.\nشكراً لتعاونكم المثمر.`
  );
}

/** `+20 100 123 4567` / `00201001234567` → last-9-digits key (reply-matching convention). */
function phoneSuffix9(phone: string): string {
  return (phone || '').replace(/[^0-9]/g, '').slice(-9);
}

function priceToLabel(price: number | null | undefined): string {
  return price && Number(price) > 0
    ? `${Number(price).toLocaleString()} EGP`
    : 'Price on request';
}

// ── dispatch (client-matches cron) ─────────────────────────────────────────

interface PendingMatchRow {
  id: string;
  request_key: string | null;
  client_key: string;
  listing_id: string;
  created_at: string;
  listings: {
    id: string;
    code?: string | null;
    unit_code?: string | null;
    ref_id?: string | null;
    title?: string | null;
    compound?: string | null;
    property_type?: string | null;
    deal_type?: string | null;
    price?: number | null;
    img?: string | null;
    owner_type?: string | null;
    owner_name?: string | null;
    owner_phone?: string | null;
  } | null;
}

export interface DispatchSummary {
  considered: number;
  inquirySent: number;
  noContact: number;
  skippedActiveInquiry: number;
  sessionsCreated: number;
  errors: number;
}

export async function dispatchOwnerVerificationForPendingMatches(
  limit = MAX_DISPATCH_PER_RUN,
): Promise<DispatchSummary> {
  const summary: DispatchSummary = {
    considered: 0,
    inquirySent: 0,
    noContact: 0,
    skippedActiveInquiry: 0,
    sessionsCreated: 0,
    errors: 0,
  };

  // Lazy import keeps the cron cold start light (2026-11-20 doctrine).
  const { getSupabaseAdmin } = await import('@sierra-estates/db');
  const { enqueueWhatsAppJob } = await import('@/lib/server/whatsapp-queue');
  const admin = getSupabaseAdmin();

  const { data, error } = await admin
    .from('client_matches')
    .select(
      'id,request_key,client_key,listing_id,created_at,' +
        'listings(id,code,unit_code,ref_id,title,compound,property_type,deal_type,price,img,owner_type,owner_name,owner_phone)',
    )
    .eq('verify_status', 'pending')
    .order('created_at', { ascending: true })
    .limit(Math.max(1, Math.min(limit, MAX_DISPATCH_PER_RUN)));
  if (error || !Array.isArray(data)) {
    logger.warn(`[CLIENT_MATCH_VERIFY] pending read failed: ${error?.message ?? 'no data'}`);
    return summary;
  }
  const rows = data as unknown as PendingMatchRow[];
  summary.considered = rows.length;
  if (rows.length === 0) return summary;

  const sessions = await getSessions();
  const now = Date.now();
  const expiresAt = now + VERIFY_SLA_MS;

  // Active-inquiry index: (owner-suffix9, unit-code) → existing session unit,
  // so a re-queued unit never double-pings its owner inside the SLA window.
  const activeInquiries = new Map<string, { sessionId: string; unit: VerificationUnitItem }>();
  for (const [sessionId, session] of Object.entries(sessions)) {
    if (session.status !== 'active') continue;
    for (const unit of session.units) {
      if (unit.status !== 'inquiry_sent') continue;
      const key = `${phoneSuffix9(unit.contactPhone)}|${unit.unitCode}`;
      if (!activeInquiries.has(key)) activeInquiries.set(key, { sessionId, unit });
    }
  }

  // One session per (request_key|client_key) group keeps the admin's daily
  // review per-client, mirroring createBatchRequest's session shape.
  const newSessionsByGroup = new Map<string, BatchAvailabilitySession>();

  for (const row of rows) {
    const listing = row.listings;
    if (!listing) {
      summary.errors += 1;
      continue;
    }
    const ownerPhone = (listing.owner_phone || '').trim();
    const unitCode = listing.code || listing.unit_code || listing.ref_id || listing.id;

    // §21 no-fabrication: without a real contact the inquiry is NOT sent.
    if (!ownerPhone) {
      try {
        await admin
          .from('client_matches')
          .update({ verify_status: 'no_contact' })
          .eq('id', row.id);
        summary.noContact += 1;
      } catch (err) {
        logger.warn(`[CLIENT_MATCH_VERIFY] no_contact flip failed ${row.id}: ${(err as Error).message}`);
        summary.errors += 1;
      }
      continue;
    }

    const activeKey = `${phoneSuffix9(ownerPhone)}|${unitCode}`;
    const existing = activeInquiries.get(activeKey);
    if (existing) {
      // Owner already has a live inquiry for this unit — link, don't re-ping.
      try {
        await admin
          .from('client_matches')
          .update({ verify_status: 'inquiry_sent', verify_session_id: existing.sessionId })
          .eq('id', row.id);
        summary.skippedActiveInquiry += 1;
      } catch (err) {
        logger.warn(`[CLIENT_MATCH_VERIFY] link flip failed ${row.id}: ${(err as Error).message}`);
        summary.errors += 1;
      }
      continue;
    }

    const groupKey = `${row.request_key || 'req'}|${row.client_key}`;
    let session = newSessionsByGroup.get(groupKey);
    if (!session) {
      session = {
        id: `match-verify-${now}-${Math.random().toString(16).slice(2, 10)}`,
        clientName: 'Client',
        clientPhone: row.client_key.startsWith('+') ? row.client_key : '',
        notes: 'Daily client-matches owner verification (migration 062)',
        createdAt: now,
        expiresAt,
        status: 'active',
        units: [],
        viewingProposed: false,
        viewingScheduled: false,
      };
      newSessionsByGroup.set(groupKey, session);
      summary.sessionsCreated += 1;
    }

    const unit: VerificationUnitItem = {
      unitId: listing.id,
      unitCode,
      compound: listing.compound || '',
      propertyType: listing.property_type || '',
      operation: (listing.deal_type || 'sale').toLowerCase(),
      priceLabel: priceToLabel(listing.price),
      price: Number(listing.price) || 0,
      contactPhone: ownerPhone,
      contactName: listing.owner_name || 'Property Representative',
      ownerType: (listing.owner_type || '').toLowerCase().includes('owner') ? 'owner' : 'unknown',
      status: 'inquiry_sent',
      sentAt: now,
      expiresAt,
      photoUrls: listing.img ? [listing.img] : [],
    };
    session.units.push(unit);
    activeInquiries.set(activeKey, { sessionId: session.id, unit });

    try {
      await enqueueWhatsAppJob({
        purpose: 'owner-negotiation',
        toPhone: ownerPhone,
        toName: unit.contactName,
        body: buildOwnerInquiryMessage({
          contactName: unit.contactName,
          unitCode: unit.unitCode,
          compound: unit.compound,
          propertyType: unit.propertyType,
          operation: unit.operation,
          priceLabel: unit.priceLabel,
        }),
        unitId: listing.id,
        metadata: { matchId: row.id, sessionId: session.id, flow: 'client-match-verification' },
      });
      await admin
        .from('client_matches')
        .update({ verify_status: 'inquiry_sent', verify_session_id: session.id })
        .eq('id', row.id);
      summary.inquirySent += 1;
    } catch (err) {
      logger.warn(`[CLIENT_MATCH_VERIFY] dispatch failed ${row.id}: ${(err as Error).message}`);
      summary.errors += 1;
    }
  }

  if (newSessionsByGroup.size > 0) {
    for (const session of newSessionsByGroup.values()) {
      sessions[session.id] = session;
    }
    await saveSessions(sessions);
  }
  return summary;
}

// ── settle (check-availability-sla cron, after the sweep) ──────────────────

export interface SyncSummary {
  rowsSettled: number;
  available: number;
  unavailable: number;
  errors: number;
}

/** Session unit status → client_matches.verify_status (null = not settled). */
export function unitStatusToVerifyStatus(unitStatus: string): VerifyStatus | null {
  if (unitStatus === 'available') return 'available';
  if (unitStatus === 'unavailable' || unitStatus === 'expired') return 'unavailable';
  if (unitStatus === 'no_contact_on_file') return 'no_contact';
  return null; // inquiry_sent → still awaiting the owner
}

export async function syncMatchVerificationFromSessions(): Promise<SyncSummary> {
  const summary: SyncSummary = { rowsSettled: 0, available: 0, unavailable: 0, errors: 0 };
  const { getSupabaseAdmin } = await import('@sierra-estates/db');
  const admin = getSupabaseAdmin();

  const sessions = await getSessions();
  const sessionIds = Object.keys(sessions).filter((id) => sessions[id]?.units?.length);
  if (sessionIds.length === 0) return summary;

  // Rows still awaiting settlement, newest first, bounded.
  const { data, error } = await admin
    .from('client_matches')
    .select('id,listing_id,verify_session_id,verify_status')
    .eq('verify_status', 'inquiry_sent')
    .order('created_at', { ascending: false })
    .limit(400);
  if (error || !Array.isArray(data)) {
    logger.warn(`[CLIENT_MATCH_VERIFY] settle read failed: ${error?.message ?? 'no data'}`);
    return summary;
  }

  for (const row of data as { id: string; listing_id: string; verify_session_id: string | null }[]) {
    const session = row.verify_session_id ? sessions[row.verify_session_id] : undefined;
    if (!session) continue;
    const unit = session.units.find((u) => u.unitId === row.listing_id);
    if (!unit) continue;
    const verifyStatus = unitStatusToVerifyStatus(unit.status);
    if (!verifyStatus) continue;
    try {
      await admin
        .from('client_matches')
        .update({
          verify_status: verifyStatus,
          verified_at: unit.replyReceivedAt ? new Date(unit.replyReceivedAt).toISOString() : new Date().toISOString(),
        })
        .eq('id', row.id);
      summary.rowsSettled += 1;
      if (verifyStatus === 'available') summary.available += 1;
      if (verifyStatus === 'unavailable') summary.unavailable += 1;
    } catch (err) {
      logger.warn(`[CLIENT_MATCH_VERIFY] settle flip failed ${row.id}: ${(err as Error).message}`);
      summary.errors += 1;
    }
  }
  return summary;
}
