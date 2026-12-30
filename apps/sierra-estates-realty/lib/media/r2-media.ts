import crypto from 'node:crypto';

/**
 * Sierra Estates — Cloudflare R2 Media Layer (`lib/media/r2-media.ts`)
 *
 * ZERO images in Supabase Storage: every unit photo is optimized via `sharp`
 * (auto-rotate, EXIF/IPTC/XMP stripped, WebP full max 1920px + optional subtle
 * Sierra Estates watermark, thumbnail WebP max 480px) and stored in Cloudflare R2
 * under canonical deterministic keys:
 *   - Full:      `units/<unit_code>/<index>.webp`
 *   - Thumbnail: `units/<unit_code>/thumb-<index>.webp`
 *
 * Dual transport with zero AWS SDK bloat:
 *   1. Cloudflare Workers R2 binding (`env.PROPERTY_MEDIA`) when running on edge.
 *   2. S3-compatible Cloudflare R2 REST via native `node:crypto` AWS SigV4 + `fetch`
 *      for Node scripts, CLI migrations, and workflow harvesters.
 */

export const DEFAULT_R2_BUCKET = 'property-media';
export const DEFAULT_R2_PUBLIC_BASE = 'https://media.sierra-estates.net';
export const ACTIVE_SUPABASE_HOST = 'tyubilswpgmyjiaiyogh.supabase.co';
export const PUBLIC_CACHE_CONTROL = 'public, max-age=31536000, immutable';

export interface R2Config {
  accountId: string;
  bucketName: string;
  accessKeyId: string;
  secretAccessKey: string;
  endpoint: string;
  publicBaseUrl: string;
}

export function resolveR2Config(env: Record<string, string | undefined> = process.env): R2Config {
  const accountId = (env.R2_ACCOUNT_ID || env.CLOUDFLARE_ACCOUNT_ID || '').trim();
  const bucketName = (env.R2_BUCKET_NAME || DEFAULT_R2_BUCKET).trim();
  const accessKeyId = (env.R2_ACCESS_KEY_ID || '').trim();
  const secretAccessKey = (env.R2_SECRET_ACCESS_KEY || (env === process.env ? process.env.R2_SECRET_ACCESS_KEY : '') || '').trim();
  const endpoint = (
    env.R2_ENDPOINT || (accountId ? `https://${accountId}.r2.cloudflarestorage.com` : '')
  )
    .trim()
    .replace(/\/+$/, '');
  const publicBaseUrl = (
    env.R2_PUBLIC_BASE_URL || env.PROPERTY_MEDIA_PUBLIC_BASE || DEFAULT_R2_PUBLIC_BASE
  )
    .trim()
    .replace(/\/+$/, '');

  return { accountId, bucketName, accessKeyId, secretAccessKey, endpoint, publicBaseUrl };
}

