import 'server-only';
import crypto from 'node:crypto';

/**
 * Per-process secret used only by in-process forwarding (broker-batch ->
 * direct-send) after the caller has already been authenticated. It is random
 * at boot, never logged or sent to clients, so outside callers cannot forge it.
 */
export const INTERNAL_FORWARD_HEADER = 'x-internal-forward';
export const INTERNAL_FORWARD_SECRET = crypto.randomBytes(32).toString('hex');

export function isInternalForward(req: Request): boolean {
  const v = req.headers.get(INTERNAL_FORWARD_HEADER) || '';
  const a = Buffer.from(v);
  const b = Buffer.from(INTERNAL_FORWARD_SECRET);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/** Constant-time compare for the agent bearer token. */
export function safeEqualStr(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

/**
 * Two-step confirmation for agent sends. A dry run returns a code bound to the
 * exact items (phone + body) and a 10-minute window; a live send must present
 * that code. Changing any character invalidates it.
 */
export function makeConfirmCode(secret: string, items: Array<{ phone: string; body: string }>, windowStart = Math.floor(Date.now() / 60000)): string {
  const canon = JSON.stringify(items.map((i) => [i.phone.replace(/\D/g, ''), i.body]));
  return crypto.createHmac('sha256', secret).update(`${windowStart}|${canon}`).digest('hex').slice(0, 24);
}

export function confirmCodeValid(secret: string, items: Array<{ phone: string; body: string }>, code: string): boolean {
  const now = Math.floor(Date.now() / 60000);
  for (let m = 0; m <= 10; m++) {
    if (safeEqualStr(code, makeConfirmCode(secret, items, now - m))) return true;
  }
  return false;
}
