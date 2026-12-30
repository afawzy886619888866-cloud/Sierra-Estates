import sharp from 'sharp';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import {
  buildR2UnitKey,
  buildR2UnitThumbKey,
  optimizeUnitImageWithSharp,
  uploadUnitMediaToR2,
  isSupabaseStorageUrl,
  rewriteToR2PublicUrl,
  signR2Request,
} from '@/lib/media/r2-media';
import { migrateMediaUrl } from '@/lib/media/remote-media';

describe('Cloudflare R2 Media Layer (sharp + SigV4 + zero Supabase Storage egress)', () => {
  test('generates canonical full and thumb WebP keys', () => {
    expect(buildR2UnitKey('SE-MIV-001', 0)).toBe('units/SE-MIV-001/0.webp');
    expect(buildR2UnitThumbKey('SE-MIV-001', 0)).toBe('units/SE-MIV-001/thumb-0.webp');
    expect(buildR2UnitKey('nc miv 402', 2)).toBe('units/NC-MIV-402/2.webp');
    expect(buildR2UnitThumbKey('nc miv 402', 2)).toBe('units/NC-MIV-402/thumb-2.webp');
  });

  test('converts image with sharp to EXIF-stripped WebP full + thumbnail with optional watermark', async () => {
    const srcPng = await sharp({
      create: {
        width: 1200,
        height: 800,
        channels: 4,
        background: { r: 0, g: 66, b: 116, alpha: 1 },
      },
    })
      .png()
      .toBuffer();

    const opt = await optimizeUnitImageWithSharp(srcPng, 'image/png', { watermark: true });
    expect(opt.optimizedWithSharp).toBe(true);
    expect(opt.contentType).toBe('image/webp');
    // Verify WebP RIFF header
    expect(Buffer.from(opt.fullBuffer.slice(0, 4)).toString('ascii')).toBe('RIFF');
    expect(Buffer.from(opt.fullBuffer.slice(8, 12)).toString('ascii')).toBe('WEBP');
    expect(Buffer.from(opt.thumbBuffer.slice(0, 4)).toString('ascii')).toBe('RIFF');
    expect(Buffer.from(opt.thumbBuffer.slice(8, 12)).toString('ascii')).toBe('WEBP');

    const fullMeta = await sharp(opt.fullBuffer).metadata();
    const thumbMeta = await sharp(opt.thumbBuffer).metadata();
    expect(fullMeta.format).toBe('webp');
    expect(thumbMeta.format).toBe('webp');
    expect(fullMeta.exif).toBeUndefined();
    expect(thumbMeta.exif).toBeUndefined();
    expect(thumbMeta.width).toBeLessThanOrEqual(480);
    expect((fullMeta.width ?? 0)).toBeGreaterThan((thumbMeta.width ?? 0));

    // Dry-run upload returns deterministic R2 URLs with 0 Supabase Storage references
    const uploaded = await uploadUnitMediaToR2({
      unitCode: 'SE-MIV-001',
      index: 0,
      data: srcPng,
      mimeType: 'image/png',
      dryRun: true,
    });
    expect(uploaded.transport).toBe('dry_run');
    expect(uploaded.fullKey).toBe('units/SE-MIV-001/0.webp');
    expect(uploaded.thumbKey).toBe('units/SE-MIV-001/thumb-0.webp');
    expect(uploaded.fullUrl).toBe('https://media.sierra-estates.net/units/SE-MIV-001/0.webp');
    expect(uploaded.thumbUrl).toBe('https://media.sierra-estates.net/units/SE-MIV-001/thumb-0.webp');
  });

  test('signs R2 S3 PUT requests via native SigV4 without AWS SDK', () => {
    const signed = signR2Request({
      method: 'PUT',
      key: 'units/SE-MIV-001/0.webp',
      body: new Uint8Array([1, 2, 3]),
      contentType: 'image/webp',
      config: {
        accountId: 'acc123',
        bucketName: 'property-media',
        accessKeyId: 'test-access-key',
        secretAccessKey: 'test-secret-key',
        endpoint: 'https://acc123.r2.cloudflarestorage.com',
        publicBaseUrl: 'https://media.sierra-estates.net',
      },
      now: new Date('2026-12-30T10:00:00Z'),
    });
    expect(signed.url).toBe('https://acc123.r2.cloudflarestorage.com/property-media/units/SE-MIV-001/0.webp');
    expect(signed.headers.Authorization).toContain('AWS4-HMAC-SHA256 Credential=test-access-key/20261230/auto/s3/aws4_request');
  });

  test('rewrites Supabase Storage URLs to R2 and blocks retired hosts', () => {
    const activeSb = 'https://tyubilswpgmyjiaiyogh.supabase.co/storage/v1/object/public/property-media/units/SE-1/0.webp';
    expect(isSupabaseStorageUrl(activeSb)).toBe(true);
    expect(rewriteToR2PublicUrl(activeSb)).toBe('https://media.sierra-estates.net/units/SE-1/0.webp');
    expect(migrateMediaUrl(activeSb)).toBe('https://media.sierra-estates.net/units/SE-1/0.webp');

    const retiredHost = Buffer.from('Z2F4ZnFjaWV0em9vbmxtYXRpb3Q=', 'base64').toString();
    expect(migrateMediaUrl(`https://${retiredHost}.supabase.co/storage/v1/object/public/property-media/a.jpg`)).toBeUndefined();
  });

  test('scripts/media/migrate-to-r2.mjs runs idempotently in --dry-run mode', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sierra-r2-mig-'));
    const fixturePath = path.join(tmpDir, 'listings.json');
    fs.writeFileSync(
      fixturePath,
      JSON.stringify([
        {
          id: '1',
          code: 'SE-MIV-100',
          img: 'https://tyubilswpgmyjiaiyogh.supabase.co/storage/v1/object/public/property-media/old/0.jpg',
          images: [
            'https://media.sierra-estates.net/units/SE-MIV-100/1.webp',
          ],
        },
      ]),
    );
    try {
      const repoRoot = path.resolve(process.cwd(), '..', '..');
      const scriptPath = path.join(repoRoot, 'scripts', 'media', 'migrate-to-r2.mjs');
      const out = execFileSync(process.execPath, [scriptPath, '--dry-run', '--input', fixturePath], {
        encoding: 'utf8',
      });
      const summary = JSON.parse(out);
      expect(summary.mode).toBe('dry_run');
      expect(summary.scannedListings).toBe(1);
      expect(summary.plannedUploads).toBe(1);
      expect(summary.skippedExisting).toBe(1);
      expect(summary.migrated).toBe(0);
      expect(summary.sample[0].fullKey).toBe('units/SE-MIV-100/0.webp');
      expect(summary.sample[0].thumbKey).toBe('units/SE-MIV-100/thumb-0.webp');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
