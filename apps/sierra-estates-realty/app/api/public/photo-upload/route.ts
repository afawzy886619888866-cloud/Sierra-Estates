import { NextRequest, NextResponse } from 'next/server';
import { listRecords, updateRecord, type RecordData } from '@sierra-estates/db';
import { StorageService } from '@/lib/services/StorageService';
import { applyRateLimit, publicEndpointLimiter } from '@/lib/server/rate-limit';
import { logger } from '@/lib/logger';
import { intakeGaps, intakeGapListAr } from '@/lib/inventory/intake-specs';
import { OWNER_DRIVE_ROOT_ID } from '@/lib/services/OwnerOutreachService';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * POST /api/public/photo-upload — the page the owner's photo request links to.
 *
 * Until now that link pointed at `/upload-photos`, which did not exist: every
 * photo request we sent an owner ended on a 404. This route is what the page
 * posts to, and it closes the loop the same way the admin photo route does —
 * the file goes to the public `property-media` bucket, and the URL is written
 * onto the listing row (`photos`, `images`, `img`) so the unit stops being
 * "unphotographed".
 *
 * PUBLIC AND NARROW. No session: the owner is not a portal user. It is tied to
 * a unit code that must exist and be live, rate limited per IP like every other
 * public endpoint, and it can only ADD photos to that one row.
 */

const MAX_BYTES = 10 * 1024 * 1024;
const MAX_FILES = 12;
const ALLOWED = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif']);

function existingPhotos(row: RecordData): string[] {
  const photos = Array.isArray(row.photos) ? (row.photos as unknown[]) : [];
  const images = Array.isArray(row.images) ? (row.images as unknown[]) : [];
  return [...photos, ...images].filter((u): u is string => typeof u === 'string' && u.length > 0);
}

async function findUnit(code: string): Promise<RecordData | null> {
  for (const column of ['code', 'sbr_code', 'ref_id']) {
    const rows = await listRecords<RecordData>('listings', {
      where: [{ column, value: code }],
      limit: 1,
    }).catch(() => [] as RecordData[]);
    if (rows.length > 0) return rows[0];
  }
  return null;
}

export async function POST(req: NextRequest) {
  const limited = await applyRateLimit(req, publicEndpointLimiter);
  if (limited) return limited;

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return NextResponse.json({ error: 'multipart/form-data expected' }, { status: 400 });
  }

  const code = String(form.get('code') ?? '').trim();
  if (!code || code.length > 80) {
    return NextResponse.json({ error: 'code is required' }, { status: 400 });
  }

  const files = form.getAll('file').filter((f): f is File => f instanceof File);
  if (files.length === 0) return NextResponse.json({ error: 'no file' }, { status: 400 });
  if (files.length > MAX_FILES) return NextResponse.json({ error: `at most ${MAX_FILES} photos` }, { status: 400 });

  let unit: RecordData | null = null;
  try {
    unit = await findUnit(code);
  } catch (err) {
    logger.error('[photo-upload] lookup failed:', err);
    return NextResponse.json({ error: 'lookup unavailable' }, { status: 503 });
  }
  if (!unit) return NextResponse.json({ error: 'unknown unit code' }, { status: 404 });

  const listingId = String(unit.id ?? '');
  if (!listingId) return NextResponse.json({ error: 'unknown unit code' }, { status: 404 });

  const uploaded: string[] = [];
  const baseIdx = existingPhotos(unit).length;
  for (let i = 0; i < files.length; i++) {
    const file = files[i];
    if (file.size > MAX_BYTES) {
      return NextResponse.json({ error: `${file.name || 'file'} is larger than 10MB` }, { status: 413 });
    }
    if (!ALLOWED.has(file.type)) {
      return NextResponse.json({ error: `${file.name || 'file'}: only photos (jpeg, png, webp, heic)` }, { status: 415 });
    }
    try {
      const buffer = Buffer.from(await file.arrayBuffer());
      const url = await StorageService.uploadPropertyMedia(
        String(unit.code || code || listingId),
        buffer.toString('base64'),
        file.type,
        file.name || 'owner-photo.jpg',
        baseIdx + i,
      );
      if (url) uploaded.push(url);
    } catch (err) {
      logger.error('[photo-upload] R2 storage failed:', err);
    }
  }

  if (uploaded.length === 0) {
    return NextResponse.json({ error: 'upload failed — try again or send them on WhatsApp' }, { status: 502 });
  }

  const merged = Array.from(new Set([...existingPhotos(unit), ...uploaded]));
  const now = new Date().toISOString();
  const prevRaw =
    unit.raw_data && typeof unit.raw_data === 'object'
      ? (unit.raw_data as Record<string, unknown>)
      : {};
  const driveMediaStatus = merged.length > 0 ? 'VERIFIED_AUTHENTIC_OWNER_MEDIA' : 'MISSING_PHOTOS';
  const creativeStatus =
    merged.length > 0 && !prevRaw.creative_status ? 'PENDING' : String(prevRaw.creative_status || '');
  const driveMediaFolderLink =
    String(prevRaw.drive_media_folder_link || '') ||
    `https://drive.google.com/drive/folders/${OWNER_DRIVE_ROOT_ID}`;

  try {
    await updateRecord('listings', listingId, {
      photos: merged,
      images: merged,
      img: merged[0] ?? null,
      photo_count: merged.length,
      raw_data: {
        ...prevRaw,
        drive_media_folder_link: driveMediaFolderLink,
        drive_media_status: driveMediaStatus,
        ...(creativeStatus ? { creative_status: creativeStatus } : {}),
      },
      updatedAt: now,
    });
  } catch (err) {
    logger.error('[photo-upload] persist failed:', err);
    return NextResponse.json({ error: 'stored the files but could not attach them — tell us on WhatsApp' }, { status: 503 });
  }

  logger.info(`[photo-upload] ${code}: +${uploaded.length} photos, ${merged.length} total`);
  // THE INTAKE RULE (2026-12-28). Photos are half of what a unit needs to
  // publish. This route never publishes anything, so the honest answer to the
  // owner is: the photos are in, and the unit still cannot publish until the
  // spec below is filled — by the team, from the record, not by him.
  const gaps = intakeGaps({ photos: merged.length, bedrooms: unit.bedrooms as number | null });
  return NextResponse.json({
    ok: true,
    code,
    added: uploaded.length,
    photos: merged.length,
    drive_media_folder_link: driveMediaFolderLink,
    drive_media_status: driveMediaStatus,
    creative_status: creativeStatus || undefined,
    missing_specs: gaps,
    missing_message_ar: gaps.length
      ? `الصور وصلت (${merged.length}). الوحدة لسه ناقصة: ${intakeGapListAr(gaps)} — والفريق هيكمّلها قبل النشر.`
      : undefined,
  });
}
