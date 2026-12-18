import 'server-only';

import type { NextRequest } from 'next/server';
import { verifyAdminRequest, verifyInventoryAgentOrAdmin, type AuthResult } from '@/lib/server/auth-guard';

/**
 * WHO MAY OPEN THE WORKING GRID.
 *
 * Two callers, and they get different powers:
 *   • an admin console session (a person) — read and edit;
 *   • the scoped inventory operator / AI bot — read, and edit only the fields
 *     lib/inventory-agent-access.ts already allows it (status). Its price and
 *     compound edits are refused there and stay refused here.
 *
 * Everyone else gets null and the route answers 401. A shared service key is
 * NOT an identity: a write that arrives that way never reaches this API, and if
 * something writes straight to the database the change log records it as
 * 'unknown' — which is what it is.
 */
export async function verifyGridAccess(req: NextRequest): Promise<AuthResult | null> {
  const admin = await verifyAdminRequest(req);
  if (admin.authenticated) return admin;

  const scoped = await verifyInventoryAgentOrAdmin(req);
  if (scoped.authenticated && scoped.access === 'inventory_agent') {
    return {
      authenticated: true,
      method: scoped.method,
      uid: scoped.uid,
      email: scoped.email,
      role: scoped.role,
      scopeMode: 'inventory_agent',
      botName: scoped.botName,
    };
  }

  return null;
}
