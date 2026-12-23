/**
 * /api/admin/queue/needs-media — «ناقص صور وتليفون».
 *
 * The queue a person can clear: rows that are in inventory but cannot publish
 * because they have no real photo or no contact. A sweep finding lands here,
 * not in a report, and not on the map.
 *
 * The filter is the publish gate's own two conditions, not a new rule: a row is
 * in this queue when `publish_status` is REVIEW_REQUIRED and it has no photo or
 * no phone. Nothing here publishes anything; clearing a row means adding the
 * photo or the contact, after which the normal gate decides.
 */
import { NextRequest, NextResponse } from 'next/server';
import { listRecords } from '@sierra-estates/db';
import { gateReasonCodes } from '@/lib/admin/gate-reasons';
import { verifyAdminRequest, unauthorizedResponse } from '@/lib/server/auth-guard';
import { logger } from '@/lib/logger';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Rows arrive with either casing depending on the read path; read both. */
type AnyRow = Record<string, unknown>;
const pick = (row: AnyRow, camel: string, snake: string): unknown => row[camel] ?? row[snake] ?? null;

interface QueueRow {
  id: string;
  code?: string | null;
  title?: string | null;
  compound?: string | null;
  propertyType?: string | null;
  dealType?: string | null;
  price?: number | string | null;
  areaSqm?: number | string | null;
  publishStatus?: string | null;
  sourceChannel?: string | null;
  img?: string | null;
  images?: string[] | null;
  ownerPhone?: string | null;
  brokerPhone?: string | null;
  createdAt?: string | null;
  /** The gate's own reason codes for this row, in the gate's order. */
  reasons: string[];
}

const hasPhoto = (row: AnyRow): boolean => {
  const images = pick(row, 'images', 'images');
  const list = Array.isArray(images) ? images.filter(Boolean) : [];
  return list.length > 0 || Boolean(pick(row, 'img', 'img'));
};
const hasContact = (row: AnyRow): boolean =>
  Boolean(
    String(pick(row, 'ownerPhone', 'owner_phone') ?? '').trim() ||
      String(pick(row, 'brokerPhone', 'broker_phone') ?? '').trim(),
  );

export async function GET(req: NextRequest) {
  const auth = await verifyAdminRequest(req);
  if (!auth.authenticated) return unauthorizedResponse();

  try {
    const rows = await listRecords<AnyRow>('listings', {
      where: [{ column: 'publishStatus', value: 'REVIEW_REQUIRED' }],
      limit: 400,
    });
    const queue = rows
      .filter((row) => !hasPhoto(row) || !hasContact(row))
      .map((row) => {
        const sourceChannel = String(pick(row, 'sourceChannel', 'source_channel') ?? '') || null;
        return {
          id: String(pick(row, 'id', 'id') ?? ''),
          code: (pick(row, 'code', 'code') as string | null) ?? null,
          title: (pick(row, 'title', 'title') as string | null) ?? null,
          compound: (pick(row, 'compound', 'compound') as string | null) ?? null,
          propertyType: (pick(row, 'propertyType', 'property_type') as string | null) ?? null,
          dealType: (pick(row, 'dealType', 'deal_type') as string | null) ?? null,
          price: Number(pick(row, 'price', 'price')) || 0,
          areaSqm: Number(pick(row, 'areaSqm', 'area_sqm')) || 0,
          missing: [!hasPhoto(row) ? 'photo' : null, !hasContact(row) ? 'phone' : null].filter(Boolean),
          // The queue's own rule is photo/phone, which is not the same question
          // the gate answered: a row can have a photo and still be held for
          // no_size. The gate's codes go on the row as it wrote them, and the
          // page translates them from lib/admin/gate-reasons.ts.
          reasons: gateReasonCodes(pick(row, 'publishGate', 'publish_gate')),
          sourceChannel,
          advertiser: sourceChannel === 'r16-owner-sweep' ? 'advertisement' : null,
          createdAt: (pick(row, 'createdAt', 'created_at') as string | null) ?? null,
        };
      });

    return NextResponse.json({
      count: queue.length,
      scanned: rows.length,
      rule: 'publish_status = REVIEW_REQUIRED and (no photo or no contact)',
      rows: queue,
    });
  } catch (error) {
    logger.error('[ADMIN_NEEDS_MEDIA_QUEUE]', error);
    return NextResponse.json({ error: 'Failed to load the queue.' }, { status: 500 });
  }
}
