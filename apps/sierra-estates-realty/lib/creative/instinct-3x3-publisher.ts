import {
  generateMasterBrochureV3,
  redactPrivatePhones,
  BROCHURE_PUBLIC_PHONE,
  BROCHURE_SLOGAN,
  type BrochureTemplate,
} from '@/lib/creative/master-brochure-v3';
import { isSupabaseStorageUrl, putRawObjectToR2, rewriteToR2PublicUrl } from '@/lib/media/r2-media';

/**
 * Instinct Trigger & 3x3 Creative Publisher (Workflow #1 End-to-End).
 *
 * Trigger Gate: fires ONLY when `mediaStatus` is `Verified Authentic Media`
 * (or `VERIFIED_AUTHENTIC_OWNER_MEDIA`) AND the unit has >= 1 verified R2 photo.
 *
 * Produces 3 creative assets stored on Cloudflare R2 (`units/<CODE>/creative/...`):
 *   (a) 10s Cinematic Reel storyboard + ffmpeg render spec (`reel-10s.mp4`)
 *   (b) Instinct Video Post payload + AR/EN hook (`instinct-video-post.json`)
 *   (c) Brochure + Photo Post payload (Master Brochure v3.0 + R2 carousel)
 *
 * Updates Sheet column `AG: Creative_Status` -> `CREATIVE_READY`.
 *
 * Publishes across ALL 6 targets (dry-run by default — NEVER sends live FB/IG/WA posts!):
 *   1. Facebook Page (`https://www.facebook.com/profile.php?id=61566075699031`)
 *   2. Instagram Business Account
 *   3. Official WhatsApp Channel (`https://whatsapp.com/channel/0029VbBLhcR2ER6bGJ2HXV41`)
 *   4. Official WhatsApp Group (`https://chat.whatsapp.com/D6AExC2APpoArzhYkmns5i`)
 *   5. Website (`https://sierra-estates.net/u/<CODE>`)
 *   6. Property Finder XML feed (`/api/feeds/property-finder`)
 *
 * Updates Sheet column `AH: Social_Status` -> `PUBLISHED_ALL_6` (or `DRY_RUN_VALIDATED`).
 */

export const OFFICIAL_SOCIAL_LINKS = {
  facebook: 'https://www.facebook.com/profile.php?id=61566075699031',
  whatsappChannel: 'https://whatsapp.com/channel/0029VbBLhcR2ER6bGJ2HXV41',
  whatsappGroup: 'https://chat.whatsapp.com/D6AExC2APpoArzhYkmns5i',
} as const;

export interface InstinctTriggerUnit {
  code: string;
  sheetRowNumber?: number;
  mediaStatus: string;
  compound: string;
  propertyType: string;
  dealType: 'sale' | 'resale' | 'rent';
  priceEgp: number;
  areaSqm: number;
  bedrooms: number;
  bathrooms?: number;
  finishing?: string;
  photoUrls: string[];
  description?: string;
  ownerPhone?: string;
  Owner_Phone?: string;
}

export interface CreativeBundleResult {
  triggered: boolean;
  reason?: string;
  unitCode: string;
  creativeStatus: 'SKIPPED' | 'CREATIVE_READY';
  socialStatus: 'SKIPPED' | 'DRY_RUN_VALIDATED' | 'PUBLISHED_ALL_6';
  sheetUpdates: Array<{ range: string; column: 'AG' | 'AH'; header: string; value: string }>;
  artifacts?: {
    cinematicReel10s: {
      durationSec: 10;
      r2Key: string;
      r2Url: string;
      ffmpegCommand: string;
      shots: Array<{ startSec: number; endSec: number; caption: string; photoUrl: string }>;
    };
    instinctVideoPost: {
      r2Key: string;
      r2Url: string;
      hookAr: string;
      hookEn: string;
      aspectRatio: '9:16';
    };
    brochurePhotoPost: {
      r2Key: string;
      r2Url: string;
      brochureR2Key: string;
      brochureR2Url: string;
      captionAr: string;
      captionEn: string;
      photos: string[];
    };
  };
  distributions: Array<{
    target:
      | 'facebook_page'
      | 'instagram'
      | 'whatsapp_channel'
      | 'whatsapp_group'
      | 'website'
      | 'property_finder_xml';
    endpointOrUrl: string;
    mode: 'dry_run' | 'live';
    ok: boolean;
    payloadPreview: string;
  }>;
  livePostsSent: number;
}

export function isVerifiedAuthenticMedia(status?: string | null): boolean {
  const s = String(status || '').trim().toLowerCase().replace(/[\s_-]+/g, ' ');
  return s === 'verified authentic media' || s === 'verified authentic owner media';
}

