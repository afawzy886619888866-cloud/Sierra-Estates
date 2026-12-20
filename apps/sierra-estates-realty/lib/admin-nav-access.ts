/**
 * ADMIN NAV ACCESS — permission-driven sidebar gating (Phase 1, RBAC overhaul).
 *
 * Client-safe constants & pure helpers (no `process.env`, no server imports):
 * every Admin Portal tab declares the ROLE_PERMISSIONS key(s) that unlock it
 * (OR semantics — any listed permission grants the tab). Anything not
 * explicitly granted is denied (default-deny), so a new tab without an entry
 * here is invisible to every role until it is deliberately mapped.
 *
 * Partners keep their canonical three-workspace restriction
 * (lib/partner-access.ts); this module composes that rule instead of
 * duplicating it.
 */
import { roleHasPermission, type Role } from './types';
import { isPartnerRole, PARTNER_NAV_IDS } from './partner-access';
import { INVENTORY_AGENT_NAV_IDS, isInventoryAgentEmail } from './inventory-agent-access';

export interface NavAccessItem {
  id: string;
  [key: string]: unknown;
}

/**
 * nav id → acceptable permissions (OR). Drawn from the canonical
 * ROLE_PERMISSIONS vocabulary in lib/types.ts — never invented ad-hoc.
 *
 * Spec mapping (Sierra Estates 3.0 master directive):
 *  - superadmin/admin ……… all views, user management (roles), security
 *  - ops/inventory manager … inventory_command, easy_listing, excel_merger,
 *                            viewings, real_estate_processor
 *  - marketing manager ……… campaigns (whatsapp_outreach), PropertyTeaserBrochure
 *                            (curator), reports, deep_insights
 *  - sales agent / agent ……… leads, viewings, NegotiationSimulator (closer),
 *                            inventory view-only
 *  - viewer …………………… read-only dashboards + public inventory overview
 */
export const NAV_REQUIRED_PERMISSIONS: Readonly<Record<string, readonly string[]>> = {
  // Main
  // The morning screen is every employee's own home: anyone who can read
  // inventory (i.e. every staff role) may open their own. Opening a
  // colleague's screen is a separate check (leads:read:all) enforced by
  // /api/admin/today, not by the nav.
  today: ['inventory:read', 'leads:read:assigned', 'leads:read:all'],
  overview: ['inventory:read'],
  inventory_command: ['inventory:write'],
  // The units studio is a read-only view of the published set: no writes there.
  units_studio: ['inventory:read'],
  // The working grid writes to public.listings, so it needs the write grant.
  units_grid: ['inventory:write'],
  easy_listing: ['inventory:write'],
  whatsapp_outreach: ['campaigns:write'],
  agents: ['automation:read'],
  workflows: ['automation:read'],
  all_apps: ['inventory:read'],

  // Operations
  leads: ['leads:read:all', 'leads:read:assigned'],
  // The Property Finder book (/admin/pf-leads): same audience as the lead
  // surfaces — whoever works the demand. Owner instruction 2026-12-18.
  pf_leads: ['leads:read:all', 'leads:read:assigned'],
  pipeline: ['leads:read:all'],
  // Who answered our outreach and who did not: the owners area, read-only.
  owners_outreach: ['inventory:read'],
  // The task board is for every employee, not only pipeline readers.
  tasks: ['tasks:read:all', 'tasks:read:own'],
  dashboard: ['dashboard:read'],
  // The system map is read-only and holds no data of its own: it describes what
  // each page edits and where that edit lands, straight from lib/admin/system-map.
  // Anyone who can open the console can read it, which is what inventory:read
  // already means for every staff role (same grant as the overview).
  system_map: ['inventory:read'],
  // The Brain (/admin/brain) is BRAIN.md rendered as shipped: read-only, no
  // data of its own, same audience as the system map beside it.
  brain: ['inventory:read'],
  owner_feedback: ['inventory:write'],
  // Operator-only: pairing lines and sending real messages is not a page for
  // every employee. campaigns:write used to open it to marketing + inventory
  // managers; whatsapp:manage is held by the owner and admins only.
  whatsapp_station: ['whatsapp:manage'],
  whatsapp: ['whatsapp:manage'],
  bot_scripts: ['campaigns:write', 'automation:read'],
  layla_academy: ['campaigns:write', 'automation:read'],
  listing_waiting_list: ['inventory:write'],
  inventory_os: ['inventory:read'],
  inventree_hub: ['inventory:read'],
  masterplan_gis: ['inventory:read'],
  cairo_plaza: ['inventory:read'],
  listings: ['inventory:read'],
  viewings: ['leads:read:all', 'leads:read:assigned', 'verification:perform'],
  requests_sheet: ['leads:read:all', 'leads:read:assigned'],
  excel_merger: ['inventory:write'],
  whatsapp_chat_import: ['inventory:write'],
  real_estate_processor: ['inventory:write'],
  curator: ['inventory:write', 'campaigns:write'],
  scribe: ['inventory:write'],
  closer: ['leads:write:all', 'leads:write:assigned'],
  contracts: ['leads:write:all'],
  // Read-only commission & owner report (/admin/reports/commission). Anyone who
  // can read the whole pipeline may open it; partners and scoped inventory
  // agents are excluded by their own allow-lists above.
  commission_report: ['leads:read:all'],

  // System
  health: ['automation:read'],
  monitoring: ['automation:read'],
  workflow_studio: ['automation:retry'],
  workflow_ops: ['automation:read'],
  automations: ['automation:read'],
  openclaw: ['automation:retry'],
  nexus: ['automation:read'],
  roles: ['users:read'],
  security: ['audit:read'],
  access_approvals: ['access:approve'],
  deployment: ['settings:write'],
  api_gateway: ['settings:write'],
  llm_router: ['settings:write'],
  super_broker_memory: ['automation:read'],
  settings: ['settings:write'],
  // The key drawer: a superadmin capability of its own, not settings:write.
  // Admins hold settings:write in this map, so reusing it would have opened the
  // screen to them; keys:read is held by the owner role only (lib/types.ts).
  keys: ['keys:read'],

  // Analytics
  deep_insights: ['campaigns:read'],
  reports: ['campaigns:read', 'audit:read'],
  intelligence: ['automation:read'],
  recommendations: ['inventory:read'],
  alerts: ['leads:read:all', 'leads:read:assigned', 'automation:read'],
  memory_brain: ['automation:read'],
  notebookllm: ['campaigns:read'],
  heatmap: ['inventory:read'],
};

