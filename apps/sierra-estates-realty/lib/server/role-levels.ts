/**
 * Access levels for the admin.
 *
 * The admin already had a permission vocabulary (lib/types ROLE_PERMISSIONS) and
 * a default-deny nav map (lib/admin-nav-access). What it did NOT have was a
 * stated set of LEVELS — so "who may see the WhatsApp centre" had no answer
 * anywhere in the code, and every staff role saw every console link.
 *
 * This module states the levels, maps every role onto one, and answers
 * capability questions the same way on the server and in the UI. It does not
 * invent a second permission system: capabilities are the existing
 * ROLE_PERMISSIONS strings plus the handful this work needed (tasks:*,
 * whatsapp:manage, dashboard:read), which were added to that canonical map.
 *
 * LEVELS
 *   owner    — superadmin. Everything, including role elevation and secrets.
 *   manager  — admin, manager, operations/inventory/marketing/sales managers.
 *              Runs the business: all leads, all tasks, all inventory, can
 *              assign work to anyone. No role elevation.
 *   staff    — agent, sales_agent, broker, auditor. Does the work: sees and
 *              moves their OWN tasks, sees assigned leads, reads inventory.
 *   viewer   — read-only dashboards and inventory. Cannot write anything.
 *   none     — partner / owner / client accounts. Partners keep their scoped
 *              three-workspace view; this level is "not an admin console user".
 */

import { ROLE_PERMISSIONS, roleHasPermission, type Role } from '../types';

export type AccessLevel = 'owner' | 'manager' | 'staff' | 'viewer' | 'none';

export const ROLE_LEVEL: Readonly<Record<string, AccessLevel>> = {
  superadmin: 'owner',
  admin: 'manager',
  manager: 'manager',
  operations_manager: 'manager',
  inventory_manager: 'manager',
  marketing_manager: 'manager',
  sales_manager: 'manager',
  agent: 'staff',
  sales_agent: 'staff',
  broker: 'staff',
  auditor: 'staff',
  viewer: 'viewer',
  partner: 'none',
  owner: 'none',
  client: 'none',
};

/** Capabilities this module adds on top of the canonical map. */
export const TASK_CAPABILITIES = [
  'dashboard:read',
  'tasks:read:all',
  'tasks:read:own',
  'tasks:write',
  'tasks:assign',
  'whatsapp:manage',
] as const;

export function levelOf(role: unknown): AccessLevel {
  if (typeof role !== 'string') return 'none';
  return ROLE_LEVEL[role.trim().toLowerCase()] ?? 'none';
}

/** Can this role do `capability`? Default-deny, same rule as everywhere else. */
export function can(role: unknown, capability: string): boolean {
  return roleHasPermission(role, capability);
}

/** Every capability this role holds — what the UI filters its nav on. */
export function capabilitiesOf(role: unknown): string[] {
  if (typeof role !== 'string') return [];
  const perms = ROLE_PERMISSIONS[role.trim().toLowerCase() as Role];
  return Array.isArray(perms) ? [...perms] : [];
}

/** True when the role may see the whole team's tasks (vs only its own). */
export function seesAllTasks(role: unknown): boolean {
  return can(role, 'tasks:read:all');
}

/**
 * The WhatsApp centre is an operator tool: it pairs SIM lines, drains an outbox
 * and can send real messages to real clients. It is not a page every employee
 * should be able to open, which is what the old nav map implied (it gated on
 * campaigns:write, so marketing managers — and inventory managers — saw it).
 * Now it takes an explicit capability that only the owner and admins hold.
 */
export function canManageWhatsapp(role: unknown): boolean {
  return can(role, 'whatsapp:manage');
}

export interface LevelSpec {
  level: AccessLevel;
  labelAr: string;
  labelEn: string;
  roles: string[];
  summaryAr: string;
}

/** Human-readable statement of the levels, used by the report and the UI. */
export function describeLevels(): LevelSpec[] {
  const rolesFor = (level: AccessLevel) =>
    Object.entries(ROLE_LEVEL)
      .filter(([, value]) => value === level)
      .map(([role]) => role);

  return [
    {
      level: 'owner',
      labelAr: 'المالك',
      labelEn: 'Owner',
      roles: rolesFor('owner'),
      summaryAr: 'كل حاجة، بما فيها ترقية الصلاحيات وإعدادات النظام.',
    },
    {
      level: 'manager',
      labelAr: 'مدير',
      labelEn: 'Manager',
      roles: rolesFor('manager'),
      summaryAr: 'كل العملاء والمهام والمخزون، ويوزّع المهام على أي حد. مش بيدير الصلاحيات.',
    },
    {
      level: 'staff',
      labelAr: 'موظف',
      labelEn: 'Staff',
      roles: rolesFor('staff'),
      summaryAr: 'يشوف ويحرّك مهامه هو بس، والعملاء المسندين له، ويقرا المخزون.',
    },
    {
      level: 'viewer',
      labelAr: 'قراءة فقط',
      labelEn: 'Viewer',
      roles: rolesFor('viewer'),
      summaryAr: 'يشوف الداشبورد والمخزون، ومش بيعدّل حاجة.',
    },
    {
      level: 'none',
      labelAr: 'خارج الأدمن',
      labelEn: 'Not admin',
      roles: rolesFor('none'),
      summaryAr: 'حسابات الشركاء والملاك والعملاء — مساحتهم منفصلة عن الأدمن.',
    },
  ];
}
