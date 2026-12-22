import { NextRequest } from 'next/server';
import {
  INVENTORY_AGENT_EMAIL,
  OWNER_CEO_EMAIL,
  INVENTORY_AGENT_NAV_IDS,
  validateInventoryAgentPatch,
  isOwnerCeoEmail,
  isInventoryAgentEmail,
} from '@/lib/inventory-agent-access';
import { isAdminEmail, tryDemoLogin } from '@/lib/auth';
import { isNavTabAllowedForRole, navItemsForRole } from '@/lib/admin-nav-access';

const mockListRecords = jest.fn();
const mockGetRecord = jest.fn();
const mockUpdateRecord = jest.fn();
const mockDeleteRecord = jest.fn();
const mockInsertRecord = jest.fn();

jest.mock('@sierra-estates/db', () => ({
  listRecords: (...args: unknown[]) => mockListRecords(...args),
  getRecord: (...args: unknown[]) => mockGetRecord(...args),
  updateRecord: (...args: unknown[]) => mockUpdateRecord(...args),
  deleteRecord: (...args: unknown[]) => mockDeleteRecord(...args),
  insertRecord: (...args: unknown[]) => mockInsertRecord(...args),
  getSupabaseAdmin: jest.fn(() => ({
    auth: { getUser: jest.fn().mockResolvedValue({ data: { user: null }, error: { message: 'invalid' } }) },
  })),
}));

jest.mock('next/cache', () => ({
  revalidateTag: jest.fn(),
  revalidatePath: jest.fn(),
}));

import { POST as authPost } from '@/app/(en)/api/auth/route';
import { PATCH as listingPatch, DELETE as listingDelete } from '@/app/(en)/api/admin/listings/[id]/route';
import { POST as inventoryOsPost } from '@/app/(en)/api/admin/inventory-os/route';
import { GET as llmRouterGet } from '@/app/(en)/api/admin/llm-router/route';

