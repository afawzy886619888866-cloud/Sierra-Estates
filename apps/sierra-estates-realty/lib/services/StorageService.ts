import 'server-only';
import {
  putRawObjectToR2,
  uploadUnitMediaToR2,
} from '@/lib/media/r2-media';

/**
 * SIERRA ESTATES STORAGE SERVICE — CLOUDFLARE R2 ONLY
 *
 * Zero bytes of image or attachment traffic hit Supabase Storage.
 * Every unit photo is optimized with `sharp` (WebP full + thumbnail, EXIF strip,
 * subtle Sierra watermark) and written to Cloudflare R2 under:
 *   - `units/<UNIT_CODE>/<INDEX>.webp`
 *   - `units/<UNIT_CODE>/thumb-<INDEX>.webp`
 */
export class StorageService {
  static async uploadPropertyMedia(
    unitCodeOrId: string,
    base64Data: string,
    mimeType: string,
    _originalName: string = 'upload.jpg',
    index: number = 0,
    opts?: { watermark?: boolean; dryRun?: boolean },
  ): Promise<string> {
    const cleanBase64 = (base64Data || '').replace(/^data:[^;]+;base64,/, '');
    const buffer = Buffer.from(cleanBase64, 'base64');

    const res = await uploadUnitMediaToR2({
      unitCode: unitCodeOrId,
      index,
      data: buffer,
      mimeType,
      watermark: opts?.watermark !== false,
      dryRun: opts?.dryRun === true,
    });

    return res.fullUrl;
  }

  static async uploadAsset(
    key: string,
    buffer: Uint8Array | Buffer,
    contentType: string,
    opts?: { dryRun?: boolean },
  ): Promise<string> {
    const res = await putRawObjectToR2({
      key,
      body: new Uint8Array(buffer),
      contentType,
      dryRun: opts?.dryRun === true,
    });
    return res.url;
  }
}
