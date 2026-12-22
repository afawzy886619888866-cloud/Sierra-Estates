/**
 * The Keys screen access rules.
 *
 * Three things are asserted here, and they are the three that a future edit
 * would most likely break silently:
 *   1. keys:read belongs to the superadmin role and to nobody else;
 *   2. the /admin/keys nav entry is gated by that capability, so admin and
 *      partner sessions do not see it;
 *   3. the re-authentication token is short-lived, bound to one uid, and
 *      rejects a tampered body.
 */
import {
  ROLE_PERMISSIONS,
  roleHasPermission,
  type Role,
} from '@/lib/types';
import { isNavTabAllowedForRole, navRequiredPermissionsFor } from '@/lib/admin-nav-access';
import { CONSOLE_NAV } from '@/components/admin/console-nav';
import {
  KEYS_CAPABILITY,
  REAUTH_TTL_MS,
  canOpenKeys,
  isSuperadminRole,
  signReauth,
  verifyReauth,
} from '@/lib/server/keys-vault';

const ROLES: Role[] = [
  'superadmin', 'admin', 'manager', 'operations_manager', 'inventory_manager',
  'marketing_manager', 'sales_manager', 'sales_agent', 'auditor', 'agent',
  'broker', 'owner', 'viewer', 'partner', 'client',
];

describe('keys:read capability', () => {
  it('is the capability the screen declares', () => {
    expect(KEYS_CAPABILITY).toBe('keys:read');
  });

  it('is held by superadmin only', () => {
    const holders = ROLES.filter((role) => roleHasPermission(role, KEYS_CAPABILITY));
    expect(holders).toEqual(['superadmin']);
  });

  it('is not smuggled in through another permission', () => {
    for (const role of ROLES) {
      if (role === 'superadmin') continue;
      expect(ROLE_PERMISSIONS[role]).not.toContain(KEYS_CAPABILITY);
    }
  });

  it('treats only the superadmin role string as the owner level', () => {
    expect(isSuperadminRole('superadmin')).toBe(true);
    expect(isSuperadminRole(' SUPERADMIN ')).toBe(true);
    expect(isSuperadminRole('admin')).toBe(false);
    expect(isSuperadminRole('partner')).toBe(false);
    expect(isSuperadminRole(undefined)).toBe(false);
  });
});

describe('who may open the drawer', () => {
  it('opens for a superadmin profile and for the owner address', () => {
    expect(canOpenKeys('superadmin', 'admin@sierra-estates.net')).toBe(true);
    expect(canOpenKeys('admin', 'a.fawzy8866@gmail.com')).toBe(true);
  });

  it('stays shut for every other admin, staff and partner', () => {
    expect(canOpenKeys('admin', 'farida@sierra-estates.net')).toBe(false);
    expect(canOpenKeys('manager', 'ahmed.fawzy@sierra-estates.net')).toBe(false);
    expect(canOpenKeys('agent', 'karim@sierra-estates.net')).toBe(false);
    expect(canOpenKeys('partner', 'admin1@sierra-estates.net')).toBe(false);
    expect(canOpenKeys(undefined, undefined)).toBe(false);
  });
});

describe('/admin/keys nav gating', () => {
  it('is declared in the console nav and mapped to a permission', () => {
    expect(CONSOLE_NAV.some((item) => item.key === 'keys')).toBe(true);
    expect(navRequiredPermissionsFor('keys')).toEqual([KEYS_CAPABILITY]);
  });

  it('opens for superadmin and closes for admin, staff and partner', () => {
    expect(isNavTabAllowedForRole('keys', 'superadmin')).toBe(true);
    for (const role of ['admin', 'manager', 'agent', 'sales_agent', 'viewer', 'partner', 'owner', 'client']) {
      expect(isNavTabAllowedForRole('keys', role)).toBe(false);
    }
  });
});

describe('re-authentication token', () => {
  const uid = 'cb8cce09-15f7-4ec3-9b13-2b3f9436a575';
  const email = 'sierrablue8866@gmail.com';

  it('round-trips for the same uid', () => {
    const token = signReauth({ uid, email });
    const claims = verifyReauth(token, uid);
    expect(claims?.uid).toBe(uid);
    expect(claims?.email).toBe(email);
  });

  it('expires after five minutes', () => {
    const now = Date.now();
    const token = signReauth({ uid, email }, now);
    expect(REAUTH_TTL_MS).toBe(5 * 60 * 1000);
    expect(verifyReauth(token, uid, now + REAUTH_TTL_MS - 1)).not.toBeNull();
    expect(verifyReauth(token, uid, now + REAUTH_TTL_MS + 1)).toBeNull();
  });

  it('never verifies for another account', () => {
    const token = signReauth({ uid, email });
    expect(verifyReauth(token, 'ddcebb99-15a4-451a-85ff-84e91980e7f3')).toBeNull();
  });

  it('rejects a tampered body and a missing token', () => {
    const token = signReauth({ uid, email });
    const [, sig] = token.split('.');
    const forgedBody = Buffer.from(
      JSON.stringify({ uid, email, exp: Date.now() + 60_000 })
    ).toString('base64url');
    expect(verifyReauth(`${forgedBody}.${sig}`, uid)).toBeNull();
    expect(verifyReauth(null, uid)).toBeNull();
    expect(verifyReauth('', uid)).toBeNull();
  });
});