describe('Owner/CEO & Scoped Inventory Agent / AI-Bot RBAC', () => {
  const envBackup = { ...process.env };

  beforeEach(() => {
    jest.clearAllMocks();
    process.env.SBR_SECRET_KEY = 'test-sbr-secret';
    process.env.SESSION_SECRET = 'test-session-secret';

    mockListRecords.mockImplementation(async (table: string) => {
      if (table === 'profiles') {
        return [
          {
            id: 'cfc68fe3-395b-42d4-b45f-643f5e9750cc',
            email: INVENTORY_AGENT_EMAIL,
            fullName: 'Sierra Inventory Agent & AI Bots',
            role: 'agent',
            status: 'active',
          },
        ];
      }
      return [];
    });
    mockInsertRecord.mockResolvedValue({ id: 'audit-1' });
    mockUpdateRecord.mockResolvedValue({
      id: 'unit-1',
      compound: 'Mivida',
      propertyType: 'Apartment',
      status: 'available',
      availability: 'available',
    });
    mockGetRecord.mockResolvedValue({
      id: 'unit-1',
      status: 'published',
      price: 12000000,
      areaSqm: 180,
    });
    mockDeleteRecord.mockResolvedValue(true);
  });

  afterEach(() => {
    process.env = { ...envBackup };
  });

  describe('Owner & CEO identity (a.fawzy8866@gmail.com)', () => {
    it('recognizes a.fawzy8866@gmail.com as admin email in production and grants superadmin session', () => {
      expect(isOwnerCeoEmail(OWNER_CEO_EMAIL)).toBe(true);
      expect(isAdminEmail(OWNER_CEO_EMAIL)).toBe(true);

      process.env.ADMIN_BOOTSTRAP_PASSWORD = 'ceo-test-password';
      const session = tryDemoLogin(OWNER_CEO_EMAIL, 'ceo-test-password');
      expect(session).not.toBeNull();
      expect(session?.role).toBe('superadmin');
      expect(session?.name).toBe('Ahmed Fawzy — Owner & CEO');
      expect(session?.uid).toBe('37284816-53f2-417e-9db4-a02b16992d5d');
    });
  });

  describe('Inventory Agent nav scope (sierraestatesrealty@gmail.com)', () => {
    it('grants access strictly to inventory, add listing, and owner inventory CRM tabs', () => {
      expect(isInventoryAgentEmail(INVENTORY_AGENT_EMAIL)).toBe(true);

      for (const tab of INVENTORY_AGENT_NAV_IDS) {
        expect(isNavTabAllowedForRole(tab, 'agent', INVENTORY_AGENT_EMAIL)).toBe(true);
      }

      for (const denied of [
        'overview',
        'leads',
        'settings',
        'roles',
        'access_approvals',
        'llm_router',
        'super_broker_memory',
        'contracts',
        'security',
        'deployment',
      ]) {
        expect(isNavTabAllowedForRole(denied, 'agent', INVENTORY_AGENT_EMAIL)).toBe(false);
      }

      const filtered = navItemsForRole(
        [
          { id: 'overview' },
          { id: 'inventory_command' },
          { id: 'leads' },
          { id: 'owner_feedback' },
          { id: 'settings' },
          { id: 'listings' },
        ],
        'agent',
        INVENTORY_AGENT_EMAIL
      );
      expect(filtered.map((x) => x.id)).toEqual(['inventory_command', 'owner_feedback', 'listings']);
    });
  });

  describe('validateInventoryAgentPatch', () => {
    it('allows availability and status updates', () => {
      const ok1 = validateInventoryAgentPatch({ status: 'reserved', notes: 'Owner confirmed hold' });
      expect(ok1.ok).toBe(true);

      const ok2 = validateInventoryAgentPatch({ availability: 'unavailable', lastContactDate: '2026-11-21' });
      expect(ok2.ok).toBe(true);
    });

    it('rejects edits to price, compound, owner phone, or empty patches', () => {
      const badPrice = validateInventoryAgentPatch({ status: 'available', price: 5000000 });
      expect(badPrice).toEqual({ ok: false, forbiddenFields: ['price'] });

      const badPhone = validateInventoryAgentPatch({ compound: 'Mivida', ownerPhone: '01000000000' });
      expect(badPhone).toEqual({ ok: false, forbiddenFields: ['compound', 'ownerPhone'] });

      const empty = validateInventoryAgentPatch({});
      expect(empty.ok).toBe(false);
    });
  });

  describe('Bots & AI Agents sign-in (POST /api/auth action: bot_signin) + API boundaries', () => {
    it('rejects bot_signin without valid SBR_SECRET_KEY (401) and blocks CEO email escalation (403)', async () => {
      const noSecretReq = new NextRequest('https://sierra-estates.net/api/auth', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'bot_signin', email: INVENTORY_AGENT_EMAIL }),
      });
      const res401 = await authPost(noSecretReq);
      expect(res401.status).toBe(401);

      const escalateReq = new NextRequest('https://sierra-estates.net/api/auth', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: 'Bearer test-sbr-secret',
        },
        body: JSON.stringify({ action: 'bot_signin', email: OWNER_CEO_EMAIL }),
      });
      const res403 = await authPost(escalateReq);
      expect(res403.status).toBe(403);
    });

    it('issues a scoped token for sierraestatesrealty@gmail.com and enforces strict API permissions', async () => {
      const signinReq = new NextRequest('https://sierra-estates.net/api/auth', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: 'Bearer test-sbr-secret',
        },
        body: JSON.stringify({
          action: 'bot_signin',
          email: INVENTORY_AGENT_EMAIL,
          botName: 'openclaw-inventory-bot',
        }),
      });
      const signinRes = await authPost(signinReq);
      expect(signinRes.status).toBe(200);
      const signinJson = await signinRes.json();
      expect(signinJson.ok).toBe(true);
      expect(signinJson.role).toBe('agent');
      expect(signinJson.scopeMode).toBe('inventory_agent');
      expect(signinJson.botName).toBe('openclaw-inventory-bot');
      expect(typeof signinJson.token).toBe('string');

      const botBearer = `Bearer ${signinJson.token}`;

      // 1) Allowed: edit availability/status on listing
      const okPatchReq = new NextRequest('https://sierra-estates.net/api/admin/listings/unit-1', {
        method: 'PATCH',
        headers: { 'content-type': 'application/json', authorization: botBearer },
        body: JSON.stringify({ status: 'available' }),
      });
      const okPatchRes = await listingPatch(okPatchReq, { params: Promise.resolve({ id: 'unit-1' }) });
      expect(okPatchRes.status).toBe(200);

      // 2) Denied (403): edit price on listing
      const badPatchReq = new NextRequest('https://sierra-estates.net/api/admin/listings/unit-1', {
        method: 'PATCH',
        headers: { 'content-type': 'application/json', authorization: botBearer },
        body: JSON.stringify({ price: 9999999 }),
      });
      const badPatchRes = await listingPatch(badPatchReq, { params: Promise.resolve({ id: 'unit-1' }) });
      expect(badPatchRes.status).toBe(403);

      // 3) Denied (403): inventory-os price mutation
      const badPriceReq = new NextRequest('https://sierra-estates.net/api/admin/inventory-os', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: botBearer },
        body: JSON.stringify({ action: 'price', id: 'unit-1', priceEgp: 15000000 }),
      });
      const badPriceRes = await inventoryOsPost(badPriceReq);
      expect(badPriceRes.status).toBe(403);

      // 4) Denied (401): delete listing
      const delReq = new NextRequest('https://sierra-estates.net/api/admin/listings/unit-1', {
        method: 'DELETE',
        headers: { authorization: botBearer },
      });
      const delRes = await listingDelete(delReq, { params: Promise.resolve({ id: 'unit-1' }) });
      expect(delRes.status).toBe(401);

      // 5) Denied (401): general admin endpoint (/api/admin/llm-router)
      const adminOnlyReq = new NextRequest('https://sierra-estates.net/api/admin/llm-router', {
        method: 'GET',
        headers: { authorization: botBearer },
      });
      const adminOnlyRes = await llmRouterGet(adminOnlyReq);
      expect(adminOnlyRes.status).toBe(401);
    });
  });
});
