import 'server-only';
import { getSupabaseAdmin } from '@sierra-estates/db';
import { logger } from '@/lib/logger';

/**
 * The WhatsApp queue drain lease.
 *
 * WHY (2026-12-31). The station is moving to AWS with the owner's PC kept as a
 * backup, and a backup that can still drain is not a backup. Two drainers read
 * public.whatsapp_queue and send the same message to the same real owner twice,
 * which cannot be taken back. Per-row claims do not cover it: two passes that
 * claim different rows still double the contact rate.
 *
 * So the exclusion is one row in Postgres (migration 165) and a drainer must
 * hold it to touch the queue at all. A second drainer is refused — it is not
 * made unlikely, it is made impossible while a live lease exists. The lease has
 * a TTL so a drainer that dies does not stop the queue for longer than that.
 *
 * The holder is named on the lease, so "which station is draining" is answered
 * by the database and not by anyone's memory.
 */

export interface DrainLock {
  token: string;
  holder: string;
  expiresAt: string;
}

export interface DrainLockRefusal {
  holder: string | null;
  expiresAt: string | null;
}

export interface DrainLockState {
  holder: string | null;
  live: boolean;
  acquiredAt?: string | null;
  heartbeatAt?: string | null;
  expiresAt?: string | null;
  details?: Record<string, unknown>;
}

/** The default lease: long enough for a bounded drain, short enough to recover from a dead drainer. */
export const DRAIN_LOCK_TTL_SECONDS = 180;

/**
 * Who this process is, on the lease. Set STATION_ID on a host to name it
 * ("aws-station", "owner-pc"); otherwise the runtime's own name is used so the
 * lease never says "unknown" for a real drainer.
 */
export function drainHolderName(): string {
  const explicit = (process.env.STATION_ID || process.env.WHATSAPP_STATION_ID || '').trim();
  if (explicit) return explicit.slice(0, 80);
  const runtime = (process.env.CF_VERSION_METADATA_ID || process.env.HOSTNAME || '').trim();
  const kind = process.env.CF_VERSION_METADATA_ID ? 'worker' : 'node';
  return `${kind}:${runtime || 'unnamed'}`.slice(0, 80);
}

/**
 * Try to take the drain lease.
 *
 * Returns the lease on success, or the current holder on refusal. An RPC error
 * throws: a lock that cannot be checked is not a lock, and the drain must not
 * proceed on the assumption that nobody else is running.
 */
export async function acquireDrainLock(
  holder: string = drainHolderName(),
  ttlSeconds: number = DRAIN_LOCK_TTL_SECONDS,
  details: Record<string, unknown> = {},
): Promise<{ lock: DrainLock | null; refusal: DrainLockRefusal | null }> {
  const { data, error } = await getSupabaseAdmin().rpc('whatsapp_drain_lock_acquire', {
    p_holder: holder,
    p_ttl_seconds: ttlSeconds,
    p_details: details,
  });
  if (error) {
    throw new Error(`whatsapp_drain_lock_acquire: ${error.message}`);
  }
  const row = (data ?? {}) as {
    acquired?: boolean;
    token?: string;
    holder?: string;
    expires_at?: string;
  };
  if (row.acquired && row.token) {
    return {
      lock: { token: row.token, holder: row.holder || holder, expiresAt: row.expires_at || '' },
      refusal: null,
    };
  }
  return {
    lock: null,
    refusal: { holder: row.holder ?? null, expiresAt: row.expires_at ?? null },
  };
}

/** Give the lease back. A failure here is logged, never thrown: the lease expires by itself. */
export async function releaseDrainLock(token: string): Promise<boolean> {
  try {
    const { data, error } = await getSupabaseAdmin().rpc('whatsapp_drain_lock_release', {
      p_token: token,
    });
    if (error) {
      logger.warn(`[whatsapp-drain-lock] release failed (${error.message}); the lease will expire`);
      return false;
    }
    return data === true;
  } catch (err) {
    logger.warn(`[whatsapp-drain-lock] release threw (${(err as Error).message}); the lease will expire`);
    return false;
  }
}

/** Who holds the lease and whether it is live. Read-only; touches no queue row. */
export async function readDrainLockState(): Promise<DrainLockState | null> {
  const { data, error } = await getSupabaseAdmin().rpc('whatsapp_drain_lock_state');
  if (error) {
    logger.warn(`[whatsapp-drain-lock] state read failed: ${error.message}`);
    return null;
  }
  const row = (data ?? {}) as Record<string, unknown>;
  return {
    holder: (row.holder as string) ?? null,
    live: Boolean(row.live),
    acquiredAt: (row.acquired_at as string) ?? null,
    heartbeatAt: (row.heartbeat_at as string) ?? null,
    expiresAt: (row.expires_at as string) ?? null,
    details: (row.details as Record<string, unknown>) ?? {},
  };
}
