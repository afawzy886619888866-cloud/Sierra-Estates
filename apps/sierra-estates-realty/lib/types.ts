export type Role =
  | 'superadmin'
  | 'admin'
  | 'owner'
  | 'broker'
  | 'manager'
  | 'sales_manager'
  | 'marketing_manager'
  | 'inventory_manager'
  | 'operations_manager'
  | 'sales_agent'
  | 'agent'
  | 'inventory_agent'
  | 'partner'
  | 'auditor'
  | 'viewer'
  | 'user';

export function isAdminPortalRole(role: unknown): boolean {
  if (typeof role !== 'string') return false;
  const normalized = role.trim().toLowerCase();
  return [
    'superadmin',
    'admin',
    'owner',
    'broker',
    'manager',
    'sales_manager',
    'marketing_manager',
    'inventory_manager',
    'operations_manager',
    'sales_agent',
    'agent',
    'inventory_agent',
    'partner',
    'auditor',
  ].includes(normalized);
}

export function canElevateRoles(role: unknown): boolean {
  if (typeof role !== 'string') return false;
  return role.trim().toLowerCase() === 'superadmin';
}
