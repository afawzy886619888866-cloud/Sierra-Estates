export const PARTNER_NAV_IDS = ['inventory_os', 'listings', 'viewings'] as const;

export function isPartnerRole(role?: string | null): boolean {
  if (!role) return false;
  const r = role.toLowerCase().trim();
  return r === 'partner' || r === 'property_partner' || r === 'developer_partner';
}