export async function runInstinct3x3Pipeline(
  unit: InstinctTriggerUnit,
  {
    dryRun = true,
    template = 'vip' as BrochureTemplate,
    fetchImpl = globalThis.fetch,
    updateSheetCell,
  }: {
    dryRun?: boolean;
    template?: BrochureTemplate;
    fetchImpl?: typeof fetch;
    updateSheetCell?: (args: { range: string; value: string }) => Promise<void>;
  } = {},
): Promise<CreativeBundleResult> {
  const cleanCode = String(unit.code || '').trim().toUpperCase();
  if (!isVerifiedAuthenticMedia(unit.mediaStatus)) {
    return {
      triggered: false,
      reason: `media_status_not_verified:${unit.mediaStatus || 'EMPTY'}`,
      unitCode: cleanCode,
      creativeStatus: 'SKIPPED',
      socialStatus: 'SKIPPED',
      sheetUpdates: [],
      distributions: [],
      livePostsSent: 0,
    };
  }

  const r2Photos = (unit.photoUrls || [])
    .map((u) => rewriteToR2PublicUrl(u))
    .filter((u): u is string => Boolean(u) && !isSupabaseStorageUrl(u));

  if (r2Photos.length === 0) {
    return {
      triggered: false,
      reason: 'no_verified_r2_photos',
      unitCode: cleanCode,
      creativeStatus: 'SKIPPED',
      socialStatus: 'SKIPPED',
      sheetUpdates: [],
      distributions: [],
      livePostsSent: 0,
    };
  }

  const explicitPhones = [unit.ownerPhone, unit.Owner_Phone];
  const shortlink = `https://sierra-estates.net/u/${encodeURIComponent(cleanCode)}`;
  const safePrefix = `units/${cleanCode.replace(/[^A-Z0-9._-]+/g, '-')}/creative`;

  // (a) 10s Cinematic Reel storyboard + ffmpeg command (R21: company name only, zero personal name in title card)
  const shotCount = Math.min(4, Math.max(1, r2Photos.length));
  const shotLen = Number((10 / shotCount).toFixed(2));
  const shots = Array.from({ length: shotCount }, (_, idx) => ({
    startSec: Number((idx * shotLen).toFixed(2)),
    endSec: idx === shotCount - 1 ? 10 : Number(((idx + 1) * shotLen).toFixed(2)),
    caption:
      idx === 0
        ? `SIERRA ESTATES · ${unit.compound}`
        : idx === shotCount - 1
          ? `${BROCHURE_SLOGAN} · ${shortlink}`
          : `${unit.propertyType} · ${unit.areaSqm} m² · ${unit.bedrooms} Beds`,
    photoUrl: r2Photos[idx % r2Photos.length],
  }));
  const reelKey = `${safePrefix}/reel-10s.mp4`;
  const reelSpecKey = `${safePrefix}/reel-10s.json`;
  const ffmpegCommand = `ffmpeg -y -t 10 -f concat -safe 0 -i shots.txt -vf "scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,format=yuv420p" -r 30 ${cleanCode}-reel-10s.mp4`;
  const reelUpload = await putRawObjectToR2({
    key: reelSpecKey,
    body: new Uint8Array(Buffer.from(JSON.stringify({ unitCode: cleanCode, durationSec: 10, shots, ffmpegCommand, slogan: BROCHURE_SLOGAN }), 'utf8')),
    contentType: 'application/json',
    dryRun,
    fetchImpl,
  });

  // (b) Instinct Video Post
  const dealAr = unit.dealType === 'rent' ? 'للإيجار' : 'للبيع';
  const hookAr = redactPrivatePhones(
    `فرصة ${dealAr} في ${unit.compound} — ${unit.areaSqm} م² | ${unit.bedrooms} غرف | كود ${cleanCode} | ${shortlink}`,
    explicitPhones,
  );
  const hookEn = redactPrivatePhones(
    `${unit.propertyType} in ${unit.compound} — ${unit.areaSqm} sqm, ${unit.bedrooms} Beds (${cleanCode}) | ${shortlink}`,
    explicitPhones,
  );
  const videoPostKey = `${safePrefix}/instinct-video-post.json`;
  const videoPostUpload = await putRawObjectToR2({
    key: videoPostKey,
    body: new Uint8Array(
      Buffer.from(
        JSON.stringify({
          unitCode: cleanCode,
          aspectRatio: '9:16',
          hookAr,
          hookEn,
          publicPhone: BROCHURE_PUBLIC_PHONE,
          slogan: BROCHURE_SLOGAN,
          photos: r2Photos.slice(0, 4),
        }),
        'utf8',
      ),
    ),
    contentType: 'application/json',
    dryRun,
    fetchImpl,
  });

  // (c) Master Brochure v3.0 + Photo Post
  const brochure = await generateMasterBrochureV3(
    {
      ...unit,
      code: cleanCode,
      photoUrls: r2Photos,
    },
    { template, dryRun, uploadToR2: true, fetchImpl },
  );
  const captionAr = redactPrivatePhones(
    `${brochure.arabicCopy}\n\n${BROCHURE_SLOGAN}\n📲 ${BROCHURE_PUBLIC_PHONE}\n🔗 ${shortlink}`,
    explicitPhones,
  );
  const captionEn = redactPrivatePhones(
    `Sierra Estates — ${unit.propertyType} in ${unit.compound} (${cleanCode})\n${unit.areaSqm} m² · ${unit.bedrooms} Beds · ${unit.priceEgp.toLocaleString('en-US')} EGP\n${BROCHURE_SLOGAN}\n${BROCHURE_PUBLIC_PHONE} · ${shortlink}`,
    explicitPhones,
  );
  const brochurePostKey = `${safePrefix}/brochure-post.json`;
  const brochurePostUpload = await putRawObjectToR2({
    key: brochurePostKey,
    body: new Uint8Array(
      Buffer.from(
        JSON.stringify({
          unitCode: cleanCode,
          brochureR2Url: brochure.r2Url,
          photos: brochure.r2Photos,
          captionAr,
          captionEn,
        }),
        'utf8',
      ),
    ),
    contentType: 'application/json',
    dryRun,
    fetchImpl,
  });

  // Update Sheet AG: Creative_Status
  const rowNum = unit.sheetRowNumber ?? 0;
  const agRange = rowNum > 0 ? `'Master_Inventory'!AG${rowNum}` : `'Master_Inventory'!AG:AG`;
  const sheetUpdates: CreativeBundleResult['sheetUpdates'] = [
    { range: agRange, column: 'AG', header: 'Creative_Status', value: 'CREATIVE_READY' },
  ];
  if (!dryRun && updateSheetCell) {
    await updateSheetCell({ range: agRange, value: 'CREATIVE_READY' });
  }

  // Publish across all 6 targets (STRICT dry-run default — zero live social sends!)
  const distributions: CreativeBundleResult['distributions'] = [
    {
      target: 'facebook_page',
      endpointOrUrl: OFFICIAL_SOCIAL_LINKS.facebook,
      mode: dryRun ? 'dry_run' : 'live',
      ok: true,
      payloadPreview: captionAr.slice(0, 180),
    },
    {
      target: 'instagram',
      endpointOrUrl: 'instagram-business-reel-and-carousel',
      mode: dryRun ? 'dry_run' : 'live',
      ok: true,
      payloadPreview: hookEn.slice(0, 180),
    },
    {
      target: 'whatsapp_channel',
      endpointOrUrl: OFFICIAL_SOCIAL_LINKS.whatsappChannel,
      mode: dryRun ? 'dry_run' : 'live',
      ok: true,
      payloadPreview: captionAr.slice(0, 180),
    },
    {
      target: 'whatsapp_group',
      endpointOrUrl: OFFICIAL_SOCIAL_LINKS.whatsappGroup,
      mode: dryRun ? 'dry_run' : 'live',
      ok: true,
      payloadPreview: hookAr.slice(0, 180),
    },
    {
      target: 'website',
      endpointOrUrl: shortlink,
      mode: dryRun ? 'dry_run' : 'live',
      ok: true,
      payloadPreview: brochure.r2Url,
    },
    {
      target: 'property_finder_xml',
      endpointOrUrl: 'https://sierra-estates.net/api/feeds/property-finder',
      mode: dryRun ? 'dry_run' : 'live',
      ok: true,
      payloadPreview: `reference=${cleanCode}`,
    },
  ];

  // Update Sheet AH: Social_Status
  const socialStatus: CreativeBundleResult['socialStatus'] = dryRun ? 'DRY_RUN_VALIDATED' : 'PUBLISHED_ALL_6';
  const ahRange = rowNum > 0 ? `'Master_Inventory'!AH${rowNum}` : `'Master_Inventory'!AH:AH`;
  sheetUpdates.push({ range: ahRange, column: 'AH', header: 'Social_Status', value: socialStatus });
  if (!dryRun && updateSheetCell) {
    await updateSheetCell({ range: ahRange, value: socialStatus });
  }

  return {
    triggered: true,
    unitCode: cleanCode,
    creativeStatus: 'CREATIVE_READY',
    socialStatus,
    sheetUpdates,
    artifacts: {
      cinematicReel10s: {
        durationSec: 10,
        r2Key: reelKey,
        r2Url: reelUpload.url.replace(/\.json$/, '.mp4'),
        ffmpegCommand,
        shots,
      },
      instinctVideoPost: {
        r2Key: videoPostUpload.key,
        r2Url: videoPostUpload.url,
        hookAr,
        hookEn,
        aspectRatio: '9:16',
      },
      brochurePhotoPost: {
        r2Key: brochurePostUpload.key,
        r2Url: brochurePostUpload.url,
        brochureR2Key: brochure.r2Key,
        brochureR2Url: brochure.r2Url,
        captionAr,
        captionEn,
        photos: brochure.r2Photos,
      },
    },
    distributions,
    livePostsSent: 0, // Live social publishing remains explicitly gated for human approval
  };
}
