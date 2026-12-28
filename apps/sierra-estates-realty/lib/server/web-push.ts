/**
 * web-push.ts — the sending half of Web Push, on WebCrypto only.
 *
 * WHY THIS FILE EXISTS (owner, 2026-12-27/28)
 *   «ما فيش حاجة بتفكرني، ما فيش حاجة بتقول لي» — the admin's task page never
 *   told him anything. A reminder that only exists while the page is open is not
 *   a reminder for someone who forgets the page exists, so the notification has
 *   to arrive with the app closed. That is Web Push: the browser keeps a
 *   subscription, the Worker posts an encrypted message to the push service, and
 *   the phone or PC shows it whether or not the app is running.
 *
 * WHY NO LIBRARY
 *   `web-push` is a Node package with a native-ish dependency chain, and this
 *   Worker builds with OpenNext where the bundle budget is real. The protocol is
 *   small and fixed: RFC 8291 (message encryption), RFC 8188 (aes128gcm framing)
 *   and RFC 8292 (VAPID). It is implemented here against `crypto.subtle`, which
 *   the Workers runtime and Node 20+ both provide, so there is no package to keep
 *   patched and nothing to break on a Node upgrade.
 *
 * WHAT IS DELIBERATELY NOT HERE
 *   No storage and no scheduling: this file takes a subscription and a payload
 *   and answers with the push service's response. Who to remind, how often, and
 *   where the keys live belong to push-store.ts and push-reminders.ts.
 *
 * HONESTY
 *   A 201 from the push service means "accepted for delivery", not "a person saw
 *   it". The only proof a client actually got it is the receipt the service
 *   worker posts back (see /api/admin/push/receipt), which is why that route
 *   exists rather than trusting the status code alone.
 */

const textEncoder = new TextEncoder();

/**
 * A plain-ArrayBuffer-backed copy.
 *
 * TypeScript 5.7 types `Uint8Array` as `Uint8Array<ArrayBufferLike>`, and every
 * WebCrypto parameter wants `BufferSource` = an `ArrayBufferView<ArrayBuffer>`.
 * A view over a possibly-shared buffer does not satisfy it, so each value that
 * crosses into `crypto.subtle` is copied into a fresh, ordinary buffer here
 * rather than cast — a cast would hide the same mismatch at the next call site.
 */
type Bytes = Uint8Array<ArrayBuffer>;

function toBytes(value: Uint8Array): Bytes {
  return new Uint8Array(value);
}

/** The subscription as the browser gave it to us. */
export interface PushSubscriptionRecord {
  endpoint: string;
  /** The client's P-256 public key, base64url (65 bytes with the 0x04 prefix). */
  p256dh: string;
  /** The 16-byte shared auth secret, base64url. */
  auth: string;
}

/** VAPID identity: the application server's P-256 key pair, base64url public + private JWK. */
export interface VapidKeys {
  publicKey: string;
  privateJwk: JsonWebKey;
  subject: string;
}

export interface PushSendResult {
  ok: boolean;
  /** HTTP status from the push service, or 0 when the request never left. */
  status: number;
  /** The subscription is dead (404/410): the caller should stop using it. */
  gone: boolean;
  error?: string;
}

function toBase64Url(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('base64url');
}

function fromBase64Url(value: string): Bytes {
  return toBytes(new Uint8Array(Buffer.from(value, 'base64url')));
}

function concat(...parts: Uint8Array[]): Bytes {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

/** HKDF-SHA256. `lengthBits` must be a multiple of 8. */
async function hkdf(
  salt: Uint8Array,
  ikm: Uint8Array,
  info: Uint8Array,
  lengthBits: number,
): Promise<Bytes> {
  const key = await crypto.subtle.importKey('raw', toBytes(ikm), 'HKDF', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'HKDF', hash: 'SHA-256', salt: toBytes(salt), info: toBytes(info) },
    key,
    lengthBits,
  );
  return toBytes(new Uint8Array(bits));
}

async function rawPublicKey(key: CryptoKey): Promise<Bytes> {
  return toBytes(new Uint8Array(await crypto.subtle.exportKey('raw', key)));
}

/**
 * A fresh VAPID key pair. Called once per deployment, then stored, because the
 * public key is baked into every subscription: regenerating it silently orphans
 * every device that already subscribed.
 */
export async function generateVapidKeys(subject: string): Promise<VapidKeys> {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const publicKey = toBase64Url(await rawPublicKey(pair.publicKey));
  const privateJwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
  return { publicKey, privateJwk, subject };
}

/**
 * The VAPID Authorization header (RFC 8292): an ES256 JWT whose `aud` is the
 * push service's origin, plus the public key so the service can verify it.
 * 12 hours is the practical ceiling; anything longer is refused by some services.
 */
