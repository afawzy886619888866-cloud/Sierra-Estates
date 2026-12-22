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
import { verifyAdminRequest, unauthorizedResponse } from '@/lib/server/auth-guard';
import { logger } from '@/lib/logger';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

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
}

const hasPhoto = (row: QueueRow): boolean => {
  const list = Array.isArray(row.images) ? row.images.filter(Boolean) : [];
  return list.length > 0 || Boolean(row.img);
};
const hasContact = (row: QueueRow): boolean =>
  Boolean(String(row.ownerPhone ?? '').trim() || String(row.brokerPhone ?? '').trim());

export async function GET(req: NextRequest) {
  const auth = await verifyAdminRequest(req);
  if (!auth.authenticated) return unauthorizedResponse();

  try {
    const rows = await listRecords<QueueRow>('listings', {
      where: [{ column: 'publishStatus', value: 'REVIEW_REQUIRED' }],
      limit: 400,
    });
    const queue = rows
      .filter((row) => !hasPhoto(row) || !hasContact(row))
      .map((row) => ({
        id: row.id,
        code: row.code ?? null,
        title: row.title ?? null,
        compound: row.compound ?? null,
        propertyType: row.propertyType ?? null,
        dealType: row.dealType ?? null,
        price: Number(row.price) || 0,
        areaSqm: Number(row.areaSqm) || 0,
        missing: [!hasPhoto(row) ? 'photo' : null, !hasContact(row) ? 'phone' : null].filter(Boolean),
        sourceChannel: row.sourceChannel ?? null,
        advertiser: row.sourceChannel === 'r16-owner-sweep' ? 'advertisement' : null,
        createdAt: row.createdAt ?? null,
      }));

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