export function sanitizeR2UnitCode(unitCode: string): string {
  const cleaned = String(unitCode || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9._-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  if (!cleaned) {
    throw new Error('unitCode is required to build an R2 media key');
  }
  return cleaned;
}

export function buildR2UnitKey(unitCode: string, index: number): string {
  const code = sanitizeR2UnitCode(unitCode);
  const idx = Math.max(0, Math.floor(Number(index) || 0));
  return `units/${code}/${idx}.webp`;
}

export function buildR2UnitThumbKey(unitCode: string, index: number): string {
  const code = sanitizeR2UnitCode(unitCode);
  const idx = Math.max(0, Math.floor(Number(index) || 0));
  return `units/${code}/thumb-${idx}.webp`;
}

export function r2PublicUrl(key: string, baseUrl: string = resolveR2Config().publicBaseUrl): string {
  return `${baseUrl.replace(/\/+$/, '')}/${String(key || '').replace(/^\/+/, '')}`;
}

export function isSupabaseStorageUrl(url?: string | null): boolean {
  if (typeof url !== 'string' || !url.trim()) return false;
  try {
    const u = new URL(url.trim());
    return u.hostname.toLowerCase().endsWith('.supabase.co') && u.pathname.includes('/storage/');
  } catch {
    return false;
  }
}

export function isNonCanonicalSupabaseUrl(url?: string | null): boolean {
  if (typeof url !== 'string' || !url.trim()) return false;
  try {
    const host = new URL(url.trim()).hostname.toLowerCase();
    return host.endsWith('.supabase.co') && host !== ACTIVE_SUPABASE_HOST;
  } catch {
    return false;
  }
}

export function rewriteToR2PublicUrl(
  url?: string | null,
  baseUrl: string = resolveR2Config().publicBaseUrl,
): string | null {
  if (typeof url !== 'string' || !url.trim()) return null;
  const raw = url.trim();
  if (isNonCanonicalSupabaseUrl(raw)) return null;
  if (isSupabaseStorageUrl(raw)) {
    try {
      const u = new URL(raw);
      const m = /^\/storage\/v1\/object\/(?:public|sign)\/[^/]+\/(.+)$/.exec(u.pathname);
      if (m && m[1]) return r2PublicUrl(m[1], baseUrl);
    } catch {
      return null;
    }
    return null;
  }
  return raw;
}

export interface OptimizeImageOptions {
  maxWidth?: number;
  thumbWidth?: number;
  quality?: number;
  thumbQuality?: number;
  watermark?: boolean;
  watermarkText?: string;
}

export interface OptimizedImageResult {
  fullBuffer: Uint8Array;
  thumbBuffer: Uint8Array;
  contentType: string;
  optimizedWithSharp: boolean;
  originalBytes: number;
  fullBytes: number;
  thumbBytes: number;
  width?: number;
  height?: number;
  thumbWidth?: number;
  thumbHeight?: number;
}

type SharpFactory = (input?: Uint8Array | Buffer) => {
  rotate: () => SharpPipeline;
  resize: (opts: Record<string, unknown>) => SharpPipeline;
  composite: (layers: Array<Record<string, unknown>>) => SharpPipeline;
  webp: (opts: Record<string, unknown>) => SharpPipeline;
  toBuffer: (opts?: { resolveWithObject?: boolean }) => Promise<
    Buffer | { data: Buffer; info: { width: number; height: number; format: string } }
  >;
};
type SharpPipeline = ReturnType<SharpFactory>;

async function loadSharpDynamically(): Promise<SharpFactory | null> {
  try {
    // Dynamic import hidden from edge static analysis so Cloudflare Workers bundle stays clean.
    const moduleName = 'sharp';
    const mod = (await import(/* webpackIgnore: true */ moduleName)) as unknown as { default?: SharpFactory } | SharpFactory;
    const fn = typeof mod === 'function' ? mod : mod?.default;
    return typeof fn === 'function' ? fn : null;
  } catch {
    return null;
  }
}

function buildWatermarkSvg(width: number, text: string): Buffer {
  const safeW = Math.max(320, Math.min(1920, width));
  const fontSize = Math.max(14, Math.round(safeW * 0.018));
  const padX = Math.round(fontSize * 1.4);
  const padY = Math.round(fontSize * 1.2);
  const height = Math.round(fontSize * 2.6);
  const escaped = text.replace(/[<>&'"]/g, '');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${safeW}" height="${height}">
    <text x="${safeW - padX}" y="${height - padY}" font-family="Arial, sans-serif" font-size="${fontSize}" font-weight="700" letter-spacing="1.5" text-anchor="end" fill="rgba(255,255,255,0.34)" stroke="rgba(11,25,44,0.22)" stroke-width="0.6">${escaped}</text>
  </svg>`;
  return Buffer.from(svg, 'utf8');
}

/**
 * Converts raw image bytes into EXIF-stripped WebP full + thumbnail buffers via `sharp`.
 * On Cloudflare Workers (where native libvips is unavailable), gracefully returns the
 * original bytes marked `optimizedWithSharp: false`.
 */
export async function optimizeUnitImageWithSharp(
  input: Uint8Array | Buffer,
  mimeType: string = 'image/jpeg',
  options: OptimizeImageOptions = {},
): Promise<OptimizedImageResult> {
  const maxWidth = options.maxWidth ?? 1920;
  const thumbWidth = options.thumbWidth ?? 480;
  const quality = options.quality ?? 82;
  const thumbQuality = options.thumbQuality ?? 75;
  const watermark = options.watermark !== false;
  const watermarkText = options.watermarkText || 'SIERRA ESTATES · sierra-estates.net';
  const rawBytes = new Uint8Array(input);

  const sharpFn = await loadSharpDynamically();
  if (!sharpFn) {
    return {
      fullBuffer: rawBytes,
      thumbBuffer: rawBytes,
      contentType: mimeType || 'image/jpeg',
      optimizedWithSharp: false,
      originalBytes: rawBytes.byteLength,
      fullBytes: rawBytes.byteLength,
      thumbBytes: rawBytes.byteLength,
    };
  }

  // Note: calling .rotate() auto-orients and omitting .withMetadata() strips ALL EXIF/IPTC/XMP.
  const baseResized = (await sharpFn(rawBytes)
    .rotate()
    .resize({ width: maxWidth, height: maxWidth, fit: 'inside', withoutEnlargement: true })
    .webp({ quality })
    .toBuffer({ resolveWithObject: true })) as {
    data: Buffer;
    info: { width: number; height: number };
  };

  let fullData = baseResized.data;
  let fullW = baseResized.info.width;
  let fullH = baseResized.info.height;

  if (watermark && fullW >= 240 && fullH >= 180) {
    const wmSvg = buildWatermarkSvg(fullW, watermarkText);
    const watermarked = (await sharpFn(baseResized.data)
      .composite([{ input: wmSvg, gravity: 'southeast' }])
      .webp({ quality })
      .toBuffer({ resolveWithObject: true })) as {
      data: Buffer;
      info: { width: number; height: number };
    };
    fullData = watermarked.data;
    fullW = watermarked.info.width;
    fullH = watermarked.info.height;
  }

  const thumbOut = (await sharpFn(rawBytes)
    .rotate()
    .resize({ width: thumbWidth, height: thumbWidth, fit: 'inside', withoutEnlargement: true })
    .webp({ quality: thumbQuality })
    .toBuffer({ resolveWithObject: true })) as {
    data: Buffer;
    info: { width: number; height: number };
  };

  return {
    fullBuffer: new Uint8Array(fullData),
    thumbBuffer: new Uint8Array(thumbOut.data),
    contentType: 'image/webp',
    optimizedWithSharp: true,
    originalBytes: rawBytes.byteLength,
    fullBytes: fullData.byteLength,
    thumbBytes: thumbOut.data.byteLength,
    width: fullW,
    height: fullH,
    thumbWidth: thumbOut.info.width,
    thumbHeight: thumbOut.info.height,
  };
}

// ─── Minimal Native AWS SigV4 Signer for Cloudflare R2 S3 API ───────────────

function hmac(key: string | Buffer, data: string): Buffer {
  return crypto.createHmac('sha256', key).update(data, 'utf8').digest();
}

function sha256Hex(data: string | Uint8Array): string {
  return crypto.createHash('sha256').update(data).digest('hex');
}

function encodeS3Key(key: string): string {
  return key
    .replace(/^\/+/, '')
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
}

export function signR2Request({
  method,
  key,
  body = new Uint8Array(0),
  contentType,
  cacheControl,
  config = resolveR2Config(),
  now = new Date(),
}: {
  method: 'PUT' | 'HEAD' | 'GET';
  key: string;
  body?: Uint8Array;
  contentType?: string;
  cacheControl?: string;
  config?: R2Config;
  now?: Date;
}): { url: string; headers: Record<string, string> } {
  if (!config.endpoint || !config.bucketName || !config.accessKeyId || !config.secretAccessKey) {
    throw new Error(
      'R2 S3 credentials incomplete: set R2_ACCOUNT_ID (or R2_ENDPOINT), R2_BUCKET_NAME, R2_ACCESS_KEY_ID, and R2_SECRET_ACCESS_KEY',
    );
  }
  const region = 'auto';
  const service = 's3';
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);
  const encodedKey = encodeS3Key(key);
  const canonicalUri = `/${encodeURIComponent(config.bucketName)}/${encodedKey}`;
  const urlObj = new URL(config.endpoint);
  const host = urlObj.host;
  const payloadHash = method === 'PUT' ? sha256Hex(body) : sha256Hex('');

  const signHeaders: Record<string, string> = {
    host,
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': amzDate,
  };
  if (contentType) signHeaders['content-type'] = contentType;
  if (cacheControl) signHeaders['cache-control'] = cacheControl;

  const sortedKeys = Object.keys(signHeaders).sort();
  const canonicalHeaders = sortedKeys.map((k) => `${k}:${signHeaders[k]}\n`).join('');
  const signedHeaders = sortedKeys.join(';');
  const canonicalRequest = [
    method,
    canonicalUri,
    '',
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join('\n');

  const credentialScope = `${dateStamp}/${region}/${service}/aws4_request`;
  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join('\n');

  const kDate = hmac(`AWS4${config.secretAccessKey}`, dateStamp);
  const kRegion = hmac(kDate, region);
  const kService = hmac(kRegion, service);
  const kSigning = hmac(kService, 'aws4_request');
  const signature = crypto.createHmac('sha256', kSigning).update(stringToSign, 'utf8').digest('hex');

  const authorization = `AWS4-HMAC-SHA256 Credential=${config.accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;

  return {
    url: `${config.endpoint}${canonicalUri}`,
    headers: {
      ...signHeaders,
      Authorization: authorization,
    },
  };
}

type EdgeR2Bucket = {
  put: (
    key: string,
    value: Uint8Array,
    options?: { httpMetadata?: { contentType?: string; cacheControl?: string } },
  ) => Promise<unknown>;
  head?: (key: string) => Promise<unknown>;
};

async function tryGetWorkerR2Binding(): Promise<EdgeR2Bucket | null> {
  try {
    const modName = '@opennextjs/cloudflare';
    const mod = (await import(/* webpackIgnore: true */ modName)) as {
      getCloudflareContext?: (opts: { async: boolean }) => Promise<{ env?: { PROPERTY_MEDIA?: EdgeR2Bucket } }>;
    };
    const cf = mod?.getCloudflareContext ? await mod.getCloudflareContext({ async: true }) : null;
    return cf?.env?.PROPERTY_MEDIA ?? null;
  } catch {
    return null;
  }
}

export async function r2ObjectExists(
  key: string,
  { config = resolveR2Config(), fetchImpl = globalThis.fetch }: { config?: R2Config; fetchImpl?: typeof fetch } = {},
): Promise<boolean> {
  const binding = await tryGetWorkerR2Binding();
  if (binding?.head) {
    try {
      const hit = await binding.head(key);
      return Boolean(hit);
    } catch {
      return false;
    }
  }
  if (!config.endpoint || !config.accessKeyId || !config.secretAccessKey) return false;
  const signed = signR2Request({ method: 'HEAD', key, config });
  const res = await fetchImpl(signed.url, { method: 'HEAD', headers: signed.headers });
  return res.ok;
}

export async function putRawObjectToR2({
  key,
  body,
  contentType,
  cacheControl = PUBLIC_CACHE_CONTROL,
  dryRun = false,
  config = resolveR2Config(),
  fetchImpl = globalThis.fetch,
}: {
  key: string;
  body: Uint8Array;
  contentType: string;
  cacheControl?: string;
  dryRun?: boolean;
  config?: R2Config;
  fetchImpl?: typeof fetch;
}): Promise<{ key: string; url: string; transport: 'dry_run' | 'cf_binding' | 's3_sigv4' }> {
  const cleanKey = key.replace(/^\/+/, '');
  const url = r2PublicUrl(cleanKey, config.publicBaseUrl);
  if (dryRun) {
    return { key: cleanKey, url, transport: 'dry_run' };
  }

  const binding = await tryGetWorkerR2Binding();
  if (binding) {
    await binding.put(cleanKey, body, { httpMetadata: { contentType, cacheControl } });
    return { key: cleanKey, url, transport: 'cf_binding' };
  }

  const signed = signR2Request({ method: 'PUT', key: cleanKey, body, contentType, cacheControl, config });
  const res = await fetchImpl(signed.url, {
    method: 'PUT',
    headers: signed.headers,
    body: Buffer.from(body),
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`R2 PUT ${cleanKey} failed: HTTP ${res.status} ${errText.slice(0, 200)}`);
  }
  return { key: cleanKey, url, transport: 's3_sigv4' };
}

export interface UploadUnitMediaResult {
  unitCode: string;
  index: number;
  fullKey: string;
  thumbKey: string;
  fullUrl: string;
  thumbUrl: string;
  transport: 'dry_run' | 'cf_binding' | 's3_sigv4';
  optimized: OptimizedImageResult;
}

/**
 * Optimizes and uploads one unit photo (full + thumb WebP) strictly to Cloudflare R2.
 * NEVER touches Supabase Storage.
 */
export async function uploadUnitMediaToR2({
  unitCode,
  index,
  data,
  mimeType = 'image/jpeg',
  watermark = true,
  dryRun = false,
  config = resolveR2Config(),
  fetchImpl = globalThis.fetch,
}: {
  unitCode: string;
  index: number;
  data: Uint8Array | Buffer;
  mimeType?: string;
  watermark?: boolean;
  dryRun?: boolean;
  config?: R2Config;
  fetchImpl?: typeof fetch;
}): Promise<UploadUnitMediaResult> {
  const fullKey = buildR2UnitKey(unitCode, index);
  const thumbKey = buildR2UnitThumbKey(unitCode, index);
  const optimized = await optimizeUnitImageWithSharp(data, mimeType, { watermark });

  const fullPut = await putRawObjectToR2({
    key: fullKey,
    body: optimized.fullBuffer,
    contentType: optimized.contentType,
    dryRun,
    config,
    fetchImpl,
  });

  const thumbPut = await putRawObjectToR2({
    key: thumbKey,
    body: optimized.thumbBuffer,
    contentType: optimized.contentType,
    dryRun,
    config,
    fetchImpl,
  });

  return {
    unitCode: sanitizeR2UnitCode(unitCode),
    index: Math.max(0, Math.floor(Number(index) || 0)),
    fullKey: fullPut.key,
    thumbKey: thumbPut.key,
    fullUrl: fullPut.url,
    thumbUrl: thumbPut.url,
    transport: fullPut.transport,
    optimized,
  };
}
