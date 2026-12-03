import { PARTNER_NAV_IDS, isPartnerRole } from './partner-access';
import { INVENTORY_AGENT_NAV_IDS, isInventoryAgentEmail } from './inventory-agent-access';

const TAB_PERMISSIONS: Record<string, string[]> = {
  overview: ['dashboard:read'],
  dashboard: ['dashboard:read'],
  leads: ['crm:read'],
  pipeline: ['deals:read'],
  viewings: ['viewings:read'],
  listings: ['inventory:read'],
  inventory_command: ['inventory:read'],
  inventree_hub: ['inventory:read'],
  inventory_os: ['inventory:read'],
  easy_listing: ['inventory:write'],
  agents: ['agents:manage'],
  workflows: ['automation:manage'],
  roles: ['rbac:admin'],
  security: ['audit:read'],
};

export function navRequiredPermissionsFor(tab: string): string[] {
  return TAB_PERMISSIONS[tab] ?? [];
}

export function isNavTabAllowedForRole(
  tab: string,
  role?: string | null,
  email?: string | null,
): boolean {
  if (isPartnerRole(role)) {
    return (PARTNER_NAV_IDS as readonly string[]).includes(tab);
  }
  if (isInventoryAgentEmail(email)) {
    return (INVENTORY_AGENT_NAV_IDS as readonly string[]).includes(tab);
  }
  if (!role) return true;
  const r = role.toLowerCase().trim();
  if (r === 'superadmin' || r === 'admin' || r === 'owner' || r === 'manager') return true;
  if (r === 'agent' || r === 'advisor' || r === 'sales') {
    return !['roles', 'access_approvals', 'security', 'deployment', 'api_gateway'].includes(tab);
  }
  return true;
}

export function navItemsForRole<T extends { id: string }>(
  items: T[],
  role?: string | null,
  email?: string | null,
): T[] {
  return items.filter((item) => isNavTabAllowedForRole(item.id, role, email));
}
