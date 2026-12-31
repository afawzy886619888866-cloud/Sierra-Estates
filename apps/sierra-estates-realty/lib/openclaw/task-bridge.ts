/**
 * OpenClaw ↔ Instinct task bridge — the narrow door.
 *
 * OpenClaw runs on the owner's PC and has no staff session, so the staff task
 * API (/api/admin/tasks, gated by requireTaskCallerOrApi) is the wrong door:
 * its token path grants a machine caller FULL manager rights over every task,
 * and its other bearer secret is CRON_SECRET, which is the operator key for the
 * whole mutating surface. Neither belongs on a desktop.
 *
 * This module is the alternative: one key, one assignee, one write.
 *   · reads only tasks whose agent_id is the configured OpenClaw owner;
 *   · writes only the status of one of those tasks;
 *   · touches no other table and returns no linked entity or customer record.
 *
 * Everything here is pure so it can be unit-tested without a database. The
 * routes in app/(en)/api/openclaw/tasks do the reads and writes.
 */

import { timingSafeEqual } from 'node:crypto';

/** The bearer this door accepts. Unset means the door is shut (503), never open. */
export const OPENCLAW_KEY_ENV = 'OPENCLAW_TASK_KEY';

/**
 * Who OpenClaw is on the task board: a profiles UUID, or the profile's email
 * address. Tasks assigned to that profile are the tasks OpenClaw may see.
 */
export const OPENCLAW_OWNER_ENV = 'OPENCLAW_TASK_OWNER';

/** The only statuses a machine caller may set. */
export const OPENCLAW_WRITABLE_STATUSES = ['pending', 'in_progress', 'waiting', 'completed'] as const;
export type OpenClawWritableStatus = (typeof OPENCLAW_WRITABLE_STATUSES)[number];

/**
 * What the bridge reads, and what it hands over.
 *
 * The SELECT is `*` on purpose: naming columns here made the route depend on
 * the migration history of one table (a column the live database does not have
 * answers 500, which is what happened with waiting_on on 2026-12-20). The
 * whitelist that matters is shapeTask below — it decides what leaves the
 * process, and it drops linked_type / linked_id (units, leads, client requests)
 * and capture_text (the raw note the parser saw) before anything is serialised.
 */
export const OPENCLAW_TASK_SELECT = '*';

export interface OpenClawTaskRow {
  id?: unknown;
  title?: unknown;
  notes?: unknown;
  type?: unknown;
  priority?: unknown;
  status?: unknown;
  /** The db layer hands rows back in camelCase; raw PostgREST rows are snake_case. */
  dueAt?: unknown;
  due_at?: unknown;
  waitingOn?: unknown;
  waiting_on?: unknown;
  promisedBy?: unknown;
  promised_by?: unknown;
  createdAt?: unknown;
  created_at?: unknown;
  updatedAt?: unknown;
  updated_at?: unknown;
}

export interface OpenClawTask {
  id: string;
  title: string;
  notes: string | null;
  type: string | null;
  priority: string | null;
  status: string;
  dueAt: string | null;
  waitingOn: string | null;
  promisedBy: string | null;
  createdAt: string | null;
  updatedAt: string | null;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** True when the configured owner is already a profiles UUID. */
export function isOwnerId(value: string): boolean {
  return UUID_RE.test(value.trim());
}

/** Constant-time comparison, so a wrong key cannot be found one byte at a time. */
export function keysMatch(provided: string, expected: string): boolean {
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export type OpenClawAuth =
  | { ok: true }
  | { ok: false; status: number; error: string };

/**
 * Authorize one request from the bridge.
 *
 * Fails closed: an unset key is a misconfiguration, not an invitation, so it
 * answers 503 instead of letting the caller through.
 */
export function authorizeOpenClaw(
  authorization: string | null | undefined,
  env: Record<string, string | undefined> = process.env,
): OpenClawAuth {
  const expected = (env[OPENCLAW_KEY_ENV] ?? '').trim();
  if (!expected) {
    return { ok: false, status: 503, error: 'OpenClaw task bridge is not configured' };
  }
  const header = String(authorization ?? '');
  if (!header.toLowerCase().startsWith('bearer ')) {
    return { ok: false, status: 401, error: 'Unauthorized' };
  }
  const provided = header.slice(7).trim();
  if (!provided || !keysMatch(provided, expected)) {
    return { ok: false, status: 401, error: 'Unauthorized' };
  }
  return { ok: true };
}

/** The owner as configured, or null when the deployment has not set one. */
export function configuredOwner(env: Record<string, string | undefined> = process.env): string | null {
  const owner = (env[OPENCLAW_OWNER_ENV] ?? '').trim();
  return owner.length > 0 ? owner : null;
}

export function isWritableStatus(value: unknown): value is OpenClawWritableStatus {
  return typeof value === 'string' && (OPENCLAW_WRITABLE_STATUSES as readonly string[]).includes(value);
}

function asString(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

/** Whitelist one database row down to what the bridge is allowed to hand over. */
export function shapeTask(row: OpenClawTaskRow): OpenClawTask | null {
  const id = asString(row.id);
  const title = asString(row.title);
  const status = asString(row.status);
  if (!id || !title || !status) return null;
  // Both shapes are read because the db layer converts rows to camelCase while
  // a raw PostgREST row stays snake_case: reading only one of them is how the
  // first live response came back with every date null.
  const pick = (...values: unknown[]): string | null => {
    for (const value of values) {
      const text = asString(value);
      if (text) return text;
    }
    return null;
  };

  return {
    id,
    title,
    notes: asString(row.notes),
    type: asString(row.type),
    priority: asString(row.priority),
    status,
    dueAt: pick(row.dueAt, row.due_at),
    waitingOn: pick(row.waitingOn, row.waiting_on),
    promisedBy: pick(row.promisedBy, row.promised_by),
    createdAt: pick(row.createdAt, row.created_at),
    updatedAt: pick(row.updatedAt, row.updated_at),
  };
}

/** True when this task row belongs to the configured OpenClaw owner. */
export function taskBelongsTo(row: { agent_id?: unknown; agentId?: unknown }, ownerId: string): boolean {
  const value = asString(row.agentId) ?? asString(row.agent_id);
  return !!value && value.toLowerCase() === ownerId.trim().toLowerCase();
}
