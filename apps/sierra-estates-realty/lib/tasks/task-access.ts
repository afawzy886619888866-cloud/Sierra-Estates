/**
 * Who may read and write staff tasks.
 *
 * The rest of /api/admin/* is gated by verifyAdminRequest, which admits only
 * the manager-family console roles. That is right for inventory, billing and
 * settings — and wrong here: the owner's requirement is that EVERY employee
 * opens the tasks page and sees their own tasks. A sales agent is a portal
 * role (lib/types ADMIN_PORTAL_ROLES) but not a console role, so reusing the
 * admin guard would 401 the very people the page is for.
 *
 * This guard therefore admits any authenticated staff profile and then splits
 * by role:
 *   · managers (the admin-console family) — see and assign everything;
 *   · everyone else on the staff roster — see their own tasks, and move their
 *     own task's status;
 *   · viewers — read-only;
 *   · partners and owners — not staff, denied.
 *
 * It never widens an existing admin API: it is used only by /api/admin/tasks.
 *
 * THE SECOND DOOR — the token API (owner instruction 2026-12-18)
 *   The register is shared with the agents, and an agent has no session cookie.
 *   requireTaskCallerOrApi therefore also accepts `Authorization: Bearer
 *   <token>`, where the token is TASKS_API_TOKEN (preferred) or the CRON_SECRET
 *   the rest of the operator surface already uses. It fails CLOSED in
 *   production when neither is configured, exactly like lib/server/cron-auth:
 *   an unconfigured deployment must not expose task writes to anonymous
 *   callers. A token caller is recorded by name (x-task-actor) so the register
 *   still says who wrote the row.
 */

import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { verifyRequest, ADMIN_CONSOLE_ROLES } from '@/lib/server/auth-guard';
import { safeEqual } from '@/lib/auth';
import { getRecord } from '@sierra-estates/db';
import { capabilitiesOf } from '@/lib/server/role-levels';

/** Profiles roles that hold staff tasks. Partners/owners/clients are not staff. */
export const TASK_STAFF_ROLES = [
  ...ADMIN_CONSOLE_ROLES,
  'sales_manager',
  'sales_agent',
  'agent',
  'broker',
  'auditor',
  'viewer',
] as const;

export type TaskStaffRole = (typeof TASK_STAFF_ROLES)[number];

export interface TaskCaller {
  uid: string;
  email: string;
  name: string;
  /** 'api' for the token door: an agent, not a staff role. */
  role: TaskStaffRole | 'api';
  /** Manager family: sees every task, can assign anyone, can delete. */
  canManage: boolean;
  /** Viewers can read the board but not change it. */
  canWrite: boolean;
  /** Canonical capability list for this role — the UI filters its nav on it. */
  capabilities: string[];
  /** True when the caller authenticated with the task API token, not a session. */
  isMachine: boolean;
}

export interface TaskCallerResult {
  caller: TaskCaller | null;
  response: NextResponse | null;
}

function normalizeRole(value: unknown): TaskStaffRole | null {
  if (typeof value !== 'string') return null;
  const role = value.trim().toLowerCase();
  return (TASK_STAFF_ROLES as readonly string[]).includes(role) ? (role as TaskStaffRole) : null;
}

/** Resolve the caller to a staff member, or the response to send back. */
export async function requireTaskCaller(req: NextRequest): Promise<TaskCallerResult> {
  const auth = await verifyRequest(req);
  if (!auth.authenticated || !auth.uid) {
    return { caller: null, response: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) };
  }

  // The session cookie already carries a verified role; prefer the profile row
  // because it is the durable source (a role change revokes access at once).
  let profile: { role?: string; email?: string; fullName?: string; status?: string } | null = null;
  try {
    profile = await getRecord<{ role?: string; email?: string; fullName?: string; status?: string }>(
      'profiles',
      auth.uid,
    );
  } catch {
    profile = null;
  }

  const role = normalizeRole(profile?.role ?? auth.role);
  if (!role) {
    return { caller: null, response: NextResponse.json({ error: 'Not a staff account' }, { status: 403 }) };
  }

  const status = (profile?.status ?? '').toLowerCase();
  if (status === 'suspended' || status === 'deleted' || status === 'pending') {
    return { caller: null, response: NextResponse.json({ error: 'Account is not active' }, { status: 403 }) };
  }

  const canManage = (ADMIN_CONSOLE_ROLES as readonly string[]).includes(role);
  return {
    caller: {
      uid: auth.uid,
      email: profile?.email ?? auth.email ?? '',
      name: profile?.fullName ?? '',
      role,
      canManage,
      canWrite: role !== 'viewer',
      capabilities: capabilitiesOf(role),
      isMachine: false,
    },
    response: null,
  };
}

/** The token the machine door accepts, or null when the deployment has none. */
function taskApiToken(): string | null {
  const token = process.env.TASKS_API_TOKEN || process.env.CRON_SECRET;
  return token && token.trim().length > 0 ? token : null;
}

/**
 * The caller of a task route: a signed-in staff member, or an agent holding the
 * task API token.
 *
 * The session path is unchanged (requireTaskCaller). The token path admits a
 * machine caller with full task rights — it is an operator secret, the same one
 * that already drives the mutating cron jobs — and names it from x-task-actor so
 * every row it writes carries the agent's name instead of 'manual'.
 */
export async function requireTaskCallerOrApi(req: NextRequest): Promise<TaskCallerResult> {
  const authorization = req.headers.get('authorization') ?? '';
  const expected = taskApiToken();

  if (authorization.toLowerCase().startsWith('bearer ')) {
    if (!expected) {
      // Fail closed: an unconfigured deployment must not accept any bearer.
      return {
        caller: null,
        response: NextResponse.json({ error: 'Task API is not configured' }, { status: 503 }),
      };
    }
    if (!safeEqual(authorization, `Bearer ${expected}`)) {
      return { caller: null, response: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) };
    }
    const actor = (req.headers.get('x-task-actor') ?? 'api').trim().slice(0, 80) || 'api';
    return {
      caller: {
        uid: '',
        email: '',
        name: actor,
        role: 'api',
        canManage: true,
        canWrite: true,
        capabilities: [],
        isMachine: true,
      },
      response: null,
    };
  }

  return requireTaskCaller(req);
}

/** True when this caller may touch a task owned by `assigneeId`. */
export function canTouchTask(caller: TaskCaller, assigneeId: string | null | undefined): boolean {
  if (!caller.canWrite) return false;
  if (caller.canManage) return true;
  return !!assigneeId && assigneeId === caller.uid;
}

/**
 * True when this caller may close a task that is not theirs.
 *
 * The owner's requirement for the shared register is that the page says DONE
 * when the work is done — and the person who finishes it is often not the person
 * it was assigned to. So closing (DONE / cancelled / reopened) is the one write
 * any staff member may make on anyone's task, and it is recorded against them
 * in completed_by_name. Editing the title, the assignee, the date or deleting
 * the row stays with the owner and the managers.
 */
export function canCloseTask(caller: TaskCaller): boolean {
  return caller.canWrite;
}