/** Render-time aliases in AdminPortal's switch(tab) that share a nav entry. */
const NAV_ALIASES: Readonly<Record<string, string>> = {
  dashboard: 'overview',
  whatsapp_sync: 'whatsapp_outreach',
  whatsapp_sender: 'whatsapp_outreach',
  deepseek: 'memory_brain',
  mempalace: 'memory_brain',
  ecc: 'memory_brain',
};

function requiredPermissionsFor(tab: string): readonly string[] | null {
  const canonical = NAV_ALIASES[tab] ?? tab;
  const perms = NAV_REQUIRED_PERMISSIONS[canonical];
  return perms ?? null;
}

/**
 * True when `tab` is a nav id the given role may open.
 * Default-deny: unmapped tabs and unknown roles see nothing.
 */
export function isNavTabAllowedForRole(tab: string, role: unknown, email?: string | null): boolean {
  // Partner accounts keep their exact three-workspace scope.
  if (isPartnerRole(role)) {
    return (PARTNER_NAV_IDS as readonly string[]).includes(tab);
  }

  // Scoped inventory & AI-bot operator sees only inventory + add listing + owner CRM.
  if (isInventoryAgentEmail(email)) {
    const canonical = NAV_ALIASES[tab] ?? tab;
    return (INVENTORY_AGENT_NAV_IDS as readonly string[]).includes(canonical);
  }

  const perms = requiredPermissionsFor(tab);
  if (!perms) return false; // unmapped tab → denied for everyone
  if (typeof role !== 'string') return false; // unresolved session → deny
  return perms.some((permission) => roleHasPermission(role as Role, permission));
}

/**
 * Filter a list of nav items down to what the role may see, preserving order.
 * Partners keep the canonical PARTNER_NAV_IDS order regardless of input order.
 */
export function navItemsForRole<T extends NavAccessItem>(items: readonly T[], role: unknown, email?: string | null): T[] {
  if (isPartnerRole(role)) {
    const allowed = new Set<string>(PARTNER_NAV_IDS);
    return items.filter((item) => allowed.has(item.id));
  }
  if (isInventoryAgentEmail(email)) {
    const allowed = new Set<string>(INVENTORY_AGENT_NAV_IDS);
    return items.filter((item) => allowed.has(item.id));
  }
  return items.filter((item) => isNavTabAllowedForRole(item.id, role, email));
}

/** The permission(s) gating a tab — used by the 403 card to explain a denial. */
export function navRequiredPermissionsFor(tab: string): readonly string[] {
  return requiredPermissionsFor(tab) ?? [];
}
