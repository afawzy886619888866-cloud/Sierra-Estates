export const INVENTORY_AGENT_NAV_IDS = [
  'easy_listing',
  'inventory_os',
  'inventory_command',
  'listings',
  'agents',
] as const;

export function isInventoryAgentEmail(email?: string | null): boolean {
  if (!email) return false;
  const normalized = email.toLowerCase().trim();
  return normalized === 'sierraestatesrealty@gmail.com' || normalized.startsWith('inventory-agent@');
}

export function isOwnerCeoEmail(email?: string | null): boolean {
  if (!email) return false;
  const normalized = email.toLowerCase().trim();
  return normalized === 'a.fawzy8866@gmail.com' || normalized === 'ahmedfareda203@gmail.com';
}
