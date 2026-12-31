'use strict';
/**
 * Shared Cloudflare R2 S3-compatible uploader (zero AWS SDK bloat, zero Supabase Storage).
 * Canonical keys: `units/<UNIT_CODE>/<INDEX>.webp` & `units/<UNIT_CODE>/thumb-<INDEX>.webp`.
 */
const crypto = require('node:crypto');
const path = require('node:path');

const DEFAULT_R2_BUCKET = 'property-media';
const DEFAULT_R2_PUBLIC_BASE = 'https://media.sierra-estates.net';
const PUBLIC_CACHE_CONTROL = 'public, max-age=31536000, immutable';

function resolveR2Config(env = process.env) {
  const accountId = String(env.R2_ACCOUNT_ID || env.CLOUDFLARE_ACCOUNT_ID || '').trim();
  const bucketName = String(env.R2_BUCKET_NAME || DEFAULT_R2_BUCKET).trim();
  const accessKeyId = String(env.R2_ACCESS_KEY_ID || '').trim();
  const secretAccessKey = String(env.R2_SECRET_ACCESS_KEY || '').trim();
  const endpoint = String(env.R2_ENDPOINT || (accountId ? `https://${accountId}.r2.cloudflarestorage.com` : '')).trim().replace(/\/+$/, '');
  const publicBaseUrl = String(env.R2_PUBLIC_BASE_URL || env.PROPERTY_MEDIA_PUBLIC_BASE || DEFAULT_R2_PUBLIC_BASE).trim().replace(/\/+$/, '');
  return { accountId, bucketName, accessKeyId, secretAccessKey, endpoint, publicBaseUrl };
}

function sanitizeUnitCode(unitCode) {
  const cleaned = String(unitCode || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9._-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  if (!cleaned) throw new Error('unitCode is required');
  return cleaned;
}

function buildUnitKeys(unitCode, index = 0) {
  const code = sanitizeUnitCode(unitCode);
  const idx = Math.max(0, Math.floor(Number(index) || 0));
  return {
    fullKey: `units/${code}/${idx}.webp`,
    thumbKey: `units/${code}/thumb-${idx}.webp`,
  };
}

function loadSharpSafe() {
  try { return require('sharp'); } catch {
    try {
      return require(require.resolve('sharp', { paths: [path.resolve(__dirname, '../../apps/sierra-estates-realty')] }));
    } catch { return null; }
  }
}

function hmac(key, data) {
  return crypto.createHmac('sha256', key).update(data, 'utf8').digest();
}
function sha256Hex(data) {
  return crypto.createHash('sha256').update(data).digest('hex');
}
function encodeKey(key) {
  return String(key).replace(/^\/+/, '').split('/').map((s) => encodeURIComponent(s)).join('/');
}

function signR2Request({ method, key, body = Buffer.alloc(0), contentType, cacheControl, config = resolveR2Config(), now = new Date() }) {
  if (!config.endpoint || !config.bucketName || !config.accessKeyId || !config.secretAccessKey) {
    throw new Error('R2 S3 credentials incomplete: set R2_ACCOUNT_ID, R2_BUCKET_NAME, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY');
  }
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);
  const canonicalUri = `/${encodeURIComponent(config.bucketName)}/${encodeKey(key)}`;
  const host = new URL(config.endpoint).host;
  const payloadHash = method === 'PUT' ? sha256Hex(body) : sha256Hex('');
  const signHeaders = { host, 'x-amz-content-sha256': payloadHash, 'x-amz-date': amzDate };
  if (contentType) signHeaders['content-type'] = contentType;
  if (cacheControl) signHeaders['cache-control'] = cacheControl;
  const keys = Object.keys(signHeaders).sort();
  const canonicalHeaders = keys.map((k) => `${k}:${signHeaders[k]}\n`).join('');
  const signedHeaders = keys.join(';');
  const canonicalRequest = [method, canonicalUri, '', canonicalHeaders, signedHeaders, payloadHash].join('\n');
  const scope = `${dateStamp}/auto/s3/aws4_request`;
  const stringToSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256Hex(canonicalRequest)].join('\n');
  const kSigning = hmac(hmac(hmac(hmac(`AWS4${config.secretAccessKey}`, dateStamp), 'auto'), 's3'), 'aws4_request');
  const sig = crypto.createHmac('sha256', kSigning).update(stringToSign, 'utf8').digest('hex');
  return {
    url: `${config.endpoint}${canonicalUri}`,
    headers: { ...signHeaders, Authorization: `AWS4-HMAC-SHA256 Credential=${config.accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${sig}` },
  };
}

async function optimizeImage(buffer, sharpImpl = loadSharpSafe()) {
  if (typeof sharpImpl !== 'function') {
    return { fullBuffer: buffer, thumbBuffer: buffer, contentType: 'image/jpeg', optimizedWithSharp: false };
  }
  const fullBuffer = await sharpImpl(buffer)
    .rotate()
    .resize({ width: 1920, height: 1920, fit: 'inside', withoutEnlargement: true })
    .webp({ quality: 82 })
    .toBuffer();
  const thumbBuffer = await sharpImpl(buffer)
    .rotate()
    .resize({ width: 480, height: 480, fit: 'inside', withoutEnlargement: true })
    .webp({ quality: 75 })
    .toBuffer();
  return { fullBuffer, thumbBuffer, contentType: 'image/webp', optimizedWithSharp: true };
}

async function putObject({ key, body, contentType, cacheControl = PUBLIC_CACHE_CONTROL, dryRun = false, config = resolveR2Config(), fetchImpl = globalThis.fetch }) {
  const cleanKey = String(key).replace(/^\/+/, '');
  const url = `${config.publicBaseUrl}/${cleanKey}`;
  if (dryRun) return { key: cleanKey, url, transport: 'dry_run' };
  const signed = signR2Request({ method: 'PUT', key: cleanKey, body, contentType, cacheControl, config });
  const res = await fetchImpl(signed.url, { method: 'PUT', headers: signed.headers, body });
  if (!res.ok) throw new Error(`R2 PUT ${cleanKey} failed: HTTP ${res.status}`);
  return { key: cleanKey, url, transport: 's3_sigv4' };
}

async function uploadUnitPhotoToR2({ unitCode, index = 0, buffer, dryRun = false, config = resolveR2Config(), fetchImpl = globalThis.fetch, sharpImpl = loadSharpSafe() }) {
  const { fullKey, thumbKey } = buildUnitKeys(unitCode, index);
  const opt = dryRun
    ? { fullBuffer: buffer, thumbBuffer: buffer, contentType: 'image/webp', optimizedWithSharp: false }
    : await optimizeImage(buffer, sharpImpl);
  const full = await putObject({ key: fullKey, body: opt.fullBuffer, contentType: opt.contentType, dryRun, config, fetchImpl });
  const thumb = await putObject({ key: thumbKey, body: opt.thumbBuffer, contentType: opt.contentType, dryRun, config, fetchImpl });
  return { fullKey, thumbKey, fullUrl: full.url, thumbUrl: thumb.url, transport: full.transport };
}

module.exports = {
  resolveR2Config,
  sanitizeUnitCode,
  buildUnitKeys,
  loadSharpSafe,
  signR2Request,
  optimizeImage,
  putObject,
  uploadUnitPhotoToR2,
};