export async function vapidAuthorization(keys: VapidKeys, endpoint: string, now = Date.now()): Promise<string> {
  const audience = new URL(endpoint).origin;
  const header = toBase64Url(textEncoder.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const claims = toBase64Url(
    textEncoder.encode(
      JSON.stringify({
        aud: audience,
        exp: Math.floor(now / 1000) + 12 * 60 * 60,
        sub: keys.subject,
      }),
    ),
  );
  const signingInput = `${header}.${claims}`;
  const privateKey = await crypto.subtle.importKey(
    'jwk',
    keys.privateJwk,
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign'],
  );
  // WebCrypto returns IEEE P1363 (r||s, 64 bytes), which is exactly what a JWS
  // ES256 signature is — no DER unwrapping needed.
  const signature = new Uint8Array(
    await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, privateKey, toBytes(textEncoder.encode(signingInput))),
  );
  return `vapid t=${signingInput}.${toBase64Url(signature)}, k=${keys.publicKey}`;
}

/**
 * Encrypt one payload for one subscription: RFC 8291 key agreement, RFC 8188
 * aes128gcm framing, single record, 0x02 padding delimiter.
 */
export async function encryptPayload(subscription: PushSubscriptionRecord, payload: string): Promise<Bytes> {
  const clientPublicRaw = fromBase64Url(subscription.p256dh);
  const authSecret = fromBase64Url(subscription.auth);

  const localPair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const localPublicRaw = await rawPublicKey(localPair.publicKey);
  const clientPublicKey = await crypto.subtle.importKey(
    'raw',
    toBytes(clientPublicRaw),
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    [],
  );
  const sharedSecret = toBytes(
    new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: clientPublicKey }, localPair.privateKey, 256)),
  );

  // IKM = HKDF(auth_secret, ecdh_secret, "WebPush: info" || 0x00 || ua_public || as_public)
  const keyInfo = concat(
    textEncoder.encode('WebPush: info'),
    new Uint8Array([0]),
    clientPublicRaw,
    localPublicRaw,
  );
  const ikm = await hkdf(authSecret, sharedSecret, keyInfo, 256);

  const salt = toBytes(crypto.getRandomValues(new Uint8Array(16)));
  const cek = await hkdf(salt, ikm, concat(textEncoder.encode('Content-Encoding: aes128gcm'), new Uint8Array([0])), 128);
  const nonce = await hkdf(salt, ikm, concat(textEncoder.encode('Content-Encoding: nonce'), new Uint8Array([0])), 96);

  const aesKey = await crypto.subtle.importKey('raw', toBytes(cek), 'AES-GCM', false, ['encrypt']);
  const plaintext = concat(textEncoder.encode(payload), new Uint8Array([2]));
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt({ name: 'AES-GCM', iv: toBytes(nonce), tagLength: 128 }, aesKey, toBytes(plaintext)),
  );

  // Header: salt(16) | record size(4, big-endian) | key id length(1) | key id(65)
  const recordSize = new Uint8Array(4);
  new DataView(recordSize.buffer).setUint32(0, 4096);
  return concat(salt, recordSize, new Uint8Array([localPublicRaw.length]), localPublicRaw, ciphertext);
}

export interface PushMessage {
  title: string;
  body: string;
  /** Where a click should land, relative to the origin. */
  url?: string;
  /** Replaces an earlier notification with the same tag instead of stacking. */
  tag?: string;
  taskId?: string | null;
  /** 'high' shows above normal traffic; a late task earns it. */
  urgency?: 'very-low' | 'low' | 'normal' | 'high';
}

/**
 * Send one push. Never throws: a dead subscription is a normal outcome and the
 * caller has to keep going through the rest of the list.
 */
export async function sendWebPush(
  subscription: PushSubscriptionRecord,
  message: PushMessage,
  keys: VapidKeys,
  options: { ttlSeconds?: number; now?: number } = {},
): Promise<PushSendResult> {
  try {
    const body = await encryptPayload(subscription, JSON.stringify(message));
    const authorization = await vapidAuthorization(keys, subscription.endpoint, options.now ?? Date.now());
    const response = await fetch(subscription.endpoint, {
      method: 'POST',
      headers: {
        Authorization: authorization,
        'Content-Encoding': 'aes128gcm',
        'Content-Type': 'application/octet-stream',
        TTL: String(options.ttlSeconds ?? 6 * 60 * 60),
        Urgency: message.urgency ?? 'normal',
      },
      body: body as unknown as BodyInit,
    });
    if (response.status === 404 || response.status === 410) {
      return { ok: false, status: response.status, gone: true, error: 'subscription is gone' };
    }
    if (!response.ok) {
      const detail = await response.text().catch(() => '');
      return { ok: false, status: response.status, gone: false, error: detail.slice(0, 300) || `HTTP ${response.status}` };
    }
    return { ok: true, status: response.status, gone: false };
  } catch (error) {
    return {
      ok: false,
      status: 0,
      gone: false,
      error: error instanceof Error ? error.message : 'push failed',
    };
  }
}
