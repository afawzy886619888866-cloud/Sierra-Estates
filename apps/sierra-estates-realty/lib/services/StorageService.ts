import 'server-only';
import { getSupabaseAdmin } from '@sierra-estates/db';
import * as crypto from 'crypto';
import { propertyMediaPublicUrl } from '@/lib/media/property-media-url';
import { putPropertyMediaObject } from '@/lib/media/r2-property-media';

/**
 * Supabase Storage bucket for property media.
 *
 * Deliberately NOT the private `media` bucket, which the retired admin upload
 * route handed out as short-lived signed URLs. The URLs produced here are
 * written onto listing rows and rendered on the public site for the life of
 * the listing, so a signed URL would go dead — this bucket must be PUBLIC,
 * matching the `public: true` upload the Firebase Storage version used.
 */
const PROPERTY_MEDIA_BUCKET =
  process.env.SUPABASE_PROPERTY_MEDIA_BUCKET || 'property-media';

/**
 * Browser cache lifetime for a published photo: one year, immutable in effect.
 *
 * A photo is written once to a path that carries a fresh UUID, so nothing can
 * change behind the URL. Leaving this unset let Supabase answer with
 * `cache-control: private, no-cache`, which means the browser revalidates every
 * photo on every navigation and a visitor who browses ten listings pays for the
 * same bytes repeatedly. On the Free plan there is no Smart CDN in front of the
 * bucket, so that repeat traffic is unbilled nowhere — it is egress.
 */
const PUBLIC_PHOTO_CACHE_CONTROL = '31536000';

/**
 * SIERRA ESTATES STORAGE SERVICE
 * Manages institutional asset storage with high-integrity paths.
 */
export class StorageService {
  /**
   * Uploads base64 media to Supabase Storage.
   * Path: properties/{docId}/{filename}
   */
  static async uploadPropertyMedia(
    docId: string,
    base64Data: string,
    mimeType: string,
    originalName: string = 'upload.jpg'
  ): Promise<string> {
    const extension = mimeType.split('/')[1] || 'jpg';
    const filename = `${crypto.randomUUID()}.${extension}`;
    const filePath = `properties/${docId}/${filename}`;
    const storage = getSupabaseAdmin().storage.from(PROPERTY_MEDIA_BUCKET);

    const cleanBase64 = (base64Data || '').replace(/^data:[^;]+;base64,/, '');
    const buffer = Buffer.from(cleanBase64, 'base64');

    // supabase-js resolves with { error } rather than throwing, so an ignored
    // error would hand back a URL for an object that was never written.
    //
    // cacheControl (2026-12-28): a property photo never changes once written,
    // and its path is a fresh UUID, so the browser may keep it for a year. The
    // old default made every navigation revalidate every photo, and on the
    // Free plan there is no Smart CDN in front of the bucket to absorb that.
    // Egress was the item that took the project over its quota.
    // R2 first (2026-12-28): the bucket behind media.sierra-estates.net has no
    // egress charge, so new photos belong there. Supabase Storage stays as the
    // fallback for an environment without the R2 binding (local dev, tests).
    const writtenToR2 = await putPropertyMediaObject(
      filePath,
      new Uint8Array(buffer),
      mimeType,
      PUBLIC_PHOTO_CACHE_CONTROL,
    ).catch(() => false);

    if (writtenToR2) {
      return propertyMediaPublicUrl(filePath);
    }

    let { error } = await storage.upload(filePath, buffer, {
      contentType: mimeType,
      cacheControl: PUBLIC_PHOTO_CACHE_CONTROL,
      upsert: true,
    });

    if (error && (error.message?.toLowerCase().includes('bucket not found') || error.message?.toLowerCase().includes('does not exist'))) {
      // Auto-ensure bucket exists on Supabase (e.g. fresh environment or Cloudflare production deployment)
      await getSupabaseAdmin().storage.createBucket(PROPERTY_MEDIA_BUCKET, { public: true }).catch(() => {});
      const retry = await storage.upload(filePath, buffer, {
        contentType: mimeType,
        cacheControl: PUBLIC_PHOTO_CACHE_CONTROL,
        upsert: true,
      });
      error = retry.error;
    } else if (error && (error.message?.toLowerCase().includes('fetch failed') || error.message?.toLowerCase().includes('network') || error.message?.toLowerCase().includes('timeout'))) {
      // Retry once on transient Cloudflare serverless network failure
      const retry = await storage.upload(filePath, buffer, {
        contentType: mimeType,
        cacheControl: PUBLIC_PHOTO_CACHE_CONTROL,
        upsert: true,
      });
      error = retry.error;
    }

    if (error) {
      throw new Error(
        `Upload of ${originalName} to ${PROPERTY_MEDIA_BUCKET}/${filePath} failed: ${error.message}`
      );
    }

    return propertyMediaPublicUrl(filePath);
  }
}
