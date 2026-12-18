/**
 * INVENTORY AGENT & AI-BOT ACCESS — client-safe constants & pure helpers.
 *
 * `sierraestatesrealty@gmail.com` is a strictly scoped inventory & availability
 * operator (and AI-bot identity). It may view inventory / online sheet /
 * owner inventory CRM, add listings, and edit listing or owner availability —
 * and is denied everything else (deletes, price/compound edits, leads, roles,
 * settings, LLM router, Super Broker Memory).
 *
 * This module stays free of `process.env` and server-only imports so both
 * client components (`AdminPortal`, `LoginForm`) and server guards can share
 * the exact same single source of truth.
 */

export const OWNER_CEO_EMAIL = 'a.fawzy8866@gmail.com';
export const INVENTORY_AGENT_EMAIL = 'sierraestatesrealty@gmail.com';

export const INVENTORY_AGENT_NAV_IDS = [
  'inventory_command',
  'inventory_os',
  'easy_listing',
  'listings',
  'owner_feedback',
  // The working grid (2026-12-18): the scoped agent sees it and may edit only
  // `status` there — writableFieldsFor() in lib/server/units-grid/actor.ts holds
  // the field restriction, so the nav entry cannot widen what it can write.
  'units_grid',
] as const;

export type InventoryAgentNavId = (typeof INVENTORY_AGENT_NAV_IDS)[number];

export const INVENTORY_AGENT_PERMISSIONS = [
  'listings:create',
  'inventory:availability:update',
  'owner_crm:availability:update',
] as const;

export const INVENTORY_AGENT_ALLOWED_PATCH_FIELDS = new Set<string>([
  'status',
  'availability',
  'available',
  'lastContactDate',
  'last_contact_date',
  'availabilityNote',
  'availability_note',
  'notes',
]);

function cleanEmail(email: unknown): string {
  return typeof email === 'string' ? email.trim().toLowerCase() : '';
}

export function isOwnerCeoEmail(email: unknown): boolean {
  return cleanEmail(email) === OWNER_CEO_EMAIL;
}

export function isInventoryAgentEmail(email: unknown): boolean {
  return cleanEmail(email) === INVENTORY_AGENT_EMAIL;
}

export function isInventoryAgentSession(
  session?: { email?: unknown; scopeMode?: unknown } | null
): boolean {
  if (!session) return false;
  return session.scopeMode === 'inventory_agent' || isInventoryAgentEmail(session.email);
}

/**
 * Validates that a listing PATCH payload from `sierraestatesrealty@gmail.com`
 * (human or AI bot) touches ONLY availability/status/note fields.
 * Any extra key (price, compound, ownerPhone, delete flags, etc.) is rejected.
 */
export function validateInventoryAgentPatch(
  body: Record<string, unknown>
): { ok: true; patch: Record<string, unknown> } | { ok: false; forbiddenFields: string[] } {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, forbiddenFields: ['<invalid-body>'] };
  }
  const keys = Object.keys(body).filter((k) => body[k] !== undefined);
  if (keys.length === 0) {
    return { ok: false, forbiddenFields: ['<empty-patch>'] };
  }
  const forbiddenFields = keys.filter((k) => !INVENTORY_AGENT_ALLOWED_PATCH_FIELDS.has(k));
  if (forbiddenFields.length > 0) {
    return { ok: false, forbiddenFields };
  }
  const patch: Record<string, unknown> = {};
  for (const k of keys) {
    patch[k] = body[k];
  }
  return { ok: true, patch };
}
