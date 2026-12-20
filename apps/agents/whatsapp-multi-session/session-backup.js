'use strict';

/**
 * Sierra Estates — where a session backup is kept
 * ────────────────────────────────────────────────
 * One line's session is stored as one object named by the line:
 *
 *     <bucket>/<line>/<line>-session.tar.gz
 *
 * The bucket is private on purpose. A session archive is a credential: whoever
 * holds it can act as that WhatsApp line until the device is unlinked. Nothing
 * here ever asks for a public URL, and nothing is logged except sizes and keys.
 *
 * Storage is Supabase Storage because the project already has it and the station
 * already has the service key in its environment. When the key is missing the
 * adapter reports itself disabled instead of failing the station: a backup is
 * protection, not a precondition for sending.
 */

const DEFAULT_BUCKET = 'whatsapp-sessions';

function encodeKey(key) {
  return String(key)
    .split('/')
    .map((part) => encodeURIComponent(part))
    .join('/');
}

class NotFoundError extends Error {
  constructor(key) {
    super(`no stored session at ${key}`);
    this.name = 'NotFoundError';
    this.code = 'not_found';
  }
}

/**
 * @param {object} options
 * @param {string} options.url         Supabase project URL
 * @param {string} options.serviceKey  service-role key (server only)
 * @param {string} [options.bucket]
 * @param {Function} [options.fetchImpl]
 * @param {Function} [options.log]
 */
function supabaseStorage({ url, serviceKey, bucket = DEFAULT_BUCKET, fetchImpl, log = () => {} } = {}) {
  const projectUrl = String(url || '').replace(/\/+$/, '');
  const key = String(serviceKey || '');
  const doFetch = fetchImpl || (typeof fetch === 'function' ? fetch : null);

  if (!projectUrl || !key || !doFetch) {
    return {
      enabled: false,
      reason: !projectUrl ? 'no-supabase-url' : !key ? 'no-service-key' : 'no-fetch',
      bucket,
      async put() {
        return { ok: false, reason: 'storage-disabled' };
      },
      async get() {
        throw new NotFoundError('(storage disabled)');
      },
    };
  }

  const headers = { Authorization: `Bearer ${key}`, apikey: key };
  let bucketReady = false;

  async function ensureBucket() {
    if (bucketReady) return true;
    const res = await doFetch(`${projectUrl}/storage/v1/bucket`, {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: bucket, name: bucket, public: false, file_size_limit: null }),
    });
    if (res.ok || res.status === 409) {
      bucketReady = true;
      return true;
    }
    const body = await res.text().catch(() => '');
    // A bucket that already exists answers 400 on some versions.
    if (/already exists|duplicate/i.test(body)) {
      bucketReady = true;
      return true;
    }
    throw new Error(`could not ensure bucket ${bucket}: ${res.status} ${body.slice(0, 200)}`);
  }

  return {
    enabled: true,
    bucket,
    async put(objectKey, buffer, { contentType = 'application/gzip' } = {}) {
      await ensureBucket();
      const res = await doFetch(`${projectUrl}/storage/v1/object/${bucket}/${encodeKey(objectKey)}`, {
        method: 'POST',
        headers: { ...headers, 'Content-Type': contentType, 'x-upsert': 'true' },
        body: buffer,
      });
      if (!res.ok) {
        const body = await res.text().catch(() => '');
        throw new Error(`upload failed ${res.status}: ${body.slice(0, 200)}`);
      }
      log(`[backup] stored ${objectKey} (${buffer.length} bytes)`);
      return { ok: true, key: objectKey, bytes: buffer.length };
    },
    async get(objectKey) {
      const res = await doFetch(`${projectUrl}/storage/v1/object/${bucket}/${encodeKey(objectKey)}`, { headers });
      if (res.status === 404) throw new NotFoundError(objectKey);
      if (!res.ok) throw new Error(`download failed ${res.status}`);
      const arrayBuffer = await res.arrayBuffer();
      return Buffer.from(arrayBuffer);
    },
    async describe() {
      return { enabled: true, bucket, project: projectUrl };
    },
  };
}

/**
 * Build the adapter the station should use, from its environment.
 * SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY, or nothing (disabled, said out loud).
 */
function storageFromEnv(env = process.env, { fetchImpl, log } = {}) {
  const url = env.SUPABASE_URL || env.NEXT_PUBLIC_SUPABASE_URL || '';
  const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY || env.SUPABASE_SERVICE_KEY || '';
  const bucket = env.WHATSAPP_SESSION_BUCKET || DEFAULT_BUCKET;
  return supabaseStorage({ url, serviceKey, bucket, fetchImpl, log });
}

module.exports = { DEFAULT_BUCKET, NotFoundError, supabaseStorage, storageFromEnv };
