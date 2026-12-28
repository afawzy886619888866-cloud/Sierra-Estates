/**
 * push-store.ts — where push subscriptions and the VAPID identity live.
 *
 * Two tables, both service-role only (RLS on, no policies): a subscription is a
 * device that agreed to be notified, and the VAPID private key is the ability to
 * notify every device that ever subscribed. Neither is a row any client may read.
 *
 * WHY THE VAPID KEY IS A ROW AND NOT A WORKER SECRET
 *   A secret has to be created in Cloudflare and mirrored into GitHub before the
 *   first push can go out, which is two dashboards and a deploy for something the
 *   Worker can generate for itself. The row is generated once, on the first call,
 *   and then never changes — the public half is baked into every subscription, so
 *   replacing it silently orphans every device. If it is ever lost, every device
 *   has to subscribe again, which is exactly the visible outcome of rotating it.
 */

import { getRecord, listRecords, insertRecord, updateRecord, upsertRecord } from '@sierra-estates/db';
import { generateVapidKeys, type VapidKeys } from './web-push';

export interface StoredSubscription {
  id: string;
  agentId: string | null;
  endpoint: string;
  p256dh: string;
  auth: string;
  failureCount: number;
}

interface SubscriptionRow {
  id?: string;
  agentId?: string | null;
  endpoint?: string;
  p256dh?: string;
  auth?: string;
  failureCount?: number | null;
  disabledAt?: string | null;
}

interface VapidRow {
  id?: number;
  publicKey?: string;
  privateJwk?: unknown;
  subject?: string;
}

const VAPID_ROW_ID = '1';
/** The contact the push services are told to blame for this traffic (RFC 8292 `sub`). */
const DEFAULT_SUBJECT = 'mailto:admin@sierra-estates.net';

/**
 * The deployment's VAPID identity, generated on first use and then stable.
 * Two Workers starting at the same moment can both try to insert; the second
 * loses the unique constraint and re-reads, so there is still exactly one key.
 */
export async function getVapidKeys(): Promise<VapidKeys> {
  const existing = await getRecord<VapidRow>('push_vapid', VAPID_ROW_ID);
  if (existing?.publicKey && existing.privateJwk) {
    return {
      publicKey: existing.publicKey,
      privateJwk: existing.privateJwk as JsonWebKey,
      subject: existing.subject || DEFAULT_SUBJECT,
    };
  }

  const generated = await generateVapidKeys(DEFAULT_SUBJECT);
  try {
    await insertRecord('push_vapid', {
      id: 1,
      publicKey: generated.publicKey,
      privateJwk: generated.privateJwk,
      subject: generated.subject,
    });
    return generated;
  } catch {
    const raced = await getRecord<VapidRow>('push_vapid', VAPID_ROW_ID);
    if (raced?.publicKey && raced.privateJwk) {
      return {
        publicKey: raced.publicKey,
        privateJwk: raced.privateJwk as JsonWebKey,
        subject: raced.subject || DEFAULT_SUBJECT,
      };
    }
    throw new Error('push_vapid could not be read or created');
  }
}

/**
 * Save a subscription. The endpoint is the device's identity, so a device that
 * subscribes again (a reinstall, a cleared profile) updates the row it already
 * has instead of adding a second copy that would double every reminder.
 */
export async function saveSubscription(params: {
  agentId: string | null;
  endpoint: string;
  p256dh: string;
  auth: string;
  userAgent?: string | null;
}): Promise<StoredSubscription> {
  const row = await upsertRecord<SubscriptionRow>(
    'push_subscriptions',
    {
      agentId: params.agentId,
      endpoint: params.endpoint,
      p256dh: params.p256dh,
      auth: params.auth,
      userAgent: params.userAgent ? params.userAgent.slice(0, 400) : null,
      lastSeenAt: new Date().toISOString(),
      failureCount: 0,
      disabledAt: null,
    },
    'endpoint',
  );
  return {
    id: String(row.id),
    agentId: row.agentId ?? null,
    endpoint: String(row.endpoint),
    p256dh: String(row.p256dh),
    auth: String(row.auth),
    failureCount: Number(row.failureCount ?? 0),
  };
}

/** Every live subscription for one person. */
export async function subscriptionsForAgent(agentId: string): Promise<StoredSubscription[]> {
  const rows = await listRecords<SubscriptionRow>('push_subscriptions', {
    where: [
      { column: 'agentId', value: agentId },
      { column: 'disabledAt', op: 'is', value: null },
    ],
    limit: 20,
    select: 'id,agentId,endpoint,p256dh,auth,failureCount',
  });
  return rows
    .filter((row) => row.id && row.endpoint && row.p256dh && row.auth)
    .map((row) => ({
      id: String(row.id),
      agentId: row.agentId ?? null,
      endpoint: String(row.endpoint),
      p256dh: String(row.p256dh),
      auth: String(row.auth),
      failureCount: Number(row.failureCount ?? 0),
    }));
}

/** A subscription the push service refused (404/410): stop using it. */
export async function disableSubscription(id: string, reason: string): Promise<void> {
  await updateRecord('push_subscriptions', id, {
    disabledAt: new Date().toISOString(),
    lastError: reason.slice(0, 300),
  });
}

/** One delivery attempt, so the sweep can pace itself and the page can say what was sent. */
export async function recordDelivery(params: {
  followupId: string | null;
  subscriptionId: string | null;
  agentId: string | null;
  kind: 'reminder' | 'test' | 'receipt';
  status: string;
  httpStatus?: number | null;
  error?: string | null;
  title?: string | null;
}): Promise<void> {
  await insertRecord('push_deliveries', {
    followupId: params.followupId,
    subscriptionId: params.subscriptionId,
    agentId: params.agentId,
    kind: params.kind,
    status: params.status,
    httpStatus: params.httpStatus ?? null,
    error: params.error ? params.error.slice(0, 500) : null,
    title: params.title ? params.title.slice(0, 200) : null,
  });
}

export interface LastDelivery {
  createdAt: string;
  status: string;
}

/**
 * The most recent attempt for one task on one device. The sweep reads this to
 * decide whether the repeat interval has passed; without it every cron fire
 * would notify the same ignored task again every 15 minutes forever.
 */
export async function lastDeliveryFor(followupId: string, subscriptionId: string): Promise<LastDelivery | null> {
  const rows = await listRecords<{ createdAt?: string; status?: string }>('push_deliveries', {
    where: [
      { column: 'followupId', value: followupId },
      { column: 'subscriptionId', value: subscriptionId },
      { column: 'kind', value: 'reminder' },
    ],
    orderBy: { column: 'createdAt', ascending: false },
    limit: 1,
    select: 'createdAt,status',
  });
  const row = rows[0];
  if (!row?.createdAt) return null;
  return { createdAt: row.createdAt, status: String(row.status ?? '') };
}

/** How many reminders one task has already produced on one device. */
export async function reminderCountFor(followupId: string, subscriptionId: string): Promise<number> {
  const rows = await listRecords<{ id?: string }>('push_deliveries', {
    where: [
      { column: 'followupId', value: followupId },
      { column: 'subscriptionId', value: subscriptionId },
      { column: 'kind', value: 'reminder' },
      { column: 'status', value: 'accepted' },
    ],
    limit: 100,
    select: 'id',
  });
  return rows.length;
}
