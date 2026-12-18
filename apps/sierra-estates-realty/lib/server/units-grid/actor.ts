import 'server-only';

import type { AuthResult } from '@/lib/server/auth-guard';
import { INVENTORY_AGENT_EMAIL } from '@/lib/inventory-agent-access';
import type { GridFieldKey } from '@/lib/units-grid/fields';

/**
 * WHO MADE THE CHANGE — as far as the request itself can prove.
 *
 * The rule the owner set (2026-12-18): every change says who or what made it —
 * agent, bot, or him — and a writer that cannot be identified is recorded as
 * "unknown" rather than guessed.
 *
 * So this function only ever reports what the authenticated request carries:
 *   • a signed admin session with a real email  → human, that email
 *   • a scoped inventory-agent / bot session    → agent, its bot name or identity
 *   • anything else                             → unknown
 *
 * It never infers an actor from the shape of a payload, the time of day, or
 * what an earlier change looked like. A direct database write that bypasses the
 * API reaches the log through the trigger with no actor set, and the trigger
 * writes 'unknown' — which is the honest answer, and visible in the feed.
 */
export interface ChangeActor {
  actor: string;
  kind: 'human' | 'agent' | 'bot' | 'unknown';
}

export const UNKNOWN_ACTOR: ChangeActor = { actor: 'unknown', kind: 'unknown' };

export function resolveActor(auth: AuthResult | null | undefined): ChangeActor {
  if (!auth || !auth.authenticated) return UNKNOWN_ACTOR;

  // The scoped inventory operator / AI bot identity.
  if (auth.scopeMode === 'inventory_agent' || auth.email === INVENTORY_AGENT_EMAIL) {
    const name = (auth.botName ?? '').trim();
    return { actor: name || INVENTORY_AGENT_EMAIL, kind: 'agent' };
  }

  if (auth.method === 'session-cookie' || auth.method === 'supabase') {
    const email = (auth.email ?? '').trim();
    if (email) return { actor: email, kind: 'human' };
    if (auth.uid) return { actor: auth.uid, kind: 'human' };
    return UNKNOWN_ACTOR;
  }

  // The shared service credential has no identity attached to it.
  if (auth.method === 'secret-key') return { actor: 'service key', kind: 'bot' };

  return UNKNOWN_ACTOR;
}

/**
 * The fields this caller may write.
 *
 * The scoped inventory agent is deliberately narrow: lib/inventory-agent-access.ts
 * already states that it may not edit prices or compounds, and the grid does not
 * widen that. A human admin may write every editable field.
 */
export function writableFieldsFor(auth: AuthResult | null | undefined): GridFieldKey[] {
  const { kind } = resolveActor(auth);
  if (kind === 'agent') return ['status'];
  if (kind === 'human' || kind === 'bot') {
    return [
      'price',
      'area_sqm',
      'bedrooms',
      'bathrooms',
      'property_type',
      'deal_type',
      'status',
      'publish_status',
      'price_currency',
    ];
  }
  return [];
}
